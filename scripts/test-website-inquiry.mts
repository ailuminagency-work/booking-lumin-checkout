import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {JourneyDocument,JourneyContract,matchesJourney} from '@lumin/workflow';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async(pool)=>{
  const {island,shared,detail}=await prepareRuntimeFixtures(pool,checkout);
  const {origin,owner:{actor,tenant},service:{id:serviceId}}=island;
  const journey=createOwnerJourneyApi(pool,checkout),website=createWebsiteApi(pool,checkout);
  const owner=createOwnerOperationsApi(pool);
  const update=(current,change)=>journey.write(actor,tenant,{serviceId,inventoryRevision:current.inventoryRevision,
    calendarRevision:current.calendarRevision,revision:current.revision,idempotencyKey:randomUUID(),...change});
  const original=await island.read(),document={...original.draft,inquiryOnly:true};
  assert.equal(JourneyDocument.safeParse({...document,promotion:{serviceId,currency:'USD',kind:'fixed',
    value:100,enabled:true,startsOn:'2030-01-01',endsOn:'2030-01-07'}}).success,false);
  const draft=await update(original,{action:'save',document});
  const published=await update(draft,{action:'publish',reviewedTimezone:'America/Aruba'});
  const versionId=published.activeVersionId,contract=published.versions.find(v=>v.versionId===versionId).contract;
  assert.equal(contract.inquiryOnly,true);
  assert.equal(matchesJourney(original.draft,contract),false);
  assert.equal(JourneyContract.safeParse({...contract,steps:contract.steps.filter(s=>s.kind!=='payment')}).success,false);
  assert.deepEqual(published,await island.read());
  const setup=await website.read(actor,tenant,serviceId);
  const installed=await website.write(actor,tenant,{action:'install',serviceId,revision:setup.revision,
    versionId,installationId:published.installationId,idempotencyKey:randomUUID()});
  const {siteId}=installed.installation;
  assert.equal((await website.session(origin,siteId)).contract.inquiryOnly,true);
  const api=createRuntimeApi(pool,checkout,{siteIds:[siteId,shared.siteId]});
  const sessionKey=randomUUID();
  const send=(command,overrides={})=>api.execute(origin,{siteId,sessionKey,command,...overrides});
  const baseline=async()=>(await pool.query(`select (select count(*) from public.bookings) bookings,
    (select count(*) from public.customers) customers,(select count(*) from public.payments) payments,
    (select count(*) from public.capacity_holds) holds,(select count(*) from public.resource_reservations) reservations,
    (select count(*) from public.durable_outbox) messages,(select count(*) from public.website_test_attempts) attempts`)).rows[0];
  const counts=await baseline();
  const details={name:'Example Visitor',email:'example@example.test',guests:4,budget:'3500',
    accommodation:'Two bedrooms',attractions:'Beach and sailing',details:'Family vacation',
    requestedDate:'2099-06-02',endDate:'2099-06-08'};
  const ask={action:'inquire',versionId,idempotencyKey:randomUUID(),details};
  const status={action:'status'};
  const fresh=await send(status);
  assert.equal(fresh.inquiryReceipt,undefined);
  await assert.rejects(api.execute(detail.origin,{siteId,sessionKey,command:ask}));
  await assert.rejects(send(ask,{siteId:shared.siteId}),{code:'CAPABILITY_UNSUPPORTED'});
  await assert.rejects(send({...ask,versionId:original.activeVersionId}),{code:'JOURNEY_UPDATED'});
  for(const invalid of [{budget:'-1'},{guests:0},{requestedDate:'2001-01-01'},{endDate:'2098-01-01'},
    {serviceId:shared.service.id},{state:'CONVERTED'},{bookingId:randomUUID()},{price:1},{email:'bad'}])
    await assert.rejects(send({...ask,details:{...details,...invalid}}));
  assert.equal((await owner.read(actor,tenant)).leads.length,0);
  console.log('PASS strict input, origin, publication, offered service and paid outcome boundaries');
  const mutation={quoteId:randomUUID(),idempotencyKey:randomUUID()};
  for(const invalid of [{action:'availability',answers:{}},{action:'hold',...mutation},{action:'pay',...mutation},
    {action:'restart',...mutation},{action:'quote',answers:{},idempotencyKey:randomUUID(),option:{
      start:'2099-06-02T14:00:00Z',end:'2099-06-02T16:00:00Z',remaining:8,resourceId:null,resourceName:'Example'}}])
    await assert.rejects(send(invalid),{code:'CAPABILITY_UNSUPPORTED'});
  const [a,b]=await Promise.all([send(ask),send(ask)]);
  assert.match(a.inquiryReceipt,/^INQ-[0-9A-F]{16}$/);
  assert.equal(b.inquiryReceipt,a.inquiryReceipt);
  assert.equal((await send(status)).inquiryReceipt,a.inquiryReceipt);
  assert.equal((await send(status,{sessionKey:randomUUID()})).inquiryReceipt,undefined);
  await assert.rejects(send({...ask,idempotencyKey:randomUUID()}),{code:'BOOKING_CONFLICT'});
  await assert.rejects(send({...ask,details:{...details,guests:3}}),{code:'BOOKING_CONFLICT'});
  assert.ok(!JSON.stringify(a).includes(details.email));
  assert.deepEqual([a.quote,a.hold,a.paymentId,a.reference],[null,null,null,null]);
  const leads=(await owner.read(actor,tenant)).leads;
  assert.equal(leads.length,1);
  const [lead]=leads;
  assert.deepEqual([lead.state,lead.serviceId,lead.email,lead.requestedDate,lead.customerId,lead.bookingId],
    ['NEW',serviceId,details.email,details.requestedDate,null,null]);
  for(const piece of [a.inquiryReceipt,versionId,details.endDate,'Guests 4','USD 3500',details.accommodation,
    details.attractions,details.details])assert.ok(lead.notes.includes(piece));
  assert.equal((await owner.read(detail.owner.actor,detail.owner.tenant)).leads.length,0);
  assert.deepEqual(await baseline(),counts);
  console.log('PASS duplicate-safe public inquiry, exactly one tenant-scoped lead visible after reopen. No booking, customer, payment, hold, allocation or message.');

  // Republish between the durable submission and a fresh status read. The
  // old session may recover its own receipt, never open the new paid flow.
  const bookingDraft=await update(published,{action:'save',document:original.draft});
  const booking=await update(bookingDraft,{action:'publish',reviewedTimezone:'America/Aruba'});
  assert.notEqual(booking.activeVersionId,versionId);
  for(const command of [status,ask]){
    const recovered=await send(command);
    assert.equal(recovered.website.versionId,versionId);
    assert.equal(recovered.inquiryReceipt,a.inquiryReceipt);
    assert.ok(!JSON.stringify(recovered).includes(details.email));
  }
  for(const command of [{...ask,idempotencyKey:randomUUID()},{...ask,details:{...details,guests:2}},
    {...ask,versionId:booking.activeVersionId}])
    await assert.rejects(send(command),{code:'BOOKING_CONFLICT'});
  await assert.rejects(send({action:'availability',answers:{}}),{code:'CAPABILITY_UNSUPPORTED'});
  await assert.rejects(api.execute(detail.origin,{siteId,sessionKey,command:status}));
  await assert.rejects(send(status,{sessionKey:randomUUID()}),{code:'JOURNEY_UPDATED'});
  // Reinstallation explicitly revokes the previous site. It must never allow
  // the original receipt through either the revoked site or its replacement.
  const reinstalled=await website.write(actor,tenant,{action:'install',serviceId,revision:installed.revision,
    versionId:booking.activeVersionId,installationId:booking.installationId,idempotencyKey:randomUUID()});
  const nextSite=reinstalled.installation.siteId;
  assert.notEqual(nextSite,siteId);
  for(const command of [status,ask])await assert.rejects(send(command),{code:'FORBIDDEN'});
  const latest=await createRuntimeApi(pool,checkout,{siteIds:[nextSite]}).execute(origin,{
    sessionKey,siteId:nextSite,command:status});
  assert.equal(latest.website.versionId,booking.activeVersionId);
  assert.equal(latest.inquiryReceipt,undefined);
  assert.equal((await owner.read(actor,tenant)).leads.length,1);
  assert.deepEqual(await baseline(),counts);
  console.log('PASS scoped receipt survives republication for status and exact replay only. Reinstallation revokes the old site and isolates the new session.');
});
