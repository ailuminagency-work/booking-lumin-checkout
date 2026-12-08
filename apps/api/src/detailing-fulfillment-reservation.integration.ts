import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localIdentity, localPool, LOCAL_FIXTURE as fixture} from './fixtures';
import {createFlowHttpServer} from './http';
import {createAvailabilityReader, createFlowRepository} from './repository';
import {createDetailingPublicationApi} from './detailing-publication';
import {createDetailingReservationApi} from './detailing-reservation';
import {createDetailingPaymentApi} from './detailing-payment';
import {createDetailingFulfillmentSessionApi} from './detailing-fulfillment-session';
import {createDetailingFulfillmentReservationApi} from './detailing-fulfillment-reservation';
import {createReservationWriter} from './reservation';
import {createMockPaymentWriter} from './mock-payment';
import {createBookingConfirmation} from './confirmation';

assert.equal(process.env.LOCAL_HARNESS, '1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE, '1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGUSER, 'postgres');
assert.match(process.env.PGDATABASE ?? '', /^lumin_detailing_0146_[a-z0-9_]+$/);
assert.match(process.env.PGPORT ?? '', /^\d{4,5}$/);
for (const key of ['DATABASE_URL', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS']) {
  assert.equal(process.env[key], undefined);
}

const pool = localPool();
const tenant = randomUUID();
const origin = fixture.customerOrigin;
const origins = [origin];
const env = {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1', BOOKING_LUMIN_DETAILING_PUBLICATION: '1'};
const sessionApi = createDetailingFulfillmentSessionApi(pool, origins);
const v2 = createDetailingFulfillmentReservationApi(pool, origins);
const server = createFlowHttpServer({
  repository: createFlowRepository(pool), authenticateOwner: localIdentity,
  ownerOrigins: [fixture.ownerOrigin], customerOrigins: origins, availability: createAvailabilityReader(pool),
  detailingPublication: true, detailingPublicationApi: createDetailingPublicationApi(pool, origins),
  detailingReservationApi: createDetailingReservationApi(pool, origins),
  detailingPaymentApi: createDetailingPaymentApi(pool, origins, env),
  reservation: createReservationWriter(pool), mockPayment: createMockPaymentWriter(pool, env),
  confirmation: createBookingConfirmation(pool),
});

async function request(path: string, body: unknown, origin = fixture.ownerOrigin, token = fixture.ownerToken) {
  const response = await fetch(`http://127.0.0.1:${(server.address() as {port: number}).port}${path}`, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: {origin, authorization: `Bearer ${token}`, 'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  return {status: response.status, body: await response.json()};
}

async function createPublication(service: string, policy: boolean) {
  const flow = randomUUID();
  const version = randomUUID();
  const installation = randomUUID();
  await pool.query("select public.save_detailing_draft($1,$2,$3,$4,0,'Detailing fixture','#4f46e5','stacked')",
    [fixture.ownerA, tenant, flow, service]);
  const args = [fixture.ownerA, tenant, flow, version, installation, JSON.stringify(origins)];
  if (policy) {
    await pool.query('select public.publish_detailing_draft_with_fulfillment($1,$2,$3,1,$4,$5,$6,$7)', [...args, JSON.stringify({
      schemaVersion: 1, locations: [{locationId: 'mobile', mode: 'mobile'}, {locationId: 'shop', mode: 'shop'}],
    })]);
  } else {
    await pool.query('select public.publish_detailing_draft($1,$2,$3,1,$4,$5,$6)', args);
  }
  return {installation, version};
}

async function persisted() {
  return (await pool.query(`select
    (select count(*)::int from public.bookings where tenant_id=$1) drafts,
    (select count(*)::int from public.customers where tenant_id=$1) customers,
    (select count(*)::int from public.detailing_fulfillment_requests where tenant_id=$1) requests,
    (select count(*)::int from public.capacity_holds where tenant_id=$1) holds,
    (select count(*)::int from public.payments where tenant_id=$1) payments,
    (select count(*)::int from public.durable_outbox where tenant_id=$1) jobs`, [tenant])).rows[0];
}

try {
  await pool.query('insert into auth.users(id,email) values($1,$2) on conflict(id) do nothing',
    [fixture.ownerA, 'detailing-0146-owner@example.test']);
  await pool.query("select public.create_staging_business($1,$2,'Address policy fixture',$3,'UTC','USD','AUTO_DETAILING',$4)",
    [fixture.ownerA, tenant, tenant, `detail-address-business-${tenant}`]);
  const service = (await pool.query("select public.create_auto_detailing_offer($1,$2,$3,$4) #>> '{service,id}' id", [
    fixture.ownerA, tenant, randomUUID(), JSON.stringify({
      name: 'Auto Detailing appointment', description: '', currency: 'USD', durationMinutes: 60,
      packages: [{id: 'basic', label: 'Basic', amount: 15000}],
      vehicles: [{id: 'suv', label: 'SUV', multiplierBp: 12500}],
      addons: [{id: 'pet-hair', name: 'Pet hair', amount: 3000}],
      locations: [{id: 'mobile', label: 'Vehicle visit', amount: 2000}, {id: 'shop', label: 'Studio', amount: 0}],
      idempotencyKey: 'detail-address-offer-0001',
    }),
  ])).rows[0].id as string;
  await pool.query("select public.create_auto_detailing_offer_scheduling($1,$2,$3,'UTC',$4,0,30,30,$5)", [
    fixture.ownerA, tenant, service,
    JSON.stringify(Array.from({length: 7}, (_, weekday) => ({weekday, startMinute: 540, endMinute: 1020, capacity: 1}))),
    'detail-address-schedule-0001',
  ]);
  const legacy = await createPublication(service, false);
  const policy = await createPublication(service, true);
  const privileges = (await pool.query(`select
    has_table_privilege('service_role','public.detailing_fulfillment_requests','SELECT') as raw_read,
    has_function_privilege('authenticated','public.submit_detailing_fulfillment_reservation(text,text,jsonb,text,jsonb,jsonb,timestamptz,jsonb)','EXECUTE') as owner_rpc`)).rows[0];
  assert.deepEqual(privileges, {raw_read: false, owner_rpc: false});
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const ownerPath = (route: string) => `/api/${route}?tenantId=${tenant}`;
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + 1);
  day.setUTCHours(0, 0, 0, 0);
  const from = day.toISOString();
  const to = new Date(day.getTime() + 86_400_000 - 1).toISOString();
  const availability = await request(`${ownerPath('availability')}&${new URLSearchParams({serviceId: service, from, to})}`, undefined);
  assert.equal(availability.status, 200);
  const slots = availability.body.data.slots as {start: string; end: string; remainingCapacity: number}[];
  assert.equal(slots[0]?.remainingCapacity, 1);
  const requestedStart = slots[0]!.start;
  const customer = {name: 'Synthetic Detailing Customer', email: `customer-${tenant}@example.test`};
  const mobile = {
    schemaVersion: 2, idempotencyKey: 'detail-address-request-0001', requestedStart, customer,
    selection: {packageId: 'basic', vehicleId: 'suv', addonIds: ['pet-hair'], locationId: 'mobile'},
  };
  const shop = {...mobile, selection: {...mobile.selection, locationId: 'shop'}};
  const address = {line1: ' 10 Example Road ', city: ' Montréal ', country: 'ca'};
  const normalized = {line1: '10 Example Road', city: 'Montréal', country: 'CA'};
  const {sessionToken} = await sessionApi.issue(policy.installation, origin);
  const empty = await persisted();
  await assert.rejects(() => v2.request(sessionToken, origin, mobile), {code: 'INVALID_REQUEST'});
  await assert.rejects(() => v2.request(sessionToken, origin, {...mobile, address: {...address, city: ' '}}), {code: 'INVALID_REQUEST'});
  await assert.rejects(() => v2.request(sessionToken, origin, {...shop, address}), {code: 'INVALID_REQUEST'});
  await assert.rejects(() => v2.request(sessionToken, origin, {
    ...mobile, address, requestedStart: new Date(Date.parse(requestedStart) - 60 * 60_000).toISOString(),
  }), {code: 'NOT_AVAILABLE'});
  assert.deepEqual(await persisted(), empty);

  const [accepted, replayed] = await Promise.all([
    v2.request(sessionToken, origin, {...mobile, address}),
    v2.request(sessionToken, origin, {...mobile, address: normalized}),
  ]);
  assert.deepEqual(accepted, replayed);
  assert.equal(accepted.versionId, policy.version);
  assert.equal(accepted.installationId, policy.installation);
  assert.equal(accepted.selection.locationId, 'mobile');
  assert.deepEqual(accepted.pricing.total, {amount: 25000, currency: 'USD'});
  assert.equal(accepted.state, 'draft');
  assert.equal(accepted.confirmed, false);
  assert.equal(accepted.paymentMode, 'unavailable');
  assert.ok(!('address' in accepted));
  assert.ok(!JSON.stringify(accepted).includes('Example Road'));
  const one = await persisted();
  assert.deepEqual(one, {drafts: 1, customers: 1, requests: 1, holds: 0, payments: 0, jobs: 0});
  await assert.rejects(() => v2.request(sessionToken, origin, {
    ...mobile, address: {...address, line1: '20 Example Road'},
  }), {code: 'CONFLICT'});
  await assert.rejects(() => v2.request(sessionToken, origin, shop), {code: 'CONFLICT'});
  assert.deepEqual(await persisted(), one);

  const shopSession = await sessionApi.issue(policy.installation, origin);
  const acceptedShop = await v2.request(shopSession.sessionToken, origin, shop);
  assert.deepEqual(acceptedShop.pricing.total, {amount: 22500, currency: 'USD'});
  const rows = await pool.query('select id,address from public.bookings where tenant_id=$1 order by id', [tenant]);
  assert.deepEqual(new Map(rows.rows.map(row => [row.id, row.address])), new Map([
    [accepted.bookingId, normalized], [acceptedShop.bookingId, null],
  ]));

  // A legitimate owner cannot send a V2 draft through generic hold/payment.
  for (const bookingId of [accepted.bookingId, acceptedShop.bookingId]) {
    for (const route of ['reservations/hold', 'bookings/mock-payment', 'bookings/confirm']) {
      assert.equal((await request(ownerPath(route), {bookingId})).status, 422, route);
    }
  }
  for (const route of ['hold', 'mock-payment', 'confirm']) {
    assert.equal((await request(`/api/detailing-flow-sessions/${route}`, {}, origin, sessionToken)).status, 401, route);
  }
  assert.deepEqual(await persisted(), {drafts: 2, customers: 1, requests: 2, holds: 0, payments: 0, jobs: 0});

  // The same slot remains available to the normal V1 reservation and payment.
  const issue = await request(`/api/detailing-installations/${legacy.installation}/sessions`, {}, origin, '');
  assert.equal(issue.status, 200);
  const legacyToken = issue.body.data.sessionToken as string;
  const legacyRequest = await request('/api/detailing-flow-sessions/request', {
    ...mobile, schemaVersion: 1,
  }, origin, legacyToken);
  assert.equal(legacyRequest.status, 200);
  assert.equal(legacyRequest.body.data.schemaVersion, 1);
  const hold = await request('/api/detailing-flow-sessions/hold', {}, origin, legacyToken);
  assert.equal(hold.status, 200);
  const payment = await request('/api/detailing-flow-sessions/mock-payment', {}, origin, legacyToken);
  assert.equal(payment.status, 200);
  assert.equal(payment.body.data.bookingId, legacyRequest.body.data.bookingId);
  assert.equal(payment.body.data.state, 'confirmed');
  assert.equal(payment.body.data.simulated, true);

  console.log('PASS Detailing V2 Mobile/Shop draft, normalized replay, unavailable-slot rollback, generic authority denial, and V1 mock confirmation at the same slot');
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await pool.end();
}
