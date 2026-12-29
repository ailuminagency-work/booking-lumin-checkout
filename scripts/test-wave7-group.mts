import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {reserveRuntimeGroup} from '../apps/api/src/runtime-group';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {testRuntimeLifecycle} from '../apps/api/src/runtime-lifecycle.integration';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const sites=await prepareRuntimeFixtures(pool,checkout,{rentalChecks:true});
  await testRuntimeLifecycle(pool,sites);
  const {island,shared}=sites,siteIds=[island.siteId,shared.siteId];
  const api=createRuntimeApi(pool,checkout,{siteIds});
  const {origin}=island,tenantId=island.owner.tenant;
  const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+11)::text as date");
  const customer={name:'Test Traveler',email:randomUUID()+'@example.test'};
  const {fleet}=sites;
  const rentals=createRuntimeApi(pool,checkout,{siteIds:[fleet.siteId]});
  const sessionKey=randomUUID();
  const send=command=>rentals.execute(fleet.origin,{siteId:fleet.siteId,sessionKey,command});
  const answers={date,return_date:new Date(Date.parse(date)+86400000).toISOString().slice(0,10),
    category:fleet.service.categoryId,pickup_location:fleet.owner.locationId};
  const results=await send({action:'availability',answers});
  assert.equal(results.minimumAge,25);
  const quoted=await send({action:'quote',idempotencyKey:randomUUID(),answers,option:results.options[0]});
  const quoteId=quoted.quote.id;
  assert.deepEqual([quoted.quote.total,quoted.quote.deposit,quoted.quote.due],[10000,5000,15000]);
  const change=(action,body={})=>send({action,quoteId,idempotencyKey:randomUUID(),...body});
  await change('hold');
  const driver={...customer,driver:'Test Driver',custom_000000000001:'Standard'};
  for(const driver_age of ['','24','25.5','25 years'])
    await assert.rejects(change('customer',{customer:{...driver,driver_age}}),{code:'ELIGIBILITY_FAILED'});
  assert.equal((await send({action:'status'})).phase,'HELD');
  assert.equal((await change('customer',{customer:{...driver,driver_age:'25'}})).phase,'REVIEW');
  const confirmed=await change('pay');
  assert.equal(confirmed.phase,'CONFIRMED');
  assert.equal((await pool.query('select amount::int due from public.payments where id=$1',
    [confirmed.paymentId])).rows[0].due,15000);
  console.log('PASS minimum driver age and nonzero deposit included once in payment');
  async function quote(site){
    const sessionKey=randomUUID(),siteId=site.siteId,answers={date,guests:2};
    const send=command=>api.execute(origin,{sessionKey,siteId,command});
    const [option]=(await send({action:'availability',answers})).options;
    assert.ok(option);
    const {quote}=await send({action:'quote',idempotencyKey:randomUUID(),answers,option});
    return {leg:{siteId,sessionKey,quoteId:quote.id,customer},due:quote.due,send};
  }
  const a=await quote(island),b=await quote(shared),c=await quote(island);
  const group={id:randomUUID(),tenantId,origin,currency:'USD',due:a.due+b.due,legs:[a.leg,b.leg]};
  const reserve=(plan=group)=>reserveRuntimeGroup(pool,checkout,siteIds,plan);
  const bookingKeys=[a,b,c].map(item=>'website:'+item.leg.quoteId);
  const count=async()=> (await pool.query(
    "select count(*)::int as drafts from public.bookings where idempotency_key=any($1::text[])",
    [bookingKeys])).rows[0].drafts;
  const effects=async()=>(await pool.query(`select (select count(*) from public.bookings) bookings,
    (select count(*) from public.customers) customers,(select count(*) from public.payments) payments,
    (select count(*) from public.capacity_holds) holds,(select count(*) from public.resource_reservations) reservations,
    (select count(*) from public.durable_outbox) messages,(select count(*) from public.website_test_attempts) attempts,
    (select count(*) from public.website_booking_receipts) receipts,(select count(*) from public.website_group_receipts) groups`)).rows[0];
  const baseline=await effects();
  for(const due of [group.due-1,group.due+1])await assert.rejects(reserve({...group,due}),{code:'PRICE_CHANGED'});
  for(const change of [{currency:'EUR'},{tenantId:fleet.owner.tenant},{legs:[a.leg,a.leg]},
    {legs:[a.leg,{...b.leg,customer:{...customer,name:'Another traveler'}}]}])
    await assert.rejects(reserve({...group,...change}),{code:'BOOKING_CONFLICT'});
  await assert.rejects(reserve({...group,due:a.due+c.due,legs:[a.leg,c.leg]}),{code:'RESOURCE_CHANGED'});
  await assert.rejects(reserve({...group,legs:[a.leg,{...b.leg,customer:{name:'No email'}}]}),{code:'INVALID_CUSTOMER'});
  assert.equal(await count(),0);
  assert.deepEqual(await effects(),baseline);
  console.log('PASS incorrect totals in both directions, wrong currency, tenant, duplicate quote, mixed traveler and inventory conflict rejected');
  // Abort during second confirmation. First leg, both simulated allocations,
  // both outbox writes and the group receipt must all roll back together.
  await pool.query("create function public.wave7_second_leg() returns trigger language plpgsql as $$ begin "+
    "if exists(select 1 from public.bookings where id=new.booking_id and idempotency_key='website:"+b.leg.quoteId+
    "') then raise exception 'second leg interrupted'; end if; return new; end $$; "+
    "create trigger wave7_second_leg before insert on public.durable_outbox for each row execute function public.wave7_second_leg()");
  try{await assert.rejects(reserve(),/second leg interrupted/);}
  finally{await pool.query('drop trigger wave7_second_leg on public.durable_outbox;drop function public.wave7_second_leg()');}
  assert.deepEqual(await effects(),baseline);
  // A malformed aggregate must abort even if both simulated legs succeeded.
  for(const fault of ['new.amount:=new.amount+1','new.booking_ids[2]:=new.booking_ids[1]']){
    await pool.query('create function public.wave7_bad_group() returns trigger language plpgsql as $$ begin '+
      fault+'; return new; end $$; create trigger wave7_bad_group before insert on public.website_group_receipts '+
      'for each row execute function public.wave7_bad_group()');
    try{await assert.rejects(reserve(),{code:'BOOKING_CONFLICT'});}
    finally{await pool.query('drop trigger wave7_bad_group on public.website_group_receipts;drop function public.wave7_bad_group()');}
    assert.deepEqual(await effects(),baseline);
  }
  console.log('PASS interrupted second commit and corrupt aggregate amount or membership roll back all simulated side effects');
  assert.equal(await count(),0);
  assert.equal((await pool.query('select count(*)::int n from public.website_group_receipts')).rows[0].n,0);
  for(const item of [a,b,c])assert.equal((await item.send({action:'status'})).phase,'QUOTED');
  const [receipt,copy]=await Promise.all([reserve(),reserve()]);
  assert.deepEqual(receipt,copy);
  assert.equal(new Set(receipt.references).size,2);
  const settled=await effects();
  await assert.rejects(reserve({...group,id:randomUUID(),legs:[c.leg,b.leg],due:c.due+b.due}),{code:'BOOKING_CONFLICT'});
  await assert.rejects(reserve({...group,legs:[b.leg,a.leg]}),{code:'BOOKING_CONFLICT'});
  const {rows}=await pool.query(
    'select x.amount::int as due,sum(p.amount)::int as total,count(distinct b.id)::int as bookings,'+
    'count(distinct b.customer_id)::int as customers,count(distinct o.booking_id)::int as events '+
    'from public.website_group_receipts x join public.bookings b on b.id=any(x.booking_ids) and b.tenant_id=x.tenant_id '+
    'join public.payments p on p.id=b.payment_id join public.durable_outbox o on o.booking_id=b.id '+
    "where x.id=$1 and b.state='confirmed' and p.state='succeeded' group by x.id",[group.id]);
  assert.deepEqual(rows,[{due:group.due,total:group.due,bookings:2,customers:1,events:2}]);
  const owner=createOwnerOperationsApi(pool);
  const legs=(await owner.read(island.owner.actor,tenantId)).bookings.filter(v=>receipt.references.includes(v.reference));
  assert.equal(legs.length,2);
  for(const leg of legs){
    assert.deepEqual(leg.actions,['note']);
    await assert.rejects(owner.write(island.owner.actor,tenantId,{action:'cancel',bookingId:leg.id,
      revision:leg.revision,idempotencyKey:randomUUID()}),{code:'CONFLICT'});
    for(const action of ['cancel','reschedule','extend'])
      await assert.rejects(pool.query("select public.apply_owner_fulfillment($1,$2,$3,0,$4)",
        [island.owner.actor,tenantId,leg.id,{action}]),{code:'40001'});
  }
  assert.deepEqual(await reserve(),receipt);
  assert.deepEqual(await effects(),settled);
  console.log('PASS atomic charter and shared departure, conflict, validation, second commit interruption, concurrent retry, exact readback');
  console.log('PASS settled leg reuse and individual cancellation, rescheduling and extension blocked');

  // Publish an inquiry on the same tenant. A valid request receipt cannot
  // substitute for a priced reservation, even when submitted by the same party.
  const {actor}=shared.owner,serviceId=shared.service.id;
  const journey=createOwnerJourneyApi(pool,checkout),website=createWebsiteApi(pool,checkout);
  const update=(current,change)=>journey.write(actor,tenantId,{serviceId,inventoryRevision:current.inventoryRevision,
    calendarRevision:current.calendarRevision,revision:current.revision,idempotencyKey:randomUUID(),...change});
  const current=await shared.read();
  const draft=await update(current,{action:'save',document:{...current.draft,inquiryOnly:true}});
  const {activeVersionId:versionId,installationId}=await update(draft,{action:'publish',reviewedTimezone:'America/Aruba'});
  const setup=await website.read(actor,tenantId,serviceId);
  const installed=await website.write(actor,tenantId,{action:'install',serviceId,revision:setup.revision,
    versionId,installationId,idempotencyKey:randomUUID()});
  const inquiry={siteId:installed.installation.siteId,sessionKey:randomUUID()};
  const enabled=[island.siteId,inquiry.siteId];
  const submitted=await createRuntimeApi(pool,checkout,{siteIds:enabled}).execute(origin,{...inquiry,
    command:{action:'inquire',versionId,idempotencyKey:randomUUID(),details:{...customer,details:'Family vacation'}}});
  assert.ok(submitted.inquiryReceipt);
  assert.equal(submitted.quote,null);
  assert.equal((await c.send({action:'status'})).phase,'QUOTED');
  const beforeInquiryGroup=await effects();
  await assert.rejects(reserveRuntimeGroup(pool,checkout,enabled,{...group,id:randomUUID(),due:c.due,
    legs:[c.leg,{...inquiry,quoteId:randomUUID(),customer}]}),{code:'BOOKING_CONFLICT'});
  assert.deepEqual(await effects(),beforeInquiryGroup);
  assert.equal((await c.send({action:'status'})).phase,'QUOTED');
  console.log('PASS same-tenant published quotation request rejected as a reservation leg with no booking or payment effects');
});
