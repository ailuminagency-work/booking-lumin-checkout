import {request, type Server} from 'node:http';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createFlowHttpServer, tokenHash} from './http';

const origin = 'https://checkout.example.test';
const alternateOrigin = 'https://another-checkout.example.test';
const installationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const session = Buffer.alloc(32, 19).toString('base64url');
const recovery = 'v9r_' + Buffer.alloc(32, 27).toString('base64url');
const expiry = '2036-01-01T00:05:00.000Z';
const prepareReceipt = {schemaVersion: 2, installationId, expiresAt: expiry};
const confirmed = {
  schemaVersion: 2, status: 'confirmed', installationId, versionId: installationId, serviceId: installationId,
  reference: 'LMN-AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA', amount: 12500, currency: 'USD', simulated: true,
};
const status = {schemaVersion: 2, status: 'unverified'};
const path = '/api/public/paid-journey-customer-field-installations/'+installationId+'/payment-recovery';
const sessionPath = '/api/public/paid-journey-customer-field-flow-sessions';
let server: Server | undefined;

afterEach(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  server = undefined;
});

async function fixture({prepared = prepareReceipt as unknown, readback = confirmed as unknown, enabled = true} = {}) {
  const prepare = vi.fn(async () => prepared);
  const read = vi.fn(async () => readback);
  const pay = vi.fn(async () => { throw new Error('unexpected payment dispatch'); });
  const hold = vi.fn(async () => { throw new Error('unexpected hold dispatch'); });
  const rollback = vi.fn(async () => { throw new Error('unexpected legacy dispatch'); });
  server = createFlowHttpServer({
    ownerOrigins: ['https://portal.example.test'], customerOrigins: [origin, alternateOrigin],
    now: () => Date.parse('2036-01-01T00:00:00.000Z'),
    repository: {call: rollback} as never, paidJourneyCustomerFieldMockPayment: pay,
    paidJourneyCustomerFieldHold: hold,
    ...(enabled ? {paidJourneyCustomerFieldPaymentRecovery: {prepare, read} as never} : {}),
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as {port: number}).port;
  return {url: base+path, base, prepare, read, pay, hold, rollback};
}

function prepareRequest(authorization = session, input: unknown = {recoveryDigest: tokenHash(recovery)}) {
  return {method: 'POST', headers: {origin, authorization: 'Bearer '+authorization, 'content-type': 'application/json'}, body: JSON.stringify(input)};
}
const readRequest = {headers: {origin, authorization: 'Bearer '+recovery}};

describe('V9 test payment recovery HTTP', () => {
  it('prepares by session digest and reads by recovery digest, returning no bearer', async () => {
    const {url, prepare, read, pay, hold, rollback} = await fixture();
    let response = await fetch(url, prepareRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ok: true, data: prepareReceipt});
    expect(prepare).toHaveBeenCalledExactlyOnceWith(tokenHash(session), installationId, origin, tokenHash(recovery));
    response = await fetch(url, readRequest);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    expect(await response.json()).toEqual({ok: true, data: confirmed});
    expect(read).toHaveBeenCalledExactlyOnceWith(tokenHash(recovery), installationId, origin);
    expect(pay).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(rollback).not.toHaveBeenCalled();
  });

  it('recognizes an unverified read without claiming a failed payment', async () => {
    const {url, pay} = await fixture({readback: status});
    const response = await fetch(url, readRequest);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ok: true, data: status});
    expect(pay).not.toHaveBeenCalled();
  });

  it('separates credentials and rejects malformed route inputs before dispatch', async () => {
    const {url, base, prepare, read, pay, hold} = await fixture();
    expect((await fetch(url, prepareRequest(recovery))).status).toBe(401);
    expect((await fetch(url, {headers: {...readRequest.headers, authorization: 'Bearer '+session}})).status).toBe(401);
    expect((await fetch(url, {headers: {...readRequest.headers, authorization: 'Bearer v9r_'+'A'.repeat(42)+'B'}})).status).toBe(401);
    expect((await fetch(url, {headers: {...readRequest.headers, origin: 'https://unapproved.test'}})).status).toBe(403);
    expect((await fetch(url, prepareRequest(session, {recoveryDigest: tokenHash(recovery), bookingId: installationId}))).status).toBe(400);
    expect((await fetch(url, prepareRequest(session, {recoveryDigest: recovery}))).status).toBe(400);
    expect((await fetch(url+'?token='+recovery, readRequest)).status).toBe(400);
    expect((await fetch(url.replace(installationId, installationId.toUpperCase()), readRequest)).status).toBe(400);
    expect((await fetch(url, {...readRequest, method: 'DELETE'})).status).toBe(404);
    expect((await fetch(base+sessionPath+'/mock-payment', prepareRequest(recovery, {}))).status).toBe(401);
    expect((await fetch(base+sessionPath+'/hold', prepareRequest(recovery, {}))).status).toBe(401);
    const bodyStatus = await new Promise<number | undefined>((resolve, reject) => {
      const raw = request(url, {method: 'GET', headers: {...readRequest.headers, 'content-length': '2'}}, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      raw.on('error', reject);
      raw.end('{}');
    });
    expect(bodyStatus).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
  });

  it('does not serve an unwired recovery endpoint', async () => {
    const {url, prepare, read} = await fixture({enabled: false});
    expect((await fetch(url, prepareRequest())).status).toBe(422);
    expect((await fetch(url, readRequest)).status).toBe(422);
    expect(prepare).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('withholds unexpected private fields and a mismatched installation', async () => {
    const {url} = await fixture({prepared: {...prepareReceipt, sessionToken: session},
      readback: {...confirmed, installationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}});
    for (const params of [prepareRequest(), readRequest]) {
      const response = await fetch(url, params);
      expect(response.status).toBe(500);
      expect(JSON.stringify(await response.json())).not.toContain(session);
    }
  });
});