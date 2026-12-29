// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-mixed.mts
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {enterService} from './wave8-fixtures.mts';
import {record} from './wave8-reconciliation.mts';
import {mixedBookings,passReturnDeadline} from './wave8-mixed-fixture.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');

await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const {actor,tenant,first,next}=await mixedBookings(pool,'https://checkout.wave8.example.test');
  const api=createOwnerOperationsApi(pool);
  const act=(booking,revision,action,fields={})=>api.write(actor,tenant,{
    bookingId:booking.id,revision,action,idempotencyKey:randomUUID(),...fields});
  assert.equal(first.site.service.mode,'DATE_RANGE_RESOURCE');
  assert.equal(next.site.service.mode,'EXCLUSIVE_RESOURCE_SLOT');
  assert.equal(first.resourceId,next.resourceId);
  assert.notEqual(first.site.initial.activeVersionId,next.site.initial.activeVersionId);
  assert.notEqual(first.paymentId,next.paymentId);
  assert.equal(first.quote.due,20000);
  assert.equal(next.quote.due,18000);
  assert.ok(next.capacityHoldId);
  await record(pool,first,'confirmed','UPCOMING',[]);
  await record(pool,next,'confirmed','UPCOMING',[]);
  console.log('PASS two published and paid products share one vehicle. Driver age 24 rejected, 25 accepted.');

  await enterService(pool,first);
  const at=minutes=>new Date(Date.parse(first.start)+minutes*60000).toISOString();
  const returned=at(8);
  await act(first,0,'pickup',{at:at(1),odometer:100});
  await passReturnDeadline(pool,first,next);
  const overdue=await api.read(actor,tenant);
  const blocked=overdue.bookings.find(b=>b.id===next.id);
  assert.ok(blocked&&blocked.start<=overdue.now&&overdue.now<blocked.end);
  assert.equal(blocked.blockedBy,first.reference);
  assert.equal(overdue.bookings.find(b=>b.id===first.id)?.nextReference,next.reference);
  assert.ok(!blocked.actions.includes('checkIn'));
  assert.ok(blocked.actions.includes('cancel')&&blocked.actions.includes('reschedule'));
  await assert.rejects(act(next,0,'checkIn'),{code:'CONFLICT'});
  await assert.rejects(pool.query('select public.apply_owner_fulfillment($1,$2,$3,0,$4)',
    [actor,tenant,next.id,{action:'checkIn'}]),{code:'40001'});
  await assert.rejects(act(first,1,'return',{at:returned,odometer:135}),{code:'CONFLICT'});
  await record(pool,next,'confirmed','UPCOMING',[]);
  await record(pool,first,'confirmed','IN_USE',['pickup']);
  console.log('PASS guest check-in rejected by API and database while the prior rental is overdue.');

  await act(next,0,'cancel',{note:'Vehicle has not returned'});
  await record(pool,next,'cancelled','CANCELLED',['cancel']);
  await act(first,1,'return',{at:returned,odometer:135});
  const receipt=await record(pool,first,'completed','RETURNED',['pickup','return']);
  assert.equal(+receipt.occupied_end,Date.parse(returned)+90*60000);
  assert.equal(receipt.end_odometer-receipt.start_odometer,35);
  const fresh=await api.read(actor,tenant);
  assert.equal(fresh.bookings.length,2);
  assert.ok(fresh.bookings.every(b=>b.paymentState==='succeeded'&&!b.blockedBy&&!b.nextReference));
  const {rows:[counts]}=await pool.query(`select
    (select count(*)::int from public.bookings where tenant_id=$1) bookings,
    (select count(*)::int from public.website_test_attempts where tenant_id=$1) attempts,
    (select count(*)::int from public.payments where tenant_id=$1) payments,
    (select count(*)::int from public.refunds where booking_id=any($2)) refunds`,[tenant,[first.id,next.id]]);
  assert.deepEqual(counts,{bookings:2,attempts:2,payments:2,refunds:0});
  console.log('PASS tour cancellation releases capacity and vehicle, rental returns safely, two payments remain unchanged.');
  // Delivery is a fixed add-on. A zero per-period price makes an extension
  // possible without collecting or waiving any additional amount.
  const extra=await mixedBookings(pool,'https://checkout.wave8.example.test',true);
  const trip=extra.first;
  const change={action:'extend',periods:3,bookingId:trip.id,revision:0};
  const plan=await api.preview(extra.actor,extra.tenant,change);
  assert.equal(plan.issue,null);
  assert.equal(plan.due,0);
  assert.equal(plan.options.length,1);
  const [option]=plan.options;
  assert.equal(option.resourceId,trip.resourceId);
  assert.equal(Date.parse(option.end)-Date.parse(trip.end),86400000);
  const extend={...change,option,idempotencyKey:randomUUID()};
  const moved=await api.write(extra.actor,extra.tenant,extend);
  assert.equal(moved.bookings.find(b=>b.id===trip.id).periods,3);
  assert.deepEqual((await api.write(extra.actor,extra.tenant,extend)).receipt,moved.receipt);
  trip.end=option.end;
  await record(pool,trip,'confirmed','UPCOMING',['extend']);
  await enterService(pool,trip);
  const handover=(booking,revision,action)=>api.write(extra.actor,extra.tenant,
    {action,bookingId:booking.id,revision,idempotencyKey:randomUUID()});
  const enabled=(await api.read(extra.actor,extra.tenant)).bookings.find(b=>b.id===trip.id).actions;
  assert.ok(enabled.includes('checkIn')&&!enabled.includes('pickup'));
  await handover(trip,1,'checkIn');
  const calendar=createOwnerCalendarApi(pool);
  const freeDate=new Date(Date.parse(extra.next.start)+2*86400000).toISOString();
  const available=async()=> (await calendar.check(extra.actor,extra.tenant,{serviceId:trip.site.service.id,
    start:freeDate,resourceId:trip.resourceId,quantity:1,periods:1})).options.length;
  assert.equal(await available(),1);
  await passReturnDeadline(pool,trip,extra.next);
  assert.equal(await available(),0);
  const unavailable=await api.read(extra.actor,extra.tenant);
  const guide=unavailable.bookings.find(b=>b.id===extra.next.id);
  assert.equal(guide.blockedBy,trip.reference);
  assert.ok(!guide.actions.includes('checkIn')&&guide.actions.includes('cancel'));
  await assert.rejects(handover(extra.next,0,'checkIn'),{code:'CONFLICT'});
  await assert.rejects(pool.query('select public.apply_owner_fulfillment($1,$2,$3,0,$4)',
    [extra.actor,extra.tenant,extra.next.id,{action:'checkIn'}]),{code:'40001'});
  await assert.rejects(pool.query("update public.resource_reservations set status='held' where booking_id=$1",
    [extra.next.id]),{code:'40001'});
  await assert.rejects(handover(trip,2,'complete'),{code:'CONFLICT'});
  await record(pool,trip,'confirmed','CHECKED_IN',['extend','checkIn']);
  await handover(extra.next,0,'cancel');
  await record(pool,extra.next,'cancelled','CANCELLED',['cancel']);
  assert.equal(await available(),0);
  await handover(trip,2,'complete');
  const completed=await record(pool,trip,'completed','COMPLETED',['extend','checkIn','complete']);
  const {rows:[completion]}=await pool.query("select (details->>'at')::timestamptz as actual "+
    "from lumin.operation_history where tenant_id=$1 and booking_id=$2 and action='complete'",[extra.tenant,trip.id]);
  assert.ok(+completion.actual>Date.parse(trip.end));
  assert.equal(+completed.turnaround_until,+completion.actual+90*60000);
  assert.equal(+completed.occupied_end,+completed.turnaround_until);
  assert.equal(await available(),1);
  const events=(await calendar.read(extra.actor,extra.tenant,trip.start.slice(0,10),7)).events.filter(e=>e.bookingId===trip.id);
  assert.equal(Date.parse(events.find(e=>e.kind==='completed').end),+completion.actual);
  assert.equal(Date.parse(events.find(e=>e.kind==='assignment').end),+completed.turnaround_until);
  console.log('PASS overdue ATV excludes holds and later check-in until completion, then preserves 90 minutes of turnaround.');
  console.log('PASS unchanged-cost extension and non-odometer equipment handover, original payment retained');
});
