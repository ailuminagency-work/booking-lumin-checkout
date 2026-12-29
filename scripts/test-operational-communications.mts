// A private database, actual website checkout and approved notification rules.
// Never load provider configuration from the host or enable the background loop.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {operationsFixtures} from './wave8-fixtures.mts';
import {createNotificationPlannerConfigApi} from '../apps/api/src/notification-planner-config';
import {createConfirmationReceiptStatusReader} from '../apps/api/src/confirmation-receipt-status';
import {createOutboundMessageWorker} from '../apps/api/src/outbound-message-worker';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {messagingConfiguration} from '../apps/api/src/messaging-configuration';
import {messageProviders} from '../apps/api/src/message-providers';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Network guard required');
const env={BOOKING_LUMIN_MESSAGING:'1',BOOKING_LUMIN_MESSAGING_SIMULATED:'1'};
assert.throws(()=>messagingConfiguration(env,{staging:false}));
assert.equal(messagingConfiguration({},{staging:true}),null);
const settings=messagingConfiguration(env,{staging:true})!;
assert.deepEqual(settings.status(),{email:'simulated',sms:'simulated'});

await withWaveOneDatabase(async pool=>{
  const {day,detail,move,cancel,shared,charter}=await operationsFixtures(pool,'https://checkout.wave8.example.test');
  const planner=createNotificationPlannerConfigApi(pool),operations=createOwnerOperationsApi(pool);
  const receipt=createConfirmationReceiptStatusReader(pool),providers=messageProviders(settings);
  const log=[],worker=(over={})=>createOutboundMessageWorker(pool,settings,
    {providers,log:event=>log.push(event),rest:async()=>{},...over});
  const read=async booking=>(await pool.query(
    'select id,channel,state,problem,provider,provider_message_id,address,body,attempts,booking_start from lumin.outbound_messages '+
    'where tenant_id=$1 and booking_id=$2 order by booking_start,channel',[booking.tenantId,booking.id])).rows;
  async function approve({actor,tenant},channels,outsider){
    const config={tenantId:tenant,locale:'en-US',timezone:'America/Aruba',sender:{},
      events:[{event:'booking.confirmed',channels}],reminders:[],
      templates:channels.map(channel=>({trigger:'booking.confirmed',channel,locale:'en-US',
        ...(channel==='email'?{subject:'Confirmed {{bookingReference}}'}:{}),
        body:'Confirmed {{bookingReference}} at {{slotStart}}. Total {{total}}.'}))};
    const change={expectedRevision:0,config};
    assert.equal(await planner.read(actor,tenant),null);
    await assert.rejects(planner.save(outsider,tenant,change),{code:'FORBIDDEN'});
    const saved=await planner.save(actor,tenant,change);
    assert.deepEqual(await planner.read(actor,tenant),saved);
    await assert.rejects(planner.save(actor,tenant,change),{code:'CONFLICT'});
    return saved;
  }

  // No default approval. Check the worker with the feature disabled as well.
  await worker().tick();
  assert.equal((await pool.query('select count(*)::int n from lumin.outbound_messages')).rows[0].n,0);
  const {actor,tenant}=detail.site.owner;
  await approve(detail.site.owner,['email'],shared.site.owner.actor);
  await createOutboundMessageWorker(pool,null,{log:event=>log.push(event)}).tick();
  assert.deepEqual(await read(detail),[]);
  // Simulate a worker stopping between planning and draining the queue.
  let first=true;
  await worker({serving:()=>{const serving=first;first=false;return serving;}}).tick();
  for(const item of [detail,move,cancel])assert.deepEqual((await read(item)).map(m=>m.state),['queued']);
  console.log('PASS no implicit send, owner-approved rules, tenant denial, stale revision denial, queued only');

  const request={action:'reschedule',bookingId:move.id,revision:0,date:day[5]};
  const {options:[option]}=await operations.preview(actor,tenant,request);
  assert.ok(option);
  await operations.write(actor,tenant,{...request,option,idempotencyKey:randomUUID()});
  await operations.write(actor,tenant,{action:'cancel',bookingId:cancel.id,revision:0,idempotencyKey:randomUUID()});
  await worker().tick();
  for(const item of [move,cancel]){
    const [stale]=await read(item);
    assert.deepEqual([stale.state,stale.problem,stale.attempts,stale.address],['failed','BOOKING_CHANGED',0,null]);
  }
  await worker().tick();
  const [accepted]=await read(detail),moved=await read(move);
  assert.deepEqual([accepted.state,accepted.provider,accepted.provider_message_id,accepted.address],
    ['sent','simulated','simulated-'+accepted.id,null]);
  assert.ok(accepted.body.includes(detail.reference));
  assert.deepEqual(moved.map(m=>m.state),['failed','sent']);
  assert.equal(+moved[1].booking_start,Date.parse(option.start));
  assert.equal((await read(cancel)).length,1);
  assert.equal((await move.status()).currentAssignment.start,option.start);
  const cancelled=await cancel.status();
  assert.deepEqual([cancelled.phase,cancelled.paymentId],['CANCELLED',cancel.paymentId]);
  assert.deepEqual((await receipt(actor,tenant,detail.id)).channels.map(c=>c.receiptRecorded),[false,false]);
  await assert.rejects(receipt(shared.site.owner.actor,tenant,detail.id),{code:'FORBIDDEN'});
  console.log('PASS stale notices prevented after move and cancellation, corrected confirmation, simulated acceptance without a delivery receipt');

  // Two distinct Tours bookings share one phone. Suppression must prevent the
  // second text even though a legitimate booking and rule exist for each.
  await approve(shared.site.owner,['email','sms'],actor);
  let texts=0;
  const email={name:'simulated',async send(message){
    return message.address===charter.contact.email?{outcome:'unknown'}:providers.email!.send(message);
  }};
  const sms={name:'simulated',async send(){texts++;return {outcome:'failed',problem:'OPTED_OUT'};}};
  await worker({providers:{email,sms}}).tick();
  const mail=await read(shared),unknown=await read(charter);
  assert.equal(texts,1);
  for(const list of [mail,unknown]){
    assert.equal(list.length,2);
    assert.deepEqual([list[1].channel,list[1].state,list[1].problem,list[1].address],['sms','failed','OPTED_OUT',null]);
  }
  assert.deepEqual([unknown[0].state,unknown[0].problem,unknown[0].address],['unconfirmed','UNKNOWN_OUTCOME',null]);
  assert.deepEqual([mail[0].state,mail[0].provider],['sent','simulated']);
  assert.ok(mail[0].body.includes(shared.reference));
  assert.ok(mail[0].body.includes((shared.quote.due/100).toFixed(2)));
  // No automatic retry after an unknown outcome, and no change to payment or booking.
  await worker().tick();
  assert.deepEqual(await read(shared),mail);
  assert.deepEqual(await read(charter),unknown);
  for(const item of [shared,charter]){
    const current=await item.status();
    assert.deepEqual([current.phase,current.paymentId,current.reference,current.quote],
      ['CONFIRMED',item.paymentId,item.reference,item.quote]);
  }
  assert.deepEqual(log.filter(event=>event.event==='outbound_worker_failed'),[]);
  assert.doesNotMatch(JSON.stringify(log),/example\.test|1202555|Synthetic|LMN-/);
  console.log('PASS Tours reference and server total, opt-out suppression, unknown result, no retry or duplicate, payment and booking preserved, redacted worker log');
});
