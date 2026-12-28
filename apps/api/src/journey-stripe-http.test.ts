import {describe, expect, it, vi} from 'vitest';
import type {Pool} from 'pg';
import {signStripeTestWebhook} from '@lumin/adapters';
import {createJourneyStripeHttp, journeyStripeHttpPreflight} from './journey-stripe-http';

const id = (n: number) => '43210000-0000-4000-8000-' + String(n).padStart(12, '0');
const tenantId = id(1), bookingId = id(2), quoteId = id(3), holdId = id(4), siteId = id(5);
const accountId = 'acct_Example1234';
const intentId = 'pi_Intent12345';
const clientToken = intentId + '_secret_ExampleToken';
const secretKey = ['sk', 'test', 'x'.repeat(24)].join('_');
const webhookSecret = ['whsec', 'y'.repeat(24)].join('_');
const origin = 'https://checkout.example.test';
const sessionKey = '43210000-0000-4000-8000-000000000099';
const scope={checkoutOrigin:origin,siteIds:[siteId]};
const binding={tenant_id:tenantId,account_id:accountId,booking_id:bookingId,hold_id:holdId,currency:'USD'};
// HTTP unit doubles only. scripts/test-journey-processors.mts exercises these
// same guards against a published installation, merchant and real PG locks.
vi.mock('./journey-merchant',async importOriginal=>({
  ...await importOriginal<typeof import('./journey-merchant')>(),
  withMerchant:async(db:Pool,_scope:unknown,_origin:string,_input:unknown,_tenant:string,_name:string,_merchant:string,run:Function)=>
    run(db,{tenantId,bookingId,hold:quoteRecord().hold,quote:quoteRecord().quote}),
  committedPayment:async(db:Pool)=>{
    const query=vi.mocked(db.query);
    if(!query.mock.calls.some(([sql])=>String(sql).includes('confirm_journey_stripe_attempt')))return null;
    return {bookingId,paymentId:id(8),state:'confirmed',provider:'stripe_connect',simulated:false,livemode:false};
  },
}));
const future = () => new Date(Date.now() + 10 * 60_000).toISOString();

function quoteRecord() {
  return {
    website: {
      siteId, versionId: id(6),
      profile: {origin},
      contract: {currency: 'USD', tenantId},
    },
    phase: 'REVIEW',
    options: [],
    answers: {},
    customer: {},
    quote: {
      id: quoteId,
      option: {start: '2031-01-01T10:00:00.000Z', end: '2031-01-01T11:00:00.000Z', resourceId: null, resourceName: 'Example', remaining: 1},
      total: 1050, tax: 50, deposit: 250, due: 1300, currency: 'USD',
      lines: [{label: 'Test rate', amount: 1000}], expiresAt: future(), location: 'Example',
    },
    hold: {id: holdId, expiresAt: future()},
    minimumAge: null, paymentId: null, reference: null, now: new Date().toISOString(),
  };
}

function env() {
  return {
    BOOKING_LUMIN_ENV: 'staging',
    BOOKING_LUMIN_STRIPE_TENANT_ID: tenantId,
    STRIPE_CONNECTED_ACCOUNT: accountId,
    STRIPE_SECRET_KEY: secretKey,
    STRIPE_WEBHOOK_SECRET: webhookSecret,
  };
}

describe('journey Stripe HTTP', () => {
  it('refuses to configure without test credentials and does not call Stripe', () => {
    expect(journeyStripeHttpPreflight({}).configured).toBe(false);
    expect(journeyStripeHttpPreflight({...env(), STRIPE_SECRET_KEY: ['sk', 'live', 'x'.repeat(24)].join('_')}).missing).toContain('TEST_SECRET_KEY');
  });

  it('rejects a website origin that does not own the quote', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('session_hash')) return {rows: [{record: quoteRecord(), quote_id: quoteId}]};
      return {rows: [], rowCount: 0};
    });
    const fetchImpl = vi.fn();
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    await expect(api.createIntent('https://foreign.example.test', {siteId, sessionKey, quoteId})).rejects.toMatchObject({code: 'FORBIDDEN'});
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('creates an intent only from the server quote and records the attempt', async () => {
    const attempts: Array<Record<string, unknown>> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('from public.website_booking_sessions') && sql.includes('session_hash')) {
        return {rows: [{record: quoteRecord(), quote_id: quoteId}]};
      }
      if (sql.includes('from public.website_booking_sessions')) {
        return {rows: [{record: quoteRecord(), booking_id: bookingId, tenant_id: tenantId}]};
      }
      if (sql.includes('from public.capacity_holds')) {
        return {rows: [{id: holdId, status: 'active', expires_at: new Date(Date.now() + 600_000)}]};
      }
      if (sql.startsWith('select * from public.journey_stripe_attempts')) return {rows: attempts};
      if (sql.includes('insert into public.journey_stripe_attempts')) {
        if(!attempts.length)attempts.push({...binding,quote_id: quoteId, intent_id: null, state: 'created', amount: 1300});
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('update public.journey_stripe_attempts')) {
        attempts[0] = {...attempts[0], intent_id: params?.[1], state: 'requires_payment'};
        return {rows: [{intent_id: params?.[1], state: 'requires_payment'}], rowCount: 1};
      }
      return {rows: [], rowCount: 0};
    });
    const fetchImpl = vi.fn(async () => Response.json({
      object: 'payment_intent', id: intentId, client_secret: clientToken, livemode: false,
      metadata: {tenantId, bookingId, quoteId, holdId}, status: 'requires_payment_method',
      amount: 1300, currency: 'usd', amount_received: 0,
    }));
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    const created = await api.createIntent(origin, {siteId, sessionKey, quoteId});
    expect(created).toMatchObject({intentId, clientToken, state: 'requires_payment', livemode: false, replayed: false});
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(JSON.stringify(created)).not.toContain(secretKey);
  });

  it('rejects an unsigned webhook and accepts a signed test observation without confirming a mock payment', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('where intent_id')) {
        return {rows: [{quote_id: quoteId, intent_id: intentId, amount: 1300, state: 'requires_payment', account_id: accountId}]};
      }
      if (sql.includes('from public.website_booking_sessions')) {
        return {rows: [{record: quoteRecord(), booking_id: bookingId, tenant_id: tenantId}]};
      }
      if (sql.includes('from public.capacity_holds')) {
        return {rows: [{id: holdId, status: 'active', expires_at: new Date(Date.now() + 600_000)}]};
      }
      if (sql.startsWith('select * from public.journey_stripe_attempts')) {
        return {rows: [{...binding,intent_id: intentId, quote_id: quoteId, amount: 1300, state: 'requires_payment'}]};
      }
      return {rows: [], rowCount: 1};
    });
    const fetchImpl = vi.fn(async () => Response.json({
      object: 'payment_intent', id: intentId, client_secret: clientToken, livemode: false,
      metadata: {tenantId, bookingId, quoteId, holdId}, status: 'succeeded',
      amount: 1300, currency: 'usd', amount_received: 1300,
    }));
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    await expect(api.webhook('{"id":"evt"}', null)).rejects.toMatchObject({code: 'UNAUTHENTICATED'});
    const payload = JSON.stringify({
      id: 'evt_test', type: 'payment_intent.succeeded', account: accountId, livemode: false,
      data: {object: {id: intentId, object: 'payment_intent'}},
    });
    const signature = signStripeTestWebhook(payload, webhookSecret, Math.floor(Date.now() / 1000));
    const observed = await api.webhook(payload, signature);
    expect(observed).toMatchObject({accepted: true, matched: true, state: 'verified', mock: false});
    expect(query.mock.calls.some(([sql]) => String(sql).includes('website_test_attempts') || String(sql).includes('staging_mock'))).toBe(false);
  });

  it('confirms only a verified Stripe observation and never a mock receipt', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('from public.website_booking_sessions') && sql.includes('session_hash')) {
        return {rows: [{record: quoteRecord(), quote_id: quoteId}]};
      }
      if (sql.includes('from public.website_booking_sessions')) {
        return {rows: [{record: quoteRecord(), booking_id: bookingId, tenant_id: tenantId}]};
      }
      if (sql.includes('from public.capacity_holds')) {
        return {rows: [{id: holdId, status: 'active', expires_at: new Date(Date.now() + 600_000)}]};
      }
      if (sql.startsWith('select * from public.journey_stripe_attempts')) {
        return {rows: [{...binding,intent_id: intentId, quote_id: quoteId, amount: 1300, state: 'verified'}]};
      }
      if (sql.includes('confirm_journey_stripe_attempt')) {
        return {rows: [{result: {bookingId, paymentId: id(8), state: 'confirmed', provider: 'stripe_connect', simulated: false, livemode: false}}]};
      }
      return {rows: [], rowCount: 1};
    });
    const fetchImpl = vi.fn(async () => Response.json({
      object: 'payment_intent', id: intentId, client_secret: clientToken, livemode: false,
      metadata: {tenantId, bookingId, quoteId, holdId}, status: 'succeeded',
      amount: 1300, currency: 'usd', amount_received: 1300,
    }));
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    const receipt = await api.confirm(origin, {siteId, sessionKey, quoteId});
    expect(receipt).toMatchObject({provider: 'stripe_connect', simulated: false, livemode: false, state: 'confirmed'});
    expect(query.mock.calls.some(([sql]) => String(sql).includes('confirm_journey_stripe_attempt'))).toBe(true);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('website_test_attempts') || String(sql).includes('staging_mock'))).toBe(false);
  });

  it('returns the client token again when the same intent is replayed', async () => {
    const attempts: Array<Record<string, unknown>> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('from public.website_booking_sessions') && sql.includes('session_hash')) {
        return {rows: [{record: quoteRecord(), quote_id: quoteId}]};
      }
      if (sql.includes('from public.website_booking_sessions')) {
        return {rows: [{record: quoteRecord(), booking_id: bookingId, tenant_id: tenantId}]};
      }
      if (sql.includes('from public.capacity_holds')) {
        return {rows: [{id: holdId, status: 'active', expires_at: new Date(Date.now() + 600_000)}]};
      }
      if (sql.startsWith('select * from public.journey_stripe_attempts')) return {rows: attempts};
      if (sql.includes('insert into public.journey_stripe_attempts')) {
        if(!attempts.length)attempts.push({...binding,quote_id: quoteId, intent_id: null, state: 'created', amount: 1300});
        return {rows: [], rowCount: 1};
      }
      if (sql.includes('update public.journey_stripe_attempts')) {
        attempts[0] = {...attempts[0], intent_id: params?.[1], state: 'requires_payment'};
        return {rows: [{intent_id: params?.[1], state: 'requires_payment'}], rowCount: 1};
      }
      return {rows: [], rowCount: 0};
    });
    const fetchImpl = vi.fn(async () => Response.json({
      object: 'payment_intent', id: intentId, client_secret: clientToken, livemode: false,
      metadata: {tenantId, bookingId, quoteId, holdId}, status: 'requires_payment_method',
      amount: 1300, currency: 'usd', amount_received: 0,
    }));
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    await api.createIntent(origin, {siteId, sessionKey, quoteId});
    const replayed = await api.createIntent(origin, {siteId, sessionKey, quoteId});
    expect(replayed).toMatchObject({intentId, clientToken, replayed: true, livemode: false});
  });

  it.each(['verified','canceled','reconciliation_required'])('reports %s when a delayed failure loses to reconciliation', async state => {
    const attempt={...binding,intent_id:intentId,quote_id:quoteId,amount:1300};
    const query=vi.fn(async (sql:string)=>{
      if (sql.includes('where intent_id')) return {rows:[{...attempt,state:'requires_payment'}]};
      if (sql.includes('update public.journey_stripe_attempts')) return {rowCount:0,rows:[]};
      if (sql.includes('from public.journey_stripe_attempts')) return {rows:[{...attempt,state}]};
      throw Error('Unexpected operation');
    });
    const fetchImpl=vi.fn();
    const api=createJourneyStripeHttp({query} as unknown as Pool,env(),scope,fetchImpl);
    const payload=JSON.stringify({id:'evt_late',type:'payment_intent.payment_failed',account:accountId,livemode:false,
      data:{object:{id:intentId,object:'payment_intent'}}});
    const signature=signStripeTestWebhook(payload,webhookSecret,Math.floor(Date.now()/1000));
    await expect(api.webhook(payload,signature)).resolves.toMatchObject({accepted:true,matched:true,state});
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not demote processing on a stale failure or acknowledge success after cancellation during verification', async () => {
    let state='processing';
    const query=vi.fn(async (sql:string)=>{
      if(sql.includes('from public.journey_stripe_attempts'))return {rows:[{...binding,intent_id:intentId,quote_id:quoteId,amount:1300,state}]};
      if(sql.includes('from public.website_booking_sessions'))return {rows:[{record:quoteRecord(),booking_id:bookingId,tenant_id:tenantId}]};
      if(sql.includes('from public.capacity_holds'))return {rows:[{id:holdId,status:'active',expires_at:new Date(future())}]};
      if(sql.includes('update public.journey_stripe_attempts')&&state==='canceled')return {rowCount:0,rows:[]};
      throw Error('Unexpected operation');
    });
    const fetchImpl=vi.fn(async ()=>{
      state='canceled';
      return Response.json({object:'payment_intent',id:intentId,livemode:false,metadata:{tenantId,bookingId,quoteId,holdId},
        status:'succeeded',amount:1300,amount_received:1300,currency:'usd'});
    });
    const api=createJourneyStripeHttp({query} as unknown as Pool,env(),scope,fetchImpl);
    const notify=(type:string)=>{
      const payload=JSON.stringify({id:'evt_status',type,account:accountId,livemode:false,data:{object:{id:intentId,object:'payment_intent'}}});
      return api.webhook(payload,signStripeTestWebhook(payload,webhookSecret,Math.floor(Date.now()/1000)));
    };
    await expect(notify('payment_intent.payment_failed')).resolves.toMatchObject({state:'processing'});
    await expect(notify('payment_intent.succeeded')).rejects.toMatchObject({code:'CONFLICT'});
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.some(([sql])=>sql.includes('update public.journey_stripe_attempts'))).toBe(true);
  });

  it('does not demote a verified attempt when a succeeded webhook is retried', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('where intent_id')) {
        return {rows: [{quote_id: quoteId, intent_id: intentId, amount: 1300, state: 'verified', account_id: accountId}]};
      }
      return {rows: [], rowCount: 1};
    });
    const fetchImpl = vi.fn(async () => Response.json({
      object: 'payment_intent', id: intentId, client_secret: clientToken, livemode: false,
      metadata: {tenantId, bookingId, quoteId, holdId}, status: 'processing',
      amount: 1300, currency: 'usd', amount_received: 0,
    }));
    const api = createJourneyStripeHttp({query} as unknown as Pool, env(), scope, fetchImpl as unknown as typeof fetch);
    const payload = JSON.stringify({
      id: 'evt_retry', type: 'payment_intent.succeeded', account: accountId, livemode: false,
      data: {object: {id: intentId, object: 'payment_intent'}},
    });
    const signature = signStripeTestWebhook(payload, webhookSecret, Math.floor(Date.now() / 1000));
    await expect(api.webhook(payload, signature)).resolves.toMatchObject({accepted: true, matched: true, state: 'verified', mock: false});
    expect(query.mock.calls.some(([sql]) => String(sql).includes('reconciliation_required'))).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
