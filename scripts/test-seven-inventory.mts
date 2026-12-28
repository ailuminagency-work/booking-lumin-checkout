// Isolated commercial inventory acceptance. Use the customer runtime, not raw
// reservation inserts, for all competing requests and owner operations.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {installUnit} from './seven-fixtures.mts';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {enterService} from './wave8-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use the network denial guard');

const checkout='https://checkout.inventory.example.test';
const timezone='America/Aruba';
const key=()=>({idempotencyKey:randomUUID()});
const iso=(instant,minutes)=>new Date(Date.parse(instant)+minutes*60000).toISOString();

await withWaveOneDatabase(async pool=>{
  const {fleet,shared,island}=await prepareRuntimeFixtures(pool,checkout,{rentalChecks:true});
  const equipment=await installUnit(pool,checkout,'EQUIPMENT_RENTAL',fleet.profile);
  const event=await installUnit(pool,checkout,'EVENT_RENTAL',fleet.profile);
  const runtime=createRuntimeApi(pool,checkout,{siteIds:[fleet,equipment,event,shared,island].map(s=>s.siteId)});
  const operations=createOwnerOperationsApi(pool),calendar=createOwnerCalendarApi(pool);
  const {rows:[{day,back}]}=await pool.query(
    "select ((now() at time zone $1)::date+5)::text as day, ((now() at time zone $1)::date+7)::text as back",[timezone]);
  for(const [label,site,turnaround,expected] of [
    ['equipment',equipment,60,27300],['event',event,60,27300],['vehicle',fleet,90,26000],
    ['shared',shared,0,160000],['private',island,30,84000],
  ]){
    const {actor,tenant,locationId}=site.owner;
    const rental=!!site.service.rental;
    const range=site===equipment?{periods:2}:{return_date:back};
    const answers=rental?{date:day,...range,category:site.service.categoryId,pickup_location:locationId,
      addons:[site===fleet?'seat':'extra']}:{date:day,guests:site===shared?20:8};
    const session=()=>{
      const sessionKey=randomUUID();
      return command=>runtime.execute(site.origin,{siteId:site.siteId,sessionKey,command});
    };
    const search=async(input=answers)=>(await session()({action:'availability',answers:input})).options;
    const fresh=await session()({action:'status'});
    assert.equal(fresh.minimumAge,site===fleet?25:null);
    if(rental){
      const outOfRange=site===equipment?[{periods:0},{periods:4}]:[{return_date:day},{return_date:iso(day,11*1440).slice(0,10)}];
      for(const invalid of [...outOfRange,{pickup_location:randomUUID()},{category:randomUUID()}])
        await assert.rejects(search({...answers,...invalid}),{code:'INVALID_CONFIGURATION'});
    }else await assert.rejects(search({...answers,guests:site.service.capacity+1}),{code:'INVALID_CONFIGURATION'});
    const [option]=await search();
    assert.ok(option?.resourceId,label);
    if(rental)assert.equal(option.end,iso(option.start,site.service.rental.periodMinutes*2));
    const check=async(start,quantity=1)=>(await calendar.check(actor,tenant,{serviceId:site.service.id,
      start,resourceId:option.resourceId,quantity,periods:rental?2:1})).options;
    const quote=async()=>{
      const send=session();
      const {quote}=await send({action:'quote',answers,option,...key()});
      assert.equal(quote.due,expected);
      const command=(action,fields={})=>({action,...key(),quoteId:quote.id,...fields});
      return {quote,send,command,hold:command('hold')};
    };
    const guests=await Promise.all([quote(),quote(),quote()]);
    const outcomes=await Promise.allSettled(guests.map(g=>g.send(g.hold)));
    assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1,label);
    for(const [index,result] of outcomes.entries()){
      if(result.status==='fulfilled')assert.equal(result.value.phase,'HELD');
      else{
        assert.ok(['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED','BOOKING_CONFLICT'].includes(result.reason.code),
          label+' '+result.reason.code);
        assert.equal((await guests[index].send({action:'status'})).hold,null);
      }
    }
    const winner=guests[outcomes.findIndex(result=>result.status==='fulfilled')];
    const customer={name:'Synthetic Renter',email:randomUUID()+'@example.test',
      ...(rental?{driver:'Synthetic Renter'}:{}),
      ...(site===fleet?{driver_age:'25'}:{}),
      ...(site!==event&&site!==equipment?{custom_000000000001:'Contact'}:{})};
    assert.deepEqual(await check(option.start),[]);
    if(site===fleet)await assert.rejects(winner.send(winner.command('customer',{customer:{...customer,driver_age:'24'}})),
      {code:'ELIGIBILITY_FAILED'});
    assert.equal((await winner.send(winner.command('customer',{customer}))).phase,'REVIEW');
    const pay=winner.command('pay');
    await Promise.all([winner.send(pay),winner.send(pay)]);
    const confirmed=await winner.send({action:'status'});
    assert.equal(confirmed.phase,'CONFIRMED');
    const read=async()=>(await pool.query(`
      select b.id,b.state,b.customer_id,b.reference,p.id as payment_id,p.amount::int as due,p.state as payment,
        r.status as unit,r.resource_id,r.slot_end,h.status as capacity,h.id as capacity_id,
        (select count(*)::int from public.website_test_attempts a where a.booking_id=b.id) as attempts
      from public.bookings b left join public.payments p on p.tenant_id=b.tenant_id and p.booking_id=b.id
        left join public.resource_reservations r on r.tenant_id=b.tenant_id and r.booking_id=b.id
        left join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id
      where b.tenant_id=$1 and b.idempotency_key=any($2::text[])`,[tenant,guests.map(g=>'website:'+g.quote.id)])).rows;
    const rows=await read();
    assert.equal(rows.length,1,'No duplicate or orphan reservations');
    const row=rows[0];
    assert.ok(row.customer_id);
    assert.deepEqual([row.reference,row.payment_id,row.state,row.payment,row.due,row.attempts,row.resource_id,row.unit,row.capacity],
      [confirmed.reference,confirmed.paymentId,'confirmed','succeeded',expected,1,option.resourceId,'consumed',rental?null:'consumed']);
    assert.equal(row.slot_end.toISOString(),iso(option.end,turnaround));
    assert.deepEqual(await check(option.start),[]);
    if(turnaround)assert.deepEqual(await check(option.end),[]);
    assert.equal((await check(iso(option.end,turnaround))).length,1);
    const action=(kind,revision)=>({action:kind,bookingId:row.id,revision,...key()});
    const cancel=action('cancel',0);
    await assert.rejects(operations.write((site===fleet?event:fleet).owner.actor,tenant,cancel),{code:'FORBIDDEN'});
    const cancellations=[cancel,action('cancel',0)];
    const race=await Promise.allSettled(cancellations.map(cmd=>operations.write(actor,tenant,cmd)));
    const applied=race.findIndex(result=>result.status==='fulfilled');
    assert.notEqual(applied,-1);
    assert.equal(race[1-applied].reason.code,'CONFLICT');
    await operations.write(actor,tenant,cancellations[applied]);
    const {rows:history}=await pool.query(
      'select action from lumin.operation_history where booking_id=$1 and tenant_id=$2',[row.id,tenant]);
    assert.deepEqual(history,[{action:'cancel'}]);
    assert.equal((await winner.send({action:'status'})).phase,'CANCELLED');
    assert.deepEqual(await read(),[{...row,state:'cancelled',unit:'released',capacity:rental?null:'released'}]);
    assert.equal((await check(option.start,site===shared?20:1)).length,1);
    assert.ok((await search()).some(o=>o.start===option.start&&o.resourceId===option.resourceId));
    console.log('PASS',label,'3 simultaneous holds, 1 confirmation and simulated payment',expected,
      'minor units, exhaustion, turnaround',turnaround,'minutes, denied foreign cancellation, cancel race and replay, restored capacity');
    if(!rental)continue;
    const block={kind:'maintenance',scope:'resource',targetId:option.resourceId,label:'Synthetic inspection',
      start:option.start,end:option.end};
    const change=async fields=>{
      const current=await calendar.read(actor,tenant,null,1);
      return calendar.write(actor,tenant,{timezone,...key(),revision:current.revision,inventoryRevision:current.inventory.revision,
        ...fields},null,1);
    };
    const blocked=await change({action:'block',block});
    assert.deepEqual(await check(option.start),[]);
    await change({action:'remove',blockId:blocked.blocks.find(b=>b.targetId===option.resourceId).id});
    assert.equal((await check(option.start)).length,1);
    console.log('PASS',label,'resource maintenance excludes occupied interval and removal restores it');
    if(site===fleet)continue;
    const handback=await quote();
    await handback.send(handback.hold);
    await handback.send(handback.command('customer',{customer}));
    await handback.send(handback.command('pay'));
    const receipt=await handback.send({action:'status'});
    assert.equal(receipt.phase,'CONFIRMED');
    const {rows:[{id}]}=await pool.query('select id from public.bookings where tenant_id=$1 and payment_id=$2',[tenant,receipt.paymentId]);
    await enterService(pool,{id,tenantId:tenant});
    for(const [revision,kind] of ['checkIn','complete'].entries())
      await operations.write(actor,tenant,{...action(kind,revision),bookingId:id});
    assert.equal((await handback.send({action:'status'})).phase,'COMPLETED');
    const {rows:fulfilled}=await pool.query(
      "select f.phase,r.slot_end=f.turnaround_until as buffered from lumin.owner_fulfillment f "+
      "join public.resource_reservations r on r.booking_id=f.booking_id and r.tenant_id=f.tenant_id "+
      "where f.tenant_id=$1 and f.booking_id=$2",[tenant,id]);
    assert.deepEqual(fulfilled,[{phase:'COMPLETED',buffered:true}]);
    console.log('PASS',label,'unmetered handover and completion preserve the return buffer');
  }
});
