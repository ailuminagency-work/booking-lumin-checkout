import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Server} from 'node:http';
import type {Pool} from 'pg';
import {createFlowHttpServer} from './http';
import {createOwnerBookingPaymentSummaryReader, type OwnerBookingPaymentSummaryReader} from './owner-booking-payment-summary';

const actor = 'a3100000-0000-4000-8000-000000000001';
const tenantId = 'a3100000-0000-4000-8000-000000000002';
const bookingId = 'a3100000-0000-4000-8000-000000000003';
const paymentId = 'a3100000-0000-4000-8000-000000000004';
const origin = 'https://portal.example.test';
const route = '/api/bookings/payment-summary?tenantId='+tenantId+'&bookingId='+bookingId;
const money = (amount: number) => ({amount, currency:'USD'});
const line = {label: 'Housekeeping', amount: money(12500), quantity: 1};
const preview = {lines: [line], subtotal: money(12500), tax: money(0), total: money(12500)};
const stored = {
  booking: {id: bookingId, tenantId, state:'confirmed', paymentId, pricing: {
    ...preview, lines: [{...line, code: 'base'}], deposit: money(0),
  }},
  payment: {id: paymentId, tenantId, bookingId, state:'succeeded', provider:'staging_mock', amount: money(12500)},
  hasRecordedRefunds: false,
  hasOtherPayments: false,
};
const unavailable = {tenantId, bookingId, status: 'unavailable'} as const;
const expected = {
  tenantId, bookingId, status:'available' as const, pricing: preview,
  payment: {state:'succeeded' as const, amount: money(12500), simulated: true},
};

function stubPool(result: unknown = stored, authError?: string) {
  const query = vi.fn(async (sql: string, _parameters?: unknown[]) => {
    if (sql.startsWith('select lumin.flow_actor') && authError) throw {code: authError, message:'private context'};
    return {rows: sql.startsWith('select jsonb_build_object') ? [{result}] : []};
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({query, release}));
  return {query, connect, release, reader:createOwnerBookingPaymentSummaryReader({connect} as unknown as Pool)};
}

describe('owner payment summary snapshot', () => {
  it('takes the fresh owner lock before any tenant/booking scoped read and projects only allowed facts', async () => {
    const db = stubPool();
    expect(await db.reader(actor.toUpperCase(), tenantId.toUpperCase(), bookingId.toUpperCase())).toEqual(expected);
    expect(db.query).toHaveBeenNthCalledWith(1,'begin isolation level repeatable read');
    expect(db.query).toHaveBeenNthCalledWith(4,'set local role service_role');
    expect(db.query).toHaveBeenNthCalledWith(5,'select lumin.flow_actor($1::uuid,$2::uuid,true)',[actor,tenantId]);
    expect(db.query).toHaveBeenNthCalledWith(6,expect.stringContaining('p.booking_id = b.id'),[tenantId,bookingId]);
    expect(db.query.mock.calls[5]?.[0]).not.toMatch(/\b(insert|delete|update)\b/i);
    expect(db.query).toHaveBeenLastCalledWith('commit');
    expect(db.release).toHaveBeenCalledWith(false);
  });

  it('does not acquire financial data after the database denies owner membership', async () => {
    const db = stubPool(stored,'42501');
    await expect(db.reader(actor,tenantId,bookingId)).rejects.toMatchObject({code:'FORBIDDEN'});
    expect(db.query.mock.calls.some(([sql]) => sql.startsWith('select jsonb_build_object'))).toBe(false);
    expect(db.query).toHaveBeenLastCalledWith('rollback');
  });

  it('rejects an unexpected booking scope even though the row otherwise looks valid', async () => {
    const db = stubPool({...stored, booking:{...stored.booking, id: paymentId}});
    await expect(db.reader(actor,tenantId,bookingId)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
    expect(db.query).toHaveBeenLastCalledWith('rollback');
  });

  it.each([
    {name:'refund history', row:{...stored, hasRecordedRefunds:true}},
    {name:'another payment', row:{...stored, hasOtherPayments:true}},
    {name:'unrecognized pricing', row:{...stored, booking:{...stored.booking, pricing:{}}}},
    {name:'missing linked payment', row:{...stored, payment:null}},
    {name:'mismatched linked amount', row:{...stored, payment:{...stored.payment, amount:money(1000)}}},
    {name:'unsupported line content', row:{...stored, booking:{...stored.booking, pricing:{
      ...stored.booking.pricing, lines:[{...line, code:'base', label:'line with\ncontrol'}],
    }}}},
  ])('returns scoped unavailable for $name', async ({row}) => {
    expect(await stubPool(row).reader(actor,tenantId,bookingId)).toEqual(unavailable);
  });
});

let server: Server | undefined;
afterEach(async () => {
  if (!server) return;
  const current = server;
  server = undefined;
  current.closeAllConnections();
  await new Promise<void>(resolve => current.close(() => resolve()));
});
async function http(reader?: OwnerBookingPaymentSummaryReader) {
  const authenticateOwner = vi.fn(async (token: string) => token === 'owner-test-payment-summary' ? actor : null);
  const app = createFlowHttpServer({
    repository:{call:async () => {throw Error('Unexpected RPC');}},
    ownerOrigins:[origin], customerOrigins:[], authenticateOwner, ownerBookingPaymentSummary:reader,
  });
  server = app;
  await new Promise<void>(resolve => app.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:'+(app.address() as {port:number}).port;
  const request = (path = route, method = 'GET', from = origin, token: string | null = 'owner-test-payment-summary') => fetch(base+path,{
    method, headers:{origin:from, ...(token ? {authorization:'Bearer '+token} : {})},
    signal:AbortSignal.timeout(5000),
  });
  return {request, authenticateOwner};
}

describe('owner booking payment summary HTTP endpoint', () => {
  it('uses the scoped reader and repeats authentication on a reload, without caching financial data', async () => {
    const reader = vi.fn<OwnerBookingPaymentSummaryReader>(async () => expected);
    const {request,authenticateOwner} = await http(reader);
    for (const path of [route, route.replace(bookingId,bookingId.toUpperCase())]) {
      const response = await request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ok:true,data:expected});
    }
    expect(authenticateOwner).toHaveBeenCalledTimes(2);
    expect(reader.mock.calls).toEqual([[actor,tenantId,bookingId],[actor,tenantId,bookingId]]);
  });

  it('returns the explicit disabled-route response', async () => {
    const {request} = await http();
    const response = await request();
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ok:false,code:'UNSUPPORTED_CONFIG'});
  });

  it('rejects missing auth, unapproved origins, writes, duplicate IDs and unknown parameters before reading', async () => {
    const reader = vi.fn<OwnerBookingPaymentSummaryReader>();
    const {request} = await http(reader);
    expect((await request(route,'GET',origin,null)).status).toBe(401);
    expect((await request(route,'GET','https://other.example.test')).status).toBe(403);
    expect((await request(route,'POST')).status).toBe(400);
    expect((await request(route+'&bookingId='+bookingId)).status).toBe(400);
    expect((await request(route+'&currency=USD')).status).toBe(400);
    expect(reader).not.toHaveBeenCalled();
  });

  it('fails closed if a reader result has a different scope or unexpected private fields', async () => {
    const reader = vi.fn<OwnerBookingPaymentSummaryReader>(async () => ({...expected, tenantId: bookingId}));
    const {request} = await http(reader);
    const badScope = await request();
    expect(badScope.status).toBe(500);
    expect(await badScope.json()).toEqual({ok:false,code:'INTERNAL_ERROR'});
    reader.mockResolvedValue({...expected,payment:{...expected.payment, providerIntentId:'not-for-browser'}} as typeof expected);
    const extra = await request();
    expect(extra.status).toBe(500);
    expect(await extra.json()).toEqual({ok:false,code:'INTERNAL_ERROR'});
  });
});
