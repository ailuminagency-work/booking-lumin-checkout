import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {reserveRuntimeGroup} from '../apps/api/src/runtime-group';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {testRuntimeLifecycle} from '../apps/api/src/runtime-lifecycle.integration';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')));
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0181_journey_processor_attestation.sql');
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
  await assert.rejects(reserve({...group,due:group.due-1}),{code:'PRICE_CHANGED'});
  await assert.rejects(reserve({...group,due:a.due+c.due,legs:[a.leg,c.leg]}),{code:'RESOURCE_CHANGED'});
  await assert.rejects(reserve({...group,legs:[a.leg,{...b.leg,customer:{name:'No email'}}]}),{code:'INVALID_CUSTOMER'});
  assert.equal(await count(),0);
  // Abort during second confirmation. First leg, both simulated allocations,
  // both outbox writes and the group receipt must all roll back together.
  await pool.query("create function public.wave7_second_leg() returns trigger language plpgsql as $$ begin "+
    "if exists(select 1 from public.bookings where id=new.booking_id and idempotency_key='website:"+b.leg.quoteId+
    "') then raise exception 'second leg interrupted'; end if; return new; end $$; "+
    "create trigger wave7_second_leg before insert on public.durable_outbox for each row execute function public.wave7_second_leg()");
  try{await assert.rejects(reserve(),/second leg interrupted/);}
  finally{await pool.query('drop trigger wave7_second_leg on public.durable_outbox;drop function public.wave7_second_leg()');}
  assert.equal(await count(),0);
  assert.equal((await pool.query('select count(*)::int n from public.website_group_receipts')).rows[0].n,0);
  for(const item of [a,b,c])assert.equal((await item.send({action:'status'})).phase,'QUOTED');
  const [receipt,copy]=await Promise.all([reserve(),reserve()]);
  assert.deepEqual(receipt,copy);
  assert.equal(new Set(receipt.references).size,2);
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
    await assert.rejects(pool.query("select public.apply_owner_fulfillment($1,$2,$3,0,$4)",
      [island.owner.actor,tenantId,leg.id,{action:'cancel'}]),{code:'40001'});
  }
  assert.deepEqual(await reserve(),receipt);
  console.log('PASS atomic charter and shared departure, conflict, validation, second commit interruption, concurrent retry, exact readback');
});
