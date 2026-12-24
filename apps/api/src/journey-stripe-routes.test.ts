import {afterEach, describe, expect, it} from 'vitest';
import {createFlowHttpServer} from './http';
import type {JourneyStripeHttp} from './journey-stripe-http';

const origin = 'https://checkout.example.test';
const siteId = '43210000-0000-4000-8000-000000000005';
const sessionKey = '43210000-0000-4000-8000-000000000099';
const quoteId = '43210000-0000-4000-8000-000000000003';

describe('journey Stripe HTTP routes', () => {
  const servers: Array<ReturnType<typeof createFlowHttpServer>> = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  });

  async function start(api?: JourneyStripeHttp) {
    const server = createFlowHttpServer({
      repository: {call: async () => { throw new Error('unexpected'); }},
      ownerOrigins: ['https://portal.example.test'],
      customerOrigins: [],
      journeyStripe: api,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as {port: number}).port}`;
  }

  it('creates an intent from the website origin and rejects a missing route or foreign origin', async () => {
    const api: JourneyStripeHttp = {
      createIntent: async () => ({quoteId, intentId: 'pi_Intent12345', clientToken: 'pi_Intent12345_secret_ExampleToken', state: 'requires_payment', replayed: false, livemode: false}),
      verify: async () => ({status: 'requires_payment', mock: false}),
      confirm: async () => ({provider: 'stripe_connect', simulated: false, livemode: false}),
      webhook: async () => ({accepted: true}),
    };
    const base = await start(api);
    const created = await fetch(base + '/api/journey-stripe/intent', {
      method: 'POST',
      headers: {origin, 'content-type': 'application/json'},
      body: JSON.stringify({siteId, sessionKey, quoteId}),
    });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ok: true, data: {livemode: false, replayed: false}});
    expect((await fetch(base + '/api/journey-stripe/intent', {
      method: 'POST',
      headers: {origin: 'http://checkout.example.test', 'content-type': 'application/json'},
      body: JSON.stringify({siteId, sessionKey, quoteId}),
    })).status).toBe(403);
    const closed = await start();
    expect((await fetch(closed + '/api/journey-stripe/intent', {
      method: 'POST',
      headers: {origin, 'content-type': 'application/json'},
      body: JSON.stringify({siteId, sessionKey, quoteId}),
    })).status).toBe(403);
  });

  it('accepts a webhook without a browser origin and rejects an unsigned body', async () => {
    const api: JourneyStripeHttp = {
      createIntent: async () => ({}),
      verify: async () => ({}),
      confirm: async () => ({}),
      webhook: async (_payload, signature) => {
        if (!signature) throw Object.assign(new Error('UNAUTHENTICATED'), {code: 'UNAUTHENTICATED'});
        return {accepted: true, matched: false};
      },
    };
    // FlowError is required for status mapping.
    const {FlowError} = await import('./repository');
    api.webhook = async (_payload, signature) => {
      if (!signature) throw new FlowError('UNAUTHENTICATED');
      return {accepted: true, matched: false};
    };
    const base = await start(api);
    expect((await fetch(base + '/api/stripe-webhook', {method: 'POST', body: '{}'})).status).toBe(401);
    const accepted = await fetch(base + '/api/stripe-webhook', {
      method: 'POST',
      headers: {'stripe-signature': 't=1,v1=abc'},
      body: '{}',
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ok: true, data: {accepted: true, matched: false}});
  });
});
