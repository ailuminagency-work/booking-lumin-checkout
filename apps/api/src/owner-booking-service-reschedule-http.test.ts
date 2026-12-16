import {afterEach, expect, it, vi} from 'vitest';
import {once} from 'node:events';
import type {Server} from 'node:http';
import type {OwnerServiceSlotRescheduleDiscoveryReceipt, OwnerServiceSlotRescheduleReceipt} from '@lumin/contracts';
import {createFlowHttpServer} from './http';
import {FlowError} from './repository';

const actor = 'a5700000-0000-4000-8000-000000000001';
const tenantId = 'a5700000-0000-4000-8000-000000000002';
const bookingId = 'a5700000-0000-4000-8000-000000000003';
const serviceId = 'a5700000-0000-4000-8000-000000000004';
const origin = 'https://portal.example.test';
const at = (hour: number) => '2031-01-08T'+String(hour).padStart(2, '0')+':00:00.000Z';
const currentSlot = {start: at(9), end: at(10)};
const destination = {start: at(11), end: at(12)};
const query = {bookingId, from: at(8), to: at(13)};
const moveBody = {bookingId, expectedScheduleRevision: 2, expectedSlot: currentSlot, destinationStart: destination.start};
const availability: OwnerServiceSlotRescheduleDiscoveryReceipt = {
  schemaVersion: 1, tenantId, bookingId, serviceId, status: 'eligible', scheduleRevision: 2,
  timezone: 'UTC', durationMinutes: 60, currentSlot, slots: [destination],
};
const moved: OwnerServiceSlotRescheduleReceipt = {
  schemaVersion: 1, tenantId, bookingId, serviceId, state: 'confirmed', scheduleRevision: 3,
  originalSlot: currentSlot, slot: destination, rescheduledAt: at(7),
};

let server: Server;
afterEach(async () => {
  server?.closeAllConnections();
  if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
});

async function start(ownerServiceReschedule?: NonNullable<Parameters<typeof createFlowHttpServer>[0]['ownerServiceReschedule']>) {
  server = createFlowHttpServer({
    repository: {call: async () => {throw Error('Unexpected RPC');}},
    ownerOrigins: [origin], customerOrigins: [],
    authenticateOwner: async token => token === 'verified-owner-fixture-token' ? actor : null,
    ownerServiceReschedule,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
}

function request(body?: unknown, options?: {token?: string; pathQuery?: URLSearchParams; browserOrigin?: string}) {
  const params = options?.pathQuery ?? new URLSearchParams({tenantId, ...(body === undefined ? query : {})});
  const {port} = server.address() as {port: number};
  const headers = {origin: options?.browserOrigin ?? origin, authorization: 'Bearer '+(options?.token ?? 'verified-owner-fixture-token')};
  return fetch('http://127.0.0.1:'+port+'/api/bookings/reschedule?'+params, body === undefined ? {headers} : {
    method: 'POST', headers: {...headers, 'content-type': 'application/json'}, body: JSON.stringify(body),
  });
}

it('only exposes rescheduling when explicitly configured and behind an owner origin and authenticated identity', async () => {
  await start();
  expect((await request()).status).toBe(422);
  expect((await request(moveBody)).status).toBe(422);
  expect((await request(undefined, {token: 'unknown-identity-fixture-token'})).status).toBe(401);
  expect((await request(undefined, {browserOrigin: 'https://another.example.test'})).status).toBe(403);
});

it('returns only matching availability and uses the frozen revision in the single move operation', async () => {
  const discover = vi.fn(async () => availability);
  const move = vi.fn(async () => moved);
  await start({discover, move});
  const read = await request();
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toBe('no-store');
  expect(await read.json()).toEqual({ok: true, data: availability});
  expect(discover).toHaveBeenCalledExactlyOnceWith(actor, tenantId, query);
  expect(move).not.toHaveBeenCalled();
  expect((await request(moveBody, {pathQuery: new URLSearchParams({tenantId, from: query.from})})).status).toBe(400);
  expect((await request(undefined, {pathQuery: new URLSearchParams({tenantId, ...query, to: at(7)})})).status).toBe(400);
  const result = await request(moveBody);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ok: true, data: moved});
  expect(move).toHaveBeenCalledExactlyOnceWith(actor, tenantId, moveBody);
  move.mockRejectedValueOnce(new FlowError('CONFLICT'));
  const stale = await request(moveBody);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ok: false, code: 'CONFLICT'});
});

it('does not publish a mismatched read or move receipt', async () => {
  await start({
    discover: async () => ({...availability, bookingId: serviceId}),
    move: async () => ({...moved, slot: currentSlot}),
  });
  for (const response of [await request(), await request(moveBody)]) {
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ok: false, code: 'INTERNAL_ERROR'});
  }
});
