import type {Pool} from 'pg';
import {PaidJourneyCustomerFieldPaymentStatus} from '@lumin/workflow';
import {z} from 'zod';
import {FlowError} from './repository';

const Origin = z.string().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !value.includes('*');
  } catch {
    return false;
  }
});
const Origins = z.array(Origin).min(1).max(20).refine(values => new Set(values).size === values.length);

export type PaidJourneyCustomerFieldPaymentStatusReader =
  (hash: string, origin: string) => Promise<PaidJourneyCustomerFieldPaymentStatus>;

function failure(error: unknown): FlowError {
  if (error instanceof FlowError) return error;
  const code = (error as {code?: string})?.code;
  if (code === '42501') return new FlowError('FORBIDDEN');
  if (code === 'P0002') return new FlowError('NOT_AVAILABLE');
  if (code === '0A000' || code === '42883') return new FlowError('UNSUPPORTED_CONFIG');
  if (code === '22023') return new FlowError('INVALID_REQUEST');
  if (['40001', '40P01', '55P03', '57014'].includes(code ?? '')) return new FlowError('CONFLICT');
  return new FlowError('INTERNAL_ERROR');
}

export function createPaidJourneyCustomerFieldPaymentStatusReader(
  pool: Pool,
  options: {configuredCustomerOrigins: readonly string[]},
): PaidJourneyCustomerFieldPaymentStatusReader {
  const approved = Origins.parse([...options.configuredCustomerOrigins]);
  return async (hash, origin) => {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash) || !Origin.safeParse(origin).success) {
      throw new FlowError('INVALID_REQUEST');
    }
    if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
    let client;
    try {
      client = await pool.connect();
    } catch (error) {
      throw failure(error);
    }
    let broken = false;
    try {
      // The current-session resolver uses share locks for catalog and publication fences.
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result = await client.query(
        'select public.read_paid_journey_customer_field_payment_status($1::text,$2::text) result',
        [hash, origin],
      );
      const status = PaidJourneyCustomerFieldPaymentStatus.safeParse(result.rows[0]?.result);
      if (result.rows.length !== 1 || !status.success) throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return Object.freeze(status.data);
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        broken = true;
      }
      throw failure(error);
    } finally {
      client.release(broken);
    }
  };
}
