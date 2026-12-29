import {createHash, randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {createStripePaymentProvider} from '@lumin/adapters';
import {BookingQuote} from '@lumin/workflow';
import {FlowError} from './repository';
import {committedPayment,JourneyPaymentRequest,withMerchant,type JourneyScope} from './journey-merchant';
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

export const JourneyStripeIntentRequest = JourneyPaymentRequest;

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

export function createJourneyStripeHttp(pool: Pool, env: Record<string, string | undefined>, scope:JourneyScope, fetchImpl: typeof fetch = fetch): JourneyStripeHttp {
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
      await withMerchant(pool,scope,origin,parsed,tenantId,'stripe_connect',accountId,async()=>{});
      const attempt = await readAttempt(pool, parsed.quoteId);
      if (!attempt?.intent_id) throw new FlowError('NOT_AVAILABLE');
      if(['reconciliation_required','canceled'].includes(attempt.state))throw new FlowError('CONFLICT');
      const observed = await sandbox.verifyIntent(parsed.quoteId);
      if (observed.intentId !== attempt.intent_id || observed.livemode !== false || observed.amount.amount !== Number(attempt.amount)) {
        throw new FlowError('CONFLICT');
      }
      const state = observed.status === 'stripe_test_payment_verified' ? 'verified'
        : observed.status === 'reconciliation_required' ? 'reconciliation_required'
        : observed.status === 'processing' ? 'processing'
        : observed.status === 'canceled' ? 'canceled'
        : observed.status === 'failed' ? 'failed' : 'requires_payment';
      const changed=await withServiceRole(pool, (db) => db.query(
        `update public.journey_stripe_attempts set state = $2, updated_at = clock_timestamp()
          where quote_id = $1 and state=$3 and state not in ('verified','reconciliation_required')`,
        [parsed.quoteId, state, attempt.state],
      ));
      if(changed.rowCount!==1){
        const current=await readAttempt(pool,parsed.quoteId);
        if(current?.state!==state||current.intent_id!==observed.intentId)throw new FlowError('CONFLICT');
      }
      return {...observed, state, mock: false};
  }

  return {
    async createIntent(origin, input) {
      const parsed = await ownedQuote(origin, input);
      const reserve=()=>withMerchant(pool,scope,origin,parsed,tenantId,'stripe_connect',accountId,async(db,quote)=>{
        if(quote.quote.currency!=='USD'||quote.quote.due<50||quote.quote.due>99999999)throw new FlowError('UNSUPPORTED_CONFIG');
        await db.query(
          `insert into public.journey_stripe_attempts
            (id, tenant_id, booking_id, quote_id, hold_id, account_id, amount, currency, intent_id, state, livemode)
           values ($1,$2,$3,$4,$5,$6,$7,'USD',null,'created',false)
           on conflict (quote_id) do nothing`,
          [randomUUID(), tenantId, quote.bookingId, parsed.quoteId, quote.hold.id, accountId, quote.quote.due]);
      });
      await reserve();
      const existing = await readAttempt(pool, parsed.quoteId);
      if(!existing||existing.tenant_id!==tenantId||existing.account_id!==accountId)
        throw new FlowError('CONFLICT');
      if (existing?.intent_id) {
        if(['verified','reconciliation_required','canceled'].includes(existing.state))throw new FlowError('CONFLICT');
        const resumed = await sandbox.resumeIntent(parsed.quoteId);
        if (resumed.intentId !== existing.intent_id || resumed.livemode !== false) throw new FlowError('CONFLICT');
        await withMerchant(pool,scope,origin,parsed,tenantId,'stripe_connect',accountId,async()=>{});
        const current=await readAttempt(pool,parsed.quoteId);
        if(current?.state!==existing.state||current.intent_id!==existing.intent_id)throw new FlowError('CONFLICT');
        return {quoteId: parsed.quoteId, intentId: existing.intent_id, state: resumed.state, clientToken: resumed.clientToken, replayed: true, livemode: false};
      }
      const created = await sandbox.createIntent(parsed.quoteId);
      const updated = await withServiceRole(pool, (db) => db.query(
        `update public.journey_stripe_attempts
            set intent_id = $2, state = 'requires_payment', updated_at = clock_timestamp()
          where quote_id = $1 and intent_id is null
          returning intent_id, state`,
        [parsed.quoteId, created.intentId],
      ));
      await withMerchant(pool,scope,origin,parsed,tenantId,'stripe_connect',accountId,async()=>{});
      if (updated.rowCount !== 1) {
        const stored = await readAttempt(pool, parsed.quoteId);
        if (stored?.intent_id !== created.intentId||stored.state!=='requires_payment') throw new FlowError('CONFLICT');
        return {quoteId: parsed.quoteId, intentId: created.intentId, clientToken: created.clientToken, state: stored.state, replayed: true, livemode: false};
      }
      return {quoteId: parsed.quoteId, intentId: created.intentId, clientToken: created.clientToken, state: 'requires_payment', replayed: false, livemode: false};
    },
    verify: verifyOwned,
    async confirm(origin, input) {
      const replay=()=>committedPayment(pool,scope,origin,input,tenantId,'stripe_connect',accountId);
      const prior=await replay();
      if(prior)return prior;
      try {
        const verified = await verifyOwned(origin, input);
        if (verified.status !== 'stripe_test_payment_verified') throw new FlowError('CONFLICT');
        const receipt = await withMerchant(pool,scope,origin,input,tenantId,'stripe_connect',accountId, async (db) =>
          (await db.query('select public.confirm_journey_stripe_attempt($1::uuid) as result', [input.quoteId])).rows[0]?.result);
        if (!receipt || receipt.simulated !== false || receipt.provider !== 'stripe_connect' || receipt.livemode !== false) {
          throw new FlowError('INTERNAL_ERROR');
        }
        const fresh=await replay();
        if(!fresh||receipt.bookingId!==fresh.bookingId||receipt.paymentId!==fresh.paymentId)
          throw new FlowError('INTERNAL_ERROR');
        return fresh;
      } catch (error) {
        const current=await replay();
        if(current)return current;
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
        'select * from public.journey_stripe_attempts where intent_id = $1 and account_id = $2 and tenant_id = $3 and livemode = false',
        [event.intentId, accountId, tenantId],
      ))).rows[0];
      if (!attempt) return {accepted: true, matched: false};
      if(attempt.state==='canceled'){
        // Never acknowledge a contradictory success as settled after releasing inventory.
        if(event.kind==='payment_succeeded')throw new FlowError('CONFLICT');
        return {accepted:true,matched:true,state:'canceled'};
      }
      // A receipt, cancellation or a newer observation can win during verification.
      // Acknowledging a stale event must report the durable outcome of this attempt.
      const record = async (state: 'verified'|'failed'|'reconciliation_required') => {
        const changed = await withServiceRole(pool, db => db.query(
          `update public.journey_stripe_attempts set state = $2, updated_at = clock_timestamp()
           where quote_id = $1 and intent_id = $3 and account_id = $4 and tenant_id = $5 and not livemode
             and state not in ('verified','reconciliation_required','canceled')
             and ($2 <> 'failed' or state = $6)`,
          [attempt.quote_id,state,attempt.intent_id,accountId,tenantId,attempt.state]));
        if (changed.rowCount === 1) return state;
        const current = await readAttempt(pool,attempt.quote_id);
        if (!current || current.intent_id !== attempt.intent_id || current.account_id !== accountId ||
            current.tenant_id !== tenantId) throw new FlowError('CONFLICT');
        return current.state;
      };
      if (event.kind === 'payment_succeeded') {
        if (attempt.state === 'verified'||attempt.state==='reconciliation_required')
          return {accepted:true,matched:true,state:attempt.state,mock:false};
        // A signed event can arrive after the reservation hold expires.
        // Read the same intent, but never grant a new payment or booking.
        const observer=createJourneyStripeSandbox({...options,
          loadVerifiedQuote:id=>loadVerifiedQuote(pool,tenantId,accountId,id,true)});
        const observed = await observer.verifyIntent(attempt.quote_id);
        if(observed.intentId!==attempt.intent_id)throw new FlowError('CONFLICT');
        const verified = observed.status === 'stripe_test_payment_verified' && observed.amount.amount === Number(attempt.amount);
        const state = await record(verified ? 'verified' : 'reconciliation_required');
        if(state==='canceled')throw new FlowError('CONFLICT');
        return {accepted: true, matched: true, state, ...(state === 'verified' ? {mock:false} : {})};
      }
      if (event.kind === 'payment_failed') {
        // An older decline is not authoritative for an in-flight retry of the same intent.
        if(['processing','verified','reconciliation_required'].includes(attempt.state))return {accepted:true,matched:true,state:attempt.state};
        return {accepted: true, matched: true, state: await record('failed')};
      }
      return {accepted: true, matched: true, state: attempt.state};
    },
  };
}

async function readAttempt(pool: Pool, quoteId: string) {
  return (await withServiceRole(pool, (db) => db.query<AttemptRow>('select * from public.journey_stripe_attempts where quote_id = $1', [quoteId]))).rows[0];
}

export async function loadVerifiedQuote(pool: Pool, tenantId: string, accountId: string, quoteId: string, observeOnly=false): Promise<JourneyStripeQuote | null> {
  if (!Id.safeParse(quoteId).success) return null;
  const row = (await withServiceRole(pool, (db) => db.query<{record: unknown; booking_id: string | null; tenant_id: string}>(
    `select record, booking_id, tenant_id from public.website_booking_sessions
      where quote_id = $1 and tenant_id = $2 ${observeOnly?'':'and expires_at > clock_timestamp()'}`,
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
  if (!hold) return null;
  const active=['active','held'].includes(hold.status)&&new Date(hold.expires_at).getTime()>Date.now();
  if(!active&&!observeOnly)return null;
  const attempt = await readAttempt(pool, quoteId);
  if(!attempt||attempt.tenant_id!==tenantId||attempt.account_id!==accountId||attempt.booking_id!==bookingId||
     attempt.hold_id!==holdId||attempt.currency!==quote.data.currency||Number(attempt.amount)!==quote.data.due)return null;
  return {
    tenantId,
    accountId,
    bookingId: row.booking_id,
    hold: {id: hold.id, expiresAt: active?new Date(hold.expires_at).toISOString():new Date(0).toISOString()},
    quote: quote.data,
    intentId: attempt?.intent_id ?? null,
  };
}
