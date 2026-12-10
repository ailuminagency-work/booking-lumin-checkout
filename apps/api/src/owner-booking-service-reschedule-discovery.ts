import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {BusinessTimezone} from '@lumin/contracts';
import {OwnerServiceSlotReschedule} from './owner-booking-service-reschedule';
import {FlowError, readAvailabilitySlots} from './repository';

const Id = OwnerServiceSlotReschedule.shape.bookingId;
const ServiceSlot = OwnerServiceSlotReschedule.shape.expectedSlot;
const Instant = ServiceSlot.shape.start;
const durationMatches = (slot: z.infer<typeof ServiceSlot>, durationMinutes: number) =>
  Date.parse(slot.end) - Date.parse(slot.start) === durationMinutes * 60000;

export const OwnerServiceSlotRescheduleDiscoveryQuery = z.object({
  bookingId: Id,
  from: Instant,
  to: Instant,
}).strict().refine(({from, to}) => {
  const span = Date.parse(to) - Date.parse(from);
  return span > 0 && span <= 7 * 86400000;
});
export type OwnerServiceSlotRescheduleDiscoveryQuery = z.infer<typeof OwnerServiceSlotRescheduleDiscoveryQuery>;

const Identity = z.object({tenantId: Id, bookingId: Id});
const Scope = Identity.extend({
  serviceId: Id,
  scheduleRevision: OwnerServiceSlotReschedule.shape.expectedScheduleRevision,
  timezone: BusinessTimezone,
  durationMinutes: z.number().int().min(5).safe(),
  currentSlot: ServiceSlot,
}).strict().refine(result => durationMatches(result.currentSlot, result.durationMinutes));

export const OwnerServiceSlotRescheduleDiscoveryReceipt = z.discriminatedUnion('status', [
  Identity.extend({schemaVersion: z.literal(1), status: z.literal('unavailable')}).strict(),
  Scope.safeExtend({
    schemaVersion: z.literal(1),
    status: z.literal('eligible'),
    slots: z.array(ServiceSlot).max(2016),
  }).strict().refine(result => result.slots.every((slot, index) =>
    slot.start !== result.currentSlot.start && durationMatches(slot, result.durationMinutes) &&
    (index === 0 || result.slots[index - 1]!.start < slot.start),
  )),
]);
export type OwnerServiceSlotRescheduleDiscoveryReceipt = z.infer<typeof OwnerServiceSlotRescheduleDiscoveryReceipt>;

function readFailure(error: unknown) {
  if (error instanceof FlowError) return error;
  switch ((error as {code?: string})?.code) {
    case '42501': return new FlowError('FORBIDDEN');
    case 'P0002': return new FlowError('NOT_AVAILABLE');
    case '0A000':
    case '42883': return new FlowError('UNSUPPORTED_CONFIG');
    case '22023': return new FlowError('INVALID_REQUEST');
    case '40001':
    case '40P01':
    case '55P03':
    case '57014': return new FlowError('CONFLICT');
    default: return new FlowError('INTERNAL_ERROR');
  }
}

/** Reports a scoped point-in-time reading. Only the existing writer reserves a destination. */
export function createOwnerServiceSlotRescheduleDiscovery(pool: Pool, clock = () => new Date().toISOString()) {
  return async (actor: string, tenantId: string, input: OwnerServiceSlotRescheduleDiscoveryQuery): Promise<OwnerServiceSlotRescheduleDiscoveryReceipt> => {
    const query = OwnerServiceSlotRescheduleDiscoveryQuery.safeParse(input);
    if (!Id.safeParse(actor).success || !Id.safeParse(tenantId).success || !query.success) throw new FlowError('INVALID_REQUEST');
    const {bookingId, from, to} = query.data;
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await pool.connect();
      // Share one snapshot between booking authority, scheduling inputs, and capacity.
      // The owner predicate holds tenant/member share locks until the read completes.
      await client.query('begin isolation level repeatable read');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result = await client.query('select public.owner_service_slot_reschedule_scope($1::uuid,$2::uuid,$3::uuid) scope',
        [actor, tenantId, bookingId]);
      if (result.rows.length !== 1) throw new FlowError('INTERNAL_ERROR');
      const value = result.rows[0]?.scope;
      if (value === null) {
        await client.query('commit');
        return {schemaVersion: 1, status: 'unavailable', tenantId, bookingId};
      }
      const parsed = Scope.safeParse(value);
      if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.bookingId !== bookingId) throw new FlowError('INTERNAL_ERROR');
      const scope = parsed.data;
      const now = clock();
      const available = await readAvailabilitySlots(client, tenantId, scope.serviceId, {
        timezone: scope.timezone, duration_minutes: scope.durationMinutes,
      }, from, to, () => now, {excludeBookingId: scope.bookingId});
      const slots = available.slots.filter(slot => slot.start >= from && slot.end <= to && slot.start > now &&
        slot.start !== scope.currentSlot.start).map(({start, end}) => ({start, end}));
      const receipt = OwnerServiceSlotRescheduleDiscoveryReceipt.safeParse({schemaVersion: 1, status: 'eligible', ...scope, slots});
      if (!receipt.success) throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return receipt.data;
    } catch (error) {
      try {
        await client?.query('rollback');
      } catch {
        broken = true;
      }
      throw readFailure(error);
    } finally {
      client?.release(broken);
    }
  };
}
