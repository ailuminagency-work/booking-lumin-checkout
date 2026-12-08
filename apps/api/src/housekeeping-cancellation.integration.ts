import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {createPricingEngine} from '@lumin/core';
import {LOCAL_FIXTURE, localIdentity, localPool} from './fixtures';
import {createFlowHttpServer} from './http';
import {housekeeping} from './housekeeping-persisted-fixture';
import {createAvailabilityReader, createFlowRepository} from './repository';
import {createOwnerBookingCancelWriter, OwnerBookingCancelReceipt} from './owner-booking-cancel';
import {createOwnerBookingDetailReader, OwnerBookingDetail} from './owner-bookings';
import {ownerBookingOperationsEnabled} from './capability-flags';
import {createDraftWriter, DraftReceipt} from './draft';
import {ConfirmationReceipt} from './confirmation';

// Run with the existing network-denial preload and a fresh disposable DB.
// The normal paid V9 journey builds the booking, consumed hold and mock
// payment first. There is no provider connection or refund writer in this test.
const databaseName = process.env.PGDATABASE ?? '';
const runnerDatabase = /^lumin_housekeeping_[0-9]+_[0-9]+$/.test(databaseName);
const localDatabase = process.env.GITHUB_ACTIONS !== 'true' && /^lumin_housekeeping_cancel_[a-z0-9_]{1,36}$/.test(databaseName);
assert.ok(runnerDatabase || localDatabase, 'a fresh cancellation fixture database is required');
const schema = process.env.OWNER_CANCELLATION_TEST_SCHEMA;
assert.ok(schema === '0142' || schema === 'pre-0142', 'declare the disposable fixture migration level');
await import('./housekeeping-persisted.integration');

const pool = localPool();
const {tenantId, serviceId, ownerOrigin, ownerToken, price} = housekeeping;
const enabled = ownerBookingOperationsEnabled({BOOKING_LUMIN_OWNER_BOOKING_OPS: '1'});
assert.equal(ownerBookingOperationsEnabled({}), false);
assert.equal(enabled, true);
const rentalTenant = randomUUID();
const rentalOwner = randomUUID();
const rentalToken = 'local-rental-owner-'+randomUUID();
const server = createFlowHttpServer({
  repository: createFlowRepository(pool),
  authenticateOwner: async token => token === rentalToken ? rentalOwner : localIdentity(token),
  ownerOrigins: [ownerOrigin],
  customerOrigins: [housekeeping.checkoutOrigin],
  availability: createAvailabilityReader(pool),
  ownerBookingCancel: enabled ? createOwnerBookingCancelWriter(pool) : undefined,
  ownerBookingDetail: createOwnerBookingDetailReader(pool),
  draft: createDraftWriter(pool),
});

let origin = '';
async function request(path: string, body?: unknown, token = ownerToken) {
  const response = await fetch(origin+path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {origin: ownerOrigin, authorization: 'Bearer '+token, ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const payload: unknown = await response.json();
  return {status: response.status, payload};
}

async function success<T>(path: string, contract: z.ZodType<T>, body?: unknown, token?: string): Promise<T> {
  const {status, payload} = await request(path, body, token);
  const failure = z.object({code: z.string()}).safeParse(payload);
  assert.equal(status, 200, new URL(path, origin).pathname+' expected success ('+(failure.success ? failure.data.code : 'no code')+')');
  return z.object({ok: z.literal(true), data: contract}).strict().parse(payload).data;
}

async function financialSnapshot(bookingId: string, targetTenant = tenantId) {
  const results = await pool.query(`
    select
      (select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') from public.payments p where tenant_id=$1 and booking_id=$2) payments,
      (select count(*)::int from public.refunds where tenant_id=$1 and booking_id=$2) refunds,
      (select count(*)::int from public.durable_outbox where tenant_id=$1 and booking_id=$2 and event_type ilike '%refund%') refund_requests`,
    [targetTenant, bookingId]);
  assert.equal(results.rowCount, 1);
  return z.object({payments: z.array(z.object({
    id: z.guid(), state: z.string(), amount: z.number().int(), currency: z.string(), provider: z.string(),
  }).passthrough()), refunds: z.number().int(), refund_requests: z.number().int()}).strict().parse(results.rows[0]);
}

async function assertResourceCancellationUnavailable(slotStart: string) {
  const rentalService = randomUUID();
  const vehicle = randomUUID();
  const rentalSettings = {periodMinutes: 60, pricePerPeriod: 15000, minPeriods: 1, maxPeriods: 4, depositAmount: 0};
  const selection = {serviceId: rentalService, rentalPeriods: 1, itemQuantities: {}, addonIds: [], answers: {}};
  await pool.query("insert into auth.users(id,email) values($1,'rental-cancellation-owner@example.test')", [rentalOwner]);
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,'Local vehicle rental','cancellation-resource-fixture','UTC','USD')", [rentalTenant]);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')", [rentalTenant, rentalOwner]);
  const setup = await pool.connect();
  try {
    await setup.query('begin');
    await setup.query("set local statement_timeout='15s'");
    await setup.query("select public.initialize_staging_business_profile($1,$2,'VEHICLE_RENTAL','cancellation_resource_fixture')", [rentalOwner, rentalTenant]);
    await setup.query('commit');
  } catch (error) {
    await setup.query('rollback');
    throw error;
  } finally {
    setup.release();
  }
  await pool.query(`insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes,tax_rate_bp,rental)
    values($1,$2,'Hourly vehicle','rental','USD',0,60,0,$3::jsonb)`,
    [rentalService, rentalTenant, JSON.stringify(rentalSettings)]);
  await pool.query("insert into public.resources(id,tenant_id,name,kind,capacity,active) values($1,$2,'Vehicle A','vehicle',1,true)", [vehicle, rentalTenant]);
  await pool.query('insert into public.service_resources(tenant_id,service_id,resource_id,quantity_required) values($1,$2,$3,1)', [rentalTenant, rentalService, vehicle]);
  const slotEnd = new Date(Date.parse(slotStart)+3600000).toISOString();
  const query = '?tenantId='+rentalTenant;
  const draft = await success('/api/bookings/draft'+query, DraftReceipt.extend({schemaVersion: z.literal(1)}).strict(), {
    serviceId: rentalService, idempotencyKey: randomUUID(), slotStart, slotEnd,
    selection,
    customer: {name: 'Synthetic rental customer', email: 'rental-cancellation-customer@example.test'},
  }, rentalToken);
  // Resource reservation has a service-role RPC but no standalone HTTP route.
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('set local role service_role');
    const reservation = await client.query(`select result,reservation_status from
      public.reserve_resource($1::uuid,$2::uuid,$3::timestamptz,$4::timestamptz,$5::uuid,interval '5 minutes')`,
      [rentalTenant, vehicle, slotStart, slotEnd, draft.bookingId]);
    assert.deepEqual(reservation.rows, [{result: 'GRANTED', reservation_status: 'held'}]);
    await client.query('commit');

    // Use the established persisted-rental fixture pattern and the canonical DB
    // confirmation writer. The setup creates a simulated financial row locally.
    const pricing = createPricingEngine().price({
      id: rentalService, tenantId: rentalTenant, name: 'Hourly vehicle', archetype: 'rental',
      description: '', currency: 'USD', basePrice: 0, durationMinutes: 60, taxRateBp: 0,
      active: true, items: [], addons: [], questions: [], rental: rentalSettings,
    }, selection);
    await client.query('begin');
    await client.query('set local role service_role');
    const payment = await client.query(`insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
      values($1,$2,'staging_mock',$3,'succeeded',$4,'USD') returning id`,
      [rentalTenant, draft.bookingId, 'staging_mock:'+draft.bookingId, pricing.total.amount+pricing.deposit.amount]);
    const paymentId = z.guid().parse(payment.rows[0]?.id);
    await client.query('update public.bookings set pricing=$1::jsonb,payment_id=$2 where tenant_id=$3 and id=$4',
      [JSON.stringify(pricing), paymentId, rentalTenant, draft.bookingId]);
    const confirmation = await client.query('select public.confirm_succeeded_payment($1::uuid) result', [paymentId]);
    assert.deepEqual(ConfirmationReceipt.parse(confirmation.rows[0]?.result), {
      bookingId: draft.bookingId, paymentId, state: 'confirmed', replayed: false,
    });
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  const storedReservations = () => pool.query(`select id,status,slot_start,slot_end,expires_at,quantity from public.resource_reservations
    where tenant_id=$1 and booking_id=$2 and resource_id=$3`, [rentalTenant, draft.bookingId, vehicle]);
  const before = (await storedReservations()).rows;
  assert.equal(before.length, 1);
  assert.equal(before[0]?.status, 'consumed');
  const paidBefore = await financialSnapshot(draft.bookingId, rentalTenant);
  assert.equal(paidBefore.payments.length, 1);
  assert.equal(paidBefore.payments[0]?.state, 'succeeded');
  assert.equal(paidBefore.refunds, 0);
  assert.equal(paidBefore.refund_requests, 0);
  const detailPath = '/api/bookings/detail'+query+'&bookingId='+draft.bookingId;
  const linkedRental = await success(detailPath, OwnerBookingDetail, undefined, rentalToken);
  assert.equal(linkedRental.booking.state, 'confirmed');
  assert.equal(linkedRental.cancellation, undefined);
  const cancelPath = '/api/bookings/cancel'+query;
  const cancellation = {bookingId: draft.bookingId, expectedState: 'confirmed'};
  const refused = {status: 422, payload: {ok: false, code: 'UNSUPPORTED_CONFIG'}};
  assert.deepEqual(await request(cancelPath, cancellation, rentalToken), refused);

  // The vehicle remains allocated if a synthetic catalog edit removes today's link.
  const unlinked = await pool.query('delete from public.service_resources where tenant_id=$1 and service_id=$2 and resource_id=$3', [rentalTenant, rentalService, vehicle]);
  assert.equal(unlinked.rowCount, 1);
  const stillAllocated = await success(detailPath, OwnerBookingDetail, undefined, rentalToken);
  assert.equal(stillAllocated.cancellation, undefined);
  assert.deepEqual(await request(cancelPath, cancellation, rentalToken), refused);
  const after = await success(detailPath, OwnerBookingDetail, undefined, rentalToken);
  assert.deepEqual(after, stillAllocated);
  assert.deepEqual((await storedReservations()).rows, before);
  assert.deepEqual(await financialSnapshot(draft.bookingId, rentalTenant), paidBefore);
  console.log('PASS confirmed vehicle rental cancellation withheld; refused after catalog unlink and preserved consumed resource and payment');
}

try {
  const bookingResult = await pool.query('select id,slot_start from public.bookings where tenant_id=$1 and state=\'confirmed\'', [tenantId]);
  assert.equal(bookingResult.rowCount, 1);
  const bookingId = z.guid().parse(bookingResult.rows[0].id);
  const start = z.date().parse(bookingResult.rows[0].slot_start);
  const instant = start.toISOString();
  const day = new Date(start);
  day.setUTCHours(0,0,0,0);
  const availability = '/api/availability?'+new URLSearchParams({
    tenantId, serviceId, from: day.toISOString(), to: new Date(day.getTime()+86400000).toISOString(),
  });
  const availabilityReceipt = z.object({
    schemaVersion: z.literal(1), serviceId: z.literal(serviceId), durationMinutes: z.literal(housekeeping.durationMinutes),
    slots: z.array(z.object({start: z.string(), end: z.string(), remainingCapacity: z.number().int().positive()}).strict()),
  }).strict();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const connection = server.address();
  assert.ok(connection && typeof connection !== 'string');
  origin = 'http://127.0.0.1:'+connection.port;

  const lookupPrivilege = await pool.query(`
    with helper as (select to_regprocedure('public.owner_booking_cancellation_eligibility(uuid,uuid,uuid)') oid)
    select oid is not null installed,
      coalesce(has_function_privilege('service_role',oid,'EXECUTE'),false) service_reader,
      coalesce(has_function_privilege('anon',oid,'EXECUTE'),false) anon_reader,
      coalesce(has_function_privilege('authenticated',oid,'EXECUTE'),false) browser_reader,
      has_table_privilege('service_role','public.allocation_group_heads','SELECT') raw_group_read,
      has_table_privilege('service_role','public.allocation_policies','SELECT') raw_policy_read
    from helper`);
  const installed = schema === '0142';
  assert.deepEqual(lookupPrivilege.rows, [{
    installed, service_reader: installed, anon_reader: false, browser_reader: false, raw_group_read: false, raw_policy_read: false,
  }]);

  const detailPath = '/api/bookings/detail?tenantId='+tenantId+'&bookingId='+bookingId;
  const beforeDetail = await success(detailPath, OwnerBookingDetail);
  assert.equal(beforeDetail.booking.state, 'confirmed');
  if (installed) assert.deepEqual(beforeDetail.cancellation, {expectedState: 'confirmed'});
  else assert.equal(beforeDetail.cancellation, undefined);
  const staffDetail = await request(detailPath, undefined, LOCAL_FIXTURE.staffToken);
  assert.equal(staffDetail.status, 200);
  assert.equal(z.object({data: OwnerBookingDetail}).parse(staffDetail.payload).data.cancellation, undefined);
  assert.deepEqual(await request(detailPath, undefined, LOCAL_FIXTURE.otherOwnerToken), {status: 403, payload: {ok: false, code: 'FORBIDDEN'}});
  await pool.query("update public.tenants set status='suspended' where id=$1", [tenantId]);
  try {
    assert.deepEqual(await request(detailPath), {status: 403, payload: {ok: false, code: 'FORBIDDEN'}});
  } finally {
    await pool.query("update public.tenants set status='active' where id=$1", [tenantId]);
  }
  const withoutWriter = await createOwnerBookingDetailReader(pool)(LOCAL_FIXTURE.ownerA, tenantId, bookingId, false);
  assert.equal(withoutWriter.cancellation, undefined);
  console.log(installed
    ? 'PASS scoped cancellation capability: exact confirmed owner only, planner data remains private'
    : 'PASS pre-0142 compatibility: capability omitted, original guarded cancellation available');

  const before = await financialSnapshot(bookingId);
  assert.equal(before.payments.length, 1);
  assert.equal(before.payments[0]?.state, 'succeeded');
  assert.equal(before.payments[0]?.provider, 'staging_mock');
  assert.equal(before.payments[0]?.amount, price.amount);
  assert.equal(before.payments[0]?.currency, price.currency);
  assert.equal(before.refunds, 0);
  assert.equal(before.refund_requests, 0);
  assert.ok(!(await success(availability, availabilityReceipt)).slots.some(slot => slot.start === instant));

  const cancel = '/api/bookings/cancel?tenantId='+tenantId;
  const input = {bookingId, expectedState: 'confirmed'};
  assert.deepEqual(await request(cancel, input, LOCAL_FIXTURE.staffToken), {status: 403, payload: {ok: false, code: 'FORBIDDEN'}});
  assert.deepEqual(await request(cancel, {...input, expectedState: 'pending_payment'}), {status: 409, payload: {ok: false, code: 'CONFLICT'}});
  const contract = OwnerBookingCancelReceipt.extend({schemaVersion: z.literal(1)}).strict();
  const receipt = await success(cancel, contract, input);
  assert.equal(receipt.tenantId, tenantId);
  assert.equal(receipt.bookingId, bookingId);
  assert.equal(receipt.paymentState, 'succeeded');
  assert.equal(receipt.replayed, false);
  assert.deepEqual(await success(cancel, contract, input), {...receipt, replayed: true});

  const detail = await success(detailPath, OwnerBookingDetail);
  assert.equal(detail.booking.state, 'cancelled');
  assert.equal(detail.cancellation, undefined);
  assert.deepEqual(detail.booking.total, price);
  assert.equal(detail.payment?.provider, 'staging_mock');
  assert.equal(detail.payment?.state, 'succeeded');
  assert.deepEqual(detail.refunds, []);
  assert.equal(detail.activity.filter(entry => entry.kind === 'booking.cancelled').length, 1);
  assert.equal(detail.activity.filter(entry => entry.kind === 'booking.confirmed').length, 1);
  assert.deepEqual(await financialSnapshot(bookingId), before);
  const freed = (await success(availability, availabilityReceipt)).slots.find(slot => slot.start === instant);
  assert.equal(freed?.remainingCapacity, 1);
  const holds = await pool.query('select status from public.capacity_holds where tenant_id=$1 and booking_id=$2', [tenantId, bookingId]);
  assert.deepEqual(holds.rows, [{status: 'consumed'}]);
  console.log('PASS cancellation: owner only, stale state rejected, one cancelled transition, replay safe, unchanged simulated payment, zero refunds or refund jobs and slot reopened');
  if (installed) await assertResourceCancellationUnavailable(instant);
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await pool.end();
}
