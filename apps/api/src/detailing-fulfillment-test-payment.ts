import {createHash} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import {
  DetailingFulfillmentReservationInput, DetailingFulfillmentTestPaymentReceipt, PublishDetailingDraft,
} from '@lumin/contracts';
import {DetailingFulfillmentSessionToken} from '@lumin/workflow';
import {mockPaymentsEnabled} from './mock-payment';
import {FlowError} from './repository';

type Delivery = 'not_sent'|'rejected'|'unverified';

export class DetailingFulfillmentTestPaymentError extends FlowError {
  constructor(code: FlowError['code'], readonly delivery: Delivery) {
    super(code);
  }
}

function rejectionCode(error: unknown): FlowError['code'] | undefined {
  if (error instanceof FlowError) return error.code;
  const code = (error as {code?: string}|null)?.code;
  if (code === '42501') return 'FORBIDDEN';
  if (code === '22023' || code === '22008') return 'INVALID_REQUEST';
  if (code === '0A000' || code === '42883') return 'UNSUPPORTED_CONFIG';
  if (code === 'P0002') return 'NOT_AVAILABLE';
  if (['23505','40001','40P01','55P03','57014'].includes(code ?? '')) return 'CONFLICT';
  return undefined;
}

/** This writer is private and simulated. No route or provider connection is registered. */
export function createDetailingFulfillmentTestPayment(
  pool: Pool, approvedInput: readonly string[], env: Record<string, string|undefined>,
) {
  const enabled = mockPaymentsEnabled(env) && env.BOOKING_LUMIN_ENV === 'staging' &&
    env.BOOKING_LUMIN_DETAILING_PUBLICATION === '1';
  const approved = PublishDetailingDraft.shape.allowedOrigins.parse([...approvedInput]);
  const encodedOrigins = JSON.stringify(approved);

  return async (sessionToken: string, origin: string, input: unknown): Promise<DetailingFulfillmentTestPaymentReceipt> => {
    if (!enabled) throw new DetailingFulfillmentTestPaymentError('UNSUPPORTED_CONFIG', 'not_sent');
    if (!approved.includes(origin)) throw new DetailingFulfillmentTestPaymentError('FORBIDDEN', 'not_sent');
    if (!DetailingFulfillmentSessionToken.safeParse(sessionToken).success) {
      throw new DetailingFulfillmentTestPaymentError('UNAUTHENTICATED', 'not_sent');
    }
    const parsed = DetailingFulfillmentReservationInput.safeParse(input);
    if (!parsed.success) throw new DetailingFulfillmentTestPaymentError('INVALID_REQUEST', 'not_sent');
    const request = parsed.data;
    const hash = createHash('sha256').update(sessionToken).digest('hex');
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch {
      throw new DetailingFulfillmentTestPaymentError('INTERNAL_ERROR', 'not_sent');
    }
    let dispatched = false;
    let committing = false;
    let broken = false;
    try {
      await client.query('begin isolation level read committed');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      dispatched = true;
      const {rows} = await client.query(
        'select public.pay_detailing_fulfillment_mock($1::text,$2::text,$3::jsonb,$4::text,$5::jsonb,$6::jsonb,$7::timestamptz,$8::jsonb) result',
        [hash, origin, encodedOrigins, request.idempotencyKey, JSON.stringify(request.selection), JSON.stringify(request.customer),
          request.requestedStart, request.address ? JSON.stringify(request.address) : null],
      );
      const receipt = DetailingFulfillmentTestPaymentReceipt.safeParse(rows[0]?.result);
      if (rows.length !== 1 || !receipt.success || receipt.data.slot.start !== request.requestedStart) {
        throw new FlowError('INTERNAL_ERROR');
      }
      committing = true;
      await client.query('commit');
      return Object.freeze(receipt.data);
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        broken = true;
      }
      const code = rejectionCode(error);
      if (!dispatched) throw new DetailingFulfillmentTestPaymentError(code ?? 'INTERNAL_ERROR', 'not_sent');
      if (!committing && !broken) throw new DetailingFulfillmentTestPaymentError(code ?? 'INTERNAL_ERROR', 'rejected');
      throw new DetailingFulfillmentTestPaymentError('INTERNAL_ERROR', 'unverified');
    } finally {
      client.release(broken);
    }
  };
}
