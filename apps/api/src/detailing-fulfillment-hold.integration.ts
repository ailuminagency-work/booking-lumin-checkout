import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {createFlowHttpServer} from './http';
import {createAvailabilityReader, createFlowRepository} from './repository';
import {localPool, LOCAL_FIXTURE as fixture} from './fixtures';
import {createDetailingPublicationApi} from './detailing-publication';
import {createDetailingReservationApi} from './detailing-reservation';
import {createDetailingFulfillmentSessionApi} from './detailing-fulfillment-session';
import {createDetailingFulfillmentReservationApi} from './detailing-fulfillment-reservation';
import {createDetailingFulfillmentHoldApi} from './detailing-fulfillment-hold';
import {createReservationWriter} from './reservation';
import {createMockPaymentWriter} from './mock-payment';

assert.equal(process.env.LOCAL_HARNESS, '1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE, '1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGUSER, 'postgres');
assert.match(process.env.PGDATABASE ?? '', /^lumin_detailing_0147_[a-z0-9_]+$/);
assert.match(process.env.PGPORT ?? '', /^\d{4,5}$/);
for (const key of ['DATABASE_URL', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS']) {
  assert.equal(process.env[key], undefined);
}

const pool = localPool();
const tenant = randomUUID();
const actor = randomUUID();
const ownerToken = randomUUID();
const origin = fixture.customerOrigin;
const origins = [origin];
const env = {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1'};
const sessionApi = createDetailingFulfillmentSessionApi(pool, origins);
const drafts = createDetailingFulfillmentReservationApi(pool, origins);
const holds = createDetailingFulfillmentHoldApi(pool, origins);
const server = createFlowHttpServer({
  repository: createFlowRepository(pool), authenticateOwner: async token => token === ownerToken ? actor : null,
  ownerOrigins: [fixture.ownerOrigin], customerOrigins: origins,
  availability: createAvailabilityReader(pool), detailingPublication: true,
  detailingPublicationApi: createDetailingPublicationApi(pool, origins),
  detailingReservationApi: createDetailingReservationApi(pool, origins),
  reservation: createReservationWriter(pool), mockPayment: createMockPaymentWriter(pool, env),
});

async function request(path: string, body: unknown, origin = fixture.ownerOrigin, token: string = ownerToken) {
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
    [actor, tenant, flow, service]);
  const args = [actor, tenant, flow, version, installation, JSON.stringify(origins)];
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
    (select count(*)::int from public.capacity_holds where tenant_id=$1) holds,
    (select count(*)::int from public.bookings where tenant_id=$1 and state <> 'draft') moved,
    (select count(*)::int from public.payments where tenant_id=$1) payments,
    (select count(*)::int from lumin.detailing_fulfillment_hold_permits where tenant_id=$1) permits`, [tenant])).rows[0];
}

async function seedOffer() {
  const client = await pool.connect();
  try {
    await client.query('begin');
    // Cold Windows PostgreSQL can take more than five seconds to enumerate timezone files.
    await client.query("set local statement_timeout='30s'");
    await client.query('insert into auth.users(id,email) values($1,$2)', [actor, `owner-${actor}@example.test`]);
    await client.query("select public.create_staging_business($1,$2,'Address hold fixture',$3,'UTC','USD','AUTO_DETAILING',$4)",
      [actor, tenant, tenant, `detail-address-hold-${tenant}`]);
    const service = (await client.query("select public.create_auto_detailing_offer($1,$2,$3,$4) #>> '{service,id}' id", [
      actor, tenant, randomUUID(), JSON.stringify({
        name: 'Auto Detailing appointment', description: '', currency: 'USD', durationMinutes: 60,
        packages: [{id: 'basic', label: 'Basic', amount: 15000}],
        vehicles: [{id: 'suv', label: 'SUV', multiplierBp: 10000}], addons: [],
        locations: [{id: 'mobile', label: 'Vehicle visit', amount: 2000}, {id: 'shop', label: 'Studio', amount: 0}],
        idempotencyKey: 'detail-hold-offer-0001',
      }),
    ])).rows[0].id as string;
    await client.query("select public.create_auto_detailing_offer_scheduling($1,$2,$3,'UTC',$4,0,30,30,$5)", [
      actor, tenant, service,
      JSON.stringify(Array.from({length: 7}, (_, weekday) => ({weekday, startMinute: 540, endMinute: 1020, capacity: 1}))),
      'detail-hold-schedule-0001',
    ]);
    await client.query('commit');
    return service;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

try {
  const service = await seedOffer();
  const legacy = await createPublication(service, false);
  const policy = await createPublication(service, true);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const {rows} = await pool.query(`select
      has_table_privilege($1,'lumin.detailing_fulfillment_hold_permits','SELECT,INSERT,UPDATE,DELETE') permits,
      has_function_privilege($1,'lumin.reserve_capacity_nonplanning(uuid,uuid,timestamptz,timestamptz,uuid,integer,interval)','EXECUTE') leaf,
      has_function_privilege($1,'public.reserve_detailing_fulfillment_hold(text,text,jsonb,text,jsonb,jsonb,timestamptz,jsonb)','EXECUTE') writer`, [role]);
    assert.deepEqual(rows[0], {permits: false, leaf: false, writer: role === 'service_role'});
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const ownerPath = (route: string) => `/api/${route}?tenantId=${tenant}`;
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + 1);
  day.setUTCHours(0, 0, 0, 0);
  const query = new URLSearchParams({
    serviceId: service, from: day.toISOString(), to: new Date(day.getTime() + 86_400_000 - 1).toISOString(),
  });
  const availability = await request(`${ownerPath('availability')}&${query}`, undefined);
  assert.equal(availability.status, 200);
  const slots = availability.body.data.slots as {start: string; end: string; remainingCapacity: number}[];
  const first = slots[0]!, race = slots[4]!;
  assert.equal(first.remainingCapacity, 1);
  assert.equal(race.remainingCapacity, 1);
  const customer = {name: 'Synthetic Detailing Customer', email: `customer-${tenant}@example.test`};
  const address = {line1: ' 10 Example Road ', city: ' Montréal ', country: 'ca'};
  const input = {
    schemaVersion: 2, idempotencyKey: 'detail-hold-request-0001', requestedStart: first.start, customer,
    selection: {packageId: 'basic', vehicleId: 'suv', addonIds: [], locationId: 'mobile'}, address,
  };
  const {sessionToken} = await sessionApi.issue(policy.installation, origin);
  const draft = await drafts.request(sessionToken, origin, input);
  await assert.rejects(() => holds.hold(sessionToken, origin, {...input, address: undefined}), {code: 'INVALID_REQUEST'});
  await assert.rejects(() => holds.hold(sessionToken, origin, {...input, address: {...address, line1: '20 Example Road'}}), {code: 'CONFLICT'});
  await assert.rejects(() => holds.hold(sessionToken, origin, {...input, requestedStart: race.start}), {code: 'CONFLICT'});
  await assert.rejects(() => holds.hold(sessionToken, origin, {
    ...input, selection: {...input.selection, locationId: 'shop'}, address: undefined,
  }), {code: 'CONFLICT'});
  assert.deepEqual(await persisted(), {holds: 0, moved: 0, payments: 0, permits: 0});
  const generic = (route: string) => request(ownerPath(route), {bookingId: draft.bookingId});
  assert.equal((await generic('reservations/hold')).status, 422);
  const [held, replayed] = await Promise.all([
    holds.hold(sessionToken, origin, input),
    holds.hold(sessionToken, origin, {...input, address: {line1: '10 Example Road', city: 'Montréal', country: 'CA'}}),
  ]);
  assert.deepEqual(held, replayed);
  assert.equal(held.bookingId, draft.bookingId);
  assert.equal(held.versionId, policy.version);
  assert.deepEqual(held.slot, {start: first.start, end: first.end});
  assert.ok(Date.parse(held.expiresAt) <= Date.now() + 300_000);
  assert.ok(!JSON.stringify(held).includes('Example Road'));
  assert.equal((await generic('reservations/hold')).status, 422);
  assert.equal((await generic('bookings/mock-payment')).status, 422);
  assert.equal((await request('/api/detailing-flow-sessions/hold', {}, origin, sessionToken)).status, 401);

  const mobile = {...input, requestedStart: race.start};
  const shop = {...mobile, selection: {...mobile.selection, locationId: 'shop'}, address: undefined};
  const mobileSession = (await sessionApi.issue(policy.installation, origin)).sessionToken;
  const shopSession = (await sessionApi.issue(policy.installation, origin)).sessionToken;
  const contenderDrafts = await Promise.all([drafts.request(mobileSession, origin, mobile), drafts.request(shopSession, origin, shop)]);
  const legacySession = await request(`/api/detailing-installations/${legacy.installation}/sessions`, {}, origin, '');
  assert.equal(legacySession.status, 200);
  const legacyToken = legacySession.body.data.sessionToken as string;
  const legacyDraft = await request('/api/detailing-flow-sessions/request', {
    schemaVersion: 1, idempotencyKey: 'legacy-hold-race-0001', requestedStart: race.start, customer, selection: shop.selection,
  }, origin, legacyToken);
  assert.equal(legacyDraft.status, 200);

  const contenders = await Promise.allSettled([
    holds.hold(mobileSession, origin, mobile), holds.hold(shopSession, origin, shop),
    request('/api/detailing-flow-sessions/hold', {}, origin, legacyToken).then(result => result.status === 200
      ? {bookingId: result.body.data.bookingId}
      : Promise.reject(Object.assign(new Error('Legacy slot unavailable'), {status: result.status}))),
  ]);
  const winners = contenders.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  assert.equal(winners.length, 1);
  for (const result of contenders) {
    if (result.status === 'rejected') {
      assert.ok(['NOT_AVAILABLE', 'CONFLICT'].includes(result.reason.code) || result.reason.status === 409);
    }
  }
  const {rows: raceRows} = await pool.query(`select booking_id from public.capacity_holds
    where tenant_id=$1 and service_id=$2 and slot_start=$3 and slot_end=$4 and status='active'`, [tenant, service, race.start, race.end]);
  assert.deepEqual(raceRows, [{booking_id: winners[0]!.bookingId}]);
  assert.deepEqual(await persisted(), {holds: 2, moved: 0, payments: 0, permits: 0});

  // Exercise the same pre-authorized RPC on an ordinary losing contender.
  // Its atomic reservation refusal must also remove the private permit.
  const lostMobile = winners[0]!.bookingId !== contenderDrafts[0]!.bookingId;
  const loserToken = lostMobile ? mobileSession : shopSession;
  const loser = lostMobile ? mobile : shop;
  const writer = await pool.connect();
  try {
    await writer.query('begin');
    await writer.query('set local role service_role');
    await assert.rejects(() => writer.query(
      'select public.reserve_detailing_fulfillment_hold($1,$2,$3,$4,$5,$6,$7,$8)',
      [createHash('sha256').update(loserToken).digest('hex'), origin, JSON.stringify(origins),
        loser.idempotencyKey, JSON.stringify(loser.selection), JSON.stringify(loser.customer), loser.requestedStart,
        loser.address ? JSON.stringify(loser.address) : null],
    ), {code: '40001'});
  } finally {
    await writer.query('rollback');
    writer.release();
  }
  assert.deepEqual(await persisted(), {holds: 2, moved: 0, payments: 0, permits: 0});
  await pool.query('select public.release_hold($1)', [held.bookingId]);
  const released = await pool.query('select status,expires_at from public.capacity_holds where id=$1', [held.holdId]);
  assert.equal(released.rows[0]?.status, 'released');
  assert.equal(released.rows[0]?.expires_at.toISOString(), held.expiresAt);
  await assert.rejects(() => holds.hold(sessionToken, origin, input), {code: 'CONFLICT'});
  assert.deepEqual(await persisted(), {holds: 2, moved: 0, payments: 0, permits: 0});

  const independentShop = {...shop, requestedStart: slots[8]!.start};
  const independentShopToken = (await sessionApi.issue(policy.installation, origin)).sessionToken;
  const shopDraft = await drafts.request(independentShopToken, origin, independentShop);
  const shopHold = await holds.hold(independentShopToken, origin, independentShop);
  assert.equal(shopHold.bookingId, shopDraft.bookingId);
  const shopAddress = await pool.query('select address from public.bookings where id=$1 and tenant_id=$2', [shopHold.bookingId, tenant]);
  assert.equal(shopAddress.rows[0]?.address, null);

  const independentLegacy = await request(`/api/detailing-installations/${legacy.installation}/sessions`, {}, origin, '');
  assert.equal(independentLegacy.status, 200);
  const independentLegacyToken = independentLegacy.body.data.sessionToken as string;
  const independentLegacyDraft = await request('/api/detailing-flow-sessions/request', {
    schemaVersion: 1, idempotencyKey: 'legacy-hold-after-v2-0001', requestedStart: slots[12]!.start,
    customer, selection: shop.selection,
  }, origin, independentLegacyToken);
  assert.equal(independentLegacyDraft.status, 200);
  const independentLegacyHold = await request('/api/detailing-flow-sessions/hold', {}, origin, independentLegacyToken);
  assert.equal(independentLegacyHold.status, 200);
  assert.equal(independentLegacyHold.body.data.schemaVersion, 1);
  assert.equal(independentLegacyHold.body.data.bookingId, independentLegacyDraft.body.data.bookingId);
  assert.deepEqual(await persisted(), {holds: 4, moved: 0, payments: 0, permits: 0});
  console.log('PASS Detailing V2 exact address hold/replay, terminal release, closed generic paths, V1/V2 capacity race, and permit rollback');
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await pool.end();
}
