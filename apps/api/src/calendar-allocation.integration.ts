import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {tourDateLimits,type CalendarCheck,type CalendarSchedule,type InventoryResource,type InventoryService,type OwnerSetupDocument} from '@lumin/contracts';
import {createOwnerSetupApi} from './owner-setup';
import {createOperatingSettingsApi} from './operating-settings';
import {createOwnerInventoryApi} from './owner-inventory';
import {createOwnerCalendarApi} from './owner-calendar';
import {holdCalendarAllocation,type CalendarHold} from './calendar-allocation';

const week=Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440}));
const service:Omit<InventoryService,'id'>={
  active:true,mode:'TIME_SLOT_SERVICE',name:'Consultation',price:10000,taxRateBp:0,description:'',
  locationId:null,resourceId:null,categoryId:null,capacity:1,turnaroundMinutes:0,durationMinutes:60,
  addons:[],questions:[],detailing:null,rental:null,
};
const resource:Omit<InventoryResource,'id'>={
  kind:'bay',mode:'exclusive',name:'Unit',capacity:1,active:true,maintenance:false,turnaroundMinutes:0,
  vehicle:null,categoryId:null,locationId:null,
};
const policy={leadTimeMinutes:30,horizonDays:45,slotIntervalMinutes:15,prepMinutes:0,cleanupMinutes:0,travelMinutes:0,capacity:1};
const plus=(start:string,minutes:number)=>new Date(Date.parse(start)+minutes*60000).toISOString();
const key=()=>({idempotencyKey:randomUUID()});

async function race(holds:Promise<CalendarHold>[]){
  const attempts=await Promise.allSettled(holds);
  const winners=attempts.filter(a=>a.status==='fulfilled'),losers=attempts.filter(a=>a.status==='rejected');
  assert.equal(winners.length,1,'exactly one last-unit claim');
  assert.equal(losers.length,1);
  assert.equal(losers[0]!.reason.code,'NOT_AVAILABLE');
  return winners[0]!.value;
}

export async function testCalendarAllocation(pool:Pool){
  assert.ok(['127.0.0.1','localhost'].includes(pool.options.host??process.env.PGHOST??''));
  assert.match((await pool.query('select current_database() db')).rows[0].db,/^lumin_phase_a_(business|wave1)_/);
  const setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const start=new Date(Date.now()+3*86400000).toISOString().slice(0,10)+'T09:00:00.000Z';

  // Disposable projection fixture only. The payment RPC does not confirm
  // resource-linked appointments. Seed a previously committed booking using
  // normal state transitions, real hold consumers and all database triggers.
  // This exercises calendar capacity after commit, never payment success.
  async function priorBooking(tenant:string,hold:CalendarHold){
    assert.ok(hold.reservationId);
    const client=await pool.connect();
    try{
      await client.query('begin');
      const transition=(from:string,to:string)=>client.query(
        'update public.bookings set state=$4 where tenant_id=$1 and id=$2 and state=$3 and payment_id is null',
        [tenant,hold.bookingId,from,to]);
      assert.equal((await transition('draft','pending_payment')).rowCount,1);
      const consumed=await client.query('select public.consume_hold($1) as capacity,public.consume_resource_holds($1) as units',
        [hold.bookingId]);
      assert.deepEqual(consumed.rows,[{capacity:true,units:1}]);
      assert.equal((await transition('pending_payment','confirmed')).rowCount,1);
      await client.query('commit');
    }catch(error){
      await client.query('rollback');
      throw error;
    }finally{client.release();}
    const stored=await pool.query('select b.state,h.status as capacity,r.status as unit,r.quantity from public.bookings b '+
      'join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id '+
      'join public.resource_reservations r on r.tenant_id=b.tenant_id and r.booking_id=b.id '+
      'where b.tenant_id=$1 and b.id=$2 and h.id=$3 and r.id=$4 and r.resource_id=$5',
      [tenant,hold.bookingId,hold.holdId,hold.reservationId,hold.resourceId]);
    assert.deepEqual(stored.rows,[{state:'confirmed',capacity:'consumed',unit:'consumed',quantity:hold.quantity}]);
  }
  async function owner(businessType:OwnerSetupDocument['businessType'],answers:Record<string,string>){
    const actor=randomUUID();
    await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
    const document:OwnerSetupDocument={
      step:'review',source:'manual',websiteUrl:'',businessType,name:'Synthetic',slug:'calendar-'+actor,
      timezone:'UTC',currency:'USD',facts:[],answers,
    };
    await setup.write(actor,{action:'save',revision:0,document});
    const tenant=(await setup.write(actor,{action:'create',revision:1,document})).profile!.tenantId;
    const {lastLocationId:locationId}=await settings.write(actor,tenant,{...key(),action:'location',revision:0,
      location:{id:null,name:'Main',type:'pickup',active:true,address:'Fixture Road 1'}});
    assert.ok(locationId);
    const read=()=>inventory.read(actor,tenant);
    async function schedule(schedule:CalendarSchedule){
      const current=await calendar.read(actor,tenant,null,7);
      return calendar.write(actor,tenant,{action:'schedule',...key(),revision:current.revision,
        inventoryRevision:current.inventory.revision,timezone:current.timezone,schedule},null,7);
    }
    await schedule({scope:'business',targetId:null,windows:week,special:[],policy:null});
    return {actor,tenant,locationId,schedule,
      async group(name:string){
        return (await inventory.write(actor,tenant,{action:'category',revision:(await read()).revision,...key(),
          category:{id:null,name,description:'',active:true}})).lastObjectId!;
      },
      async unit(data:Partial<Omit<InventoryResource,'id'>>){
        return (await inventory.write(actor,tenant,{action:'resource',revision:(await read()).revision,...key(),
          resource:{...resource,locationId,...data,id:null}})).lastObjectId!;
      },
      async offering(data:Partial<Omit<InventoryService,'id'>>,changes:Partial<typeof policy>={}){
        const id=(await inventory.write(actor,tenant,{action:'service',revision:(await read()).revision,...key(),
          service:{...service,locationId,...data,id:null}})).lastObjectId!;
        await schedule({scope:'service',targetId:id,windows:[],special:[],policy:{...policy,...changes}});
        return {serviceId:id,start,quantity:1,periods:1,resourceId:null} as CalendarCheck;
      },
      async draft(q:CalendarCheck){
        const {end}=await calendar.check(actor,tenant,q),id=randomUUID();
        const selection={serviceId:q.serviceId,rentalPeriods:q.periods,answers:{guests:{quantity:q.quantity}}};
        await pool.query('insert into public.bookings(id,tenant_id,reference,selection,slot_start,slot_end,idempotency_key)'+
          ' values($1,$2,$3,$4,$5,$6,$3)',[id,tenant,randomUUID(),selection,q.start,end]);
        return id;
      },
      check:(q:CalendarCheck)=>calendar.check(actor,tenant,q),
      hold:(id:string,q:CalendarCheck)=>holdCalendarAllocation(pool,actor,tenant,id,q),
    };
  }

  // A. Two eligible bays share a service cap. Different customers both see
  // the final free unit, only one gets it. The losing insert is all-or-nothing.
  const a=await owner('AUTO_DETAILING',{serviceMode:'Both',serviceArea:'Central',durationMinutes:'60',capacityModel:'Bays'});
  const bays=await a.group('Bays');
  const bay1=await a.unit({name:'North',categoryId:bays}),bay2=await a.unit({name:'South',categoryId:bays});
  const appointment=await a.offering({categoryId:bays},{capacity:2,prepMinutes:10,cleanupMinutes:10,travelMinutes:5});
  assert.equal((await a.check(appointment)).options.length,2);
  const first=await a.draft(appointment);
  const request={...appointment,resourceId:bay1};
  const [one,replay]=await Promise.all([a.hold(first,request),a.hold(first,request)]);
  assert.deepEqual(one,replay);
  assert.equal(one.occupiedStart,plus(start,-15));assert.equal(one.occupiedEnd,plus(start,75));
  assert.equal((await a.check(appointment)).options[0]!.resourceId,bay2);
  await assert.rejects(a.hold(first,{...appointment,resourceId:bay2}),{code:'CONFLICT'});
  await priorBooking(a.tenant,one);
  assert.deepEqual((await a.check(appointment)).options.map(o=>o.resourceId),[bay2]);
  await assert.rejects(a.hold(first,request),{code:'CONFLICT'});
  const a1=await a.draft(appointment),a2=await a.draft(appointment);
  const last=await race([a.hold(a1,appointment),a.hold(a2,appointment)]);
  assert.equal(last.resourceId,bay2);
  assert.equal((await a.check(appointment)).options.length,0);
  assert.equal((await a.check({...appointment,start:plus(start,75)})).options.length,0);
  assert.equal((await a.check({...appointment,start:plus(start,90)})).options.length,2);
  const unbound=await a.offering({name:'Unbound inspection'});
  const standalone=await a.hold(await a.draft(unbound),unbound);
  assert.equal(standalone.reservationId,null);assert.equal(standalone.resourceId,null);
  assert.equal((await a.check(unbound)).options.length,0);
  // Recover the receipt even when a new minimum-notice policy now
  // excludes the slot. New holds remain excluded, replay cannot retarget.
  await a.schedule({scope:'service',targetId:unbound.serviceId,windows:[],special:[],
    policy:{...policy,leadTimeMinutes:7*1440}});
  assert.deepEqual(await a.hold(standalone.bookingId,unbound),standalone);
  await assert.rejects(a.hold(standalone.bookingId,{...unbound,resourceId:bay1}),{code:'CONFLICT'});
  assert.equal((await a.check({...unbound,start:plus(start,120)})).options.length,0);

  // B + D. Three eligible vehicles. One is already held, one is under
  // maintenance, one can satisfy the full week, including turnaround.
  const b=await owner('VEHICLE_RENTAL',{pricingUnit:'Day',pickupLocation:'Airport',minimumMinutes:'1440',turnaroundMinutes:'60',ageRule:'No'});
  const fleet=await b.group('SUV');
  const car=(name:string,maintenance=false)=>b.unit({name,categoryId:fleet,kind:'vehicle',maintenance,turnaroundMinutes:90,
    vehicle:{make:'Synthetic',model:'SUV',year:2024,plate:name,odometer:100,maintenanceNote:''}});
  const vehicleA=await car('A1'),vehicleB=await car('B2',true),vehicleC=await car('C3');
  const rental=await b.offering({mode:'DATE_RANGE_RESOURCE',categoryId:fleet,name:'SUV',turnaroundMinutes:60,
    durationMinutes:1440,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:10,depositAmount:0}});
  const middle={...rental,start:plus(start,2*1440),resourceId:vehicleA};
  const held=await b.hold(await b.draft(middle),middle);
  assert.equal(held.reservationId,held.holdId);
  assert.equal((await b.check({...rental,resourceId:vehicleB})).options.length,0);
  const wide={...rental,periods:7};
  assert.deepEqual((await b.check(wide)).options.map(r=>r.resourceId),[vehicleC]);
  const b1=await b.draft(wide),b2=await b.draft(wide);
  await assert.rejects(holdCalendarAllocation(pool,a.actor,b.tenant,b1,wide),{code:'FORBIDDEN'});
  await assert.rejects(b.hold(a1,wide),{code:'CONFLICT'});
  const suv=await race([b.hold(b1,wide),b.hold(b2,wide)]);
  assert.equal(suv.resourceId,vehicleC);assert.equal(suv.occupiedEnd,plus(start,7*1440+90));
  assert.equal((await b.check(wide)).options.length,0);
  for(const minutes of [0,75,90]){
    assert.equal((await b.check({...rental,resourceId:vehicleC,start:plus(start,7*1440+minutes)})).options.length,
      minutes===90?1:0);
  }

  // C. Two requests race for the last seat. The hold consumes party size
  // once even though both the booking and the resource carry that quantity.
  const c=await owner('TOURS_EXPERIENCES',{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'});
  const boat=await c.unit({name:'Boat',kind:'vessel',mode:'pooled',capacity:10});
  const tour=await c.offering({mode:'SCHEDULED_CAPACITY',resourceId:boat,name:'Sail',capacity:10},{capacity:10});
  const party={...tour,quantity:9},group=await c.draft(party);
  await assert.rejects(c.hold(group,tour),{code:'CONFLICT'});
  await c.hold(group,party);
  assert.equal((await c.check({...tour,quantity:2})).options.length,0);
  assert.equal((await c.check(tour)).options[0]!.remaining,1);
  const c1=await c.draft(tour),c2=await c.draft(tour);
  const seat=await race([c.hold(c1,tour),c.hold(c2,tour)]);
  assert.equal((await c.check(tour)).options.length,0);
  const loser=seat.bookingId===c1?c2:c1;
  const totals=await pool.query('select count(*)::int claims,sum(quantity)::int units from public.resource_reservations where tenant_id=$1',[c.tenant]);
  assert.deepEqual(totals.rows,[{claims:2,units:10}]);
  for(const [owner,expectedHolds,expectedUnits] of [[a,3,2],[b,0,2],[c,2,2]] as const){
    const {rows}=await pool.query('select (select count(*)::int from public.capacity_holds where tenant_id=$1) holds,'+
      ' (select count(*)::int from public.resource_reservations where tenant_id=$1) reservations,'+
      ' (select count(*)::int from public.services where tenant_id=$1 and active) published,'+
      " (select count(*)::int from public.bookings where tenant_id=$1 and (payment_id is not null or state<>case when id=$2 then 'confirmed' else 'draft' end)) changed",
      [owner.tenant,one.bookingId]);
    assert.deepEqual(rows,[{holds:expectedHolds,reservations:expectedUnits,published:0,changed:0}]);
  }

  // Negative control in the disposable database only. Remove the real SQL
  // quantity guard inside an uncommitted transaction, detect the oversell,
  // then prove both code and data were restored by rollback.
  const client=await pool.connect();
  const raw=async()=>(await client.query("select result from lumin.reserve_resource_quantity($1,$2,$3,$4,$5,interval '10 minutes',1)",
    [c.tenant,boat,start,plus(start,60),loser])).rows[0].result;
  try{
    assert.equal(await raw(),'NO_CAPACITY');
    await client.query('begin');
    try{
      const source:string=(await client.query("select pg_get_functiondef('lumin.reserve_resource_quantity(uuid,uuid,timestamptz,timestamptz,uuid,interval,integer)'::regprocedure) src")).rows[0].src;
      const broken=source.replace('if used+p_quantity::bigint>cap::bigint then','if false then');
      assert.notEqual(broken,source);
      await client.query(broken);
      assert.equal(await raw(),'GRANTED','disabling the guard must break the sold-out invariant');
      assert.equal((await client.query('select sum(quantity)::int total from public.resource_reservations where tenant_id=$1',[c.tenant])).rows[0].total,11);
    }finally{await client.query('rollback');}
    assert.equal(await raw(),'NO_CAPACITY');
  }finally{client.release();}

  // Expiration is server time. A lost acknowledgement cannot silently
  // renew the old booking once the final seat has returned to inventory.
  await pool.query("update public.capacity_holds set expires_at=clock_timestamp()-interval '1 second' where tenant_id=$1 and booking_id=$2",
    [c.tenant,seat.bookingId]);
  assert.equal((await c.check(tour)).options.length,0,'unit still held');
  await pool.query("update public.resource_reservations set expires_at=clock_timestamp()-interval '1 second' where tenant_id=$1 and booking_id=$2",
    [c.tenant,seat.bookingId]);
  await assert.rejects(c.hold(seat.bookingId,tour),{code:'CONFLICT'});
  assert.equal((await c.check(tour)).options[0]!.remaining,1);
  await c.hold(loser,tour);
  assert.equal((await c.check(tour)).options.length,0);

  // Repeat the final-seat race against a committed 19/20 departure.
  const ferry=await c.unit({name:'Shuttle',kind:'vessel',mode:'pooled',capacity:20});
  const departure=await c.offering({mode:'SCHEDULED_CAPACITY',resourceId:ferry,name:'Crossing',capacity:20},{capacity:20});
  const nineteen={...departure,quantity:19};
  const prior=await c.hold(await c.draft(nineteen),nineteen);
  await priorBooking(c.tenant,prior);
  const persisted=await calendar.read(c.actor,c.tenant,start.slice(0,10),1);
  assert.ok(persisted.events.some(e=>e.bookingId===prior.bookingId&&e.kind==='confirmed'&&e.quantity===19));
  assert.ok(persisted.events.some(e=>e.bookingId===prior.bookingId&&e.kind==='assignment'&&e.resourceId===ferry&&e.quantity===19));
  assert.equal((await c.check(departure)).options[0]?.remaining,1);
  assert.equal((await c.check({...departure,quantity:2})).options.length,0);
  const d1=await c.draft(departure),d2=await c.draft(departure);
  await race([c.hold(d1,departure),c.hold(d2,departure)]);
  assert.equal((await c.check(departure)).options.length,0);
  const manifest=await pool.query('select r.status,r.quantity,h.status as capacity,b.state from public.resource_reservations r '+
    'join public.bookings b on r.tenant_id=b.tenant_id and r.booking_id=b.id '+
    'join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id '+
    'where r.tenant_id=$1 and r.resource_id=$2 order by quantity desc',[c.tenant,ferry]);
  assert.deepEqual(manifest.rows,[
    {status:'consumed',quantity:19,capacity:'consumed',state:'confirmed'},
    {status:'held',quantity:1,capacity:'active',state:'draft'},
  ]);

  // A private charter consumes one entire unit regardless of party size.
  const yacht=await c.unit({name:'Private',kind:'vessel'});
  const charter=await c.offering({mode:'EXCLUSIVE_RESOURCE_SLOT',resourceId:yacht,name:'Charter',capacity:42});
  assert.equal((await c.check({...charter,quantity:43})).options.length,0);
  const partyOfForty={...charter,quantity:40};
  const charterClaim=await c.hold(await c.draft(partyOfForty),partyOfForty);
  assert.equal(charterClaim.quantity,40);
  assert.equal((await c.check(charter)).options.length,0);
  assert.equal((await pool.query('select quantity from public.resource_reservations where id=$1',[charterClaim.reservationId])).rows[0].quantity,1);

  // Distinct packages must contend for the same physical seats throughout
  // the longer trip, even when their service IDs and prices differ.
  const ship=await c.unit({name:'Island route',kind:'vessel',mode:'pooled',capacity:8});
  const overnight=await c.offering({mode:'SCHEDULED_CAPACITY',resourceId:ship,name:'Two-day sail',
    price:12000,capacity:8,durationMinutes:2880},{capacity:8});
  const other=await c.offering({mode:'SCHEDULED_CAPACITY',resourceId:ship,name:'Morning sail',
    price:3000,capacity:8},{capacity:8});
  const reopened=await inventory.read(c.actor,c.tenant);
  assert.equal(reopened.services.find(s=>s.id===overnight.serviceId)?.durationMinutes,2880);
  assert.equal(reopened.services.find(s=>s.id===other.serviceId)?.price,3000);
  const before=await calendar.read(c.actor,c.tenant,null,7);
  const schedule=before.schedules.find(s=>s.targetId===overnight.serviceId)!;
  const dates={action:'schedule' as const,...key(),schedule,inventoryRevision:before.inventory.revision,
    timezone:before.timezone,revision:before.revision,
    tourDates:{previous:null,next:{start:plus(start,-540),end:plus(start,3*1440-540)}}};
  const saved=await calendar.write(c.actor,c.tenant,dates,null,7);
  assert.equal(saved.revision,before.revision+3);
  assert.equal((await calendar.write(c.actor,c.tenant,dates,null,7)).revision,saved.revision);
  const limits=tourDateLimits(saved.blocks,overnight.serviceId);
  assert.equal(limits.length,2);
  assert.equal((await c.check({...overnight,start:plus(start,-1440)})).options.length,0);
  assert.equal((await c.check({...overnight,start:plus(start,1440)})).options.length,0);
  const six={...overnight,quantity:6};
  const multi=await c.hold(await c.draft(six),six);
  assert.equal(multi.occupiedEnd,plus(start,2880));
  assert.equal(multi.quantity,6);
  const inside={...other,start:plus(start,1440)};
  assert.equal((await c.check(inside)).options[0]?.remaining,2);
  await priorBooking(c.tenant,multi);
  await assert.rejects(calendar.write(c.actor,c.tenant,{...dates,...key(),revision:saved.revision,
    tourDates:{previous:[limits[0]!.id,limits[1]!.id],next:{start:plus(start,1440-540),end:plus(start,4*1440-540)}}},
    null,7),{code:'CONFLICT'});
  assert.deepEqual(tourDateLimits((await calendar.read(c.actor,c.tenant,null,7)).blocks,overnight.serviceId),limits);
  assert.equal((await c.check({...inside,quantity:3})).options.length,0);
  assert.equal((await c.check({...other,start:plus(start,2880)})).options[0]?.remaining,8);
}
