import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {operationsFixtures,enterService} from './wave8-fixtures.mts';
import {record} from './wave8-reconciliation.mts';
import {SaveOwnerOperation} from '@lumin/contracts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');

await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const {detail,move,cancel,rental,next,day,charter,shared}=await operationsFixtures(pool,'https://checkout.wave8.example.test');
  const api=createOwnerOperationsApi(pool);
  const {tenant,actor}=detail.site.owner;
  const command=(item,revision,action,props={})=>({action,bookingId:item.id,revision,idempotencyKey:randomUUID(),...props});
  const write=(item,cmd)=>api.write(item.site.owner.actor,item.tenantId,cmd);
  const snapshot=(item,key?)=>api.read(item.site.owner.actor,item.tenantId,key);
  const one=(item,view)=>view.bookings.find(b=>b.id===item.id);
  const conflict=task=>assert.rejects(task,{code:'CONFLICT'});

  assert.equal((await snapshot(detail)).bookings.length,3);
  await assert.rejects(api.read(rental.site.owner.actor,tenant),{code:'FORBIDDEN'});
  const note=command(detail,0,'note',{note:'Check back after arrival'});
  const [first,second]=await Promise.all([write(detail,note),write(detail,note)]);
  assert.deepEqual(first.receipt,second.receipt);
  assert.equal(one(detail,second).history.filter(h=>h.action==='note').length,1);
  await conflict(write(detail,{...note,note:'Different message'}));
  await record(pool,detail,'confirmed','UPCOMING',['note']);
  assert.equal(JSON.stringify(await detail.status()).includes(note.note),false);
  console.log('PASS single durable action after retry, revision binding, private notes and owner scope');

  const lead={action:'createLead',idempotencyKey:randomUUID(),serviceId:detail.site.service.id,
    name:detail.contact.name,email:detail.contact.email.toUpperCase(),phone:'+1 (202) 555-0101',
    notes:'Synthetic lead',requestedDate:day[2]};
  for(const phone of ['+1------','+1234567890123456','(']){
    assert.equal(SaveOwnerOperation.safeParse({...lead,phone}).success,false);
    await assert.rejects(write(detail,{...lead,phone}),{code:'INVALID_REQUEST'});
  }
  const created=await write(detail,lead);
  const leadId=created.receipt.objectId;
  assert.equal((await write(detail,lead)).leads.length,1);
  const convert={action:'convertLead',leadId,revision:0,bookingId:detail.id,idempotencyKey:randomUUID()};
  for(const item of [move,charter])await conflict(write(detail,{...convert,bookingId:item.id}));
  const result=await write(detail,convert);
  assert.equal(result.leads[0].customerId,detail.customerId);
  assert.equal(result.leads[0].bookingId,detail.id);
  await conflict(write(detail,{action:'closeLead',leadId,revision:0,idempotencyKey:randomUUID()}));
  assert.deepEqual((await snapshot(detail)).leads,result.leads);
  console.log('PASS lead validation, idempotent creation, confirmed customer relationship and stale edit denial');

  const request={action:'reschedule',bookingId:move.id,revision:0,date:day[5]};
  const preview=await api.preview(actor,tenant,request);
  assert.equal(preview.issue,null);
  const option=preview.options[0];
  const change={...request,option,idempotencyKey:randomUUID()};
  await conflict(write(move,{...change,option:{...option,end:move.end}}));
  await record(pool,move,'confirmed','UPCOMING',[]);
  await write(move,change);
  await conflict(write(move,command(move,0,'cancel')));
  const fresh=await move.status();
  const changeEvent=one(move,await snapshot(move)).history.find(h=>h.action==='reschedule');
  assert.equal(changeEvent.previous.start,move.start);
  assert.equal(changeEvent.next.start,option.start);
  assert.deepEqual(fresh.quote,move.quote);
  assert.equal(fresh.currentAssignment.start,option.start);
  assert.equal(fresh.currentAssignment.end,option.end);
  await record(pool,{...move,...option},'confirmed','UPCOMING',['reschedule']);
  const drop=command(cancel,0,'cancel',{note:'Guest request'});
  await write(cancel,drop);
  const cancelled=await cancel.status();
  assert.equal(cancelled.phase,'CANCELLED');
  assert.equal(cancelled.paymentId,cancel.paymentId);
  await record(pool,cancel,'cancelled','CANCELLED',['cancel']);
  const intent={bookingId:detail.id,action:'reschedule',revision:1,date:day[10]};
  const target=(await api.preview(actor,tenant,intent)).options[0];
  assert.ok(target);
  const race=await Promise.allSettled([write(detail,command(detail,1,'cancel')),
    write(detail,{...intent,option:target,idempotencyKey:randomUUID()})]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.find(r=>r.status==='rejected').reason.code,'CONFLICT');
  const winner=one(detail,await snapshot(detail));
  assert.equal(winner.revision,2);
  const cancelledFirst=race[0].status==='fulfilled';
  assert.equal(winner.state,cancelledFirst?'cancelled':'confirmed');
  assert.equal(winner.start,cancelledFirst?detail.start:target.start);
  console.log('PASS schedule revalidation, stale-tab denial and current customer receipt without rewriting original quote');

  await enterService(pool,charter);
  await write(charter,command(charter,0,'checkIn'));
  const done=command(charter,1,'complete');
  await write(charter,done);
  await write(charter,done);
  const complete=await charter.status();
  assert.equal(complete.phase,'COMPLETED');
  assert.equal(complete.paymentId,charter.paymentId);
  await record(pool,charter,'completed','COMPLETED',['checkIn','complete']);
  const sharedView=one(shared,await snapshot(shared));
  assert.equal(sharedView.quantity,3);
  assert.equal(sharedView.paid,shared.quote.due);
  assert.equal(sharedView.pricing.lines.reduce((n,l)=>n+l.amount.amount*l.quantity,sharedView.pricing.tax.amount),sharedView.paid);
  const totals=(await pool.query('select (select count(*)::int from public.payments) payments,'+
    '(select count(*)::int from public.bookings) bookings,(select count(*)::int from public.refunds) refunds')).rows[0];
  assert.deepEqual(totals,{payments:7,bookings:7,refunds:0});
  const events=await pool.query("select h.action,e.event_type,e.payload from lumin.operation_history h "+
    "join public.durable_outbox e on e.tenant_id=h.tenant_id and e.booking_id=h.booking_id and e.id=(h.details->>'eventId')::uuid");
  assert.equal(events.rowCount,4);
  assert.deepEqual(events.rows.map(e=>e.action).sort(),['cancel','complete','reschedule',cancelledFirst?'cancel':'reschedule'].sort());
  assert.ok(events.rows.every(e=>e.event_type==='booking.changed'&&Object.keys(e.payload).length===0));
  const audit=await pool.query("select name from public.audit_events where data->>'bookingId'=$1 and name='booking.cancelled'",[cancel.id]);
  assert.equal(audit.rowCount,1);
  console.log('PASS check-in and completion visible to customer, paid per-person amount reconciled, 7 bookings, 7 payments, 0 refunds');

  // Reassign the same occupied interval through the same validated preview as
  // a date change. The paid quote still refers to the original vehicle.
  const inventory=createOwnerInventoryApi(pool),{actor:manager,tenant:fleet}=next.site.owner;
  const catalog=await inventory.read(manager,fleet);
  const vehicle=catalog.resources.find(r=>r.id===next.resourceId);
  const spare=await inventory.write(manager,fleet,{action:'resource',idempotencyKey:randomUUID(),
    revision:catalog.revision,resource:{...vehicle,id:null,name:'Spare SUV',vehicle:{...vehicle.vehicle,plate:'TEST2'}}});
  const assign=async(revision,resourceId)=>{
    const input={action:'reschedule',bookingId:next.id,revision,date:day[6]};
    const available=await api.preview(manager,fleet,input);
    const option=available.options.find(o=>o.resourceId===resourceId&&o.start===next.start);
    assert.ok(option,'No valid same-time replacement: '+available.issue);
    await write(next,{...input,option,idempotencyKey:randomUUID()});
    await record(pool,{...next,resourceId},'confirmed','UPCOMING',Array(revision+1).fill('reschedule'));
    const guest=await next.status();
    assert.deepEqual(guest.quote,next.quote);
    assert.equal((guest.currentAssignment??guest.quote.option).resourceId,resourceId);
    assert.equal(one(next,await snapshot(next)).resourceId,resourceId);
  };
  await assign(0,spare.lastObjectId);
  await assign(1,next.resourceId);
  console.log('PASS same-time eligible vehicle reassignment, guest readback and immutable paid quote');

  // Offset the first rental one day into its two-day window, leaving room
  // for the original turnaround before the next hire. Disposable clock only.
  await enterService(pool,rental,1450);
  const dayAgo=offset=>new Date(Date.parse(rental.start)+offset*60000).toISOString();
  await write(rental,command(rental,0,'pickup',{at:dayAgo(1),odometer:44800,maintenanceAt:45000}));
  await write(rental,command(rental,1,'return',{at:dayAgo(8),odometer:44990}));
  await enterService(pool,next);
  const before=one(next,await snapshot(next));
  assert.equal(before.maintenanceAt,45000);
  const pickup={at:new Date(Date.parse(next.start)+60000).toISOString(),odometer:44990};
  await conflict(write(next,command(next,2,'pickup',{...pickup,maintenanceAt:47000})));
  const inUse=one(next,await write(next,command(next,2,'pickup',pickup)));
  assert.equal(inUse.maintenanceAt,45000);
  const returned=one(next,await write(next,command(next,3,'return',{
    at:new Date(Date.parse(next.start)+480000).toISOString(),odometer:45230})));
  assert.equal(returned.maintenanceDue,true);
  assert.equal(returned.odometer,45230);
  console.log('PASS vehicle maintenance threshold survives two hires even without re-entry');

  // A legacy cancellation is not a website allocation. It must remain in
  // the same customer history without being granted new fulfillment actions.
  const previous=randomUUID();
  await pool.query("insert into public.bookings(id,tenant_id,reference,state,idempotency_key,customer_id,"+
    "selection,pricing,slot_start,slot_end) select $1,tenant_id,'EARLIER-TEST','cancelled',$2,customer_id,"+
    "selection,pricing,slot_start-interval '2 months',slot_end-interval '2 months' from public.bookings where id=$3",
    [previous,randomUUID(),detail.id]);
  const mixed=await snapshot(detail);
  const earlier=mixed.customers.find(c=>c.id===detail.customerId).earlier;
  assert.deepEqual(earlier.map(b=>[b.id,b.state]),[[previous,'cancelled']]);
  assert.equal(mixed.bookings.some(b=>b.id===previous),false);
  console.log('PASS earlier booking linked to existing customer alongside website reservation');
});
