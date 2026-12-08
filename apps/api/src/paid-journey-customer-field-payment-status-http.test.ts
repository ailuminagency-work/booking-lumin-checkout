import {request, type Server} from 'node:http';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createFlowHttpServer, tokenHash} from './http';

const origin = 'https://checkout.example.test';
const token = Buffer.alloc(32, 19).toString('base64url');
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const confirmed = {
  schemaVersion: 2, status: 'confirmed', installationId: id, versionId: id, serviceId: id,
  reference: 'LMN-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA', amount: 12500, currency: 'USD', simulated: true,
};
const unverified = {schemaVersion: 2, status: 'unverified'};
const customerPath = '/api/public/paid-journey-customer-field-flow-sessions/payment-status';
let server: Server | undefined;

afterEach(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  server = undefined;
});

async function fixture(value: unknown = confirmed, enabled = true) {
  const read = vi.fn(async () => value);
  const pay = vi.fn(async () => { throw new Error('unexpected payment dispatch'); });
  const call = vi.fn(async () => { throw new Error('unexpected legacy dispatch'); });
  server = createFlowHttpServer({
    ownerOrigins: ['https://portal.example.test'], customerOrigins: [origin],
    repository: {call} as never, paidJourneyCustomerFieldMockPayment: pay,
    ...(enabled ? {paidJourneyCustomerFieldPaymentStatus: read as never} : {}),
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as {port: number}).port;
  return {url: base + customerPath, base, read, pay, call};
}

const headers = {origin, authorization: 'Bearer ' + token};

describe('V9 private payment status HTTP read', () => {
  it.each([confirmed, unverified])('projects $status for its hashed bearer and only reads', async value => {
    const {url, read, pay, call} = await fixture(value);
    const response = await fetch(url, {headers});
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    expect(await response.json()).toEqual({ok: true, data: value});
    expect(read).toHaveBeenCalledExactlyOnceWith(tokenHash(token), origin);
    expect(pay).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('rejects absent, noncanonical and owner-shaped credentials or foreign origins before reading', async () => {
    const {url, read, pay} = await fixture();
    for (const authorization of ['', 'Bearer '+token+'=', 'Bearer '+('A'.repeat(42)+'B'), 'Bearer owner-fixture-token']) {
      expect((await fetch(url, {headers: {...headers, authorization}})).status).toBe(401);
    }
    for (const otherOrigin of ['null', 'https://portal.example.test', 'https://another.example.test']) {
      expect((await fetch(url, {headers: {...headers, origin: otherOrigin}})).status).toBe(403);
    }
    expect(read).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
  });

  it('rejects query identifiers, a raw GET body, writers and another journey protocol', async () => {
    const {url, base, read, pay, call} = await fixture();
    expect((await fetch(url+'?bookingId='+id, {headers})).status).toBe(400);
    expect((await fetch(url, {method: 'POST', headers, body: '{}'})).status).toBe(404);
    expect((await fetch(base+'/api/paid-journey-flow-sessions/payment-status', {headers})).status).toBe(400);
    const result = await new Promise<number | undefined>((resolve, reject) => {
      const raw = request(url, {headers: {...headers, 'content-length': '2'}}, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      raw.on('error', reject);
      raw.end('{}');
    });
    expect(result).toBe(400);
    expect(read).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps an unwired status route unavailable', async () => {
    const {url, read, pay} = await fixture(confirmed, false);
    expect((await fetch(url, {headers})).status).toBe(422);
    expect(read).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
  });

  it.each([
    {...confirmed, paymentId: 'private-detail'},
    {...confirmed, simulated: false},
    {...confirmed, amount: Number.MAX_SAFE_INTEGER + 1},
    {...unverified, reference: 'private-detail'},
  ])('withholds invalid or extra status evidence', async value => {
    const {url, pay} = await fixture(value);
    const response = await fetch(url, {headers});
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('private-detail');
    expect(pay).not.toHaveBeenCalled();
  });
});
