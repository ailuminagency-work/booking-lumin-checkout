import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaultJourney} from '@lumin/workflow';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createOperatingSettingsApi} from '../apps/api/src/operating-settings';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
const timezone='America/Aruba';
const key=()=>({idempotencyKey:randomUUID()});

// Same setup, service, Journey and installation authority as the fleet fixture.
// No tenant, catalog or installation is shared between the four profiles.
export async function installUnit(pool,checkout,businessType,profile){
  const {rows:[scope]}=await pool.query('select current_database() as db,host(inet_server_addr()) as host');
  assert.match(scope.db,/^lumin_phase_a_wave1_/);
  assert.equal(scope.host,'127.0.0.1');
  const home=businessType==='HOUSEKEEPING',junk=businessType==='JUNK_REMOVAL';
  const rental=!home&&!junk;
  assert.ok(!rental||['EQUIPMENT_RENTAL','EVENT_RENTAL'].includes(businessType));
  const actor=randomUUID(),slug='unit-'+actor.slice(0,8);
  const hourly=businessType==='EQUIPMENT_RENTAL',periodMinutes=hourly?60:1440;
  await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,slug+'@example.test']);
  const setup=createOwnerSetupApi(pool),settings=createOperatingSettingsApi(pool);
  const inventory=createOwnerInventoryApi(pool),calendar=createOwnerCalendarApi(pool);
  const journey=createOwnerJourneyApi(pool,checkout),website=createWebsiteApi(pool,checkout);
  const document={source:'manual',step:'review',businessType,websiteUrl:'',name:'Synthetic '+slug,slug,
    timezone,currency:'USD',facts:[],answers:rental?
      {pricingUnit:hourly?'Hour':'Day',pickupLocation:'Yard',turnaroundMinutes:'60'}:
      {serviceArea:'Palm Beach',crewCapacity:'1',...(home?{durationMinutes:'120'}:{})}};
  const saved=await setup.write(actor,{action:'save',revision:0,document});
  const tenant=(await setup.write(actor,{action:'create',revision:saved.revision,document})).profile.tenantId;
  const {rows:[{answers}]}=await pool.query("select document->'answers' as answers from public.owner_setup_documents where tenant_id=$1",[tenant]);
  assert.deepEqual(answers,document.answers);
  const configured=await settings.write(actor,tenant,{action:'location',revision:(await settings.read(actor,tenant)).revision,
    ...key(),location:{id:null,name:'Yard',address:'1 Palm Beach Road',active:true,type:rental?'pickup':'office'}});
  const locationId=configured.lastLocationId;
  await settings.write(actor,tenant,{action:'defaults',revision:configured.revision,...key(),
    defaults:{leadTimeMinutes:30,horizonDays:14,slotIntervalMinutes:30}});
  const save=async(action,fields)=>{
    const state=await inventory.write(actor,tenant,{action,...key(),revision:(await inventory.read(actor,tenant)).revision,
      [action]:{id:null,active:true,...fields}});
    return state.lastObjectId;
  };
  const name=home?'Home cleaning':junk?'Junk removal':businessType==='EVENT_RENTAL'?'Marquee':'Lift';
  const categoryId=rental?await save('category',{name,description:'Rental items'}):null;
  const unit=await save('resource',{locationId,categoryId,name:name+' 01',mode:'exclusive',kind:rental?'equipment':'crew',
    capacity:1,maintenance:false,turnaroundMinutes:rental?60:0,vehicle:null});
  const questions=rental?[]:[{
    id:home?'property':'load',prompt:home?'Property type':'Load size',kind:'single_choice',required:true,
    choices:[{id:'small',label:home?'Apartment':'Half load',priceDelta:0},
      {id:'large',label:home?'House':'Full load',priceDelta:3000}],
    unitPrice:0,minQty:0,maxQty:1,
  }];
  const addon={id:'extra',name:home?'Interior windows':junk?'Stair carry':'Protective cover',price:1300};
  const serviceId=await save('service',{name:rental?name+' rental':name,description:'One unit',
    mode:rental?'DATE_RANGE_RESOURCE':'TIME_SLOT_SERVICE',locationId,categoryId,resourceId:rental?null:unit,
    capacity:1,turnaroundMinutes:rental?30:0,durationMinutes:rental?periodMinutes:home?120:90,
    price:12000,taxRateBp:0,questions,addons:[addon],detailing:null,
    rental:rental?{periodMinutes,minPeriods:1,maxPeriods:3,depositAmount:2000}:null});
  const reopened=await inventory.read(actor,tenant);
  assert.equal(reopened.businessType,businessType);
  assert.equal(reopened.resources[0].id,unit);
  const service=reopened.services.find(s=>s.id===serviceId);
  let current=await calendar.read(actor,tenant,null,1);
  for(const scope of ['business','service']){
    const business=scope==='business';
    current=await calendar.write(actor,tenant,{action:'schedule',revision:current.revision,inventoryRevision:reopened.revision,
      timezone,...key(),schedule:{scope,targetId:business?null:serviceId,special:[],
        windows:business?Array.from({length:7},(_,weekday)=>({weekday,startMinute:0,endMinute:1440})):[],
        policy:business?null:{...current.defaults,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}}},null,1);
  }
  const change=async(state,fields)=>journey.write(actor,tenant,{serviceId,revision:state.revision,
    inventoryRevision:state.inventoryRevision,calendarRevision:state.calendarRevision,...key(),...fields});
  const flow=defaultJourney(service);
  if(!rental)flow.steps.splice(flow.steps.findIndex(step=>step.kind==='review'),0,
    {id:'custom_000000000001',kind:'question',label:'Service address',required:true,condition:null});
  const draft=await change(await journey.read(actor,tenant,serviceId),{action:'save',document:flow});
  const published=await change(draft,{action:'publish',reviewedTimezone:timezone,
    ...(rental?{reviewedPickup:{id:locationId,name:'Yard'}}:{})});
  const style=await website.write(actor,tenant,{action:'save',serviceId,revision:0,...key(),profile});
  const installed=await website.write(actor,tenant,{action:'install',serviceId,revision:style.revision,
    versionId:published.activeVersionId,installationId:published.installationId,...key()});
  assert.deepEqual(installed,await website.read(actor,tenant,serviceId));
  const route=businessType.toLowerCase();
  return {service,siteId:installed.installation.siteId,owner:{actor,tenant,locationId},origin:profile.origin,
    key:route,source:profile.origin+'/'+route,profile,initial:published,businessType};
}
