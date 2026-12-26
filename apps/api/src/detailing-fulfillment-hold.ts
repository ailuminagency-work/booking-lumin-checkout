import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool, PoolClient} from 'pg';
import {z} from 'zod';
import {
  DetailingFulfillmentHoldReceipt,
  DetailingFulfillmentReservationInput,
  DetailingSchedulingReceipt,
  PublishDetailingDraft,
} from '@lumin/contracts';
import {DetailingFulfillmentSessionToken} from '@lumin/workflow';
import {FlowError, readAvailabilitySlots} from './repository';

const receiptFields = DetailingFulfillmentHoldReceipt.shape;
const Target = z.object({
  schemaVersion: receiptFields.schemaVersion,
  versionId: receiptFields.versionId,
  installationId: receiptFields.installationId,
  serviceId: receiptFields.serviceId,
  bookingId: receiptFields.bookingId,
  slot: receiptFields.slot,
}).strict();
const Binding = z.object({
  target: Target,
  activeHold: DetailingFulfillmentHoldReceipt.nullable(),
  tenantId: z.string().guid(),
  timezone: DetailingSchedulingReceipt.shape.timezone,
  durationMinutes: z.number().int().positive(),
  sessionExpiresAt: receiptFields.expiresAt,
}).strict();
type Binding = z.infer<typeof Binding>;

export function requireCurrentDetailingHold(
  receipt: DetailingFulfillmentHoldReceipt, binding: Binding, now: number,
): void {
  const {holdId, status, expiresAt, ...receivedTarget} = receipt;
  if (!isDeepStrictEqual(receivedTarget, binding.target) || Date.parse(expiresAt) > Date.parse(binding.sessionExpiresAt)) {
    throw new FlowError('INTERNAL_ERROR');
  }
  if (Date.parse(expiresAt) <= now || Date.parse(binding.sessionExpiresAt) <= now) throw new FlowError('CONFLICT');
}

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

/** Revalidate the immutable draft and hold tuple inside its existing transaction fence. */
export function createDetailingFulfillmentHoldBoundary(
  pool: Pool,
  approvedInput: readonly string[],
  clock = () => Date.now(),
) {
  const approved = PublishDetailingDraft.shape.allowedOrigins.parse([...approvedInput]);
  const encodedOrigins = JSON.stringify(approved);

  return async function withHoldTarget<T>(
    sessionToken: string, origin: string, input: unknown,
    run: (client: PoolClient, binding: Binding, args: (string|null)[]) => Promise<T>,
  ): Promise<T> {
    if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
    if (!DetailingFulfillmentSessionToken.safeParse(sessionToken).success) throw new FlowError('UNAUTHENTICATED');
    const parsed = DetailingFulfillmentReservationInput.safeParse(input);
    if (!parsed.success) throw new FlowError('INVALID_REQUEST');
    const request = parsed.data;
    const hash = createHash('sha256').update(sessionToken).digest('hex');
    const args = [hash, origin, encodedOrigins, request.idempotencyKey, JSON.stringify(request.selection),
      JSON.stringify(request.customer), request.requestedStart, request.address ? JSON.stringify(request.address) : null];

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
        'select public.detailing_fulfillment_hold_target($1::text,$2::text,$3::jsonb,$4::text,$5::jsonb,$6::jsonb,$7::timestamptz,$8::jsonb) result', args,
      );
      const binding = Binding.safeParse(rows[0]?.result);
      if (rows.length !== 1 || !binding.success) throw new FlowError('INTERNAL_ERROR');
      const {target, durationMinutes, sessionExpiresAt} = binding.data;
      if (target.slot.start !== request.requestedStart ||
          Date.parse(target.slot.end) - Date.parse(target.slot.start) !== durationMinutes * 60_000) {
        throw new FlowError('INTERNAL_ERROR');
      }
      if (Date.parse(sessionExpiresAt) <= clock() || Date.parse(target.slot.start) <= clock()) {
        throw new FlowError('NOT_AVAILABLE');
      }

      const result = await run(client, binding.data, args);
      await client.query('commit');
      return result;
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
  };
}

/** Private draft-to-hold entry point. No customer or owner HTTP route is registered. */
export function createDetailingFulfillmentHoldApi(
  pool: Pool,
  approvedInput: readonly string[],
  clock = () => Date.now(),
) {
  const withHoldTarget = createDetailingFulfillmentHoldBoundary(pool, approvedInput, clock);
  return {
    hold(sessionToken: string, origin: string, input: unknown): Promise<DetailingFulfillmentHoldReceipt> {
      return withHoldTarget(sessionToken, origin, input, async (client, binding, args) => {
        const {target, tenantId, timezone, durationMinutes} = binding;
        let receipt = binding.activeHold;
        if (!receipt) {
          const availability = await readAvailabilitySlots(client, tenantId, target.serviceId, {
            timezone, duration_minutes: durationMinutes,
          }, target.slot.start, target.slot.end, () => new Date(clock()).toISOString());
          if (!availability.slots.some(slot => slot.start === target.slot.start && slot.end === target.slot.end)) {
            throw new FlowError('NOT_AVAILABLE');
          }
          const {rows: written} = await client.query(
            'select public.reserve_detailing_fulfillment_hold($1::text,$2::text,$3::jsonb,$4::text,$5::jsonb,$6::jsonb,$7::timestamptz,$8::jsonb) result', args,
          );
          const result = DetailingFulfillmentHoldReceipt.safeParse(written[0]?.result);
          if (written.length !== 1 || !result.success) throw new FlowError('INTERNAL_ERROR');
          receipt = result.data;
        }
        requireCurrentDetailingHold(receipt, binding, clock());
        return receipt;
      });
    },
  };
}
