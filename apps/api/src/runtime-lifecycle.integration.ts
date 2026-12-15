import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {Selection,toInventoryService,type InventoryService} from '@lumin/contracts';
import {createPricingEngine} from '@lumin/core';
import {readCalendarSnapshot} from './owner-calendar';
import {createOwnerBookingDetailReader,createOwnerBookingsListReader} from './owner-bookings';
import {commitRuntime,expireRuntime,holdRuntime} from './runtime-lifecycle';

type Site={owner:{actor:string;tenant:string};siteId:string;service:InventoryService;initial:{activeVersionId:string}};

/** Run against the four installed synthetic sites produced by prepareRuntimeFixtures.
 * Confirmations go through the actual payment writer and durable outbox. */
export async function testRuntimeLifecycle(pool:Pool,sites:Record<'detail'|'fleet'|'island'|'shared',Site>){
  const {rows:[scope]}=await pool.query("select current_database() db,host(inet_server_addr()) host,"+
    " ((now() at time zone 'America/Aruba')::date+3)::text as day");
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  async function transaction<T>(operation:(client:PoolClient)=>Promise<T>){
    const c=await pool.connect();
    try{
      await c.query('begin isolation level read committed; set local role service_role');
      const result=await operation(c);
      await c.query('commit');
      return result;
    }catch(error){await c.query('rollback');throw error;}
    finally{c.release();}
  }

  async function scenario(site:Site,day:number,contact?:{name:string;email:string;phone:string;address:string}){
    const {tenant,actor}=site.owner,s=site.service;
    const check={serviceId:s.id,resourceId:s.resourceId,periods:s.rental?3:1,
      quantity:s.mode==='SCHEDULED_CAPACITY'?19:s.mode==='EXCLUSIVE_RESOURCE_SLOT'?8:1,
      start:new Date(Date.parse(scope.day+'T15:00:00.000Z')+day*86400000).toISOString()};
    const selection=Selection.parse({serviceId:s.id,addonIds:[s.addons[0]!.id],
      ...(s.rental?{rentalPeriods:check.periods}:s.detailing?{answers:{package:{choiceIds:['package']},
        vehicle:{choiceIds:['suv']},location:{choiceIds:['mobile']}}}:{answers:{guests:{quantity:check.quantity}}})});
    const pricing=createPricingEngine().price(toInventoryService(s,tenant,'USD')!,selection);
    const customer=contact??{name:'Test Customer',email:randomUUID()+'@example.test',phone:'+14155550123'};
    const answers=s.detailing?{mobile_address:contact?.address??'1 Test Road, Palm Beach'}:{};
    const guest={...customer,address:answers.mobile_address??null};
    const id=randomUUID();
    const hold=()=>transaction(async c=>{
      await c.query("select pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||$1||':'||$2,0))",[tenant,s.id]);
      const snapshot=await readCalendarSnapshot(c,actor,tenant,null,7,check);
      return holdRuntime(c,snapshot,check,selection,pricing,id);
    });
    const allocation=await hold();
    assert.deepEqual(await hold(),allocation);
    const bid=allocation.bookingId;
    const duration=s.rental?s.rental.periodMinutes*check.periods:s.durationMinutes;
    const option={start:check.start,end:new Date(Date.parse(check.start)+60000*duration).toISOString(),
      resourceId:allocation.resourceId};
    const record={quote:{id,option,expiresAt:allocation.expiresAt,currency:'USD',
      due:pricing.total.amount+pricing.deposit.amount},allocation,customer:{name:customer.name,email:customer.email,
      phone:customer.phone,custom_000000000001:'Party '+day},answers,selection,pricing};
    await pool.query("insert into public.website_booking_sessions(session_hash,tenant_id,site_id,version_id,quote_id,booking_id,record) "+
      "values($1,$2,$3,$4,$5,$6,$7)",[randomBytes(32).toString('hex'),tenant,site.siteId,site.initial.activeVersionId,id,bid,record]);
    const payment={id:randomUUID(),amount:pricing.total.amount+pricing.deposit.amount,currency:'USD',intentId:'staging_mock:'+bid};
    const attempt=(state:string)=>pool.query("insert into public.website_test_attempts "+
      "(id,tenant_id,booking_id,quote_id,amount,currency,intent_id,state) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [payment.id,tenant,bid,id,payment.amount,payment.currency,payment.intentId,state]);
    const commit=()=>transaction(c=>commitRuntime(c,tenant,allocation,guest,payment));
    const expire=(release=false)=>transaction(c=>expireRuntime(c,tenant,bid,release));
    return {allocation,bid,tenant,customer:guest,payment,attempt,commit,expire};
  }

  for(const site of [sites.shared,sites.island,sites.fleet,sites.detail]){
    const {allocation,bid,tenant,payment,customer,attempt,commit}=await scenario(site,0);
    await attempt('UNKNOWN');
    await assert.rejects(commit(),{code:'22023'});
    await pool.query("update public.website_test_attempts set state='SUCCEEDED' where id=$1",[payment.id]);
    await assert.rejects(transaction(c=>commitRuntime(c,tenant,allocation,customer,{...payment,amount:1})),{code:'22023'});
    // The provider has acknowledged, but the application loses its transaction
    // after the outbox insert. No partial confirmation escapes a rollback.
    await assert.rejects(transaction(async c=>{
      await commitRuntime(c,tenant,allocation,customer,payment);
      throw new Error('ROLLBACK_AFTER_CONFIRMATION');
    }),/ROLLBACK_AFTER_CONFIRMATION/);
    const pending=await pool.query("select b.state,b.customer_id,b.payment_id,r.status,a.state as attempt,"+
      " (select count(*)::int from public.durable_outbox where booking_id=b.id) as events"+
      " from public.bookings b join public.website_test_attempts a on a.booking_id=b.id"+
      " join public.resource_reservations r on r.booking_id=b.id where b.id=$1",[bid]);
    assert.deepEqual(pending.rows,[{state:'draft',customer_id:null,payment_id:null,status:'held',attempt:'SUCCEEDED',events:0}]);
    const confirmed=await commit();
    assert.deepEqual(await commit(),confirmed);
    assert.deepEqual([confirmed.bookingId,confirmed.paymentId,confirmed.reference],[bid,payment.id,allocation.reference]);
    const state=(await pool.query("select b.state,b.payment_id,b.customer_id,p.amount::int,p.currency,p.state as payment,"+
      " rr.status as resource,rr.quantity,h.status as capacity,"+
      " (select array_agg(to_state order by id) from public.booking_state_history where booking_id=b.id) as history,"+
      " (select count(*)::int from public.durable_outbox where booking_id=b.id and event_type='booking.confirmed') as events"+
      " from public.bookings b join public.payments p on p.booking_id=b.id join public.resource_reservations rr on rr.booking_id=b.id"+
      " left join public.capacity_holds h on h.booking_id=b.id where b.id=$1 and b.tenant_id=$2",[bid,tenant])).rows;
    assert.deepEqual(state,[{state:'confirmed',payment_id:payment.id,customer_id:confirmed.customerId,amount:payment.amount,
      currency:'USD',payment:'succeeded',resource:'consumed',quantity:site===sites.shared?19:1,
      capacity:site.service.rental?null:'consumed',history:['draft','pending_payment','confirmed'],events:1}]);
    console.log('PASS website booking',site.service.mode);
  }
  const email=randomUUID()+'@example.test';
  const guests=[
    {name:'First Guest',email,phone:'+14155550111',address:'1 Test Road, Palm Beach'},
    {name:'Second Guest',email,phone:'+14155550222',address:'2 Test Road, Palm Beach'},
  ];
  const {actor,tenant}=sites.detail.owner;
  const receipts=[];
  for(const [index,guest] of guests.entries()){
    const next=await scenario(sites.detail,index+1,guest);
    await next.attempt('SUCCEEDED');
    receipts.push(await next.commit());
  }
  assert.equal(receipts[0]!.customerId,receipts[1]!.customerId);
  assert.deepEqual((await pool.query('select name,phone from public.customers where tenant_id=$1 and email=$2',
    [tenant,email])).rows,[{name:guests[0]!.name,phone:guests[0]!.phone}]);
  // The durable contact and form answers survive loss of the short-lived session.
  await pool.query('delete from public.website_booking_sessions where tenant_id=$1 and booking_id=any($2::uuid[])',
    [tenant,receipts.map(item=>item.bookingId)]);
  const list=await createOwnerBookingsListReader(pool)(actor,tenant,{limit:100,before:null});
  for(const [index,receipt] of receipts.entries()){
    const {address,...contact}=guests[index]!;
    const detail=await createOwnerBookingDetailReader(pool)(actor,tenant,receipt.bookingId);
    assert.equal(list.bookings.find(item=>item.id===receipt.bookingId)?.customerName,contact.name);
    assert.deepEqual(detail.customer,{id:receipt.customerId,...contact});
    assert.equal(detail.contactSource,'website_booking');
    const recipient=await transaction(c=>c.query('select lumin.website_confirmation_contact($1,$2) as contact',
      [tenant,receipt.bookingId]));
    assert.deepEqual(recipient.rows[0].contact,{id:receipt.customerId,tenantId:tenant,...contact});
    assert.deepEqual(detail.booking.address,{line1:address});
    const snapshot=await pool.query("select customer_snapshot->>'custom_000000000001' as answer,"+
      " answers_snapshot->>'mobile_address' as address from lumin.website_allocations where tenant_id=$1 and booking_id=$2",
      [tenant,receipt.bookingId]);
    assert.deepEqual(snapshot.rows,[{answer:'Party '+(index+1),address}]);
    assert.ok(!JSON.stringify(detail).includes('custom_000000000001'));
  }
  console.log('PASS per-booking contacts and answers for repeated customer email');
  const late=await scenario(sites.shared,2);
  await late.attempt('SUCCEEDED');
  await pool.query("update public.website_booking_sessions set record=jsonb_set(record,'{quote,expiresAt}',"+
    "to_jsonb(clock_timestamp()-interval '1 second')) where booking_id=$1",[late.bid]);
  await assert.rejects(late.commit(),{code:'40001'});
  await assert.rejects(late.expire(true),{code:'40001'});
  assert.deepEqual((await pool.query("select b.state,b.payment_id,r.status from public.bookings b "+
    "join public.resource_reservations r on r.booking_id=b.id where b.id=$1",[late.bid])).rows,
    [{state:'draft',payment_id:null,status:'held'}]);
  const released=await scenario(sites.island,1);
  await assert.rejects(released.expire(),{code:'40001'});
  await released.expire(true);
  const expired=await scenario(sites.island,1);
  await pool.query("update public.resource_reservations set expires_at=clock_timestamp()-interval '1 ms' where booking_id=$1",[expired.bid]);
  await expired.expire();
  for(const [bid,status] of [[released.bid,'released'],[expired.bid,'expired']]){
    assert.deepEqual((await pool.query("select b.state,r.status as unit,h.status as capacity from public.bookings b "+
      "join public.resource_reservations r on r.booking_id=b.id join public.capacity_holds h on h.booking_id=b.id "+
      "where b.id=$1",[bid])).rows,[{state:'failed',unit:status,capacity:status}]);
  }
  console.log('PASS release and expiry');
}
