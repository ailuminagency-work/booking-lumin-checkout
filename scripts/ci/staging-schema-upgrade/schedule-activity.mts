import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type {Pool} from 'pg';
import {OwnerBookingScheduleActivity} from '@lumin/contracts';
import {createDraftWriter} from '../../../apps/api/src/draft';
import {LOCAL_FIXTURE, localIdentity} from '../../../apps/api/src/fixtures';
import {housekeeping} from '../../../apps/api/src/housekeeping-persisted-fixture';
import {createFlowHttpServer} from '../../../apps/api/src/http';
import {createMockPaymentWriter} from '../../../apps/api/src/mock-payment';
import {createOwnerBookingScheduleActivityReader} from '../../../apps/api/src/owner-booking-schedule-activity';
import {createOwnerServiceSlotRescheduler} from '../../../apps/api/src/owner-booking-service-reschedule';
import {createFlowRepository} from '../../../apps/api/src/repository';
import {createReservationWriter} from '../../../apps/api/src/reservation';

export async function verifyScheduleActivityUpgrade<Checkpoint>(pool: Pool, applyCheckpoint: () => Promise<Checkpoint>) {
  const {tenantId, serviceId, ownerOrigin} = housekeeping;
  const {ownerA, ownerToken, staffToken, otherOwnerToken, tenantB} = LOCAL_FIXTURE;
  const day = new Date(Date.now() + 86_400_000);
  const at = (hour: number) => {
    const time = new Date(day);
    time.setUTCHours(hour, 0, 0, 0);
    return time.toISOString();
  };
  const expectedSlot = {start: at(10), end: at(11)};
  const booked = await createDraftWriter(pool)(ownerA, tenantId, {
    serviceId, slotStart: expectedSlot.start, slotEnd: expectedSlot.end, idempotencyKey: randomUUID(),
    customer: {name: 'Schedule upgrade fixture', email: 'schedule-upgrade@example.test'},
  });
  const bookingId = booked.bookingId;
  await createReservationWriter(pool)(ownerA, tenantId, bookingId);
  const paid = await createMockPaymentWriter(pool, {
    BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1',
  })(ownerA, tenantId, bookingId);
  assert.equal(paid.state, 'confirmed');
  const moved = await createOwnerServiceSlotRescheduler(pool)(ownerA, tenantId, {
    bookingId, expectedScheduleRevision: 0, expectedSlot, destinationStart: at(12),
  });
  assert.equal(moved.scheduleRevision, 1);
  assert.equal(moved.slot.start, at(12));

  const snapshot = async () => (await pool.query(
    `select to_jsonb(b) booking,
      (select jsonb_agg(to_jsonb(move) order by schedule_revision)
        from public.service_booking_reschedules move where move.tenant_id=b.tenant_id and move.booking_id=b.id) moves,
      (select jsonb_agg(to_jsonb(p) order by id)
        from public.payments p where p.tenant_id=b.tenant_id and p.booking_id=b.id) payments,
      (select jsonb_agg(to_jsonb(h) order by id)
        from public.capacity_holds h where h.tenant_id=b.tenant_id and h.booking_id=b.id) holds
      from public.bookings b where b.tenant_id=$1 and b.id=$2`,
    [tenantId, bookingId],
  )).rows;
  const before = await snapshot();
  assert.equal(before.length, 1);
  assert.equal(before[0].moves.length, 1, 'The new activity reader must read a movement saved before 0160');
  const authorizationLimits = async () => {
    const {rows: [grants]} = await pool.query(`
      select
        has_table_privilege('anon','public.service_booking_reschedules','SELECT') anon_table,
        has_table_privilege('authenticated','public.service_booking_reschedules','SELECT') member_table,
        has_table_privilege('service_role','public.service_booking_reschedules','SELECT') server_table,
        has_function_privilege('anon','lumin.owner_booking_schedule_activity(uuid,uuid,uuid)','EXECUTE') anon_execute,
        has_function_privilege('authenticated','lumin.owner_booking_schedule_activity(uuid,uuid,uuid)','EXECUTE') member_execute,
        has_function_privilege('service_role','lumin.owner_booking_schedule_activity(uuid,uuid,uuid)','EXECUTE') server_execute
    `);
    assert.deepEqual(grants, {
      anon_table: false, member_table: false, server_table: false,
      anon_execute: false, member_execute: false, server_execute: true,
    });
  };
  const server = createFlowHttpServer({
    repository: createFlowRepository(pool), ownerOrigins: [ownerOrigin], customerOrigins: [],
    authenticateOwner: localIdentity, ownerBookingScheduleActivity: createOwnerBookingScheduleActivityReader(pool),
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const apiOrigin = 'http://127.0.0.1:' + address.port;
    async function read(token: string, tenant = tenantId) {
      const url = new URL('/api/bookings/schedule-activity', apiOrigin);
      url.search = new URLSearchParams({tenantId: tenant, bookingId}).toString();
      const http = await fetch(url, {
        headers: {origin: ownerOrigin, authorization: 'Bearer ' + token},
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      return {status: http.status, data: await http.json(), cache: http.headers.get('cache-control')};
    }
    assert.deepEqual(await read(ownerToken), {
      status: 422, data: {ok: false, code: 'UNSUPPORTED_CONFIG'}, cache: 'no-store',
    });
    const schema = await applyCheckpoint();
    await authorizationLimits();
    const outcome = await read(ownerToken);
    assert.equal(outcome.status, 200);
    assert.equal(outcome.cache, 'no-store');
    assert.equal(outcome.data.ok, true);
    const activity = OwnerBookingScheduleActivity.parse(outcome.data.data);
    assert.deepEqual(activity, {
      schemaVersion: 1, tenantId, bookingId,
      events: [{
        revision: 1, previousStart: expectedSlot.start, newStart: moved.slot.start, recordedAt: moved.rescheduledAt,
      }],
      hasOlderEvents: false,
    });
    assert.equal((await read(staffToken)).status, 403);
    assert.equal((await read(otherOwnerToken)).status, 403);
    assert.equal((await read(otherOwnerToken, tenantB)).status, 404);
    assert.deepEqual(await snapshot(), before, 'Activity reads and 0160 must preserve the booking, move, hold and payment');
    return {
      schema, booking: {bookingId, state: paid.state, source: 'pre-migration owner reschedule'},
      savedMoves: before[0].moves.length, event: activity.events[0],
      readBefore: 'UNSUPPORTED_CONFIG', readAfter: 'recorded', ownerAndTenantScoped: true,
      ledgerUnchanged: true, serverExecuteOnly: true,
    };
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
}
