import {createHash} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {
  DetailingFulfillmentRequestReceipt,
  DetailingFulfillmentReservationInput,
  DetailingSchedulingReceipt,
  PublishDetailingDraft,
} from '@lumin/contracts';
import {DetailingFulfillmentSessionToken} from '@lumin/workflow';
import {FlowError, readAvailabilitySlots} from './repository';

const Result = z.object({
  receipt: DetailingFulfillmentRequestReceipt,
  replayed: z.boolean(),
  availabilityScope: z.object({
    tenantId: z.string().guid(),
    timezone: DetailingSchedulingReceipt.shape.timezone,
    durationMinutes: z.number().int().positive(),
  }).strict(),
}).strict();

function asFlowError(error: unknown): FlowError {
  if (error instanceof FlowError) return error;
  const code = (error as {code?: string} | null)?.code;
  if (code === '42501') return new FlowError('FORBIDDEN');
  if (code === '22023' || code === '22008') return new FlowError('INVALID_REQUEST');
  if (code === '0A000' || code === '42883') return new FlowError('UNSUPPORTED_CONFIG');
  if (code === 'P0002') return new FlowError('NOT_AVAILABLE');
  if (['23505', '40001', '40P01', '55P03', '57014'].includes(code ?? '')) return new FlowError('CONFLICT');
  return new FlowError('INTERNAL_ERROR');
}

/** Draft-only boundary. Production HTTP does not register this capability. */
export function createDetailingFulfillmentReservationApi(
  pool: Pool,
  approvedInput: readonly string[],
  clock = () => Date.now(),
) {
  const approved = PublishDetailingDraft.shape.allowedOrigins.parse([...approvedInput]);
  const encodedOrigins = JSON.stringify(approved);

  return {
    async request(sessionToken: string, origin: string, input: unknown): Promise<DetailingFulfillmentRequestReceipt> {
      if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
      if (!DetailingFulfillmentSessionToken.safeParse(sessionToken).success) throw new FlowError('UNAUTHENTICATED');
      const parsed = DetailingFulfillmentReservationInput.safeParse(input);
      if (!parsed.success) throw new FlowError('INVALID_REQUEST');
      const request = parsed.data;
      const hash = createHash('sha256').update(sessionToken).digest('hex');

      let client: PoolClient;
      try {
        client = await pool.connect();
      } catch (error) {
        throw asFlowError(error);
      }
      let broken = false;
      try {
        await client.query('begin isolation level read committed');
        await client.query("set local statement_timeout='5s'");
        await client.query("set local lock_timeout='3s'");
        await client.query('set local role service_role');
        const {rows} = await client.query(
          'select public.submit_detailing_fulfillment_reservation($1::text,$2::text,$3::jsonb,$4::text,$5::jsonb,$6::jsonb,$7::timestamptz,$8::jsonb) result',
          [hash, origin, encodedOrigins, request.idempotencyKey, JSON.stringify(request.selection),
            JSON.stringify(request.customer), request.requestedStart, request.address ? JSON.stringify(request.address) : null],
        );
        const result = Result.safeParse(rows[0]?.result);
        if (rows.length !== 1 || !result.success) throw new FlowError('INTERNAL_ERROR');
        const {receipt, replayed, availabilityScope} = result.data;
        const selected = request.selection;
        if (receipt.slot.start !== request.requestedStart ||
            Date.parse(receipt.slot.end) - Date.parse(receipt.slot.start) !== availabilityScope.durationMinutes * 60_000 ||
            receipt.selection.packageId !== selected.packageId || receipt.selection.vehicleId !== selected.vehicleId ||
            receipt.selection.locationId !== selected.locationId || receipt.selection.addonIds.length !== selected.addonIds.length ||
            !receipt.selection.addonIds.every(id => selected.addonIds.includes(id))) {
          throw new FlowError('INTERNAL_ERROR');
        }
        if (!replayed) {
          const availability = await readAvailabilitySlots(client, availabilityScope.tenantId, receipt.serviceId, {
            timezone: availabilityScope.timezone, duration_minutes: availabilityScope.durationMinutes,
          }, receipt.slot.start, receipt.slot.end, () => new Date(clock()).toISOString());
          if (!availability.slots.some(slot => slot.start === receipt.slot.start && slot.end === receipt.slot.end)) {
            throw new FlowError('NOT_AVAILABLE');
          }
        }
        await client.query('commit');
        return receipt;
      } catch (error) {
        try {
          await client.query('rollback');
        } catch {
          broken = true;
        }
        throw asFlowError(error);
      } finally {
        client.release(broken);
      }
    },
  };
}
