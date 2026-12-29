import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {createDetailingFulfillmentCustomerClient, DetailingFulfillmentCustomerError} from '../../../packages/runtime-client/src/detailing-fulfillment-customer';
import {createRuntimeClient} from '../../../packages/runtime-client/src/index';
import {createFlowHttpServer} from './http';
import {createAvailabilityReader, createFlowRepository} from './repository';
import {localPool, LOCAL_FIXTURE as fixture} from './fixtures';
import {createDetailingPublicationApi} from './detailing-publication';
import {createDetailingReservationApi} from './detailing-reservation';
import {createDetailingPaymentApi} from './detailing-payment';
import {createDetailingFulfillmentSessionApi} from './detailing-fulfillment-session';
import {createDetailingFulfillmentReservationApi} from './detailing-fulfillment-reservation';
import {createDetailingFulfillmentHoldApi} from './detailing-fulfillment-hold';
import {createDetailingFulfillmentTestPaymentReadiness} from './detailing-fulfillment-payment-readiness';
import {createDetailingFulfillmentTestPayment} from './detailing-fulfillment-test-payment';
import {createDetailingFulfillmentCustomerApi} from './detailing-fulfillment-http';
import {createBookingConfirmation} from './confirmation';
import {createOwnerBookingDetailReader} from './owner-bookings';
import {createReservationWriter} from './reservation';
import {createMockPaymentWriter} from './mock-payment';

assert.equal(process.env.LOCAL_HARNESS, '1');
assert.equal(process.env.FLOW_TEST_DISPOSABLE, '1');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGUSER, 'postgres');
assert.match(process.env.PGDATABASE ?? '', /^lumin_detailing_01(?:47|49|54|55|56)_[a-z0-9_]+$/);
assert.match(process.env.PGPORT ?? '', /^\d{4,5}$/);
for (const key of ['DATABASE_URL', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS']) {
  assert.equal(process.env[key], undefined);
}

const pool = localPool();
const tenant = randomUUID();
const actor = randomUUID();
const ownerToken = randomUUID();
const staff = randomUUID(), staffToken = randomUUID();
const foreign = randomUUID(), foreignToken = randomUUID();
const secondOwner = randomUUID(), secondOwnerToken = randomUUID();
const origin = fixture.customerOrigin;
const origins = [origin];
const env = {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1', BOOKING_LUMIN_DETAILING_PUBLICATION: '1',
  BOOKING_LUMIN_DETAILING_FULFILLMENT: '1'};
const sessionApi = createDetailingFulfillmentSessionApi(pool, origins);
const drafts = createDetailingFulfillmentReservationApi(pool, origins);
const holds = createDetailingFulfillmentHoldApi(pool, origins);
const paymentReadiness = createDetailingFulfillmentTestPaymentReadiness(pool, origins, env);
const payTest = createDetailingFulfillmentTestPayment(pool, origins, env);
const server = createFlowHttpServer({
  repository: createFlowRepository(pool),
  authenticateOwner: async token => token === ownerToken ? actor : token === staffToken ? staff
    : token === foreignToken ? foreign : token === secondOwnerToken ? secondOwner : null,
  ownerBookingDetail: createOwnerBookingDetailReader(pool),
  ownerOrigins: [fixture.ownerOrigin], customerOrigins: origins,
  availability: createAvailabilityReader(pool), detailingPublication: true,
  detailingPublicationApi: createDetailingPublicationApi(pool, origins),
  detailingFulfillmentOwner: createDetailingPublicationApi(pool, origins),
  detailingReservationApi: createDetailingReservationApi(pool, origins),
  detailingPaymentApi: createDetailingPaymentApi(pool, origins, env),
  detailingFulfillmentCustomer: createDetailingFulfillmentCustomerApi(pool, origins, env),
  reservation: createReservationWriter(pool), mockPayment: createMockPaymentWriter(pool, env),
  confirmation: createBookingConfirmation(pool),
});

async function request(path: string, body: unknown, origin = fixture.ownerOrigin, token: string = ownerToken) {
  const response = await fetch(`http://127.0.0.1:${(server.address() as {port: number}).port}${path}`, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: {origin, authorization: `Bearer ${token}`, 'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  return {status: response.status, body: await response.json()};
}

async function ownerBookingForm(service: string, legacyFlow: string, currentFlow: string, staleFlow: string) {
  await pool.query("insert into auth.users(id,email) values($1,'co-owner@example.test'),($2,'staff@example.test')", [secondOwner,staff]);
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_OWNER'),($1,$3,'BUSINESS_STAFF')",[tenant,secondOwner,staff]);
  const path='/api/detailing-booking-form-workspace?tenantId='+tenant;
  assert.equal((await request(path,undefined,fixture.ownerOrigin,'signed-out-owner')).status,401);
  assert.equal((await request(path,undefined,origin)).status,403);
  assert.equal((await request(path,undefined,fixture.ownerOrigin,staffToken)).status,403);
  assert.equal((await request('/api/detailing-booking-form-workspace?tenantId='+randomUUID(),undefined)).status,403);
  const coOwner=await request(path,undefined,fixture.ownerOrigin,secondOwnerToken);
  assert.equal(coOwner.status,200);
  assert.deepEqual(coOwner.body.data,{schemaVersion:1,tenantId:tenant,offers:[],drafts:[],installations:[],nextCursor:null});
  const {rows}=await pool.query(
    "select has_function_privilege('anon','public.owner_detailing_booking_form_workspace(uuid,uuid,text,uuid)','execute') anon, has_function_privilege('authenticated','public.owner_detailing_booking_form_workspace(uuid,uuid,text,uuid)','execute') authenticated, has_function_privilege('service_role','public.owner_detailing_booking_form_workspace(uuid,uuid,text,uuid)','execute') service",
  );
  assert.deepEqual(rows,[{anon:false,authenticated:false,service:true}]);
  const apiOrigin='https://booking-api.owner-fixture.test', authOrigin='https://auth.owner-fixture.test';
  const localOrigin='http://127.0.0.1:'+(server.address() as {port:number}).port;
  let loseSaveAcknowledgment=true;
  const ownerTransport:typeof fetch=async(target,options)=>{
    const url=new URL(String(target));
    if(url.origin===authOrigin){
      if(url.pathname==='/auth/v1/token')return Response.json({access_token:ownerToken});
      if(url.pathname==='/auth/v1/user')return Response.json({id:actor});
      if(url.pathname==='/rest/v1/tenant_members')return Response.json([{tenant_id:tenant,role:'BUSINESS_OWNER'}]);
      throw Error('Unexpected synthetic owner identity request');
    }
    assert.equal(url.origin,apiOrigin);
    const headers=new Headers(options?.headers);
    headers.set('Origin',fixture.ownerOrigin);
    const response=await fetch(localOrigin+url.pathname+url.search,{...options,headers});
    assert.equal(response.headers.get('cache-control'),'no-store');
    if(loseSaveAcknowledgment&&options?.method==='POST'&&url.pathname.endsWith('/draft')&&response.ok){
      loseSaveAcknowledgment=false;
      await response.arrayBuffer();
      throw Error('Synthetic owner draft acknowledgment loss');
    }
    return response;
  };
  async function signInOwner(){
    const client=createRuntimeClient({url:authOrigin,bookingApiOrigin:apiOrigin,tenantId:tenant,publishableKey:'sb_publishable_owner_fixture'},ownerTransport);
    await client.signIn('owner@example.test','only-a-synthetic-fixture');
    return client;
  }
  const editor=await signInOwner();
  const initial=await editor.readDetailingBookingFormWorkspace(tenant);
  assert.deepEqual(initial.offers,[{serviceId:service,name:'Auto Detailing appointment',locations:[
    {id:'mobile',label:'Vehicle visit'},{id:'shop',label:'Studio'},
  ]}]);
  assert.ok(initial.drafts.some(draft=>draft.flowId===legacyFlow));
  assert.deepEqual(initial.installations.map(item=>item.flowId),[currentFlow]);
  assert.equal(initial.drafts.find(draft=>draft.flowId===staleFlow)?.revision,2);
  assert.equal(initial.nextCursor,null);
  const seeder=await pool.connect();
  try {
    await seeder.query('begin');
    await seeder.query("set local statement_timeout='30s'");
    await seeder.query(
      "select public.save_detailing_draft($1,$2,gen_random_uuid(),$3,0,'Earlier Booking Form '||n,'#4f46e5','stacked') from generate_series(1,103) as sequence(n)",
      [actor,tenant,service],
    );
    await seeder.query('commit');
  } catch(error) {
    await seeder.query('rollback');
    throw error;
  } finally {
    seeder.release();
  }
  // Intentionally sorts after the first page, even though the UI never asks for IDs.
  const flowId='ffffffff-ffff-4fff-bfff-ffffffffffff';
  const draft={serviceId:service,expectedRevision:0,name:'Owner-created Mobile and Shop',presentation:{accentColor:'#0e7490',layout:'compact'}} as const;
  await assert.rejects(()=>editor.saveDetailingBookingFormDraft(tenant,flowId,draft),{delivery:'unverified'});
  editor.signOut();
  const reloaded=await signInOwner();
  const firstPage=await reloaded.readDetailingBookingFormWorkspace(tenant);
  assert.equal(firstPage.offers.length+firstPage.drafts.length,100);
  assert.ok(firstPage.nextCursor);
  assert.ok(!firstPage.drafts.some(item=>item.flowId===flowId));
  const secondPage=await reloaded.readDetailingBookingFormWorkspace(tenant,undefined,firstPage.nextCursor);
  assert.equal(secondPage.nextCursor,null);
  const discovered=[...firstPage.drafts,...secondPage.drafts];
  assert.equal(discovered.length,107);
  assert.equal(new Set(discovered.map(item=>item.flowId)).size,discovered.length);
  const saved=secondPage.drafts.find(item=>item.flowId===flowId);
  assert.ok(saved);
  assert.deepEqual((await reloaded.readDetailingBookingFormDraftWorkspace(tenant,flowId)).drafts,[saved]);
  assert.deepEqual(await reloaded.readDetailingBookingFormDraft(tenant,flowId),saved);
  assert.equal(saved.revision,1);
  assert.equal(saved.name,draft.name);
  assert.deepEqual(saved.presentation,draft.presentation);
  assert.equal(await reloaded.readDetailingBookingFormPublication(tenant,flowId),null);

  const publication=await reloaded.publishDetailingBookingForm(tenant,flowId,{
    schemaVersion:2,expectedDraftRevision:saved.revision,allowedOrigins:origins,
    fulfillmentPolicy:{schemaVersion:1,locations:[{locationId:'mobile',mode:'mobile'},{locationId:'shop',mode:'shop'}]},
  });
  reloaded.signOut();
  const recoveredOwner=await signInOwner();
  const recoveredWorkspace=await recoveredOwner.readDetailingBookingFormDraftWorkspace(tenant,flowId);
  assert.deepEqual(await recoveredOwner.readDetailingBookingFormPublication(tenant,flowId),publication);
  assert.deepEqual(recoveredWorkspace.installations.find(item=>item.flowId===flowId),{
    flowId,draftRevision:1,versionId:publication.publication.versionId,
    installationId:publication.publication.installationId,allowedOrigins:origins,
  });
  assert.equal(recoveredWorkspace.nextCursor,null);
  assert.deepEqual((await request(path+'&flowId='+flowId,undefined,fixture.ownerOrigin,secondOwnerToken)).body.data.drafts,[]);
  assert.equal((await request(path+'&flowId='+flowId+'&cursor='+encodeURIComponent(firstPage.nextCursor),undefined)).status,400);
  assert.equal(publication.publication.hostedPath,'/checkout/detailing/flow/'+publication.publication.installationId);
  const customer=await request('/api/detailing-fulfillment-installations/'+publication.publication.installationId+'/sessions',{},origin,'');
  assert.equal(customer.status,200);
  assert.equal(customer.body.data.render.publication.name,draft.name);
  assert.deepEqual(customer.body.data.render.publication.presentation,draft.presentation);
  console.log('PASS lossless paged owner Detailing discovery, late-page lost save recovery, staged publication and customer installation');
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
  return {installation, version, flow};
}
async function persisted() {
  return (await pool.query(`select
    (select count(*)::int from public.capacity_holds where tenant_id=$1) holds,
    (select count(*)::int from public.bookings where tenant_id=$1 and state <> 'draft') moved,
    (select count(*)::int from public.payments where tenant_id=$1) payments,
    (select count(*)::int from lumin.detailing_fulfillment_hold_permits where tenant_id=$1) permits`, [tenant])).rows[0];
}

async function draftSnapshot(bookingId: string) {
  return (await pool.query(`select to_jsonb(b) booking, to_jsonb(h) hold,
      (select count(*)::int from public.payments p where p.booking_id=b.id) payments,
      (select count(*)::int from public.durable_outbox o where o.booking_id=b.id) jobs,
      (select count(*)::int from public.booking_state_history s where s.booking_id=b.id) transitions
    from public.bookings b left join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id
    where b.tenant_id=$1 and b.id=$2`, [tenant, bookingId])).rows[0];
}

function withPaymentTransportFailure(afterCommit: boolean, receiptFunction = 'public.pay_detailing_fulfillment_mock'): Pool {
  return {
    async connect() {
      const client = await pool.connect();
      return {
        async query(sql: string, values?: unknown[]) {
          const result = await client.query(sql, values);
          if (!afterCommit && sql.startsWith('select ' + receiptFunction + '(')) return {rows: []};
          if (afterCommit && sql === 'commit') throw Error('Synthetic acknowledgement loss');
          return result;
        },
        release(broken: boolean) { client.release(broken); },
      };
    },
  } as unknown as Pool;
}

async function assertOneConfirmation(bookingId: string, paymentId: string, holdId: string, amount: number) {
  const {rows} = await pool.query(`select b.state, b.payment_id, h.id hold_id, h.status hold_status,
      (select count(*)::int from public.payments p where p.booking_id=b.id) payments,
      (select count(*)::int from public.booking_state_history s where s.booking_id=b.id
       and s.to_state='confirmed') confirmations,
      (select count(*)::int from public.durable_outbox o where o.booking_id=b.id
       and o.event_type='booking.confirmed') jobs,
      (select count(*)::int from public.refunds r where r.booking_id=b.id) refunds,
      p.provider,p.amount::int amount,p.currency,p.state payment_state
    from public.bookings b join public.payments p on p.tenant_id=b.tenant_id and p.booking_id=b.id and p.id=b.payment_id
    join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id
    where b.id=$1 and b.tenant_id=$2`, [bookingId, tenant]);
  assert.deepEqual(rows, [{state: 'confirmed', payment_id: paymentId, hold_id: holdId, hold_status: 'consumed',
    payments: 1, confirmations: 1, jobs: 1, refunds: 0, provider: 'staging_mock', amount, currency: 'USD',
    payment_state: 'succeeded'}]);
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
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const service = await seedOffer();
  const legacy = await createPublication(service, false);
  const policy = await createPublication(service, true);
  const publications = createDetailingPublicationApi(pool, origins);
  const published = await publications.publishWithFulfillment(actor, tenant, policy.flow, {
    schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: origins,
    fulfillmentPolicy: {schemaVersion: 1, locations: [
      {locationId: 'mobile', mode: 'mobile'}, {locationId: 'shop', mode: 'shop'},
    ]},
  });
  assert.equal(published.publication.hostedPath, '/checkout/detailing/flow/' + policy.installation);
  const legacyInput={expectedDraftRevision:1,allowedOrigins:origins};
  await assert.rejects(publications.publish(actor,tenant,policy.flow,legacyInput),{code:'UNSUPPORTED_CONFIG'});
  const legacyPublication=await publications.publish(actor,tenant,legacy.flow,legacyInput);
  assert.equal(legacyPublication.publication.hostedPath,'/checkout/flow/'+legacy.installation);
  assert.deepEqual(await publications.recoverWithFulfillment(actor, tenant, policy.flow), published);
  const path='/api/detailing-flows/'+policy.flow+'/fulfillment-publication?tenantId='+tenant;
  const saved=await request(path, {schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: origins,
    fulfillmentPolicy: {schemaVersion: 1, locations: [{locationId:'mobile',mode:'mobile'},{locationId:'shop',mode:'shop'}]}});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body.data,published);
  const read=await request(path,undefined);
  assert.equal(read.status,200);
  assert.deepEqual(read.body.data,published);
  assert.equal((await request(path,undefined,fixture.ownerOrigin,'signed-out-test')).status,401);
  assert.equal((await request(path,undefined,fixture.customerOrigin)).status,403);
  const stale=await createPublication(service,true);
  await publications.save(actor,tenant,stale.flow,{
    expectedRevision: 1, serviceId:service, name:'Revised Detailing menu',
    presentation:{accentColor:'#4f46e5',layout:'stacked'},
  });
  await assert.rejects(publications.recoverWithFulfillment(actor,tenant,stale.flow),{code:'NOT_AVAILABLE'});
  assert.equal((await publications.recover(actor, tenant, legacy.flow)).publication.hostedPath,
    '/checkout/flow/' + legacy.installation);
  await assert.rejects(publications.recoverWithFulfillment(actor, tenant, legacy.flow), {code: 'UNSUPPORTED_CONFIG'});
  await assert.rejects(publications.recoverWithFulfillment(randomUUID(), tenant, policy.flow), {code: 'NOT_AVAILABLE'});
  await assert.rejects(publications.recoverWithFulfillment(actor, randomUUID(), policy.flow), {code: 'NOT_AVAILABLE'});
  await ownerBookingForm(service,legacy.flow,policy.flow,stale.flow);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const {rows} = await pool.query(`select
      has_table_privilege($1,'lumin.detailing_fulfillment_hold_permits','SELECT,INSERT,UPDATE,DELETE') permits,
      has_function_privilege($1,'lumin.reserve_capacity_nonplanning(uuid,uuid,timestamptz,timestamptz,uuid,integer,interval)','EXECUTE') leaf,
      has_function_privilege($1,'public.reserve_detailing_fulfillment_hold(text,text,jsonb,text,jsonb,jsonb,timestamptz,jsonb)','EXECUTE') writer,
      has_function_privilege($1,'public.owner_detailing_booking_location(uuid,uuid,uuid)','EXECUTE') owner_location`, [role]);
    assert.deepEqual(rows[0], {permits: false, leaf: false, writer: role === 'service_role', owner_location: role === 'service_role'});
  }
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
  await assert.rejects(() => paymentReadiness(sessionToken, origin, input), {code: 'NOT_AVAILABLE'});
  await assert.rejects(() => paymentReadiness(sessionToken, 'https://other-checkout.example.test', input), {code: 'FORBIDDEN'});
  for (const disabled of [{...env, BOOKING_LUMIN_FAKE_PAYMENTS: '0'}, {...env, BOOKING_LUMIN_DETAILING_PUBLICATION: '0'}]) {
    const reader = createDetailingFulfillmentTestPaymentReadiness(pool, origins, disabled);
    await assert.rejects(() => reader(sessionToken, origin, input), {code: 'UNSUPPORTED_CONFIG'});
  }
  assert.throws(() => createDetailingFulfillmentTestPaymentReadiness(pool, origins, {...env, BOOKING_LUMIN_ENV: 'production'}));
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
  const beforeReadiness = await draftSnapshot(held.bookingId);
  const check = await paymentReadiness(sessionToken, origin, input);
  assert.deepEqual(check, {
    ...held, bookingState: 'draft', testPaymentEligible: true, provider: 'staging_mock',
    simulated: true, total: {amount: 17000, currency: 'USD'},
  });
  assert.deepEqual(await paymentReadiness(sessionToken, origin, {
    ...input, address: {line1: '10 Example Road', city: 'Montréal', country: 'CA'},
  }), check);
  await assert.rejects(() => paymentReadiness(sessionToken, origin, {
    ...input, address: {...address, line1: '20 Example Road'},
  }), {code: 'CONFLICT'});
  assert.ok(!JSON.stringify(check).includes('Example Road'));
  assert.deepEqual(await draftSnapshot(held.bookingId), beforeReadiness);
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
  await assert.rejects(() => paymentReadiness(sessionToken, origin, input), {code: 'CONFLICT'});
  assert.deepEqual(await persisted(), {holds: 2, moved: 0, payments: 0, permits: 0});

  const independentShop = {...shop, requestedStart: slots[8]!.start};
  const independentShopToken = (await sessionApi.issue(policy.installation, origin)).sessionToken;
  const shopDraft = await drafts.request(independentShopToken, origin, independentShop);
  const shopHold = await holds.hold(independentShopToken, origin, independentShop);
  assert.equal(shopHold.bookingId, shopDraft.bookingId);
  assert.deepEqual((await paymentReadiness(independentShopToken, origin, independentShop)).total, {amount: 15000, currency: 'USD'});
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

  await assert.rejects(() => payTest(sessionToken, origin, input), {code: 'CONFLICT', delivery: 'rejected'});

  const payable = {...mobile, requestedStart: slots[6]!.start};
  const payableToken = (await sessionApi.issue(policy.installation, origin)).sessionToken;
  const payableDraft = await drafts.request(payableToken, origin, payable);
  const payableHold = await holds.hold(payableToken, origin, payable);
  const draftBeforePayment = await draftSnapshot(payableDraft.bookingId);
  await assert.rejects(() => payTest(payableToken, origin, {
    ...payable, address: {...address, line1: '20 Example Road'},
  }), {code: 'CONFLICT', delivery: 'rejected'});
  await assert.rejects(() => payTest(payableToken, origin, {...payable, requestedStart: first.start}),
    {code: 'CONFLICT', delivery: 'rejected'});
  await assert.rejects(() => payTest(payableToken, 'https://other-checkout.example.test', payable),
    {code: 'FORBIDDEN', delivery: 'not_sent'});
  const disabled = createDetailingFulfillmentTestPayment(pool, origins, {...env, BOOKING_LUMIN_FAKE_PAYMENTS: '0'});
  await assert.rejects(() => disabled(payableToken, origin, payable), {code: 'UNSUPPORTED_CONFIG', delivery: 'not_sent'});
  const unverifiedBeforeCommit = createDetailingFulfillmentTestPayment(withPaymentTransportFailure(false), origins, env);
  await assert.rejects(() => unverifiedBeforeCommit(payableToken, origin, payable), {code: 'INTERNAL_ERROR', delivery: 'rejected'});
  assert.deepEqual(await draftSnapshot(payableDraft.bookingId), draftBeforePayment);

  const concurrent = await Promise.all([
    payTest(payableToken, origin, payable),
    payTest(payableToken, origin, {...payable, address: {line1: '10 Example Road', city: 'Montréal', country: 'CA'}}),
  ]);
  const [original,replay] = [...concurrent].sort((a,b) => Number(a.replayed) - Number(b.replayed));
  assert.equal(original?.replayed, false); assert.equal(replay?.replayed, true);
  assert.deepEqual(replay, {...original, replayed: true});
  assert.equal(original?.bookingId, payableDraft.bookingId);
  assert.equal(original?.holdId, payableHold.holdId);
  assert.equal(original?.reference, payableDraft.reference);
  assert.deepEqual(original?.total, {amount: 17000, currency: 'USD'});
  assert.equal(original?.realPayment, false);
  assert.equal(original?.productionMoney, false);
  assert.ok(!JSON.stringify(original).includes('Example Road'));
  assert.equal((await request(ownerPath('bookings/confirm'), {bookingId: payableDraft.bookingId})).status, 403);
  await assertOneConfirmation(payableDraft.bookingId, original!.paymentId, payableHold.holdId, 17000);

  const lostCommit = createDetailingFulfillmentTestPayment(withPaymentTransportFailure(true), origins, env);
  await assert.rejects(() => lostCommit(independentShopToken, origin, independentShop),
    {code: 'INTERNAL_ERROR', delivery: 'unverified'});
  const recovered = await payTest(independentShopToken, origin, independentShop);
  assert.equal(recovered.replayed, true);
  assert.equal(recovered.bookingId, shopDraft.bookingId);
  assert.deepEqual(recovered.total, {amount: 15000, currency: 'USD'});
  await assertOneConfirmation(shopDraft.bookingId, recovered.paymentId, shopHold.holdId, 15000);

  const legacyDraftId = independentLegacyDraft.body.data.bookingId as string;
  const legacyBefore = await draftSnapshot(legacyDraftId);
  const legacyRollback = createDetailingPaymentApi(withPaymentTransportFailure(false, 'public.confirm_succeeded_payment'), origins, env);
  await assert.rejects(() => legacyRollback.mockPayment(createHash('sha256').update(independentLegacyToken).digest('hex'), origin),
    {code: 'INTERNAL_ERROR'});
  assert.deepEqual(await draftSnapshot(legacyDraftId), legacyBefore);
  const legacyPay = await request('/api/detailing-flow-sessions/mock-payment', {}, origin, independentLegacyToken);
  assert.equal(legacyPay.status, 200);
  assert.equal(legacyPay.body.data.state, 'confirmed');
  assert.equal(legacyPay.body.data.schemaVersion, 1);
  const legacyReplay = await request(ownerPath('bookings/confirm'), {bookingId: legacyDraftId});
  assert.equal(legacyReplay.status, 200);
  assert.equal(legacyReplay.body.data.replayed, true);
  assert.equal(legacyReplay.body.data.paymentId, legacyPay.body.data.paymentId);
  await assertOneConfirmation(independentLegacyDraft.body.data.bookingId, legacyPay.body.data.paymentId,
    independentLegacyHold.body.data.holdId, 15000);

  // Put the original write session near expiry using the disposable setup only.
  // The two attempts remain normal PostgreSQL draft/hold/checkout operations.
  const shortToken = 'detailing-v2.' + randomBytes(32).toString('base64url');
  const confirmationToken = 'detailing-v2.' + randomBytes(32).toString('base64url');
  await pool.query(`with deadline as (select clock_timestamp()+interval '12 seconds' expires)
    insert into public.detailing_fulfillment_sessions
      (token_hash,tenant_id,flow_id,version_id,installation_id,service_id,origin,issued_at,expires_at)
    select digest,$2,$3,$4,$5,$6,$7,expires-interval '15 minutes',expires
    from deadline cross join unnest($1::text[]) digest`, [
    [shortToken, confirmationToken].map(token => createHash('sha256').update(token).digest('hex')),
    tenant, policy.flow, policy.version, policy.installation, service, origin,
  ]);
  const shortInput = {...shop, requestedStart: slots[10]!.start};
  const shortDraft = await drafts.request(shortToken, origin, shortInput);
  await holds.hold(shortToken, origin, shortInput);
  const beforeExpiry = await draftSnapshot(shortDraft.bookingId);
  const nextAvailability = await request(ownerPath('availability')+'&'+query, undefined);
  assert.equal(nextAvailability.status, 200);
  const recoverySlot = (nextAvailability.body.data.slots as typeof slots)[0];
  assert.ok(recoverySlot);
  const recoveryInput = {...shop, requestedStart: recoverySlot.start};
  const recoveryDraft = await drafts.request(confirmationToken, origin, recoveryInput);
  const recoveryHold = await holds.hold(confirmationToken, origin, recoveryInput);
  const recoveryPath = '/api/detailing-fulfillment-installations/'+policy.installation+'/payment-recovery';
  const recoveryToken = 'dvr_' + randomBytes(32).toString('base64url');
  const recoveryDigest = createHash('sha256').update(recoveryToken).digest('hex');
  const recoveryBody = {recoveryDigest};
  const prepared = await request(recoveryPath, recoveryBody, origin, confirmationToken);
  assert.equal(prepared.status, 200, JSON.stringify(prepared.body));
  assert.deepEqual(await request(recoveryPath, recoveryBody, origin, confirmationToken), prepared);
  assert.equal(Date.parse(prepared.body.data.expiresAt)-Date.parse(prepared.body.data.sessionExpiresAt), 1_800_000);
  assert.equal((await request(recoveryPath, {recoveryDigest:'b'.repeat(64)}, origin, confirmationToken)).status, 409);
  assert.deepEqual(await request(recoveryPath, undefined, origin, recoveryToken),
    {status:200, body:{ok:true, data:{schemaVersion:2, status:'unverified'}}});
  assert.equal((await request(recoveryPath, undefined, origin, confirmationToken)).status, 401);
  assert.equal((await request(recoveryPath, recoveryBody, origin, recoveryToken)).status, 401);
  assert.equal((await request(recoveryPath, undefined, fixture.ownerOrigin, recoveryToken)).status, 403);
  assert.equal((await request(recoveryPath.replace(policy.installation, legacy.installation), undefined, origin, recoveryToken)).status, 404);
  const paymentPath = '/api/detailing-fulfillment-flow-sessions/mock-payment';
  const payment = await request(paymentPath, recoveryInput, origin, confirmationToken);
  assert.equal(payment.status, 200);
  assert.equal(payment.body.data.reference, recoveryDraft.reference);
  await new Promise(resolve => setTimeout(resolve, Math.max(1, Date.parse(prepared.body.data.sessionExpiresAt) - Date.now() + 100)));
  await assert.rejects(() => payTest(shortToken, origin, shortInput), {code: 'FORBIDDEN', delivery: 'rejected'});
  assert.deepEqual(await draftSnapshot(shortDraft.bookingId), beforeExpiry);
  assert.equal((await request(paymentPath, recoveryInput, origin, confirmationToken)).status, 403);
  assert.equal((await request(paymentPath, recoveryInput, origin, recoveryToken)).status, 401);
  const recoveredAfterExpiry = await request(recoveryPath, undefined, origin, recoveryToken);
  assert.deepEqual(recoveredAfterExpiry, {status:200, body:{ok:true, data:{
    schemaVersion:2, status:'confirmed', simulated:true, installationId:policy.installation, versionId:policy.version,
    serviceId:service, reference:recoveryDraft.reference, slot:recoveryDraft.slot, total:{amount:15000,currency:'USD'},
  }}});
  await assertOneConfirmation(recoveryDraft.bookingId,payment.body.data.paymentId,recoveryHold.holdId,15000);
  const recoveryPrivileges = await pool.query(`select
    has_table_privilege('service_role','public.detailing_fulfillment_payment_recoveries','SELECT') raw,
    has_function_privilege('anon','public.read_detailing_fulfillment_payment_recovery(text,uuid,text,jsonb)','EXECUTE') anon,
    has_function_privilege('authenticated','public.read_detailing_fulfillment_payment_recovery(text,uuid,text,jsonb)','EXECUTE') authenticated`);
  assert.deepEqual(recoveryPrivileges.rows,[{raw:false,anon:false,authenticated:false}]);
  console.log('PASS Detailing expiry recovery reads one exact committed result without a second payment or customer data');
  const {rows: [locks]} = await pool.query(`select
    (select count(*)::int from lumin.detailing_fulfillment_confirmation_permits) permits,
    has_table_privilege('service_role','lumin.detailing_fulfillment_confirmation_permits','SELECT,INSERT,UPDATE,DELETE') accessible,
    has_function_privilege('service_role','payment_internal.confirm_scoped_payment(uuid)','EXECUTE') direct`);
  assert.deepEqual(locks, {permits: 0, accessible: false, direct: false});
  await pool.query('insert into auth.users(id,email) values($1,$2)', [foreign,`foreign-${foreign}@example.test`]);
  const readLocation = (id: string, token: string = ownerToken) => request(
    `${ownerPath('bookings/detail')}&bookingId=${id}`, undefined, fixture.ownerOrigin, token,
  );
  const beforeRead = await draftSnapshot(payableDraft.bookingId);
  const expectedMobile = {mode: 'mobile', serviceId: service, address: {line1: '10 Example Road', city: 'Montréal', country: 'CA'}};
  const expectedShop = {mode: 'shop', serviceId: service, address: null};
  const mobileRead = await readLocation(payableDraft.bookingId);
  assert.equal(mobileRead.status, 200);
  assert.equal(mobileRead.body.data.tenantId, tenant);
  assert.equal(mobileRead.body.data.booking.id, payableDraft.bookingId);
  assert.equal(mobileRead.body.data.booking.state, 'confirmed');
  assert.deepEqual(mobileRead.body.data.detailingLocation, expectedMobile);
  assert.ok(!JSON.stringify(mobileRead.body.data.detailingLocation).includes(payableToken));
  const shopRead = await readLocation(shopDraft.bookingId);
  assert.equal(shopRead.status, 200);
  assert.deepEqual(shopRead.body.data.detailingLocation, expectedShop);
  const staffRead = await readLocation(payableDraft.bookingId, staffToken);
  assert.equal(staffRead.status, 200);
  assert.equal(staffRead.body.data.booking.id, payableDraft.bookingId);
  assert.equal(Object.hasOwn(staffRead.body.data, 'detailingLocation'), false);
  assert.equal((await readLocation(payableDraft.bookingId, foreignToken)).status, 403);
  assert.equal((await readLocation(payableDraft.bookingId, '')).status, 401);
  const legacyRead = await readLocation(legacyDraftId);
  assert.equal(legacyRead.status, 200);
  assert.equal(Object.hasOwn(legacyRead.body.data, 'detailingLocation'), false);
  console.log('PASS Detailing V2 evidence/confirmation, exact rollback and uncertain commit replay, V1 compatibility, hold deadlines, and read-only readiness');

  const v2Install = '/api/detailing-fulfillment-installations/';
  const v2Flow = '/api/detailing-fulfillment-flow-sessions/';
  assert.equal((await request(v2Install+legacy.installation+'/sessions', {}, origin, '')).status, 422);
  assert.equal((await request('/api/detailing-installations/'+policy.installation+'/sessions', {}, origin, '')).status, 422);
  assert.equal((await request(v2Install+policy.installation+'/sessions', {}, fixture.ownerOrigin, '')).status, 403);
  assert.equal((await request(v2Flow+'location?locationId=mobile', undefined, origin, independentLegacyToken)).status, 401);
  const active = await request(v2Install+policy.installation+'/sessions', {}, origin, '');
  assert.equal(active.status, 200);
  assert.equal((await request(v2Flow+'location?locationId=mobile&locationId=shop', undefined, origin, active.body.data.sessionToken)).status, 400);
  const serverBase = 'http://127.0.0.1:'+(server.address() as {port:number}).port;
  let loseAcknowledgement = true;
  const checkoutFetch: typeof fetch = async (target, options) => {
    const headers = new Headers(options?.headers);
    headers.set('Origin',origin);
    const response = await fetch(target, {...options,headers});
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('cache-control'),'no-store');
    if (loseAcknowledgement && String(target).endsWith('/mock-payment') && response.ok) {
      loseAcknowledgement = false;
      await response.arrayBuffer();
      throw Error('Synthetic browser acknowledgement loss');
    }
    return response;
  };
  const range = {from:day.toISOString(),to:new Date(day.getTime()+86_400_000-1).toISOString()};
  const shopInstallation = (await createPublication(service, true)).installation;
  for (const mode of ['mobile','shop'] as const) {
    const installation = mode === 'mobile' ? policy.installation : shopInstallation;
    const sdk = createDetailingFulfillmentCustomerClient(serverBase,true,checkoutFetch);
    const issued = await sdk.session(installation);
    assert.equal(issued.schemaVersion,2);
    assert.equal(issued.installationId,installation);
    assert.ok(!('sessionToken' in issued));
    const location = await sdk.readLocation(mode);
    assert.equal(location.mode,mode);
    assert.equal(location.addressRequired,mode==='mobile');
    const selection = {...shop.selection, locationId:mode};
    const quote = await sdk.quote(selection);
    const amount = mode === 'mobile' ? 17000 : 15000;
    assert.deepEqual(quote.pricing.total,{amount,currency:'USD'});
    const offered = await sdk.availability(range);
    assert.equal(offered.locationId,mode);
    assert.ok(offered.slots.length > 0);
    const booked = await sdk.request({
      schemaVersion:2,idempotencyKey:'detail-http-route-'+mode,selection,customer,
      requestedStart:offered.slots[0]!.start,...(location.addressRequired?{address}:{}),
    });
    const held = await sdk.hold();
    assert.equal(held.bookingId,booked.bookingId);
    assert.equal((await sdk.readiness()).holdId,held.holdId);
    let paymentClient = sdk;
    if (mode === 'mobile') {
      await assert.rejects(() => sdk.mockPayment(), error => error instanceof DetailingFulfillmentCustomerError && error.delivery === 'unverified');
      assert.equal(sdk.operation().phase, 'payment_unknown');
      const remount = createDetailingFulfillmentCustomerClient(serverBase,true,checkoutFetch);
      await assert.rejects(() => remount.session(shopInstallation),{code:'CONFLICT'});
      sdk.invalidate();
      assert.deepEqual(await remount.session(installation),issued);
      assert.equal(remount.operation().phase,'payment_unknown');
      paymentClient = remount;
    }
    const paid = await (mode === 'mobile' ? paymentClient.retryMockPayment() : paymentClient.mockPayment());
    assert.equal(paid.replayed,mode === 'mobile');
    assert.equal(paid.reference,booked.reference);
    assert.deepEqual(paid.total,{amount,currency:'USD'});
    await assertOneConfirmation(booked.bookingId,paid.paymentId,held.holdId,amount);
  }
  for (const role of ['anon','authenticated','service_role']) {
    const scope = await pool.query("select has_function_privilege($1,'public.resolve_detailing_fulfillment_offer(text,text,jsonb,text)','EXECUTE') as allowed",[role]);
    assert.equal(scope.rows[0]?.allowed,role==='service_role');
  }
  console.log('PASS routed Detailing V2 Mobile and Shop SDK/API quote, availability, hold and simulated confirmation with V1 separation');

  // Archive only after the browser-equivalent customer tests have exercised the active offer.
  await pool.query('update public.services set active=false where id=$1 and tenant_id=$2', [service,tenant]);
  assert.deepEqual((await readLocation(shortDraft.bookingId)).body.data.detailingLocation, expectedShop);
  assert.deepEqual((await readLocation(payableDraft.bookingId)).body.data.detailingLocation, expectedMobile);
  assert.deepEqual(await draftSnapshot(payableDraft.bookingId), beforeRead);
  console.log('PASS owner sees exact Mobile and Shop location, including archived catalog and expired customer session; staff core preserved and foreign/guest rejected');
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await pool.end();
}
