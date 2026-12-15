import {createHash, randomBytes} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import {PublishDetailingDraft} from '@lumin/contracts';
import {
  DetailingFulfillmentSession,
  DetailingFulfillmentSessionToken,
  DetailingLocationAddressRequirement,
} from '@lumin/workflow';
import {FlowError} from './repository';

const Origins = PublishDetailingDraft.shape.allowedOrigins;
const IssueProjection = DetailingFulfillmentSession.omit({sessionToken: true});
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function asFlowError(error: unknown): FlowError {
  if (error instanceof FlowError) return error;
  const code = (error as {code?: string} | null)?.code;
  if (code === '42501') return new FlowError('FORBIDDEN');
  if (code === '22023') return new FlowError('INVALID_REQUEST');
  if (code === '0A000' || code === '42883') return new FlowError('UNSUPPORTED_CONFIG');
  if (code === 'P0002') return new FlowError('NOT_AVAILABLE');
  if (['23505', '40001', '40P01', '55P03', '57014'].includes(code ?? '')) return new FlowError('CONFLICT');
  return new FlowError('INTERNAL_ERROR');
}

/** Separate from the legacy Detailing customer HTTP routes until the address-aware writer is ready. */
export function createDetailingFulfillmentSessionApi(
  pool: Pool,
  approvedInput: readonly string[],
  clock = () => Date.now(),
) {
  const approved = Origins.parse([...approvedInput]);
  const encodedOrigins = JSON.stringify(approved);
  const requireApprovedOrigin = (origin: string) => {
    if (!approved.includes(origin)) throw new FlowError('FORBIDDEN');
  };
  const requireCurrentExpiry = (expiry: string) => {
    const now = clock();
    const deadline = Date.parse(expiry);
    if (!Number.isFinite(deadline) || deadline <= now || deadline > now + 901_000) throw new FlowError('FORBIDDEN');
  };

  async function transaction<T>(execute: (client: PoolClient) => Promise<T>): Promise<T> {
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      throw asFlowError(error);
    }
    let broken = false;
    try {
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const value = await execute(client);
      await client.query('commit');
      return value;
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
  }

  return {
    async issue(installationId: string, origin: string): Promise<DetailingFulfillmentSession> {
      if (!IssueProjection.shape.installationId.safeParse(installationId).success) throw new FlowError('INVALID_REQUEST');
      requireApprovedOrigin(origin);
      const sessionToken = 'detailing-v2.' + randomBytes(32).toString('base64url');
      return transaction(async client => {
        const {rows} = await client.query(
          'select public.issue_detailing_fulfillment_session($1::uuid,$2::text,$3::text,$4::jsonb) result',
          [installationId, hash(sessionToken), origin, encodedOrigins],
        );
        const receipt = IssueProjection.safeParse(rows[0]?.result);
        if (rows.length !== 1 || !receipt.success || receipt.data.installationId !== installationId ||
            receipt.data.render.catalog.locations.length === 0) throw new FlowError('INTERNAL_ERROR');
        requireCurrentExpiry(receipt.data.expiresAt);
        return Object.freeze({...receipt.data, sessionToken});
      });
    },

    async readLocation(
      sessionToken: string,
      locationId: string,
      origin: string,
    ): Promise<DetailingLocationAddressRequirement> {
      requireApprovedOrigin(origin);
      if (!DetailingFulfillmentSessionToken.safeParse(sessionToken).success) throw new FlowError('UNAUTHENTICATED');
      if (!DetailingLocationAddressRequirement.shape.locationId.safeParse(locationId).success) throw new FlowError('INVALID_REQUEST');
      return transaction(async client => {
        const {rows} = await client.query(
          'select public.read_detailing_location_address_requirement($1::text,$2::text,$3::jsonb,$4::text) result',
          [hash(sessionToken), origin, encodedOrigins, locationId],
        );
        const status = DetailingLocationAddressRequirement.safeParse(rows[0]?.result);
        if (rows.length !== 1 || !status.success || status.data.locationId !== locationId) throw new FlowError('INTERNAL_ERROR');
        requireCurrentExpiry(status.data.expiresAt);
        return Object.freeze(status.data);
      });
    },
  };
}
