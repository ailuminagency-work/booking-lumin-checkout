import assert from 'node:assert/strict';
import {once} from 'node:events';
import {LOCAL_FIXTURE, localIdentity, localPool, seedLocalFixtures} from './fixtures';
import {createFlowHttpServer} from './http';
import {createOwnerBookingPeriodCountsReader} from './owner-booking-period-counts';
import {createFlowRepository} from './repository';

const pool = localPool();
const fixture = LOCAL_FIXTURE;
const portalOrigin = 'https://portal-dashboard-fixture.example.test';
let currentInstant = new Date('2026-03-08T16:00:00Z');
const server = createFlowHttpServer({
  repository: createFlowRepository(pool),
  authenticateOwner: localIdentity,
  ownerOrigins: [portalOrigin],
  customerOrigins: [],
  ownerBookingPeriodCounts: createOwnerBookingPeriodCountsReader(pool, () => currentInstant),
});

try {
  assert.match(process.env.PGDATABASE ?? '', /^lumin_dashboard_counts_[a-z0-9_]+$/);
  await seedLocalFixtures(pool);
  await pool.query("update public.tenants set timezone = 'America/Los_Angeles' where id = any($1::uuid[])", [[fixture.tenantA, fixture.tenantB]]);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const {port} = address;
  let requestNumber = 0;
  async function get(tenant: string, token?: string, query = '', origin = portalOrigin) {
    const index = ++requestNumber;
    try {
      return await fetch('http://127.0.0.1:'+port+'/api/bookings/dashboard-counts?tenantId='+tenant+query, {
        headers: {origin, ...(token ? {authorization: 'Bearer '+token} : {})},
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
    } catch (cause) {
      throw new Error('Dashboard fixture request '+index+' did not complete.', {cause});
    }
  }

  const empty = await get(fixture.tenantA, fixture.ownerToken);
  assert.equal(empty.status, 200);
  const zero = {confirmed: 0, completed: 0, cancelled: 0};
  assert.deepEqual((await empty.json()).data, {
    tenantId: fixture.tenantA, timezone: 'America/Los_Angeles', localDate: '2026-03-08',
    today: zero, week: zero, month: zero,
  });
  // Spring-forward Sunday begins at 08:00Z and ends at 07:00Z after the clock changes.
  const rows = [
    ['2026-03-08T07:59:59Z', 'completed'],
    ['2026-03-08T08:00:00Z', 'confirmed'],
    ['2026-03-08T09:30:00Z', 'cancelled'],
    ['2026-03-09T06:59:59Z', 'completed'],
    ['2026-03-09T07:00:00Z', 'confirmed'],
    ['2026-03-02T08:00:00Z', 'cancelled'],
    ['2026-03-01T08:00:00Z', 'confirmed'],
    ['2026-04-01T07:00:00Z', 'cancelled'],
    ['2026-03-08T12:00:00Z', 'draft'],
    ['2026-03-08T12:00:00Z', 'pending_payment'],
    ['2026-03-08T12:00:00Z', 'failed'],
    ['2026-03-08T12:00:00Z', 'refunded'],
    ...Array.from({length: 103}, () => ['2026-03-08T10:00:00Z', 'confirmed']),
  ];
  await pool.query(`
    insert into public.bookings(tenant_id,reference,idempotency_key,slot_start,slot_end,state)
    select $1, 'LMN-COUNT-' || sequence, 'dashboard-counts-fixture-' || sequence, slot,
      slot + interval '30 minutes', state
    from unnest($2::timestamptz[], $3::text[]) with ordinality appointments(slot,state,sequence)
  `, [fixture.tenantA, rows.map(row => row[0]), rows.map(row => row[1])]);
  await pool.query(`
    insert into public.bookings(tenant_id,reference,idempotency_key,slot_start,slot_end,state)
    values ($1,'LMN-COUNT-OTHER','dashboard-counts-other-booking','2026-03-08T10:00:00Z','2026-03-08T10:30:00Z','confirmed')
  `, [fixture.tenantB]);
  const response = await get(fixture.tenantA, fixture.ownerToken);
  assert.equal(response.status, 200);
  const expected = {
    tenantId: fixture.tenantA, timezone: 'America/Los_Angeles', localDate: '2026-03-08',
    today: {confirmed: 104, completed: 1, cancelled: 1},
    week: {confirmed: 104, completed: 2, cancelled: 2},
    month: {confirmed: 106, completed: 2, cancelled: 2},
  };
  assert.deepEqual((await response.json()).data, expected);
  const staff = await get(fixture.tenantA, fixture.staffToken);
  assert.equal(staff.status, 200);
  assert.deepEqual((await staff.json()).data, expected);
  assert.equal((await get(fixture.tenantB, fixture.ownerToken)).status, 403);
  assert.equal((await get(fixture.tenantA)).status, 401);
  assert.equal((await get(fixture.tenantA, fixture.ownerToken, '&from=2026-03-01')).status, 400);
  assert.equal((await get(fixture.tenantA, fixture.ownerToken, '', 'https://other.example.test')).status, 403);
  await pool.query("update public.tenants set timezone = 'America/Havana' where id = $1", [fixture.tenantA]);
  await pool.query(`
    insert into public.bookings(tenant_id,reference,idempotency_key,slot_start,slot_end,state)
    values
      ($1,'LMN-FALL-1','dashboard-counts-fall-first','2026-11-01T04:30:00Z','2026-11-01T04:45:00Z','confirmed'),
      ($1,'LMN-FALL-2','dashboard-counts-fall-second','2026-11-01T05:30:00Z','2026-11-01T05:45:00Z','confirmed'),
      ($1,'LMN-FALL-3','dashboard-counts-fall-prior','2026-11-01T03:59:00Z','2026-11-01T04:10:00Z','cancelled')
  `, [fixture.tenantA]);
  // In Havana both November 1 00:30 instants belong to the new day and month.
  currentInstant = new Date('2026-11-01T16:00:00Z');
  const fall = await get(fixture.tenantA, fixture.ownerToken);
  assert.equal(fall.status, 200);
  assert.deepEqual((await fall.json()).data, {
    tenantId: fixture.tenantA, timezone: 'America/Havana', localDate: '2026-11-01',
    today: {confirmed: 2, completed: 0, cancelled: 0},
    week: {confirmed: 2, completed: 0, cancelled: 1},
    month: {confirmed: 2, completed: 0, cancelled: 0},
  });
  currentInstant = new Date('2026-10-31T16:00:00Z');
  const priorDay = await get(fixture.tenantA, fixture.ownerToken);
  assert.equal(priorDay.status, 200);
  assert.deepEqual((await priorDay.json()).data.today, {confirmed: 0, completed: 0, cancelled: 1});
  console.log('PASS owner dashboard zero, business-local day/week/month across spring forward and repeated midnight, uncapped count, role, origin and input contract');
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
}
