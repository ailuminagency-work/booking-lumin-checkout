import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {LOCAL_FIXTURE as fixture, localPool} from './fixtures';
import {housekeeping} from './housekeeping-persisted-fixture';
import {createDraftWriter} from './draft';
import {createReservationWriter} from './reservation';
import {createMockPaymentWriter} from './mock-payment';
import {createAvailabilityReader, FlowError} from './repository';
import {createOwnerServiceSlotRescheduler} from './owner-booking-service-reschedule';

// Use the guarded, real V9 and rental fixtures to prove these distinct
// authorities retain their original schedules. No provider or external I/O.
assert.equal(process.env.LOCAL_HARNESS, '1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE, '1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGUSER, 'postgres');
assert.match(process.env.PGDATABASE ?? '', /^lumin_housekeeping_service_move_[a-z0-9_]{1,25}$/);
assert.match(process.env.PGPORT ?? '', /^[1-9][0-9]{3,4}$/);
for (const key of ['DATABASE_URL','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS']) {
  assert.equal(process.env[key], undefined);
}
await import('./housekeeping-persisted.integration');
await import('./phase-a-rental-http.integration');

const pool = localPool();
const {tenantId, serviceId} = housekeeping;
const {ownerA, staffA, ownerB, tenantB} = fixture;
const move = createOwnerServiceSlotRescheduler(pool);
const draft = createDraftWriter(pool);
const reserve = createReservationWriter(pool);
const pay = createMockPaymentWriter(pool, {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1'});
const availability = createAvailabilityReader(pool);
const day = new Date(Date.now()+86400000);
day.setUTCHours(0, 0, 0, 0);
const time = (hour: number) => new Date(day.getTime()+hour*3600000).toISOString();
const slot = (hour: number) => ({start: time(hour), end: time(hour+1)});
const request = (bookingId: string, originalHour: number, destinationHour: number, expectedScheduleRevision = 0) => ({
  bookingId, expectedScheduleRevision, expectedSlot: slot(originalHour), destinationStart: time(destinationHour),
});
const reject = (operation: Promise<unknown>, code: string) =>
  assert.rejects(operation, (error: unknown) => error instanceof FlowError && error.code === code);

async function create(hour: number, confirmed: boolean) {
  const key = randomUUID();
  const booking = await draft(ownerA, tenantId, {
    serviceId, slotStart: time(hour), slotEnd: time(hour+1), idempotencyKey: 'slot-move-'+key,
    customer: {name: 'Service move fixture', email: 'service-move-'+key+'@example.test'},
  });
  if (confirmed) {
    await reserve(ownerA, tenantId, booking.bookingId);
    assert.equal((await pay(ownerA, tenantId, booking.bookingId)).state, 'confirmed');
  }
  return booking.bookingId;
}

async function snapshot(bookingId: string) {
  const result = await pool.query(`
    select to_jsonb(b) as booking,
      (select to_jsonb(h) from public.capacity_holds h where h.booking_id=b.id) as hold,
      (select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') from public.payments p where p.booking_id=b.id) as payments,
      (select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') from public.refunds r where r.booking_id=b.id) as refunds,
      (select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') from public.booking_state_history x where x.booking_id=b.id) as states,
      (select coalesce(jsonb_agg(to_jsonb(o) order by o.id),'[]') from public.durable_outbox o where o.booking_id=b.id) as outbox,
      (select coalesce(jsonb_agg(to_jsonb(m) order by m.schedule_revision),'[]') from public.service_booking_reschedules m where m.booking_id=b.id) as moves
    from public.bookings b where b.id=$1::uuid
  `, [bookingId]);
  assert.equal(result.rowCount, 1);
  return result.rows[0];
}

function immutableBookingColumns(booking: Record<string, unknown>) {
  const {slot_start, slot_end, updated_at, ...unchanged} = booking;
  return unchanged;
}

async function availableHours() {
  const offered = await availability(ownerA, tenantId, serviceId, time(0), time(23));
  assert.ok(offered);
  return new Set(offered.slots.map(value => value.start));
}

try {
  const first = await create(11, true), second = await create(13, true);
  const firstBefore = await snapshot(first), secondBefore = await snapshot(second);
  await assert.rejects(
    pool.query('update public.bookings set slot_start=$1::timestamptz,slot_end=$2::timestamptz where id=$3::uuid', [time(15), time(16), first]),
    {code: '40001'},
  );
  assert.deepEqual(await snapshot(first), firstBefore, 'the existing booking guard requires an exact consumed hold');
  const activeDraft = await create(16, false);
  await reserve(ownerA, tenantId, activeDraft);
  const activeBefore = await snapshot(activeDraft);
  await reject(move(staffA, tenantId, request(first, 11, 15)), 'FORBIDDEN');
  await reject(move(ownerB, tenantId, request(first, 11, 15)), 'FORBIDDEN');
  await reject(move(ownerB, tenantB, request(first, 11, 15)), 'NOT_AVAILABLE');
  await reject(move(ownerA, tenantId, request(first, 10, 15)), 'CONFLICT');
  await reject(move(ownerA, tenantId, request(first, 11, 6)), 'NOT_AVAILABLE');
  await reject(move(ownerA, tenantId, request(activeDraft, 16, 15)), 'CONFLICT');
  await reject(move(ownerA, tenantId, request(first, 11, 16)), 'CONFLICT');
  assert.deepEqual(await snapshot(first), firstBefore, 'a full target must restore the original booking, hold and evidence');
  assert.deepEqual(await snapshot(activeDraft), activeBefore);

  const offeredBefore = await availableHours();
  assert.ok(!offeredBefore.has(time(11)) && !offeredBefore.has(time(13)) && offeredBefore.has(time(15)));
  const attempts = await Promise.allSettled([
    move(ownerA, tenantId, request(first, 11, 15)),
    move(ownerA, tenantId, request(second, 13, 15)),
  ]);
  assert.deepEqual(attempts.map(value => value.status).sort(), ['fulfilled','rejected']);
  const winner = attempts.find(value => value.status === 'fulfilled');
  const loser = attempts.find(value => value.status === 'rejected');
  assert.ok(winner?.status === 'fulfilled' && loser?.status === 'rejected');
  assert.ok(loser.reason instanceof FlowError && loser.reason.code === 'CONFLICT');
  const winnerId = winner.value.bookingId;
  const [winningOriginal, winningBefore] = winnerId === first ? [11, firstBefore] : [13, secondBefore];
  const [loserId, losingOriginal, losingBefore] = winnerId === first ? [second, 13, secondBefore] : [first, 11, firstBefore];
  assert.deepEqual(winner.value.originalSlot, slot(winningOriginal));
  assert.deepEqual(winner.value.slot, slot(15));
  assert.equal(winner.value.scheduleRevision, 1);
  const won = await snapshot(winnerId);
  assert.equal(won.hold.id, winningBefore.hold.id);
  assert.equal(won.hold.status, 'consumed');
  assert.equal(new Date(won.hold.slot_start).toISOString(), time(15));
  assert.equal(new Date(won.hold.slot_end).toISOString(), time(16));
  assert.equal(new Date(won.booking.slot_start).toISOString(), time(15));
  assert.equal(new Date(won.booking.slot_end).toISOString(), time(16));
  assert.deepEqual(immutableBookingColumns(won.booking), immutableBookingColumns(winningBefore.booking));
  for (const key of ['payments','refunds','states','outbox']) assert.deepEqual(won[key], winningBefore[key]);
  assert.equal(won.moves.length, 1);
  assert.equal(won.moves[0].actor_id, ownerA);
  assert.equal(new Date(won.moves[0].original_start).toISOString(), time(winningOriginal));
  assert.equal(new Date(won.moves[0].destination_start).toISOString(), time(15));
  assert.deepEqual(await snapshot(loserId), losingBefore);
  const offeredAfter = await availableHours();
  assert.ok(offeredAfter.has(time(winningOriginal)) && !offeredAfter.has(time(losingOriginal)) && !offeredAfter.has(time(15)));
  await reject(move(ownerA, tenantId, request(winnerId, winningOriginal, 14)), 'CONFLICT');

  const v9 = (await pool.query(`
    select b.id,b.slot_start,b.slot_end from public.bookings b
    join public.paid_journey_customer_field_requests r on r.booking_id=b.id and r.tenant_id=b.tenant_id
    where b.tenant_id=$1 and b.state='confirmed'
  `, [tenantId])).rows[0];
  assert.ok(v9);
  const v9Before = await snapshot(v9.id);
  await reject(move(ownerA,tenantId,{
    bookingId:v9.id,expectedScheduleRevision:0,expectedSlot:{start:new Date(v9.slot_start).toISOString(),end:new Date(v9.slot_end).toISOString()},destinationStart:time(14),
  }), 'UNSUPPORTED_CONFIG');
  assert.deepEqual(await snapshot(v9.id),v9Before);
  const rental = (await pool.query(`
    select b.id,b.tenant_id,b.slot_start,b.slot_end,m.user_id
    from public.bookings b join public.services s on s.tenant_id=b.tenant_id and s.id=(b.selection->>'serviceId')::uuid
    join public.tenant_members m on m.tenant_id=b.tenant_id and m.role='BUSINESS_OWNER'
    where s.archetype='rental' and b.state='confirmed'
  `)).rows[0];
  assert.ok(rental);
  const rentalBefore = await snapshot(rental.id);
  await reject(move(rental.user_id,rental.tenant_id,{
    bookingId:rental.id,expectedScheduleRevision:0,expectedSlot:{start:new Date(rental.slot_start).toISOString(),end:new Date(rental.slot_end).toISOString()},destinationStart:time(14),
  }), 'UNSUPPORTED_CONFIG');
  assert.deepEqual(await snapshot(rental.id),rentalBefore);
  assert.deepEqual(await snapshot(winnerId),won);

  const grants = await pool.query(`
    select has_function_privilege('authenticated','lumin.reschedule_owner_service_slot(uuid,uuid,uuid,bigint,timestamptz,timestamptz,timestamptz,timestamptz,integer)','execute') as browser_execute,
      has_table_privilege('service_role','public.service_booking_reschedules','update') as audit_update,
      (select count(*)::integer from public.service_booking_reschedules) as move_count
  `);
  assert.deepEqual(grants.rows,[{browser_execute:false,audit_update:false,move_count:1}]);

  const waiting = await create(14, false);
  const waitingBefore = await snapshot(waiting);
  const [shifted, reserved] = await Promise.allSettled([
    move(ownerA, tenantId, request(loserId, losingOriginal, 14)),
    reserve(ownerA, tenantId, waiting),
  ]);
  assert.deepEqual([shifted.status, reserved.status].sort(), ['fulfilled','rejected']);
  const moveWon = shifted.status === 'fulfilled';
  const refused = moveWon ? reserved : shifted;
  assert.ok(refused.status === 'rejected' && refused.reason instanceof FlowError && refused.reason.code === 'CONFLICT');
  const finalBookings = await Promise.all([snapshot(loserId), snapshot(waiting)]);
  const [changedBooking, offeredBooking] = finalBookings;
  assert.ok(changedBooking && offeredBooking);
  if (moveWon) {
    assert.equal(changedBooking.hold.id, losingBefore.hold.id);
    assert.equal(changedBooking.hold.status, 'consumed');
    assert.equal(new Date(changedBooking.hold.slot_start).toISOString(), time(14));
    assert.deepEqual(changedBooking.payments, losingBefore.payments);
    assert.deepEqual(changedBooking.states, losingBefore.states);
    assert.deepEqual(changedBooking.refunds, losingBefore.refunds);
    assert.deepEqual(changedBooking.outbox, losingBefore.outbox);
    assert.deepEqual(offeredBooking, waitingBefore);
  } else {
    assert.deepEqual(changedBooking, losingBefore);
    assert.equal(offeredBooking.booking.state, 'draft');
    assert.equal(offeredBooking.hold.status, 'active');
    assert.equal(new Date(offeredBooking.hold.slot_start).toISOString(), time(14));
    assert.deepEqual(offeredBooking.payments, []);
  }
  assert.ok(!(await availableHours()).has(time(14)));

  const originalWinningRequest = request(winnerId, winningOriginal, 15);
  const returned = await move(ownerA, tenantId, request(winnerId, 15, winningOriginal, winner.value.scheduleRevision));
  assert.equal(returned.scheduleRevision, 2);
  const backAtOriginal = await snapshot(winnerId);
  assert.equal(new Date(backAtOriginal.booking.slot_start).toISOString(), time(winningOriginal));
  assert.deepEqual(backAtOriginal.moves.map((entry: {schedule_revision: number})=>entry.schedule_revision),[1,2]);
  await reject(move(ownerA, tenantId, originalWinningRequest), 'CONFLICT');
  assert.deepEqual(await snapshot(winnerId), backAtOriginal);
  const fresh = await move(ownerA, tenantId, request(winnerId, winningOriginal, 15, returned.scheduleRevision));
  assert.equal(fresh.scheduleRevision, 3);
  const movedAgain = await snapshot(winnerId);
  assert.deepEqual(movedAgain.moves.map((entry: {schedule_revision: number})=>entry.schedule_revision),[1,2,3]);
  assert.deepEqual(movedAgain.payments, winningBefore.payments);
  assert.deepEqual(movedAgain.states, winningBefore.states);
  console.log('PASS a move back to the same times rejects the stale original revision and accepts a newly authorized revision');
  console.log('PASS service reschedule shares the last slot with canonical new reservations; exactly one succeeds');
  console.log('PASS service-only reschedule: one destination winner, old capacity freed, losing hold unchanged, V9/rental/staff/stale refused, finance/outbox unchanged');
} finally {
  await pool.end();
}