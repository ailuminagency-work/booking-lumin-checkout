import assert from 'node:assert/strict';
import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http';
import {isIP} from 'node:net';
import {pathToFileURL} from 'node:url';
import type {Pool, PoolClient} from 'pg';
import {PaidJourneyCustomerFieldForm} from '@lumin/workflow';
import {LOCAL_FIXTURE, localIdentity, localPool} from './fixtures';
import {createFlowHttpServer} from './http';
import {createAvailabilityReader, createFlowRepository, createTenantProfileReader} from './repository';
import {createBusinessApi} from './business';
import {createOwnerBookingDetailReader, createOwnerBookingsListReader} from './owner-bookings';
import {createOwnerBookingCancelWriter} from './owner-booking-cancel';
import {createBookingFormAnswersReader} from './booking-form-answers';
import {createOwnerBookingPaymentSummaryReader} from './owner-booking-payment-summary';
import {createOwnerBookingTestReceiptReader} from './owner-booking-test-receipt';
import {createPaidJourneyCustomerFieldDraftOperations} from './paid-journey-customer-field-draft';
import {createPaidJourneyCustomerFieldPublicationOperations, PaidJourneyCustomerFieldPublicationReceipt} from './paid-journey-customer-field-publication';
import {createPaidJourneyCustomerFieldPublicReader} from './paid-journey-customer-field-public-reader';
import {createPaidJourneyCustomerFieldSessionIssuer} from './paid-journey-customer-field-session';
import {createPaidJourneyCustomerFieldSessionReader} from './paid-journey-customer-field-session-read';
import {createPaidJourneyCustomerFieldAvailabilityReader} from './paid-journey-customer-field-availability';
import {createPaidJourneyCustomerFieldHoldWriter} from './paid-journey-customer-field-hold';
import {createPaidJourneyCustomerFieldMockPaymentWriter} from './paid-journey-customer-field-payment';
import {createPaidJourneyCustomerFieldPaymentStatusReader} from './paid-journey-customer-field-payment-status';
import {createPaidJourneyCustomerFieldPaymentRecoveryApi} from './paid-journey-customer-field-payment-recovery';
import {createOwnerBookingPeriodCountsReader} from './owner-booking-period-counts';
import {createOwnerServiceSlotRescheduleDiscovery} from './owner-booking-service-reschedule-discovery';
import {createOwnerServiceSlotRescheduler} from './owner-booking-service-reschedule';
import {createDraftWriter} from './draft';
import {createReservationWriter} from './reservation';
import {createMockPaymentWriter} from './mock-payment';

const local = LOCAL_FIXTURE;
export const housekeeping = {
  tenantId: local.tenantA,
  serviceId: local.serviceA,
  flowId: 'a3100000-0000-4000-8000-000000000009',
  ownerOrigin: 'https://ordered-portal-reference.example.test',
  checkoutOrigin: 'https://ordered-checkout-reference.example.test',
  businessName: 'Housekeeping Acceptance',
  serviceName: 'Standard Housekeeping',
  price: {amount: 12500, currency: 'USD'},
  durationMinutes: 60,
  formName: 'Housekeeping customer journey',
  question: {label: 'Entry instructions', value: 'Please use the side entrance'},
  credentials: {email: 'housekeeping-owner@example.test', password: 'booking-lumin-local-fixture'},
  ownerToken: local.ownerToken,
};

export const housekeepingForm = PaidJourneyCustomerFieldForm.parse({
  name: housekeeping.formName,
  presentation: {accentColor: '#0e7490', layout: 'compact'},
  journey: {
    schemaVersion: 1,
    stages: [
      {id: 'service', kind: 'service', label: 'Service', enabled: true},
      {id: 'options', kind: 'options', label: 'Options', enabled: false},
      {id: 'schedule', kind: 'schedule', label: 'Schedule', enabled: true},
      {id: 'information', kind: 'information', label: 'Your information', enabled: true},
      {id: 'review_payment', kind: 'review_payment', label: 'Review and payment', enabled: true},
      {id: 'confirmation', kind: 'confirmation', label: 'Confirmation', enabled: true},
    ],
  },
  customerFields: [{id: 'custom_entry', kind: 'text', label: housekeeping.question.label, required: true, maxLength: 100}],
  fieldBindings: [{fieldId: 'custom_entry', stageId: 'information'}],
});

function fixturePool() {
  const env = process.env;
  assert.equal(env.PGHOST, '127.0.0.1');
  assert.equal(env.PGUSER, 'postgres');
  assert.match(env.PGPORT ?? '', /^[1-9][0-9]{3,4}$/);
  assert.ok(Number(env.PGPORT) <= 65535);
  assert.match(env.PGDATABASE ?? '', /^lumin_housekeeping_[a-z0-9_]{1,43}$/);
  assert.ok(['', 'postgres'].includes(env.PGPASSWORD ?? ''), 'only disposable test authentication');
  for (const key of ['DATABASE_URL', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS']) {
    assert.equal(env[key], undefined);
  }
  let serverHost = '127.0.0.1';
  if (env.GITHUB_ACTIONS === 'true') {
    assert.equal(env.CI, 'true');
    assert.equal(env.PGPORT, '5432');
    assert.match(env.PGDATABASE ?? '', /^lumin_housekeeping_(?:service_move_)?[0-9]+_[0-9]+$/);
    serverHost = env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST ?? '';
    assert.equal(isIP(serverHost), 4);
    assert.match(serverHost, /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/);
  } else {
    assert.equal(env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST, undefined);
  }
  return {pool: localPool(), serverHost};
}

async function seed(pool: Pool, serverHost: string) {
  const actual = await pool.query('select current_database() db,current_user role,host(inet_server_addr()) host,inet_server_port() port');
  assert.deepEqual(actual.rows, [{db: process.env.PGDATABASE, role: 'postgres', host: serverHost, port: Number(process.env.PGPORT)}]);
  assert.equal((await pool.query('select count(*)::int count from public.tenants')).rows[0].count, 0, 'fresh disposable database required');
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const [actor, tenantId, name, email] of [
      [local.ownerA, local.tenantA, housekeeping.businessName, housekeeping.credentials.email],
      [local.ownerB, local.tenantB, 'Separate business', 'other-housekeeping-owner@example.test'],
    ]) {
      await client.query('insert into auth.users(id,email) values($1,$2)', [actor, email]);
      await client.query("insert into public.tenants(id,name,slug,timezone,currency) values($1,$2,$3,'UTC','USD')", [tenantId, name, tenantId]);
      await client.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER')", [tenantId, actor]);
      await client.query('select public.initialize_staging_business_profile($1,$2,$3,$4)', [actor, tenantId, 'HOUSEKEEPING', 'test_housekeeping_'+actor]);
    }
    await client.query('insert into auth.users(id,email) values($1,$2)', [local.staffA, 'housekeeping-staff@example.test']);
    await client.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')", [local.tenantA, local.staffA]);
    const {tenantId, serviceId, serviceName, price, durationMinutes} = housekeeping;
    await client.query("insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes) values($1,$2,$3,'simple',$4,$5,$6)", [serviceId, tenantId, serviceName, price.currency, price.amount, durationMinutes]);
    await client.query('insert into public.scheduling_policies(tenant_id,service_id,lead_time_minutes,horizon_days,slot_interval_minutes) values($1,$2,0,30,60)', [tenantId, serviceId]);
    await client.query('insert into public.availability_rules(tenant_id,service_id,weekday,start_minute,end_minute,capacity) select $1,$2,n,540,1020,1 from generate_series(0,6)n', [tenantId, serviceId]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

function respond(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(data));
}

async function authorizeFixtureUser(request: IncomingMessage) {
  let body = '';
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 1024) return false;
  }
  try {
    const input = JSON.parse(body);
    return input?.email === housekeeping.credentials.email && input?.password === housekeeping.credentials.password;
  } catch {
    return false;
  }
}

// Browser fixture only. Simulates the transport envelope of the few Supabase reads
// the Portal uses. The SELECTs still run in PostgreSQL as the signed-in RLS actor.
function createFixtureIdentity(pool: Pool) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.headers.origin !== housekeeping.ownerOrigin) return respond(response, 403, {error: 'origin'});
    response.setHeader('Access-Control-Allow-Origin', housekeeping.ownerOrigin);
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, apikey, Content-Type'});
      response.end();
      return;
    }
    if (request.method === 'POST' && url.pathname === '/auth/v1/token' && url.search === '?grant_type=password') {
      return await authorizeFixtureUser(request) ? respond(response, 200, {access_token: local.ownerToken}) : respond(response, 401, {error: 'credentials'});
    }
    if (request.method !== 'GET' || request.headers.authorization !== 'Bearer '+local.ownerToken) return respond(response, 401, {error: 'identity'});
    if (url.pathname === '/auth/v1/user') return respond(response, 200, {id: local.ownerA});
    const tenant = 'eq.'+local.tenantA;
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await pool.connect();
      await client.query('begin read only');
      await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub: local.ownerA, role: 'authenticated'})]);
      const select = url.searchParams.get('select');
      let rows: unknown[];
      if (url.pathname === '/rest/v1/tenant_members' && url.searchParams.get('user_id') === 'eq.'+local.ownerA) {
        rows = (await client.query('select tenant_id,role from public.tenant_members where user_id=$1', [local.ownerA])).rows;
      } else if (url.pathname === '/rest/v1/services' && url.searchParams.get('tenant_id') === tenant) {
        const fields = select === 'id,tenant_id,name' ? 'id,tenant_id,name' : 'id,tenant_id,name,currency,duration_minutes,base_price::int,active';
        rows = (await client.query(`select ${fields} from public.services where tenant_id=$1 and archetype='simple' and ($2::boolean is false or active) order by name`, [local.tenantA, url.searchParams.get('active') === 'eq.true'])).rows;
      } else if (url.pathname === '/rest/v1/bookings' && url.searchParams.get('tenant_id') === tenant && select === 'id,tenant_id,reference,state,slot_start,created_at') {
        rows = (await client.query('select id,tenant_id,reference,state,slot_start,created_at from public.bookings where tenant_id=$1 order by created_at desc limit 100', [local.tenantA])).rows;
      } else if (url.pathname === '/rest/v1/bookings' && url.searchParams.get('tenant_id') === tenant && /^eq\.[0-9a-f-]{36}$/.test(url.searchParams.get('id') ?? '') && select?.includes('history:booking_state_history(')) {
        rows = (await client.query(`
          select b.id,b.tenant_id,b.reference,b.state,b.slot_start,b.slot_end,b.created_at,b.selection,b.pricing,
            b.customer_id,b.payment_id,b.address,b.notes,
            case when c.id is not null then jsonb_build_object('id',c.id,'tenant_id',c.tenant_id,'name',c.name,'email',c.email,'phone',c.phone) end customer,
            case when p.id is not null then jsonb_build_object('id',p.id,'tenant_id',p.tenant_id,'booking_id',p.booking_id,'state',p.state,'amount',p.amount,'currency',p.currency,'provider',p.provider) end payment,
            coalesce((select jsonb_agg(jsonb_build_object('booking_id',h.booking_id,'from_state',h.from_state,'to_state',h.to_state,'reason',h.reason,'at',h.at) order by h.at) from public.booking_state_history h where h.booking_id=b.id),'[]') history
          from public.bookings b
          left join public.customers c on c.id=b.customer_id and c.tenant_id=b.tenant_id
          left join public.payments p on p.id=b.payment_id and p.tenant_id=b.tenant_id
          where b.tenant_id=$1 and b.id=$2`, [local.tenantA, url.searchParams.get('id')!.slice(3)])).rows;
      } else {
        return respond(response, 404, {error: 'fixture route'});
      }
      respond(response, 200, rows);
    } catch {
      respond(response, 500, {error: 'fixture read'});
    } finally {
      try { await client?.query('rollback'); } catch { broken = true; } finally { client?.release(broken); }
    }
  });
}

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return 'http://127.0.0.1:'+address.port;
}

async function seedOrdinaryPaidBooking(pool: Pool) {
  const day = new Date(Date.now() + 86400000);
  const at = (hour: number) => {
    day.setUTCHours(hour, 0, 0, 0);
    return day.toISOString();
  };
  const {tenantId, serviceId} = housekeeping;
  const initialSlot = {start: at(10), end: at(11)};
  const booking = await createDraftWriter(pool)(local.ownerA, tenantId, {
    serviceId, slotStart: initialSlot.start, slotEnd: initialSlot.end,
    idempotencyKey: 'housekeeping-ordinary-service-reschedule-browser',
    customer: {name: 'Synthetic reschedule customer', email: 'service-reschedule-customer@example.test'},
  });
  await createReservationWriter(pool)(local.ownerA, tenantId, booking.bookingId);
  const payment = await createMockPaymentWriter(pool, {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1'})(local.ownerA, tenantId, booking.bookingId);
  assert.equal(payment.state, 'confirmed');
  return {bookingId: booking.bookingId, reference: booking.reference, initialSlot, destination: at(12), competingDestination: at(14)};
}

export async function startHousekeepingFixture(enableOwnerCancellation = false, enableOwnerServiceReschedule = false) {
  const {pool, serverHost} = fixturePool();
  const ownerOrigins = [housekeeping.ownerOrigin];
  const customerOrigins = [housekeeping.checkoutOrigin];
  const customer = {configuredCustomerOrigins: customerOrigins};
  const draft = createPaidJourneyCustomerFieldDraftOperations(pool);
  const api = createFlowHttpServer({
    repository: createFlowRepository(pool), authenticateOwner: localIdentity, ownerOrigins, customerOrigins,
    tenantProfile: createTenantProfileReader(pool), availability: createAvailabilityReader(pool),
    businessOnboarding: true, businessProfile: createBusinessApi(pool).read,
    paidJourneyDrafts: true, paidJourneyCustomerFieldDraftRead: draft.read, paidJourneyCustomerFieldDraftSave: draft.save,
    paidJourneyCustomerFieldPublication: createPaidJourneyCustomerFieldPublicationOperations(pool, customer),
    paidJourneyCustomerFieldPublicRead: createPaidJourneyCustomerFieldPublicReader(pool, customerOrigins),
    paidJourneyCustomerFieldSessionIssue: createPaidJourneyCustomerFieldSessionIssuer(pool, customerOrigins),
    paidJourneyCustomerFieldSessionRead: createPaidJourneyCustomerFieldSessionReader(pool, customer),
    paidJourneyCustomerFieldAvailability: createPaidJourneyCustomerFieldAvailabilityReader(pool, customer),
    paidJourneyCustomerFieldHold: createPaidJourneyCustomerFieldHoldWriter(pool, customer),
    paidJourneyCustomerFieldMockPayment: createPaidJourneyCustomerFieldMockPaymentWriter(pool, {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1'}, customer),
    paidJourneyCustomerFieldPaymentStatus: createPaidJourneyCustomerFieldPaymentStatusReader(pool, customer),
    paidJourneyCustomerFieldPaymentRecovery: createPaidJourneyCustomerFieldPaymentRecoveryApi(pool, customer),
    ownerBookings: createOwnerBookingsListReader(pool), ownerBookingDetail: createOwnerBookingDetailReader(pool),
    ownerBookingPeriodCounts: createOwnerBookingPeriodCountsReader(pool),
    ...(enableOwnerCancellation ? {ownerBookingCancel: createOwnerBookingCancelWriter(pool)} : {}),
    ...(enableOwnerServiceReschedule ? {ownerServiceReschedule: {
      discover: createOwnerServiceSlotRescheduleDiscovery(pool), move: createOwnerServiceSlotRescheduler(pool),
    }} : {}),
    bookingFormAnswers: createBookingFormAnswersReader(pool),
    ownerBookingPaymentSummary: createOwnerBookingPaymentSummaryReader(pool),
    ownerBookingTestReceipt: createOwnerBookingTestReceiptReader(pool),
  });
  const identity = createFixtureIdentity(pool);
  async function close() {
    for (const server of [api, identity]) {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    await pool.end();
  }
  try {
    await seed(pool, serverHost);
    const serviceMove = enableOwnerServiceReschedule ? await seedOrdinaryPaidBooking(pool) : undefined;
    const apiOrigin = await listen(api);
    const identityOrigin = await listen(identity);
    return {pool, apiOrigin, identityOrigin, close, serviceMove};
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = await startHousekeepingFixture(process.argv.slice(2).join(' ') === '--enable-owner-cancellation');
  try {
    const {tenantId, flowId, serviceId, ownerOrigin, ownerToken, checkoutOrigin} = housekeeping;
    const path = fixture.apiOrigin+'/api/paid-journey-customer-field-flows/'+flowId+'/';
    const post = async (action: string, body: unknown) => {
      const response = await fetch(path+action+'?tenantId='+tenantId, {
        method: 'POST', signal: AbortSignal.timeout(10000), redirect: 'error',
        headers: {origin: ownerOrigin, authorization: 'Bearer '+ownerToken, 'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200, 'fixture '+action+' must succeed');
      return (await response.json()).data;
    };
    await post('draft', {schemaVersion: 2, serviceId, expectedRevision: 0, form: housekeepingForm});
    const {installationId} = PaidJourneyCustomerFieldPublicationReceipt.parse(await post('publish', {schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: [checkoutOrigin]}));
    const {apiOrigin, identityOrigin} = fixture;
    const {serviceName, question, price} = housekeeping;
    const date = new Date(Date.now()+86400000).toISOString().slice(0, 10);
    console.log('HOUSEKEEPING_FIXTURE '+JSON.stringify({apiOrigin, identityOrigin, tenantId, serviceId, flowId, installationId, date, serviceName, question, price}));
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void fixture.close());
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
