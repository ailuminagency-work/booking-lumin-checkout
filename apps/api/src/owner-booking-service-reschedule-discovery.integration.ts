import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {isIP} from 'node:net';
import {localPool, LOCAL_FIXTURE as fixture} from './fixtures';
import {createDraftWriter} from './draft';
import {createMockPaymentWriter} from './mock-payment';
import {createReservationWriter} from './reservation';
import {createAvailabilityReader, FlowError} from './repository';
import {createOwnerServiceSlotRescheduleDiscovery} from './owner-booking-service-reschedule-discovery';
import {createOwnerServiceSlotRescheduler} from './owner-booking-service-reschedule';

assert.equal(process.env.LOCAL_HARNESS, '1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE, '1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGUSER, 'postgres');
assert.match(process.env.PGPORT ?? '', /^[1-9][0-9]{3,4}$/);
for (const key of ['DATABASE_URL','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS']) {
  assert.equal(process.env[key], undefined);
}
let expectedServer = '127.0.0.1';
if (process.env.GITHUB_ACTIONS === 'true') {
  assert.equal(process.env.CI, 'true');
  assert.equal(process.env.PGPORT, '5432');
  assert.match(process.env.PGDATABASE ?? '', /^lumin_housekeeping_service_move_discovery_[0-9]+_[0-9]+$/);
  assert.equal(process.env.PGPASSWORD, 'postgres');
  expectedServer = process.env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST ?? '';
  assert.equal(isIP(expectedServer), 4);
  assert.match(expectedServer, /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/);
} else {
  assert.match(process.env.PGDATABASE ?? '', /^lumin_housekeeping_service_move_discovery_[a-z0-9_]{1,15}$/);
  assert.equal(process.env.PGPASSWORD, undefined);
  assert.equal(process.env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST, undefined);
}

const pool = localPool();
const {ownerA, staffA, ownerB, tenantA, tenantB, serviceA: serviceId} = fixture;
const draft = createDraftWriter(pool);
const reserve = createReservationWriter(pool);
const pay = createMockPaymentWriter(pool, {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1'});
const discover = createOwnerServiceSlotRescheduleDiscovery(pool);
const ordinaryAvailability = createAvailabilityReader(pool);
const move = createOwnerServiceSlotRescheduler(pool);
const day = new Date(Date.now() + 86400000);
day.setUTCHours(0, 0, 0, 0);
const at = (hour: number) => new Date(day.getTime() + hour * 3600000).toISOString();
const slot = (hour: number) => ({start: at(hour), end: at(hour + 1)});
const window = {from: at(9), to: at(17)};

function rejects(operation: Promise<unknown>, code: string) {
  return assert.rejects(operation, error => error instanceof FlowError && error.code === code);
}

async function seed() {
  const actual = (await pool.query(
    'select current_database() db,current_user role,host(inet_server_addr()) host,inet_server_port() port',
  )).rows;
  assert.deepEqual(actual, [{db: process.env.PGDATABASE, role: 'postgres', host: expectedServer, port: Number(process.env.PGPORT)}]);
  assert.deepEqual((await pool.query('select exists(select 1 from public.tenants) as existing')).rows, [{existing: false}]);
  await pool.query("insert into public.tenants(id,name,slug,timezone,currency) values($1::uuid,'Ordinary service',$1::uuid::text,'UTC','USD'),($2::uuid,'Separate business',$2::uuid::text,'UTC','USD')",
    [tenantA, tenantB]);
  for (const [actor, tenant, role] of [[ownerA, tenantA, 'BUSINESS_OWNER'], [staffA, tenantA, 'BUSINESS_STAFF'], [ownerB, tenantB, 'BUSINESS_OWNER']]) {
    await pool.query('insert into auth.users(id,email) values($1,$2)', [actor, actor + '@example.test']);
    await pool.query('insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,$3)', [tenant, actor, role]);
  }
  await pool.query("insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes) values($1,$2,'Ordinary service','simple','USD',12500,60)",
    [serviceId, tenantA]);
  await pool.query('insert into public.scheduling_policies(tenant_id,service_id,lead_time_minutes,horizon_days,slot_interval_minutes) values($1,$2,0,30,30)',
    [tenantA, serviceId]);
  await pool.query('insert into public.availability_rules(tenant_id,service_id,weekday,start_minute,end_minute,capacity) select $1,$2,d,540,1020,1 from generate_series(0,6) d',
    [tenantA, serviceId]);
}

async function create(hour: number, status: 'confirmed' | 'hold') {
  const key = randomUUID();
  const result = await draft(ownerA, tenantA, {serviceId, slotStart: at(hour), slotEnd: at(hour + 1),
    idempotencyKey: 'reschedule-discovery-' + key, customer: {name: 'Fixture customer', email: key + '@example.test'}});
  await reserve(ownerA, tenantA, result.bookingId);
  if (status === 'confirmed') assert.equal((await pay(ownerA, tenantA, result.bookingId)).state, 'confirmed');
  return result.bookingId;
}

async function snapshot(bookingId: string) {
  const result = await pool.query(
    'select to_jsonb(b) booking, to_jsonb(h) hold, to_jsonb(p) payment, ' +
    '(select count(*)::int from public.booking_state_history s where s.booking_id=b.id) transitions, ' +
    '(select count(*)::int from public.durable_outbox d where d.booking_id=b.id) outbox, ' +
    '(select count(*)::int from public.refunds f where f.booking_id=b.id) refunds, ' +
    '(select count(*)::int from public.service_booking_reschedules r where r.booking_id=b.id) moves ' +
    'from public.bookings b join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id ' +
    'left join public.payments p on p.tenant_id=b.tenant_id and p.id=b.payment_id where b.tenant_id=$1 and b.id=$2',
    [tenantA, bookingId],
  );
  assert.equal(result.rows.length, 1);
  return result.rows[0];
}

try {
  await seed();
  const own = await create(11, 'confirmed');
  const second = await create(13, 'confirmed');
  const pending = await create(15, 'hold');
  const initial = await snapshot(own);
  const secondBefore = await snapshot(second);
  const pendingBefore = await snapshot(pending);
  const query = {bookingId: own, ...window};

  await rejects(discover(staffA, tenantA, query), 'FORBIDDEN');
  await rejects(discover(ownerB, tenantA, query), 'FORBIDDEN');
  await rejects(discover(ownerB, tenantB, query), 'NOT_AVAILABLE');
  await rejects(discover(ownerA, tenantA, {...query, to: at(9)}), 'INVALID_REQUEST');
  assert.deepEqual(await discover(ownerA, tenantA, {bookingId: pending, ...window}),
    {schemaVersion: 1, status: 'unavailable', tenantId: tenantA, bookingId: pending});

  const first = await discover(ownerA, tenantA, query);
  assert.equal(first.status, 'eligible');
  const {slots, ...authority} = first;
  assert.deepEqual(authority, {schemaVersion: 1, status: 'eligible', tenantId: tenantA, bookingId: own,
    serviceId, scheduleRevision: 0, timezone: 'UTC', durationMinutes: 60, currentSlot: slot(11)});
  assert.deepEqual(slots.find(value => value.start === at(11.5)), slot(11.5));
  assert.ok(!slots.some(value => value.start === at(11) || value.start === at(12.5) || value.start === at(13) ||
    value.start === at(14.5) || value.start === at(15)));
  assert.ok(slots.some(value => value.start === at(14)));
  assert.ok(slots.every(value => value.end <= window.to && value.start >= window.from));
  const publicTimes = await ordinaryAvailability(ownerA, tenantA, serviceId, window.from, window.to);
  assert.equal(publicTimes?.slots.some(value => value.start === at(11.5)), false,
    'public availability continues to count the booking being moved');
  assert.deepEqual(await snapshot(own), initial, 'the discovery read changes no booking, capacity or payment state');

  await rejects(move(ownerA, tenantA, {bookingId: own, expectedScheduleRevision: 0, expectedSlot: slot(11),
    destinationStart: at(13)}), 'CONFLICT');
  assert.deepEqual(await snapshot(own), initial, 'a failed destination keeps the original consumed hold and revision');
  const confirmed = await move(ownerA, tenantA, {bookingId: own, expectedScheduleRevision: 0, expectedSlot: slot(11),
    destinationStart: at(11.5)});
  assert.deepEqual(confirmed.slot, slot(11.5));
  const after = await discover(ownerA, tenantA, query);
  assert.equal(after.status, 'eligible');
  assert.deepEqual(after.currentSlot, slot(11.5));
  assert.equal(after.scheduleRevision, 1);
  const current = await snapshot(own);
  assert.equal(current.hold.id, initial.hold.id);
  assert.equal(current.hold.status, 'consumed');
  assert.deepEqual(current.payment, initial.payment);
  assert.equal(current.transitions, initial.transitions);
  assert.equal(current.outbox, initial.outbox);
  assert.equal(current.refunds, initial.refunds);
  assert.equal(current.moves, initial.moves + 1);
  assert.deepEqual(await snapshot(second), secondBefore);
  assert.deepEqual(await snapshot(pending), pendingBefore);

  const boundary = await discover(ownerA, tenantA, {bookingId: own, from: at(14), to: at(15)});
  assert.equal(boundary.status, 'eligible');
  assert.deepEqual(boundary.slots, [slot(14)]);
  const empty = await discover(ownerA, tenantA, {bookingId: own, from: at(2), to: at(3)});
  assert.equal(empty.status, 'eligible');
  assert.deepEqual(empty.slots, []);

  const grants = await pool.query(
    "select role, has_function_privilege(role,'public.owner_service_slot_reschedule_scope(uuid,uuid,uuid)','execute') as granted " +
    "from unnest(array['anon','authenticated','service_role']) as role order by role",
  );
  assert.deepEqual(grants.rows, [{role: 'anon', granted: false}, {role: 'authenticated', granted: false}, {role: 'service_role', granted: true}]);

  await pool.query('delete from public.scheduling_policies where tenant_id=$1 and service_id=$2', [tenantA, serviceId]);
  assert.deepEqual(await discover(ownerA, tenantA, query),
    {schemaVersion: 1, status: 'unavailable', tenantId: tenantA, bookingId: own});
  console.log('OWNER SERVICE RESCHEDULE DISCOVERY PASS');
} finally {
  await pool.end();
}
