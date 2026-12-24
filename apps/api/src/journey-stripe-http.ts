import {createHash, randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {createStripePaymentProvider} from '@lumin/adapters';
import {BookingQuote} from '@lumin/workflow';
import {FlowError} from './repository';
import {
  createJourneyStripeSandbox,
  journeyStripeSandboxPreflight,
  type JourneyStripeQuote,
  type JourneyStripeSandboxOptions,
} from './journey-stripe-sandbox';

const Id = z.string().guid();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const StripeSession = z.object({
  website: z.object({
    profile: z.object({origin: z.string()}),
    contract: z.object({tenantId: z.string(), currency: z.string()}),
  }),
  phase: z.string(),
  quote: BookingQuote.nullable(),
  hold: z.object({id: Id, expiresAt: z.string()}).nullable(),
}).passthrough();
function publicRecord(record: unknown) {
  return StripeSession.safeParse(record);
}

type Queryable = {query: Pool['query']};

async function withServiceRole<T>(pool: Pool, work: (db: Queryable) => Promise<T>): Promise<T> {
  if (typeof pool.connect !== 'function') return work(pool);
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('set local role service_role');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export const JourneyStripeIntentRequest = z.object({
  siteId: Id,
  sessionKey: z.string().uuid(),
  quoteId: Id,
}).strict();

export type JourneyStripeHttp = {
  createIntent: (origin: string, input: z.infer<typeof JourneyStripeIntentRequest>) => Promise<Record<string, unknown>>;
  verify: (origin: string, input: z.infer<typeof JourneyStripeIntentRequest>) => Promise<Record<string, unknown>>;
  confirm: (origin: string, input: z.infer<typeof JourneyStripeIntentRequest>) => Promise<Record<string, unknown>>;
  webhook: (payload: string, signature: string | null) => Promise<Record<string, unknown>>;
};

type AttemptRow = {
  id: string;
  tenant_id: string;
  booking_id: string;
  quote_id: string;
  hold_id: string;
  account_id: string;
  amount: string | number;
  currency: string;
  intent_id: string | null;
  state: string;
};

export function journeyStripeHttpPreflight(env: Record<string, string | undefined>) {
  return journeyStripeSandboxPreflight({
    environment: env.BOOKING_LUMIN_ENV,
    tenantId: env.BOOKING_LUMIN_STRIPE_TENANT_ID,
    accountId: env.STRIPE_CONNECTED_ACCOUNT,
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    loadVerifiedQuote: async () => null,
  });
}

export function createJourneyStripeHttp(pool: Pool, env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): JourneyStripeHttp {
  const tenantId = env.BOOKING_LUMIN_STRIPE_TENANT_ID ?? '';
  const accountId = env.STRIPE_CONNECTED_ACCOUNT ?? '';
  const secretKey = env.STRIPE_SECRET_KEY ?? '';
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET ?? '';
  const options: JourneyStripeSandboxOptions = {
    environment: env.BOOKING_LUMIN_ENV ?? '',
    tenantId,
    accountId,
    secretKey,
    webhookSecret,
    fetchImpl,
    loadVerifiedQuote: (quoteId) => loadVerifiedQuote(pool, tenantId, accountId, quoteId),
  };
  if (!journeyStripeSandboxPreflight(options).configured) throw new Error('STRIPE_SANDBOX_CONFIGURATION');
  const sandbox = createJourneyStripeSandbox(options);

  async function ownedQuote(origin: string, input: z.infer<typeof JourneyStripeIntentRequest>) {
    const parsed = JourneyStripeIntentRequest.parse(input);
    const session = await withServiceRole(pool, (db) => db.query<{record: unknown; quote_id: string | null}>(
      `select record, quote_id from public.website_booking_sessions
        where session_hash = $1 and site_id = $2 and quote_id = $3 and expires_at > clock_timestamp()`,
      [hash(parsed.siteId + ':' + parsed.sessionKey), parsed.siteId, parsed.quoteId],
    ));
    const row = session.rows[0];
    const state = publicRecord(row?.record);
    if (!row || !state.success || state.data.website.profile.origin !== origin || state.data.quote?.id !== parsed.quoteId
      || state.data.website.contract.tenantId !== tenantId) {
      throw new FlowError('FORBIDDEN');
    }
    if (state.data.phase !== 'REVIEW' || !state.data.hold || Date.parse(state.data.hold.expiresAt) <= Date.now()) {
      throw new FlowError('CONFLICT');
    }
    return parsed;
  }

  async function verifyOwned(origin: string, input: z.infer<typeof JourneyStripeIntentRequest>) {
      const parsed = await ownedQuote(origin, input);
      const attempt = await readAttempt(pool, parsed.quoteId);
      if (!attempt?.intent_id) throw new FlowError('NOT_AVAILABLE');
      const observed = await sandbox.verifyIntent(parsed.quoteId);
      if (observed.intentId !== attempt.intent_id || observed.livemode !== false || observed.amount.amount !== Number(attempt.amount)) {
        throw new FlowError('CONFLICT');
      }
      const state = observed.status === 'stripe_test_payment_verified' ? 'verified'
        : observed.status === 'reconciliation_required' ? 'reconciliation_required'
        : observed.status === 'processing' ? 'processing'
        : observed.status === 'failed' ? 'failed' : 'requires_payment';
      await withServiceRole(pool, (db) => db.query(
        `update public.journey_stripe_attempts set state = $2, updated_at = clock_timestamp()
          where quote_id = $1 and state not in ('verified')`,
        [parsed.quoteId, state],
      ));
      return {...observed, state, mock: false};
  }

  return {
    async createIntent(origin, input) {
      const parsed = await ownedQuote(origin, input);
      const quote = await loadVerifiedQuote(pool, tenantId, accountId, parsed.quoteId);
      if (!quote) throw new FlowError('NOT_AVAILABLE');
      const existing = await readAttempt(pool, parsed.quoteId);
      if (existing?.intent_id) {
        const resumed = await sandbox.resumeIntent(parsed.quoteId);
        if (resumed.intentId !== existing.intent_id || resumed.livemode !== false) throw new FlowError('CONFLICT');
        return {quoteId: parsed.quoteId, intentId: existing.intent_id, state: existing.state, clientToken: resumed.clientToken, replayed: true, livemode: false};
      }
      await withServiceRole(pool, (db) => db.query(
        `insert into public.journey_stripe_attempts
          (id, tenant_id, booking_id, quote_id, hold_id, account_id, amount, currency, intent_id, state, livemode)
         values ($1,$2,$3,$4,$5,$6,$7,'USD',null,'created',false)
         on conflict (quote_id) do nothing`,
        [randomUUID(), quote.tenantId, quote.bookingId, parsed.quoteId, quote.hold.id, accountId, quote.quote.due],
      ));
      const created = await sandbox.createIntent(parsed.quoteId);
      const updated = await withServiceRole(pool, (db) => db.query(
        `update public.journey_stripe_attempts
            set intent_id = $2, state = 'requires_payment', updated_at = clock_timestamp()
          where quote_id = $1 and intent_id is null
          returning intent_id, state`,
        [parsed.quoteId, created.intentId],
      ));
      if (updated.rowCount !== 1) {
        const stored = await readAttempt(pool, parsed.quoteId);
        if (stored?.intent_id !== created.intentId) throw new FlowError('CONFLICT');
        return {quoteId: parsed.quoteId, intentId: created.intentId, clientToken: created.clientToken, state: stored.state, replayed: true, livemode: false};
      }
      return {quoteId: parsed.quoteId, intentId: created.intentId, clientToken: created.clientToken, state: 'requires_payment', replayed: false, livemode: false};
    },
    verify: verifyOwned,
    async confirm(origin, input) {
      const verified = await verifyOwned(origin, input);
      if (verified.status !== 'stripe_test_payment_verified') throw new FlowError('CONFLICT');
      try {
        const receipt = await withServiceRole(pool, async (db) =>
          (await db.query('select public.confirm_journey_stripe_attempt($1::uuid) as result', [input.quoteId])).rows[0]?.result);
        if (!receipt || receipt.simulated !== false || receipt.provider !== 'stripe_connect' || receipt.livemode !== false) {
          throw new FlowError('INTERNAL_ERROR');
        }
        return receipt;
      } catch (error) {
        if (error instanceof FlowError) throw error;
        throw new FlowError('CONFLICT');
      }
    },
    async webhook(payload, signature) {
      const provider = createStripePaymentProvider({
        secretKey,
        webhookSecret,
        fetchImpl,
        directChargeSource: {accountId, livemode: false},
      });
      let event;
      try {
        event = await provider.parseWebhook(payload, signature);
      } catch {
        throw new FlowError('UNAUTHENTICATED');
      }
      if (!event.intentId) return {accepted: true, matched: false};
      const attempt = (await withServiceRole(pool, (db) => db.query<AttemptRow>(
        'select * from public.journey_stripe_attempts where intent_id = $1 and account_id = $2 and livemode = false',
        [event.intentId, accountId],
      ))).rows[0];
      if (!attempt) return {accepted: true, matched: false};
      if (event.kind === 'payment_succeeded') {
        if (attempt.state === 'verified') return {accepted: true, matched: true, state: 'verified', mock: false};
        const observed = await sandbox.verifyIntent(attempt.quote_id);
        if (observed.status !== 'stripe_test_payment_verified' || observed.amount.amount !== Number(attempt.amount)) {
          await withServiceRole(pool, (db) => db.query(`update public.journey_stripe_attempts set state = 'reconciliation_required', updated_at = clock_timestamp() where quote_id = $1 and state <> 'verified'`, [attempt.quote_id]));
          return {accepted: true, matched: true, state: 'reconciliation_required'};
        }
        await withServiceRole(pool, (db) => db.query(`update public.journey_stripe_attempts set state = 'verified', updated_at = clock_timestamp() where quote_id = $1 and state <> 'verified'`, [attempt.quote_id]));
        return {accepted: true, matched: true, state: 'verified', mock: false};
      }
      if (event.kind === 'payment_failed') {
        await withServiceRole(pool, (db) => db.query(`update public.journey_stripe_attempts set state = 'failed', updated_at = clock_timestamp() where quote_id = $1 and state <> 'verified'`, [attempt.quote_id]));
        return {accepted: true, matched: true, state: 'failed'};
      }
      return {accepted: true, matched: true, state: attempt.state};
    },
  };
}

async function readAttempt(pool: Pool, quoteId: string) {
  return (await withServiceRole(pool, (db) => db.query<AttemptRow>('select * from public.journey_stripe_attempts where quote_id = $1', [quoteId]))).rows[0];
}

export async function loadVerifiedQuote(pool: Pool, tenantId: string, accountId: string, quoteId: string): Promise<JourneyStripeQuote | null> {
  if (!Id.safeParse(quoteId).success) return null;
  const row = (await withServiceRole(pool, (db) => db.query<{record: unknown; booking_id: string | null; tenant_id: string}>(
    `select record, booking_id, tenant_id from public.website_booking_sessions
      where quote_id = $1 and tenant_id = $2 and expires_at > clock_timestamp()`,
    [quoteId, tenantId],
  ))).rows[0];
  if (!row?.booking_id) return null;
  const state = publicRecord(row.record);
  if (!state.success || state.data.phase !== 'REVIEW' || !state.data.quote || !state.data.hold
    || state.data.website.contract.tenantId !== tenantId) return null;
  const quote = BookingQuote.safeParse(state.data.quote);
  if (!quote.success || quote.data.id !== quoteId) return null;
  const holdId = state.data.hold.id;
  const bookingId = row.booking_id;
  const hold = (await withServiceRole(pool, (db) => db.query<{id: string; status: string; expires_at: Date}>(
    `select id, status, expires_at from public.capacity_holds where id = $1 and booking_id = $2 and tenant_id = $3
     union all
     select id, status, expires_at from public.resource_reservations where id = $1 and booking_id = $2 and tenant_id = $3`,
    [holdId, bookingId, tenantId],
  ))).rows[0];
  if (!hold || !['active', 'held'].includes(hold.status) || new Date(hold.expires_at).getTime() <= Date.now()) return null;
  const attempt = await readAttempt(pool, quoteId);
  return {
    tenantId,
    accountId,
    bookingId: row.booking_id,
    hold: {id: hold.id, expiresAt: new Date(hold.expires_at).toISOString()},
    quote: quote.data,
    intentId: attempt?.intent_id ?? null,
  };
}
