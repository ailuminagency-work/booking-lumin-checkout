import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {FlowError} from './repository';
import {findScheduledServiceSlot} from './reservation';

const Id = z.string().guid().refine(value => value === value.toLowerCase());
const Instant = z.iso.datetime({precision: 3});
const Slot = z.object({start: Instant, end: Instant}).strict().refine(value => value.start < value.end);
export const OwnerServiceSlotReschedule = z.object({
  bookingId: Id,
  expectedScheduleRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  expectedSlot: Slot,
  destinationStart: Instant,
}).strict().refine(value => value.destinationStart !== value.expectedSlot.start);
export type OwnerServiceSlotReschedule = z.infer<typeof OwnerServiceSlotReschedule>;

export const OwnerServiceSlotRescheduleReceipt = z.object({
  schemaVersion: z.literal(1),
  tenantId: Id, bookingId: Id, serviceId: Id,
  state: z.literal('confirmed'),
  originalSlot: Slot, slot: Slot,
  scheduleRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), rescheduledAt: Instant,
}).strict();

function failure(error: unknown): FlowError {
  if (error instanceof FlowError) return error;
  switch ((error as {code?: string})?.code) {
    case '42501': return new FlowError('FORBIDDEN');
    case 'P0002': return new FlowError('NOT_AVAILABLE');
    case '0A000':
    case '42883': return new FlowError('UNSUPPORTED_CONFIG');
    case '22023': return new FlowError('INVALID_REQUEST');
    case '23505':
    case '40001':
    case '40P01':
    case '55P03':
    case '57014': return new FlowError('CONFLICT');
    default: return new FlowError('INTERNAL_ERROR');
  }
}

/** Dormant owner operation. Only the locked current schedule sets the capacity passed to the database. */
export function createOwnerServiceSlotRescheduler(pool: Pool, clock = () => new Date().toISOString()) {
  return async (actor: string, tenant: string, input: OwnerServiceSlotReschedule) => {
    const parsed = OwnerServiceSlotReschedule.safeParse(input);
    if (!Id.safeParse(actor).success || !Id.safeParse(tenant).success || !parsed.success) throw new FlowError('INVALID_REQUEST');
    const {bookingId, expectedScheduleRevision, expectedSlot, destinationStart} = parsed.data;
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await pool.connect();
      await client.query('begin isolation level read committed');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      // Match the booking allocation lock order and keep the policy/capacity
      // inputs stable through the final database transfer.
      await client.query('lock table public.allocation_policies, public.allocation_group_heads in share mode');
      await client.query('lock table public.service_resources, public.services, public.availability_rules, public.availability_overrides, public.scheduling_policies, public.refunds in share mode');
      await client.query('set local role service_role');
      await client.query('select lumin.flow_actor($1::uuid,$2::uuid,true)', [actor, tenant]);
      const result = await client.query(
        'select state, selection, slot_start, slot_end from public.bookings where tenant_id=$1::uuid and id=$2::uuid for update',
        [tenant, bookingId],
      );
      if (result.rows.length !== 1) throw new FlowError('NOT_AVAILABLE');
      const booking = result.rows[0];
      const start = new Date(booking.slot_start).toISOString();
      const end = new Date(booking.slot_end).toISOString();
      if (booking.state !== 'confirmed' || start !== expectedSlot.start || end !== expectedSlot.end ||
          start <= clock() || destinationStart <= clock()) throw new FlowError('CONFLICT');
      const selected = z.object({serviceId: Id}).strict().safeParse(booking.selection);
      if (!selected.success) throw new FlowError('UNSUPPORTED_CONFIG');
      const serviceId = selected.data.serviceId;
      const durationMillis = Date.parse(end) - Date.parse(start);
      const destinationEnd = new Date(Date.parse(destinationStart) + durationMillis).toISOString();
      const slot = await findScheduledServiceSlot(client, tenant, serviceId, destinationStart, destinationEnd, clock);
      const changed = await client.query(
        'select lumin.reschedule_owner_service_slot($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8::timestamptz,$9::integer) result',
        [actor, tenant, bookingId, expectedScheduleRevision, start, end, destinationStart, destinationEnd, slot.remainingCapacity],
      );
      const receipt = OwnerServiceSlotRescheduleReceipt.safeParse(changed.rows[0]?.result);
      if (changed.rows.length !== 1 || !receipt.success || receipt.data.tenantId !== tenant ||
          receipt.data.bookingId !== bookingId || receipt.data.serviceId !== serviceId ||
          receipt.data.scheduleRevision !== expectedScheduleRevision + 1 ||
          receipt.data.originalSlot.start !== start || receipt.data.originalSlot.end !== end ||
          receipt.data.slot.start !== destinationStart || receipt.data.slot.end !== destinationEnd) throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return receipt.data;
    } catch (error) {
      try {
        await client?.query('rollback');
      } catch {
        broken = true;
      }
      throw failure(error);
    } finally {
      client?.release(broken);
    }
  };
}