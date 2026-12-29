// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-storage.mts
// Real paid website fixtures, then the owner RPC under the API role. Only the
// disposable clock fixtures use the cluster owner to change scheduled dates.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {operationsFixtures,enterService} from './wave8-fixtures.mts';
import {passReturnDeadline} from './wave8-mixed-fixture.mts';
import {record} from './wave8-reconciliation.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
const minute=60_000,day=1440*minute;
const later=(iso,ms)=>new Date(Date.parse(iso)+ms).toISOString();

await withWaveOneDatabase(async(pool,postgres)=>{
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const calendar=createOwnerCalendarApi(pool);
  const operations=createOwnerOperationsApi(pool);
  const {detail,move,cancel,shared,rental,next,charter}=await operationsFixtures(pool,'https://checkout.wave8.example.test');
  const op=async(item,revision,action,data={},actor=item.site.owner.actor)=>{
    const client=await pool.connect();
    try{
      await client.query('begin');
      await client.query('set local role service_role');
      await client.query('select public.apply_owner_fulfillment($1,$2,$3,$4,$5)',
        [actor,item.tenantId,item.id,revision,{action,...data}]);
      await client.query('commit');
    }catch(error){
      await client.query('rollback');
      throw error;
    }finally{client.release();}
  };
  const conflict=work=>assert.rejects(work,{code:'40001'});
  const invalid=work=>assert.rejects(work,{code:'22023'});
  const allocation=async item=>{
    const {rows:[x]}=await pool.query('select * from lumin.website_allocations where tenant_id=$1 and booking_id=$2',
      [item.tenantId,item.id]);
    return {start:x.starts_at.toISOString(),end:x.ends_at.toISOString(),resourceId:x.resource_id,
      occupiedStart:x.occupied_start.toISOString(),occupiedEnd:x.occupied_end.toISOString()};
  };
  assert.equal((await pool.query('select lumin.payment_readiness_contract() ok')).rows[0].ok,true);

  await conflict(op(detail,0,'arrive'));
  await conflict(pool.query("update public.bookings set state='cancelled' where id=$1",[move.id]));
  await assert.rejects(op(move,0,'cancel',{},rental.site.owner.actor),{code:'42501'});
  await conflict(op(move,0,'reschedule',await allocation(detail)));
  const prior=await allocation(move);
  const proposed={resourceId:prior.resourceId,start:later(prior.start,2*day),end:later(prior.end,2*day),
    occupiedStart:later(prior.occupiedStart,2*day),occupiedEnd:later(prior.occupiedEnd,2*day)};
  await op(move,0,'reschedule',proposed);
  await conflict(op(move,0,'cancel'));
  assert.deepEqual(await allocation(move),proposed);
  const {rows:[history]}=await pool.query("select details->'previous' as previous from lumin.operation_history where booking_id=$1",[move.id]);
  assert.equal(Date.parse(history.previous.start),Date.parse(prior.start));
  assert.equal(history.previous.resourceId,prior.resourceId);
  await record(pool,{...move,...proposed},'confirmed','UPCOMING',['reschedule']);
  await op(cancel,0,'cancel',{note:'No longer needed'});
  await op(cancel,1,'note',{note:'Acknowledged'});
  await record(pool,cancel,'cancelled','CANCELLED',['cancel','note']);
  console.log('PASS owner guard, current allocation, immutable prior schedule, stale write, cancellation and payment retention');

  await enterService(pool,detail);
  await conflict(op(detail,0,'complete'));
  await op(detail,0,'arrive');
  await op(detail,1,'start');
  await op(detail,2,'complete');
  await record(pool,detail,'completed','COMPLETED',['arrive','start','complete']);
  await enterService(pool,charter);
  await op(charter,0,'checkIn');
  await op(charter,1,'complete');
  await record(pool,charter,'completed','COMPLETED',['checkIn','complete']);
  const results=await Promise.allSettled([op(shared,0,'note',{note:'One'}),op(shared,0,'cancel')]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'40001');
  const {rows:[winner]}=await pool.query('select action from lumin.operation_history where booking_id=$1',[shared.id]);
  const cancelled=winner.action==='cancel';
  await record(pool,shared,cancelled?'cancelled':'confirmed',cancelled?'CANCELLED':'UPCOMING',[winner.action]);
  console.log('PASS service and tour completion, one durable winner in a simultaneous same-revision race');

  const original=await allocation(rental);
  for(const days of [3,1]){
    await conflict(op(rental,0,'extend',{...original,end:later(original.end,days*day),
      occupiedEnd:later(original.occupiedEnd,days*day)}));
    assert.deepEqual(await allocation(rental),original);
  }
  await enterService(pool,rental);
  const {actor,tenant}=rental.site.owner;
  const checkStart=later(next.start,4*day);
  const options=async()=> (await calendar.check(actor,tenant,{serviceId:rental.site.service.id,
    start:checkStart,resourceId:rental.resourceId,quantity:1,periods:2})).options;
  const pickup=later(rental.start,minute);
  const returned=later(rental.start,8*minute);
  await invalid(op(rental,0,'pickup',{at:later(pickup,day),odometer:101}));
  await op(rental,0,'pickup',{at:pickup,odometer:101,maintenanceAt:110});
  await invalid(op(rental,1,'return',{at:returned,odometer:100}));
  assert.equal((await options()).length,1);
  // A maintenance-triggering return must not strand a future rental.
  await conflict(op(rental,1,'return',{at:returned,odometer:115}));
  await record(pool,rental,'confirmed','IN_USE',['pickup']);
  await passReturnDeadline(pool,rental,next);
  assert.equal((await options()).length,0);
  // Even a pre-existing allocation cannot be newly consumed while overdue.
  await conflict(pool.query("update public.resource_reservations set status='consumed' where booking_id=$1",[next.id]));
  // The second pickup is blocked, but its owner must retain a way to
  // resolve the conflict without cancelling the in-progress rental.
  const current=await operations.read(actor,tenant);
  const blocked=current.bookings.find(b=>b.id===next.id);
  assert.ok(blocked);
  assert.ok(Date.parse(blocked.start)<=Date.parse(current.now)&&Date.parse(current.now)<Date.parse(blocked.end));
  assert.equal(blocked.blockedBy,rental.reference);
  assert.equal(current.bookings.find(b=>b.id===rental.id)?.nextReference,next.reference);
  assert.ok(blocked.actions.includes('reschedule')&&blocked.actions.includes('cancel'));
  assert.ok(!blocked.actions.includes('pickup'));
  await conflict(op(next,0,'pickup',{at:returned,odometer:101}));
  await conflict(op(rental,1,'cancel'));
  await conflict(op(rental,1,'return',{at:returned,odometer:115}));
  await record(pool,rental,'confirmed','IN_USE',['pickup']);
  await operations.write(actor,tenant,{action:'cancel',bookingId:next.id,revision:0,idempotencyKey:randomUUID()});
  await record(pool,next,'cancelled','CANCELLED',['cancel']);
  console.log('PASS overdue pickup blocked with the prior reference, explicit cancellation resolves the later reservation');
  await op(rental,1,'return',{at:returned,odometer:115});
  const receipt=await record(pool,rental,'completed','RETURNED',['pickup','return']);
  assert.equal(receipt.end_odometer-receipt.start_odometer,14);
  assert.equal(receipt.maintenance_due,true);
  assert.equal(+receipt.turnaround_until,Date.parse(returned)+90*minute);
  assert.equal(+receipt.occupied_end,+receipt.turnaround_until);
  const {rows:[unit]}=await pool.query('select inventory,active from public.resources where id=$1',[rental.resourceId]);
  assert.equal(unit.inventory.vehicle.odometer,115);
  assert.equal(unit.inventory.maintenance,true);
  assert.equal(unit.active,false);
  const events=(await calendar.read(actor,tenant,rental.start.slice(0,10),7)).events.filter(e=>e.bookingId===rental.id);
  assert.equal(events.length,2);
  assert.equal(Date.parse(events.find(e=>e.kind==='completed').end),Date.parse(returned));
  assert.equal(Date.parse(events.find(e=>e.kind==='assignment').end),+receipt.turnaround_until);
  assert.equal((await options()).length,0);
  console.log('PASS extension, overdue exclusion, return rollback, trip and lifetime mileage, maintenance and actual Calendar turnover');
});
