import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {BookingRequest,BookingState,defaultJourney} from '@lumin/workflow';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createOperatingSettingsApi} from '../apps/api/src/operating-settings';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {syntheticSites} from './wave6-host.mts';

const minute=60_000,day=1440*minute;
const later=(iso,ms)=>new Date(Date.parse(iso)+ms).toISOString();

// Put both reservations on the same disposable clock. The first renter is
// overdue and the next guest's pickup window has already opened. Preserve
// durations, buffers, payments, pickup chronology and vehicle identity.
export async function passReturnDeadline(pool,item,next){
  const client=await pool.connect();
  try{
    await client.query('begin');
    const {rows:[scope]}=await client.query("select current_database() as db,host(inet_server_addr()) as host");
    assert.match(scope.db,/^lumin_phase_a_wave1_/);
    assert.equal(scope.host,'127.0.0.1');
    assert.equal(next.tenantId,item.tenantId);
    assert.equal(next.resourceId,item.resourceId);
    const nextStart=later(item.start,6*minute);
    const delta=Date.parse(next.start)-Date.parse(nextStart);
    const elapsedRental=Date.parse(item.end)-Date.parse(item.start)+day;
    const shift=async(sql,booking=item,elapsed=elapsedRental)=>{
      const result=await client.query(sql,[booking.tenantId,booking.id,elapsed]);
      assert.equal(result.rowCount,1);
    };
    const target=' where tenant_id=$1 and booking_id=$2';
    const offset="$3::bigint*interval '1 millisecond'";
    const slots=' set slot_start=slot_start-'+offset+',slot_end=slot_end-'+offset;
    const allocation='update lumin.website_allocations set starts_at=starts_at-'+offset+',ends_at=ends_at-'+offset+
      ',occupied_start=occupied_start-'+offset+',occupied_end=occupied_end-'+offset+target;
    const booking='update public.bookings'+slots+' where tenant_id=$1 and id=$2';
    await shift("update lumin.owner_fulfillment set pickup_at=pickup_at-"+offset+target+" and phase in ('IN_USE','CHECKED_IN')");
    await shift('update public.resource_reservations'+slots+target);
    // Both claims were paid before the first vehicle was overdue. Shift
    // the next claim before changing the first allocation's due instant.
    await shift('update public.resource_reservations'+slots+target,next,delta);
    if(next.capacityHoldId)await shift('update public.capacity_holds'+slots+target,next,delta);
    await shift(allocation,next,delta);
    await shift(booking,next,delta);
    await shift(allocation);
    await shift(booking);
    await client.query('commit');
    item.start=later(item.start,-elapsedRental);
    item.end=later(item.end,-elapsedRental);
    next.start=nextStart;
    next.end=later(next.end,-delta);
  }catch(error){
    await client.query('rollback');
    throw error;
  }finally{client.release();}
}

// One Tours owner, one vehicle and two independently published products.
// The owner explicitly chooses the driver eligibility and payment policy.
export async function mixedBookings(pool,checkout,flatRate=false){
  const {rows:[scope]}=await pool.query("select current_database() as db,host(inet_server_addr()) as host");
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  const actor=randomUUID(),slug='mixed-'+actor.slice(0,8),timezone='America/Aruba';
  await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,slug+'@example.test']);
  const setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const document={source:'manual',step:'review',businessType:'TOURS_EXPERIENCES',websiteUrl:'',
    name:'Synthetic mixed tours',slug,timezone,currency:'USD',facts:[],answers:{
      allocation:'Both',schedule:'Mixed',maxGuests:'4',paymentPolicy:'Full payment',ageRule:'Yes',minimumAge:'25'}};
  const draft=await setup.write(actor,{action:'save',revision:0,document});
  const business=await setup.write(actor,{action:'create',revision:draft.revision,document});
  assert.deepEqual((await setup.read(actor)).document,document);
  const tenant=business.profile.tenantId;
  const location={id:null,name:'Island station',type:'pickup',address:'1 Synthetic Road',active:true};
  const saved=await settings.write(actor,tenant,{action:'location',idempotencyKey:randomUUID(),location,
    revision:(await settings.read(actor,tenant)).revision});
  const locationId=saved.lastLocationId;
  await settings.write(actor,tenant,{action:'defaults',revision:saved.revision,idempotencyKey:randomUUID(),
    defaults:{leadTimeMinutes:30,horizonDays:14,slotIntervalMinutes:30}});

  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  let state=await inventory.read(actor,tenant);
  const create=async(action,fields)=>{
    state=await inventory.write(actor,tenant,{action,revision:state.revision,idempotencyKey:randomUUID(),
      [action]:{id:null,active:true,locationId,categoryId:null,capacity:1,turnaroundMinutes:0,...fields}});
    const item=state[action+'s'].find(v=>v.id===state.lastObjectId);
    assert.ok(item?.active);
    return item;
  };
  const car=await create('resource',{name:flatRate?'Island ATV':'Tour SUV',kind:flatRate?'atv':'vehicle',mode:'exclusive',maintenance:false,
    turnaroundMinutes:90,vehicle:flatRate?null:{make:'Synthetic',model:'SUV',year:2025,plate:'MIX01',odometer:100,maintenanceNote:''}});
  const common={resourceId:car.id,description:'Synthetic offering',questions:[],addons:[],taxRateBp:0,detailing:null};
  const rental=await create('service',{...common,mode:'DATE_RANGE_RESOURCE',name:'Self-drive',durationMinutes:1440,
    price:flatRate?0:10000,addons:flatRate?[{id:'delivery',name:'Delivery',price:8000}]:[],
    rental:{periodMinutes:1440,minPeriods:1,maxPeriods:7,depositAmount:0}});
  const tour=await create('service',{...common,mode:'EXCLUSIVE_RESOURCE_SLOT',name:'Guided drive',durationMinutes:120,
    price:18000,capacity:4,rental:null});
  let cal=await calendar.read(actor,tenant,null,1);
  for(const service of [null,rental,tour]){
    cal=await calendar.write(actor,tenant,{action:'schedule',revision:cal.revision,inventoryRevision:state.revision,
      timezone,idempotencyKey:randomUUID(),schedule:{scope:service?'service':'business',targetId:service?.id??null,
        windows:service?[]:Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440})),special:[],
        policy:service?{...cal.defaults,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}:null}},null,1);
  }

  const journey=createOwnerJourneyApi(pool,checkout),website=createWebsiteApi(pool,checkout);
  const origin=syntheticSites[2];
  const profile={...JSON.parse(await readFile(new URL('./fixtures/aruba-life-style.json',import.meta.url),'utf8')),origin};
  const install=async service=>{
    const serviceId=service.id;
    const command=current=>({serviceId,revision:current.revision,inventoryRevision:current.inventoryRevision,
      calendarRevision:current.calendarRevision,idempotencyKey:randomUUID()});
    const draft=await journey.write(actor,tenant,{...command(await journey.read(actor,tenant,serviceId)),
      action:'save',document:defaultJourney(service)});
    const initial=await journey.write(actor,tenant,{...command(draft),action:'publish',reviewedTimezone:timezone,
      ...(service.rental?{reviewedPickup:{id:locationId,name:location.name}}:{})});
    const style=await website.write(actor,tenant,{action:'save',serviceId,idempotencyKey:randomUUID(),revision:0,profile});
    const installed=await website.write(actor,tenant,{action:'install',serviceId,idempotencyKey:randomUUID(),
      revision:style.revision,versionId:initial.activeVersionId,installationId:initial.installationId});
    assert.deepEqual(installed,await website.read(actor,tenant,serviceId));
    return {owner:{actor,tenant,locationId},initial,service,siteId:installed.installation.siteId};
  };
  const drive=await install(rental),guided=await install(tour);
  const api=createRuntimeApi(pool,checkout,{siteIds:[drive.siteId,guided.siteId]});
  const {rows:[dates]}=await pool.query("select (d+2)::text pickup,(d+4)::text finish,(d+6)::text departure "+
    "from (select (now() at time zone 'America/Aruba')::date d) fixture");
  const book=async(site,answers,name)=>{
    const sessionKey=randomUUID();
    const send=async command=>BookingState.parse(await api.execute(origin,BookingRequest.parse({siteId:site.siteId,sessionKey,command})));
    assert.equal((await send({action:'status'})).phase,'CONFIGURE');
    const [option]=(await send({action:'availability',answers})).options;
    assert.equal(option?.resourceId,car.id);
    const {quote}=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
    const issue=(action,more={})=>send({action,quoteId:quote.id,idempotencyKey:randomUUID(),...more});
    assert.equal((await issue('hold')).phase,'HELD');
    const customer={name,email:name+'@example.test',...(site===drive?{driver:'Test driver',driver_age:'25'}:{})};
    if(site===drive)await assert.rejects(issue('customer',{customer:{...customer,driver_age:'24'}}),{code:'ELIGIBILITY_FAILED'});
    assert.equal((await issue('customer',{customer})).phase,'REVIEW');
    const paid=await issue('pay'),fresh=await send({action:'status'});
    assert.equal(fresh.phase,'CONFIRMED');
    assert.equal(fresh.paymentId,paid.paymentId);
    const {rows}=await pool.query('select booking_id as id,customer_id,hold_id from lumin.website_allocations '+
      'where payment_id=$1 and tenant_id=$2 and resource_id=$3 and quote_id=$4',[fresh.paymentId,tenant,car.id,quote.id]);
    assert.equal(rows.length,1);
    return {site,id:rows[0].id,tenantId:tenant,customerId:rows[0].customer_id,reference:fresh.reference,
      paymentId:fresh.paymentId,quote,start:option.start,end:option.end,resourceId:car.id,capacityHoldId:rows[0].hold_id};
  };
  const first=await book(drive,{date:dates.pickup,return_date:dates.finish,pickup_location:locationId,
    ...(flatRate?{addons:['delivery']}:{})},'Renter');
  const next=await book(guided,{date:dates.departure,guests:3},'Visitor');
  return {actor,tenant,first,next};
}
