import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import type {ZodType} from 'zod';
import {
  DetailingFulfillmentPaymentRecoveryReceipt,
  DetailingFulfillmentPaymentRecoveryStatus,
  PublishDetailingDraft,
} from '@lumin/contracts';
import {FlowError} from './repository';

function flowError(error: unknown) {
  if (error instanceof FlowError) return error;
  switch ((error as {code?: string} | undefined)?.code) {
    case '22023': return new FlowError('INVALID_REQUEST');
    case '42501': return new FlowError('FORBIDDEN');
    case 'P0002': return new FlowError('NOT_AVAILABLE');
    case '42883':
    case '0A000': return new FlowError('UNSUPPORTED_CONFIG');
    case '23505':
    case '40001':
    case '40P01':
    case '55P03':
    case '57014': return new FlowError('CONFLICT');
    default: return new FlowError('INTERNAL_ERROR');
  }
}

export function createDetailingFulfillmentPaymentRecovery(pool: Pool, approvedOrigins: readonly string[]) {
  const origins = PublishDetailingDraft.shape.allowedOrigins.parse([...approvedOrigins]);
  const encoded = JSON.stringify(origins);

  async function run<T extends {installationId?: string} | {status: 'unverified'}>(
    statement: string, token: string, installationId: string, origin: string, schema: ZodType<T>, digest?: string,
  ) {
    if (!origins.includes(origin)) throw new FlowError('FORBIDDEN');
    const hash = createHash('sha256').update(token).digest('hex');
    const args = [hash, installationId, origin, encoded, ...(digest === undefined ? [] : [digest])];
    const client = await pool.connect().catch(error => {throw flowError(error);});
    let broken = false;
    try {
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const {rows} = await client.query(statement, args);
      const result = schema.safeParse(rows[0]?.result);
      if (rows.length !== 1 || !result.success ||
          ('installationId' in result.data && result.data.installationId !== installationId)) {
        throw new FlowError('INTERNAL_ERROR');
      }
      await client.query('commit');
      return result.data;
    } catch (error) {
      try { await client.query('rollback'); }
      catch { broken = true; }
      throw flowError(error);
    } finally {
      client.release(broken);
    }
  }

  return {
    prepare(token: string, installationId: string, origin: string, digest: string) {
      return run(
        'select public.prepare_detailing_fulfillment_payment_recovery($1::text,$2::uuid,$3::text,$4::jsonb,$5::text) result',
        token, installationId, origin, DetailingFulfillmentPaymentRecoveryReceipt, digest,
      );
    },
    read(token: string, installationId: string, origin: string) {
      return run(
        'select public.read_detailing_fulfillment_payment_recovery($1::text,$2::uuid,$3::text,$4::jsonb) result',
        token, installationId, origin, DetailingFulfillmentPaymentRecoveryStatus,
      );
    },
  };
}
