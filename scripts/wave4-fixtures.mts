import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createPricingEngine} from '@lumin/core';
import {Selection,toInventoryService} from '@lumin/contracts';
import {holdCalendarAllocation} from '../apps/api/src/calendar-allocation';

export async function seedCatalog(pool,inventory,owner){
  const {tenant,actor,locationId}=owner;
  const {rows:[scope]}=await pool.query('select current_database() as db,host(inet_server_addr()) as host');
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  let current=await inventory.read(actor,tenant);
  const add=async(action,fields)=>{
    current=await inventory.write(actor,tenant,{action,revision:current.revision,idempotencyKey:randomUUID(),
      [action]:{id:null,active:true,categoryId:null,turnaroundMinutes:0,capacity:1,locationId,...fields}});
    const item=current[action==='resource'?'resources':'services'].find(x=>x.id===current.lastObjectId);
    assert.equal(item.name,fields.name);
    return item;
  };
  const bay=async name=>add('resource',{kind:'bay',name,mode:'exclusive',maintenance:false,vehicle:null});
  const primary=await bay('North bay'),secondary=await bay('South bay');
  const common={description:'Synthetic service',taxRateBp:0,questions:[],addons:[],rental:null};
  const detailing=await add('service',{...common,mode:'CONFIGURABLE_PACKAGE',name:'Premium Detail',price:15000,
    durationMinutes:90,resourceId:primary.id,detailing:{serviceMode:'Both',serviceArea:'Palm Beach',mobileSurcharge:0,
      vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}]}});
  const consult=await add('service',{...common,mode:'TIME_SLOT_SERVICE',name:'Consultation',price:2500,
    durationMinutes:60,resourceId:null,detailing:null});
  // America/Aruba is UTC-04 throughout the year. Resolve all days and instants via
  // PostgreSQL so a UTC browser or a workstation timezone cannot shift test dates.
  const {rows:[dates]}=await pool.query("select d::date::text as monday,(d::date+1)::text as tuesday "+
    "from generate_series((now() at time zone 'America/Aruba')::date+3,(now() at time zone 'America/Aruba')::date+9,'1 day'::interval) d "+
    "where extract(isodow from d)=1");
  return {primary,secondary,detailing,consult,...dates};
}

export async function seedOccupancy(pool,owner,catalog){
  const {tenant,actor}=owner;
  const create=async(service,hour,reference,state='draft')=>{
    const id=randomUUID();
    const selection=Selection.parse({serviceId:service.id,...(service.detailing?{answers:{
      package:{choiceIds:['package']},vehicle:{choiceIds:['sedan']},location:{choiceIds:['shop']},
    }}:{})});
    const pricing=createPricingEngine().price(toInventoryService(service,tenant,'USD')!,selection);
    const {rows:[record]}=await pool.query(
      "insert into public.bookings(id,tenant_id,reference,idempotency_key,state,selection,pricing,slot_start,slot_end) "+
      "select $1,$2,$3,$4,$5,$6,$7,at_time,at_time+make_interval(mins=>$9) "+
      "from (select $8::timestamp at time zone 'America/Aruba' as at_time) slot returning id,slot_start,slot_end",
      [id,tenant,reference,randomUUID(),state,selection,pricing,catalog.monday+'T'+hour+':00',service.durationMinutes]);
    const start=record.slot_start.toISOString(),end=record.slot_end.toISOString();
    const data={bookingId:id,serviceId:service.id,reference,start,end};
    if(state==='cancelled')return data;
    const hold=await holdCalendarAllocation(pool,actor,tenant,id,
      {serviceId:service.id,resourceId:service.resourceId,periods:1,quantity:1,start});
    assert.equal(hold.bookingId,id);
    assert.equal(hold.resourceId,service.resourceId);
    if(service.resourceId){
      const {rows}=await pool.query("select slot_start,slot_end,status from public.resource_reservations "+
        "where id=$1 and tenant_id=$2 and booking_id=$3 and resource_id=$4",[hold.reservationId,tenant,id,service.resourceId]);
      assert.equal(rows.length,1);
      assert.equal(rows[0].status,'held');
      assert.equal(rows[0].slot_start.toISOString(),hold.occupiedStart);
      assert.equal(rows[0].slot_end.toISOString(),hold.occupiedEnd);
      return data;
    }
    // A synthetic provider receipt for the unbound service. Only the normal
    // confirmation authority may consume the hold and transition the booking.
    const payment=randomUUID();
    await pool.query("insert into public.payments(id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency) "+
      "values($1,$2,$3,'fixture',$4,'succeeded',$5,'USD')",[payment,tenant,id,randomUUID(),pricing.total.amount]);
    const receipt=await pool.query('select public.confirm_succeeded_payment($1) as result',[payment]);
    assert.equal(receipt.rows[0].result.state,'confirmed');
    const stored=await pool.query("select b.state,h.status from public.bookings b join public.capacity_holds h "+
      "on h.booking_id=b.id and h.tenant_id=b.tenant_id where b.id=$1 and b.tenant_id=$2 and b.payment_id=$3",[id,tenant,payment]);
    assert.deepEqual(stored.rows,[{state:'confirmed',status:'consumed'}]);
    return data;
  };
  const confirmed=await create(catalog.consult,'09','CAL-CONFIRMED');
  const held=await create(catalog.detailing,'11','CAL-HELD');
  const cancelled=await create(catalog.detailing,'13','CAL-CANCELLED','cancelled');
  return {confirmed,held,cancelled};
}
