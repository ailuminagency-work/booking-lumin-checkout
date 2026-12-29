import type {Pool} from 'pg';
import {
  PaidJourneyCustomerFieldPaymentRecoveryReceipt,
  PaidJourneyCustomerFieldPaymentStatus,
} from '@lumin/workflow';
import {z} from 'zod';
import {FlowError} from './repository';

export interface PaidJourneyCustomerFieldPaymentRecoveryApi {
  prepare(sessionHash: string, installationId: string, origin: string, recoveryDigest: string): Promise<PaidJourneyCustomerFieldPaymentRecoveryReceipt>;
  read(recoveryHash: string, installationId: string, origin: string): Promise<PaidJourneyCustomerFieldPaymentStatus>;
}

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const Installation = z.string().guid().refine(value => value === value.toLowerCase());
const Origin = z.string().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !value.includes('*');
  } catch {
    return false;
  }
});
const Origins = z.array(Origin).min(1).max(20).refine(values => new Set(values).size === values.length);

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

export function createPaidJourneyCustomerFieldPaymentRecoveryApi(
  pool: Pool,
  options: {configuredCustomerOrigins: readonly string[]},
): PaidJourneyCustomerFieldPaymentRecoveryApi {
  const approved = Origins.parse([...options.configuredCustomerOrigins]);

  async function run<T>(sql: string, params: string[], shape: z.ZodType<T>, installationId: string): Promise<T> {
    let client;
    try {
      client = await pool.connect();
    } catch (error) {
      throw failure(error);
    }
    let broken = false;
    try {
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result = await client.query(sql, params);
      const data = shape.safeParse(result.rows[0]?.result);
      if (result.rows.length !== 1 || !data.success ||
          (data.data && typeof data.data === 'object' && 'installationId' in data.data && data.data.installationId !== installationId)) {
        throw new FlowError('INTERNAL_ERROR');
      }
      await client.query('commit');
      return Object.freeze(data.data);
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
  }

  function validateScope(hash: string, installationId: string, origin: string) {
    if (!Digest.safeParse(hash).success || !Installation.safeParse(installationId).success || !Origin.safeParse(origin).success) {
      throw new FlowError('INVALID_REQUEST');
    }
    if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
  }

  return {
    async prepare(sessionHash, installationId, origin, recoveryDigest) {
      validateScope(sessionHash, installationId, origin);
      if (!Digest.safeParse(recoveryDigest).success || sessionHash === recoveryDigest) throw new FlowError('INVALID_REQUEST');
      return run(
        'select public.prepare_paid_journey_customer_field_payment_recovery($1::text,$2::uuid,$3::text,$4::text) result',
        [sessionHash, installationId, origin, recoveryDigest], PaidJourneyCustomerFieldPaymentRecoveryReceipt, installationId,
      );
    },
    async read(recoveryHash, installationId, origin) {
      validateScope(recoveryHash, installationId, origin);
      return run(
        'select public.read_paid_journey_customer_field_payment_recovery($1::text,$2::uuid,$3::text) result',
        [recoveryHash, installationId, origin], PaidJourneyCustomerFieldPaymentStatus, installationId,
      );
    },
  };
}