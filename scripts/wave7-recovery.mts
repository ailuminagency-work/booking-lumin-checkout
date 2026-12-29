// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave7-recovery.mts
// The public application service drives the transactions. Only the disposable
// fixtures advance deadlines, report provider outcomes and simulate a DB outage.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {runBooking} from '../packages/runtime-client/src/booking-runtime';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
const checkout='https://checkout.wave7.example.test';
const mutation=(action,quoteId,fields={})=>({action,quoteId,idempotencyKey:randomUUID(),...fields});
const expectProblem=(work,...codes)=>assert.rejects(work,error=>{
  assert.ok(codes.includes(error.code),'Expected '+codes.join('/')+' but received '+error.code);
  return true;
});
const pass=(text:string)=>console.log('PASS',text);

await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const sites=await prepareRuntimeFixtures(pool,checkout);
  const {shared,detail,fleet,island}=sites;
  const siteIds=Object.values(sites).map(site=>site.siteId);
  const {rows}=await pool.query("select ((now() at time zone 'America/Aruba')::date + n)::text as day from generate_series(0,13) n order by n");
  const day=rows.map(r=>r.day);
  const boat=(d,guests=2)=>({date:day[d],guests});
  const rental=(a,b)=>({date:day[a],return_date:day[b],pickup_location:fleet.owner.locationId,category:fleet.service.categoryId});
  const shop=d=>({package:'package',vehicle:'suv',location:'shop',date:day[d]});
  const customer=()=>({name:'Synthetic guest',email:randomUUID()+'@example.test',phone:'+12025550101'});
  const defaultApi=createRuntimeApi(pool,checkout,{siteIds});
  const booking=async quoteId=>{
    const {rows}=await pool.query("select b.id,b.state,b.payment_id,b.customer_id,b.reference,r.status as resource,"+
      "h.status as capacity,r.quantity,(select count(*)::int from public.website_test_attempts where booking_id=b.id) attempts,"+
      "(select count(*)::int from public.payments where booking_id=b.id) payments,"+
      "(select count(*)::int from public.durable_outbox where booking_id=b.id) events "+
      "from public.bookings b join public.resource_reservations r on r.booking_id=b.id "+
      "left join public.capacity_holds h on h.booking_id=b.id where b.idempotency_key='website:'||$1::text",[quoteId]);
    assert.equal(rows.length,1);
    return rows[0];
  };
  const confirm=async (guest,expected)=>{
    const fresh=await guest.status();
    assert.equal(fresh.phase,'CONFIRMED');
    assert.equal(fresh.quote.id,guest.quoteId);
    if(expected)assert.deepEqual({...fresh,now:expected.now},expected);
    const row=await booking(guest.quoteId);
    assert.equal(row.state,'confirmed');
    assert.equal(row.reference,fresh.reference);
    assert.equal(row.payment_id,fresh.paymentId);
    assert.ok(row.customer_id);
    assert.equal(row.resource,'consumed');
    assert.equal(row.capacity,guest.site===fleet?null:'consumed');
    assert.deepEqual([row.attempts,row.payments,row.events],[1,1,1]);
    return fresh;
  };

  function session(site,api=defaultApi){
    const sessionKey=randomUUID();
    const send=async command=>BookingState.parse(await api.execute(site.origin,
      BookingRequest.parse({siteId:site.siteId,sessionKey,command})));
    const status=()=>send({action:'status'});
    const search=async answers=>(await send({action:'availability',answers})).options;
    const viaSdk=(command,beforeDelivery)=>runBooking(checkout,site.siteId,sessionKey,command,
      async (_url,init)=>{
        const snapshot=await api.execute(site.origin,JSON.parse(String(init?.body)));
        const response=Response.json({ok:true,data:snapshot});
        await beforeDelivery(snapshot);
        return response;
      });
    return {site,send,status,search,viaSdk};
  }
  async function quote(site,answers,api=defaultApi){
    const guest=session(site,api);
    const opened=await guest.status();
    assert.equal(opened.phase,'CONFIGURE');
    assert.equal(opened.website.versionId,site.initial.activeVersionId);
    const [option]=await guest.search(answers);
    assert.ok(option,'Expected a server-returned option for '+site.key);
    const quoted={action:'quote',answers,option,idempotencyKey:randomUUID()};
    const value=await guest.send(quoted);
    assert.equal(value.phase,'QUOTED');
    assert.deepEqual(value.quote.option,option);
    const quoteId=value.quote.id;
    const hold=mutation('hold',quoteId),pay=mutation('pay',quoteId),restart=mutation('restart',quoteId);
    const review=(input=customer())=>guest.send(mutation('customer',quoteId,{customer:input}));
    return {...guest,quoted,quoteId,hold,review,pay,restart};
  }
  async function ready(site,answers,api=defaultApi){
    const guest=await quote(site,answers,api);
    const held=await guest.send(guest.hold);
    assert.equal(held.phase,'HELD');
    assert.equal((await guest.review()).phase,'REVIEW');
    return guest;
  }

  const replay=await quote(island,boat(2));
  const {send,quoted,hold,restart,quoteId}=replay;
  assert.equal((await send(quoted)).quote.id,quoteId);
  await expectProblem(send({...quoted,answers:boat(2,3)}),'BOOKING_CONFLICT');
  const [first,duplicate]=await Promise.all([send(hold),send(hold)]);
  assert.deepEqual(first.hold,duplicate.hold);
  assert.equal(first.phase,'HELD');
  assert.equal((await replay.status()).hold.expiresAt,first.hold.expiresAt);
  await expectProblem(send({...hold,quoteId:randomUUID()}),'BOOKING_CONFLICT');
  assert.equal((await send(restart)).phase,'CONFIGURE');
  assert.equal((await send(restart)).phase,'CONFIGURE');
  await expectProblem(send(hold),'BOOKING_CONFLICT');
  const released=await booking(quoteId);
  assert.deepEqual([released.state,released.capacity,released.resource,released.attempts],['failed','released','released',0]);
  const replacement=await send({...quoted,idempotencyKey:randomUUID()});
  assert.notEqual(replacement.quote.id,quoteId);
  await expectProblem(send({...restart,quoteId:replacement.quote.id}),'BOOKING_CONFLICT');
  assert.equal((await replay.status()).quote.id,replacement.quote.id);
  pass('Matching requests reuse quote, hold and deadline. Changed requests conflict and stale releases cannot affect replacement quotes.');

  async function compete(site,answers){
    const customers=await Promise.all([quote(site,answers),quote(site,answers)]);
    assert.deepEqual(customers[0].quoted.option,customers[1].quoted.option);
    assert.equal(customers[0].quoted.option.remaining,1);
    const results=await Promise.allSettled(customers.map(g=>g.send(g.hold)));
    const winners=results.filter(r=>r.status==='fulfilled');
    assert.equal(winners.length,1,site.key+' must have one atomic winner');
    assert.equal(winners[0].value.phase,'HELD');
    const lost=results.findIndex(r=>r.status==='rejected');
    assert.ok(['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED','BOOKING_CONFLICT'].includes(results[lost].reason.code));
    assert.equal((await customers[lost].status()).hold,null);
    const ids=customers.map(g=>'website:'+g.quoteId);
    const {rows}=await pool.query('select idempotency_key from public.bookings where idempotency_key=any($1::text[])',[ids]);
    assert.deepEqual(rows,[{idempotency_key:ids[1-lost]}]);
    const winner=customers[1-lost];
    assert.equal((await booking(winner.quoteId)).resource,'held');
    pass(site.key+' contention produced one held allocation, one rejection and no orphan draft.');
    return winner;
  }
  // Separate devices have independent session identities. Contact details
  // cannot grant a second claim or recover a different device's receipt.
  const sameGuest=customer();
  const devices=await Promise.all([defaultApi,createRuntimeApi(pool,checkout,{siteIds})]
    .map(api=>quote(detail,shop(2),api)));
  assert.notEqual(devices[0].quoteId,devices[1].quoteId);
  assert.deepEqual(devices[0].quoted.option,devices[1].quoted.option);
  assert.equal(devices[0].quoted.option.remaining,1);
  const contention=await Promise.allSettled(devices.map(d=>d.send(d.hold)));
  const lostDevice=contention.findIndex(result=>result.status==='rejected');
  assert.equal(contention.filter(result=>result.status==='fulfilled').length,1);
  assert.ok(['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED','BOOKING_CONFLICT'].includes(contention[lostDevice].reason.code));
  const winner=devices[1-lostDevice],other=devices[lostDevice];
  assert.equal(contention[1-lostDevice].value.phase,'HELD');
  assert.equal((await booking(winner.quoteId)).resource,'held');
  await expectProblem(other.review(sameGuest),'BOOKING_CONFLICT');
  assert.equal((await winner.review(sameGuest)).phase,'REVIEW');
  await winner.send(winner.pay);
  await confirm(winner);
  await expectProblem(other.send(other.pay),'BOOKING_CONFLICT');
  const noReceipt=await other.status();
  assert.equal(noReceipt.hold,null);
  assert.equal(noReceipt.reference,null);
  assert.equal(noReceipt.paymentId,null);
  const orphan=await pool.query("select count(*)::int n from public.bookings where idempotency_key=$1",['website:'+other.quoteId]);
  assert.equal(orphan.rows[0].n,0);
  pass('Two independent sessions competed for the last detailing slot. Only the winner could submit the guest details or pay.');
  const group=await quote(shared,boat(3,19));
  await group.send(group.hold);
  await expectProblem(group.review(),'INVALID_CUSTOMER');
  assert.equal((await booking(group.quoteId)).attempts,0);
  await group.review({...customer(),custom_000000000001:'Synthetic group'});
  await group.send(group.pay);
  await confirm(group);
  assert.equal((await booking(group.quoteId)).quantity,19);
  const twentieth=await compete(shared,boat(3,1));
  await twentieth.review();
  await twentieth.send(twentieth.pay);
  await confirm(twentieth);
  const full=await session(shared).search(boat(3,1));
  assert.ok(full.every(o=>Date.parse(o.start)>=Date.parse(group.quoted.option.end)));
  pass('A 19-person party and the last seat consume all 20 places.');

  // One owner maintenance window sits inside the long rental and only
  // inside the shorter rental's turnaround. Both quotes predate the change.
  const week=await quote(fleet,rental(2,9));
  const short=await quote(fleet,rental(4,5));
  const vehicle=short.quoted.option.resourceId;
  assert.ok(vehicle&&vehicle===week.quoted.option.resourceId);
  const returnAt=Date.parse(short.quoted.option.end);
  const block={scope:'resource',targetId:vehicle,kind:'maintenance',label:'Scheduled vehicle service',
    start:new Date(returnAt+30*60000).toISOString(),end:new Date(returnAt+60*60000).toISOString()};
  assert.ok(week.quoted.option.start<block.start&&block.end<week.quoted.option.end);
  const ownerCalendar=createOwnerCalendarApi(pool);
  const {actor:rentalOwner,tenant:fleetTenant}=fleet.owner;
  const readCalendar=()=>ownerCalendar.read(rentalOwner,fleetTenant,day[5],1);
  async function changeCalendar(change){
    const before=await readCalendar();
    const saved=await ownerCalendar.write(rentalOwner,fleetTenant,{...change,revision:before.revision,
      inventoryRevision:before.inventory.revision,timezone:before.timezone,idempotencyKey:randomUUID()},day[5],1);
    const fresh=await readCalendar();
    assert.equal(saved.revision,before.revision+1);
    assert.equal(fresh.revision,saved.revision);
    assert.deepEqual(fresh.blocks,saved.blocks);
    return fresh;
  }
  const blocked=await changeCalendar({action:'block',block});
  const stored=blocked.blocks.find(b=>b.targetId===vehicle&&b.kind==='maintenance');
  assert.ok(stored);
  assert.deepEqual(stored,{...block,id:stored.id});
  const browsing=session(fleet);
  await browsing.status();
  assert.deepEqual(await browsing.search(week.quoted.answers),[]);
  assert.ok((await browsing.search(short.quoted.answers)).every(o=>o.start!==short.quoted.option.start));
  await expectProblem(browsing.send({...week.quoted,idempotencyKey:randomUUID()}),'RESOURCE_CHANGED');
  for(const stale of [week,short]){
    await expectProblem(stale.send(stale.hold),'RESOURCE_CHANGED');
    assert.equal((await stale.status()).hold,null);
    assert.equal((await pool.query('select id from public.bookings where idempotency_key=$1',
      ['website:'+stale.quoteId])).rowCount,0);
  }
  pass('Owner maintenance excludes a surrounding week and a turnaround-only conflict. Prior availability and quotes cannot allocate.');
  const reopened=await changeCalendar({action:'remove',blockId:stored.id});
  assert.ok(!reopened.blocks.some(b=>b.id===stored.id));
  for(const prior of [week,short]){
    const [available]=await browsing.search(prior.quoted.answers);
    assert.deepEqual(available,prior.quoted.option);
  }
  pass('Removing maintenance restores the same vehicle and times through fresh customer availability.');

  const car=await compete(fleet,rental(4,6));
  const offers=session(fleet);
  await offers.status();
  for(const dates of [[2,9],[4,5],[5,7]]){
    const options=await offers.search(rental(...dates));
    assert.equal(options.length,0,'Requested rental intersects the held unit');
  }
  const after=await offers.search(rental(6,7));
  assert.equal(Date.parse(after[0].start)-Date.parse(car.quoted.option.end),90*60_000);
  pass('Surrounding, contained and overlapping multi-day rentals excluded. First reusable time honors 90 minutes of turnaround.');

  for(const outcome of ['UNKNOWN','ACTION_REQUIRED','PROCESSING','FAILED']){
    let attempts=0;
    const api=createRuntimeApi(pool,checkout,{siteIds,simulate:()=>{attempts++;return outcome;}});
    const g=await ready(island,boat(4+['UNKNOWN','ACTION_REQUIRED','PROCESSING','FAILED'].indexOf(outcome)),api);
    assert.equal((await g.send(g.pay)).phase,outcome);
    const pending=await g.status();
    assert.equal(pending.phase,outcome);
    assert.equal(pending.reference,null);
    const before=await booking(g.quoteId);
    assert.deepEqual([before.attempts,before.payments,before.events,before.payment_id],[1,0,0,null]);
    if(outcome==='FAILED'){
      assert.equal((await g.send(g.restart)).phase,'CONFIGURE');
      assert.equal((await booking(g.quoteId)).resource,'released');
    }else{
      await expectProblem(g.send(g.restart),'BOOKING_CONFLICT');
      assert.equal((await g.send(g.pay)).phase,outcome);
      const changed=await pool.query("update public.website_test_attempts set state='SUCCEEDED' where quote_id=$1 and state=$2",[g.quoteId,outcome]);
      assert.equal(changed.rowCount,1);
      // Duplicate notification before the first status read is harmless.
      await pool.query("update public.website_test_attempts set state='SUCCEEDED' where quote_id=$1",[g.quoteId]);
      await assert.rejects(pool.query("update public.website_test_attempts set state='FAILED' where quote_id=$1",[g.quoteId]),
        {code:'22023'});
      await confirm(g,await g.status());
    }
    assert.equal(attempts,1);
    pass('Provider '+outcome+' handled without a duplicate attempt or premature confirmation.');
  }

  // Hold the response in the SDK transport while the simulator records two
  // success observations. A parallel status request reconciles the booking.
  let earlyAttempts=0;
  const early=await ready(island,boat(3),createRuntimeApi(pool,checkout,{siteIds,
    simulate:()=>{earlyAttempts++;return 'PROCESSING';}}));
  let beforeDelivery;
  const delayedReply=await early.viaSdk(early.pay,async snapshot=>{
    assert.equal(snapshot.phase,'PROCESSING');
    for(let i=0;i<2;i++){
      const observed=await pool.query("update public.website_test_attempts set state='SUCCEEDED' where quote_id=$1",[early.quoteId]);
      assert.equal(observed.rowCount,1);
    }
    beforeDelivery=await confirm(early);
  });
  assert.ok(beforeDelivery);
  assert.equal(delayedReply.phase,'PROCESSING');
  assert.equal(delayedReply.reference,null);
  const reread=await early.viaSdk({action:'status'},()=>{});
  assert.equal(reread.reference,beforeDelivery.reference);
  const retry=await early.viaSdk(early.pay,()=>{});
  assert.equal(retry.paymentId,beforeDelivery.paymentId);
  assert.equal(retry.reference,beforeDelivery.reference);
  await confirm(early,beforeDelivery);
  assert.equal(earlyAttempts,1);
  pass('Duplicate simulator success before SDK delivery of PROCESSING reconciled on status and retry to one payment and booking.');

  const paid=await ready(detail,shop(4));
  await paid.send(paid.pay); // Deliberately drop the response.
  const recovered=await confirm(paid);
  assert.equal((await paid.send(paid.pay)).paymentId,recovered.paymentId);
  await expectProblem(paid.send(paid.restart),'BOOKING_CONFLICT');
  await confirm(paid,recovered);
  pass('Lost payment response recovered the original receipt, payment and notification.');

  const delayed=await ready(detail,shop(5));
  // Interrupt the final outbox write after a test-provider success. This
  // deliberate fault exists only in the fresh loopback cluster and is removed
  // before we read the independent provider outcome through status.
  await pool.query(`create function public.wave7_delivery_outage() returns trigger language plpgsql as $$
    begin
      raise exception 'fixture delivery outage' using errcode='P0001';
    end $$;
    create trigger wave7_delivery_outage before insert on public.durable_outbox
      for each row execute function public.wave7_delivery_outage()`);
  try{
    await expectProblem(delayed.send(delayed.pay),'P0001','PAYMENT_UNKNOWN','TEMPORARY_FAILURE');
    const incomplete=await booking(delayed.quoteId);
    assert.deepEqual([incomplete.attempts,incomplete.state,incomplete.customer_id,incomplete.resource,
      incomplete.payments,incomplete.events],[1,'draft',null,'held',0,0]);
    const {rows}=await pool.query('select state from public.website_test_attempts where quote_id=$1',[delayed.quoteId]);
    assert.deepEqual(rows,[{state:'SUCCEEDED'}]);
  }finally{
    await pool.query('drop trigger wave7_delivery_outage on public.durable_outbox;drop function public.wave7_delivery_outage()');
  }
  await confirm(delayed,await delayed.status());
  pass('Database interruption after provider success rolled back booking writes. Status then committed exactly once.');

  async function expireHold(guest){
    const expires=await booking(guest.quoteId);
    const {rows:[{stamp}]}=await pool.query("select clock_timestamp()-interval '1 second' as stamp");
    for(const table of ['resource_reservations','capacity_holds']){
      const changed=await pool.query('update public.'+table+' set expires_at=$2 where booking_id=$1',[expires.id,stamp]);
      assert.equal(changed.rowCount,1);
    }
    await pool.query("update public.website_booking_sessions set record=jsonb_set(jsonb_set(record,"+
      "'{allocation,expiresAt}',to_jsonb($2::text)),'{hold,expiresAt}',to_jsonb($2::text)) where quote_id=$1",
      [guest.quoteId,stamp.toISOString()]);
  }
  const expiring=await ready(island,boat(8));
  await expireHold(expiring);
  assert.equal((await expiring.status()).phase,'EXPIRED');
  await expectProblem(expiring.send(expiring.pay),'HOLD_EXPIRED','BOOKING_CONFLICT');
  const expired=await booking(expiring.quoteId);
  assert.deepEqual([expired.capacity,expired.resource,expired.attempts],['expired','expired',0]);
  const next=await quote(island,boat(8));
  assert.deepEqual(next.quoted.option,expiring.quoted.option);
  pass('Expired allocation cannot start a payment and capacity returns to the published offering.');

  const obsolete=await ready(island,boat(9));
  await pool.query("update public.website_booking_sessions set record=jsonb_set(record,'{quote,expiresAt}',to_jsonb($2::text)) "+
    "where quote_id=$1",[obsolete.quoteId,'2000-01-01T00:00:00.000Z']);
  assert.equal((await obsolete.send(obsolete.pay)).phase,'EXPIRED');
  const stalePrice=await booking(obsolete.quoteId);
  assert.deepEqual([stalePrice.attempts,stalePrice.resource,stalePrice.capacity],[0,'released','released']);
  pass('Earlier quote expiry releases the still-live hold without starting payment.');

  // Suspend the simulator write until the quote expires. This is separate
  // from the pre-expired quote above and the late provider success below.
  const during=await ready(detail,shop(8));
  await pool.query(`create function public.wave7_pause_attempt() returns trigger language plpgsql as $$
    declare deadline timestamptz;
    begin
      select (record#>>'{quote,expiresAt}')::timestamptz into strict deadline
        from public.website_booking_sessions where quote_id=new.quote_id;
      if deadline<=clock_timestamp() or deadline>clock_timestamp()+interval '3 seconds' then
        raise exception 'expected a live short-duration quote';
      end if;
      perform pg_sleep_until(deadline+interval '10 milliseconds');
      return new;
    end $$;
    create trigger wave7_pause_attempt before insert on public.website_test_attempts
      for each row execute function public.wave7_pause_attempt()`);
  try{
    const deadline=await pool.query(`update public.website_booking_sessions
      set record=jsonb_set(record,'{quote,expiresAt}',to_jsonb(to_char(
        (clock_timestamp()+interval '2 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      where quote_id=$1`,[during.quoteId]);
    assert.equal(deadline.rowCount,1);
    await expectProblem(during.send(during.pay),'HOLD_EXPIRED');
  }finally{
    await pool.query('drop trigger wave7_pause_attempt on public.website_test_attempts;drop function public.wave7_pause_attempt()');
  }
  const rolledBack=await booking(during.quoteId);
  assert.deepEqual([rolledBack.attempts,rolledBack.payments,rolledBack.events,rolledBack.resource,rolledBack.capacity],
    [0,0,0,'held','active']);
  assert.equal((await during.status()).phase,'EXPIRED');
  const freed=await booking(during.quoteId);
  assert.deepEqual([freed.attempts,freed.payments,freed.events,freed.resource,freed.capacity],
    [0,0,0,'released','released']);
  pass('Quote expiry during payment insertion rolls back the attempt. Status releases both allocations without payment or confirmation.');

  const late=await ready(island,boat(10),createRuntimeApi(pool,checkout,{siteIds,simulate:()=>'PROCESSING'}));
  assert.equal((await late.send(late.pay)).phase,'PROCESSING');
  await expireHold(late);
  const changed=await pool.query("update public.website_test_attempts set state='SUCCEEDED' where quote_id=$1 and state='PROCESSING'",[late.quoteId]);
  assert.equal(changed.rowCount,1);
  assert.equal((await late.status()).phase,'UNKNOWN');
  assert.equal((await late.send(late.pay)).phase,'UNKNOWN');
  await expectProblem(late.send(late.restart),'BOOKING_CONFLICT');
  const uncertain=await booking(late.quoteId);
  assert.deepEqual([uncertain.attempts,uncertain.payments,uncertain.events,uncertain.state],[1,0,0,'draft']);
  pass('Provider success after hold expiry stays unresolved, without duplicate attempt or false confirmation.');

  const republished=await ready(detail,shop(6));
  const updated=await detail.publish('Changed package title');
  assert.notEqual(updated.activeVersionId,detail.initial.activeVersionId);
  await expectProblem(republished.send(republished.pay),'JOURNEY_UPDATED');
  const stale=await booking(republished.quoteId);
  assert.deepEqual([stale.attempts,stale.payments,stale.events],[0,0,0]);
  pass('A republished Journey cannot silently reuse a hold to start payment.');
  const original=await confirm(paid,recovered);
  assert.equal(original.website.versionId,detail.initial.activeVersionId);
  pass('Previously confirmed receipt remains pinned to its original publication after the Journey changes.');

  const staleQuote=await quote(shared,boat(11));
  const inventory=createOwnerInventoryApi(pool),{actor,tenant}=shared.owner;
  const current=await inventory.read(actor,tenant);
  const service=current.services.find(s=>s.id===shared.service.id);
  const updatedPrices=await inventory.write(actor,tenant,{action:'service',revision:current.revision,
    idempotencyKey:randomUUID(),service:{...service,price:service.price+1000}});
  assert.equal(updatedPrices.services.find(s=>s.id===service.id).price,service.price+1000);
  await expectProblem(staleQuote.send(staleQuote.hold),'PRICE_CHANGED');
  assert.equal((await pool.query("select id from public.bookings where idempotency_key=$1",
    ['website:'+staleQuote.quoteId])).rowCount,0);
  pass('A real owner price edit invalidates the quoted total before any allocation or payment.');
});
