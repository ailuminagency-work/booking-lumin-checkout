import {createHash} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  createPaidJourneyCustomerFieldPaymentRecoveryCredential,
  createPaidJourneyCustomerFieldPaymentRecoveryTransport,
} from './paid-journey-customer-field-payment-recovery';

const apiOrigin = 'https://api.example.test';
const origin = 'https://checkout.example.test';
const installationId = '11111111-1111-4111-8111-111111111111';
const otherInstallation = '22222222-2222-4222-8222-222222222222';
const issuedToken = Buffer.alloc(32, 19).toString('base64url');
const recoveryToken = 'v9r_' + Buffer.alloc(32, 27).toString('base64url');
const recoveryDigest = createHash('sha256').update(recoveryToken).digest('hex');
const now = new Date('2030-01-01T00:00:00.000Z');
const expiresAt = '2030-01-01T00:10:00.000Z';
const route = apiOrigin + '/api/public/paid-journey-customer-field-installations/' + installationId + '/payment-recovery';
const preparation = {origin, installationId, sessionToken: issuedToken, sessionExpiresAt: expiresAt, recoveryDigest};
const readback = {origin, installationId, recoveryToken, expiresAt};
const prepared = {schemaVersion: 2, installationId, expiresAt};
const confirmed = {
  schemaVersion: 2, status: 'confirmed', installationId, versionId: otherInstallation, serviceId: otherInstallation,
  reference: 'LMN-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA', amount: 12500, currency: 'USD', simulated: true,
};
const unconfirmed = {schemaVersion: 2, status: 'unverified'};
const generic = 'Test payment recovery could not be verified.';

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json'}});
}

function fixture(reply: () => Promise<Response>) {
  const fetcher = vi.fn<typeof fetch>(reply);
  return {fetcher, client: createPaidJourneyCustomerFieldPaymentRecoveryTransport(apiOrigin, fetcher)};
}

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('V9 recovery claim', () => {
  it('mints a distinct 32-byte recovery bearer with the exact SHA-256 digest', async () => {
    const first = await createPaidJourneyCustomerFieldPaymentRecoveryCredential();
    const second = await createPaidJourneyCustomerFieldPaymentRecoveryCredential();
    expect(first.recoveryToken).toMatch(/^v9r_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
    expect(Buffer.from(first.recoveryToken.slice(4), 'base64url')).toHaveLength(32);
    expect(first.recoveryToken).not.toBe(second.recoveryToken);
    expect(first.recoveryDigest).toBe(createHash('sha256').update(first.recoveryToken).digest('hex'));
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('withholds minting and completing an aborted claim', async () => {
    const before = new AbortController();
    before.abort();
    const random = vi.spyOn(globalThis.crypto, 'getRandomValues');
    await expect(createPaidJourneyCustomerFieldPaymentRecoveryCredential(before.signal)).rejects.toThrow(generic);
    expect(random).not.toHaveBeenCalled();

    const during = new AbortController();
    let resolve!: (digest: ArrayBuffer) => void;
    vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const claim = createPaidJourneyCustomerFieldPaymentRecoveryCredential(during.signal);
    during.abort();
    resolve(new ArrayBuffer(32));
    await expect(claim).rejects.toThrow(generic);
  });
});

describe('V9 recovery HTTP transport', () => {
  it('prepares using only the original bearer and the same caller-retained digest', async () => {
    const {client, fetcher} = fixture(async () => json({ok: true, data: prepared}));
    const signal = new AbortController().signal;
    const options = {...preparation, signal, sessionExpiresAt: '2030-01-01T01:10:00.000123+01:00'};
    const result = await client.prepare(options);
    expect(result).toEqual(prepared);
    expect(Object.isFrozen(result)).toBe(true);
    expect(await client.prepare(options)).toEqual(prepared);
    expect(fetcher.mock.calls).toEqual([1, 2].map(() => [route, {
      method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: {Origin: origin, Authorization: 'Bearer '+issuedToken, 'Content-Type': 'application/json'},
      body: JSON.stringify({recoveryDigest}), signal,
    }]));
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain(recoveryToken);
  });

  it.each([confirmed, unconfirmed])('reads $status using only the scoped recovery bearer', async data => {
    const {client, fetcher} = fixture(async () => json({ok: true, data}));
    const signal = new AbortController().signal;
    expect(await client.read({...readback, signal})).toEqual(data);
    expect(fetcher.mock.calls).toEqual([[route, {
      method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: {Origin: origin, Authorization: 'Bearer '+recoveryToken}, signal,
    }]]);
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain(issuedToken);
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain(recoveryDigest);
  });

  it('refuses invalid origins, identifiers, credentials or time bounds before transport', async () => {
    const {client, fetcher} = fixture(async () => json({ok: true, data: prepared}));
    for (const base of ['http://api.example.test', apiOrigin+'/', apiOrigin+'?reload', 'https://api.example.test:443', 'https://user@api.example.test']) {
      expect(() => createPaidJourneyCustomerFieldPaymentRecoveryTransport(base, fetcher)).toThrow(generic);
    }
    for (const options of [
      {...preparation, origin: 'http://checkout.example.test'},
      {...preparation, origin: origin+'/'},
      {...preparation, installationId: installationId+'/child'},
      {...preparation, sessionToken: recoveryToken},
      {...preparation, sessionToken: 'A'.repeat(42)+'B'},
      {...preparation, recoveryDigest: recoveryToken},
      {...preparation, sessionExpiresAt: now.toISOString()},
      {...preparation, sessionExpiresAt: '2030-01-01T00:30:00.000Z'},
    ]) await expect(client.prepare(options)).rejects.toThrow(generic);
    for (const options of [
      {...readback, recoveryToken: issuedToken},
      {...readback, recoveryToken: 'v9r_'+'A'.repeat(42)+'B'},
      {...readback, expiresAt: now.toISOString()},
      {...readback, expiresAt: '2030-01-01T00:10:00Z'},
      {...readback, expiresAt: '2030-01-01T00:30:00.000Z'},
    ]) await expect(client.read(options)).rejects.toThrow(generic);
    const aborted = new AbortController();
    aborted.abort();
    await expect(client.prepare({...preparation, signal: aborted.signal})).rejects.toThrow(generic);
    await expect(client.read({...readback, signal: aborted.signal})).rejects.toThrow(generic);
    vi.setSystemTime(new Date('2030-02-28T23:59:00Z'));
    await expect(client.prepare({...preparation, sessionExpiresAt: '2030-02-29T00:01:00Z'})).rejects.toThrow(generic);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    {...prepared, installationId: otherInstallation},
    {...prepared, expiresAt: '2030-01-01T00:09:59.999Z'},
    {...prepared, expiresAt: '2030-01-01T00:10:00.001Z'},
    {...prepared, recoveryToken},
  ])('withholds preparation when the exact returned binding is incompatible', async data => {
    const {client, fetcher} = fixture(async () => json({ok: true, data}));
    await expect(client.prepare(preparation)).rejects.toThrow(generic);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    {ok: true, data: {...confirmed, installationId: otherInstallation}},
    {ok: true, data: {...confirmed, payerEmail: 'fixture@example.test'}},
    {ok: true, data: {...confirmed, amount: Number.MAX_SAFE_INTEGER + 1}},
    {ok: true, data: {...unconfirmed, reference: confirmed.reference}},
    {ok: true, data: unconfirmed, other: true},
    {ok: false, data: unconfirmed},
  ])('withholds incompatible or unbounded recovery output', async envelope => {
    const {client, fetcher} = fixture(async () => json(envelope));
    await expect(client.read(readback)).rejects.toThrow(generic);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(['prepare', 'read'] as const)('does not retry %s failures or preserve a transport error message', async method => {
    const call = (client: ReturnType<typeof createPaidJourneyCustomerFieldPaymentRecoveryTransport>) =>
      method === 'prepare' ? client.prepare(preparation) : client.read(readback);
    const value = method === 'prepare' ? prepared : unconfirmed;
    const foreign = json({ok: true, data: value});
    Object.defineProperty(foreign, 'redirected', {value: true});
    for (const reply of [
      async () => json({ok: true, data: value}, 503),
      async () => new Response('{', {status: 200}),
      async () => foreign,
      async () => { throw Error('private fixture delivery failure'); },
    ]) {
      const {client, fetcher} = fixture(reply);
      await expect(call(client)).rejects.toThrow(generic);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it.each(['prepare', 'read'] as const)('discards a delayed %s JSON body after expiry or cancellation', async method => {
    for (const interruption of ['abort', 'deadline'] as const) {
      vi.setSystemTime(now);
      const controller = new AbortController();
      const response = json({});
      let complete!: (value: unknown) => void;
      vi.spyOn(response, 'json').mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
      const {client} = fixture(async () => response);
      const outcome = method === 'prepare'
        ? client.prepare({...preparation, signal: controller.signal})
        : client.read({...readback, signal: controller.signal});
      await Promise.resolve();
      expect(complete).toBeTypeOf('function');
      if (interruption === 'abort') controller.abort();
      else vi.setSystemTime(new Date(expiresAt));
      complete({ok: true, data: method === 'prepare' ? prepared : confirmed});
      await expect(outcome).rejects.toThrow(generic);
    }
  });
});
