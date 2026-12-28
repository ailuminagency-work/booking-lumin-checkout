import assert from 'node:assert/strict';
import {randomUUID as key} from 'node:crypto';
import {Pool} from 'pg';
import {bindingOf} from '@lumin/assistant/src/binding';
import {addDays,fromMinute,localDate,toInstant} from '@lumin/assistant/src/time';
import type {
  BusinessType,CalendarCheck,CalendarSchedule,InventoryResource,InventoryService,OwnerSetupDocument,SaveOperatingSettings,SaveOwnerCalendar,SaveOwnerInventory,
} from '@lumin/contracts';
import {BookingRequest,BookingState,defaultAppearance,defaultJourney,encodeAppearance,type SiteProfile} from '@lumin/workflow';
import {ownerPort,websiteSwitches} from './assistant-port';
import {readSnapshot,scoped} from './assistant-store';
import {calendarObstacle} from './calendar-allocation';
import {createRuntimeApi} from './customer-runtime';
import {nestedPool} from './nested-transaction';
import {CHECKOUT_ORIGIN,ownerAreas} from './owner-areas';
import {createOwnerSetupApi} from './owner-setup';
import {FlowError} from './repository';

/**
 * The connection between the assistant and the real owner functions, on a real
 * database. All seven kinds of business are set up through the port and read
 * back, customers book on their websites, and what the assistant predicts from
 * a calendar it has read is compared with what the server decides.
 */
const {env}=process,refused=['DATABASE_URL','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS'];
if(env.LOCAL_HARNESS!=='1'||env.FLOW_TEST_DISPOSABLE!=='1'||env.PGHOST!=='127.0.0.1'||!/^\d{4,5}$/.test(env.PGPORT??'')||
  !/^lumin_(?:port|r2a)_[a-z0-9_]+$/.test(env.PGDATABASE??'')||env.PGUSER!=='postgres'||refused.some(name=>env[name]!==undefined))
  throw new Error('explicit disposable loopback PostgreSQL database required');
const server={host:'127.0.0.1',port:Number(env.PGPORT),database:env.PGDATABASE,user:env.PGUSER,password:env.PGPASSWORD,connectionTimeoutMillis:5000};
const pool=new Pool({...server,max:4});
await pool.query("insert into public.confirmable_payment_providers(provider,note) values('staging_mock','assistant port integration') on conflict do nothing");

type Port=ReturnType<typeof ownerPort>;
type Policy=NonNullable<CalendarSchedule['policy']>;
type Without<T,K extends PropertyKey>=T extends unknown?Omit<T,K>:never;
type Saved<A extends SaveOwnerInventory['action']>=Extract<SaveOwnerInventory,{action:A}>;
const siteIds:string[]=[],flags:Record<string,string>={BOOKING_LUMIN_ENV:'staging'};
for(const flag of ['OPERATING_SETTINGS','OWNER_INVENTORY','OWNER_CALENDAR','OWNER_OPERATIONS','OWNER_JOURNEY','WEBSITE_ADAPTATION','NOTIFICATION_AUTHORING','PAYMENT_CONNECTION_VISIBILITY'])
  flags['BOOKING_LUMIN_'+flag]='1';
const areasOn=(db:Pool)=>ownerAreas(flags,db,{customerOrigins:[CHECKOUT_ORIGIN],testBookingSiteIds:siteIds});
const portOn=(db:Pool,actor:string,tenant:string)=>ownerPort(areasOn(db),actor,tenant,{switches:websiteSwitches({sites:siteIds})});
async function person(){
  const id=key();
  await pool.query("insert into auth.users(id,email) values($1::uuid,$1::text||'@example.test')",[id]);
  return id;
}

// ---- Seven kinds of business, each in another part of the world -------------------------------

interface Unit {name:string;kind:InventoryResource['kind'];places?:number;turnaround?:number;plate?:string}
/** `unit` is the number of the one unit it needs, any unit of the category, or none at all. */
interface Offer {
  name:string;mode:InventoryService['mode'];minutes:number;unit:number|'any'|null;
  guests?:number;turnaround?:number;periods?:[number,number];rules?:Partial<Policy>;
}
interface Shape {type:BusinessType;timezone:string;currency:string;answers:Record<string,string>;units:[Unit,...Unit[]];offers:[Offer,...Offer[]]}
const SHAPES:Shape[]=[
  {type:'HOUSEKEEPING',timezone:'America/New_York',currency:'USD',answers:{serviceArea:'Queens',durationMinutes:'120',crewCapacity:'2'},
    units:[{name:'Crew A',kind:'crew',turnaround:45},{name:'Crew B',kind:'crew'}],
    offers:[{name:'Home cleaning',mode:'TIME_SLOT_SERVICE',minutes:120,unit:'any',rules:{capacity:2,cleanupMinutes:15,travelMinutes:30}}]},
  {type:'JUNK_REMOVAL',timezone:'America/Los_Angeles',currency:'USD',answers:{serviceArea:'Portland',crewCapacity:'1'},
    units:[{name:'Truck crew',kind:'crew'}],
    offers:[{name:'Junk pickup',mode:'TIME_SLOT_SERVICE',minutes:90,unit:null,rules:{prepMinutes:15,travelMinutes:45}}]},
  {type:'AUTO_DETAILING',timezone:'America/Chicago',currency:'USD',answers:{serviceMode:'Shop',durationMinutes:'90',capacityModel:'Bays'},
    units:[{name:'Bay 1',kind:'bay',turnaround:20}],
    offers:[{name:'Full detail',mode:'CONFIGURABLE_PACKAGE',minutes:90,unit:0,rules:{capacity:3,cleanupMinutes:10}}]},
  {type:'VEHICLE_RENTAL',timezone:'America/Aruba',currency:'USD',
    answers:{pricingUnit:'Day',pickupLocation:'Airport',minimumMinutes:'1440',turnaroundMinutes:'120',ageRule:'No'},
    units:[{name:'Jeep',kind:'vehicle',plate:'A-1',turnaround:120},{name:'Kia',kind:'vehicle',plate:'A-2',turnaround:60}],
    offers:[{name:'Small car',mode:'DATE_RANGE_RESOURCE',minutes:1440,unit:'any',turnaround:90,periods:[1,3]}]},
  {type:'TOURS_EXPERIENCES',timezone:'Pacific/Honolulu',currency:'USD',
    answers:{allocation:'Both',schedule:'Scheduled departures',maxGuests:'12',paymentPolicy:'Full payment'},
    units:[{name:'Catamaran',kind:'vessel',places:12},{name:'Speedboat',kind:'vessel',turnaround:30}],
    offers:[{name:'Sunset cruise',mode:'SCHEDULED_CAPACITY',minutes:60,unit:0,guests:8,rules:{capacity:10,prepMinutes:15}},
      {name:'Private charter',mode:'EXCLUSIVE_RESOURCE_SLOT',minutes:120,unit:1,guests:6,turnaround:15,rules:{cleanupMinutes:15}}]},
  {type:'EQUIPMENT_RENTAL',timezone:'Australia/Lord_Howe',currency:'AUD',answers:{pricingUnit:'Hour',pickupLocation:'Yard',turnaroundMinutes:'30'},
    units:[{name:'Digger 1',kind:'equipment',turnaround:30},{name:'Digger 2',kind:'equipment'}],
    offers:[{name:'Mini digger',mode:'DATE_RANGE_RESOURCE',minutes:240,unit:'any',periods:[1,6]}]},
  {type:'EVENT_RENTAL',timezone:'Europe/Amsterdam',currency:'EUR',answers:{pricingUnit:'Day',pickupLocation:'Depot',turnaroundMinutes:'60'},
    units:[{name:'White tent',kind:'equipment',turnaround:60}],
    offers:[{name:'Party tent',mode:'DATE_RANGE_RESOURCE',minutes:1440,unit:0,periods:[1,2]}]},
];
const LOOK:Omit<SiteProfile,'origin'>={platform:'generic',headingFont:'Inter',bodyFont:'Inter',primary:'#033d4a',secondary:'#012830',surface:'#faf8f0',
  text:'#191919',radius:12,spacing:12,button:'rounded',input:'outlined',card:'flat',motion:'none',mobile:390,tablet:810,desktop:1200,componentRefs:[]};
const RULES:Policy={leadTimeMinutes:60,horizonDays:20,slotIntervalMinutes:30,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0};
const daily=(startMinute:number,endMinute:number)=>Array.from({length:7},(_,weekday)=>({weekday,startMinute,endMinute}));

/** Short ways to use the port of one owner. Each one reads the newest state first, as the assistant does. */
function owned<S extends Pick<Shape,'type'|'timezone'>>(shape:S,actor:string,tenant:string,port:Port){
  const {timezone}=shape,origin='https://'+shape.type.toLowerCase().replace('_','-')+'.example';
  /** What each published form depended on at the moment it was published. */
  const published=new Map<string,string>();
  const settings=async(change:Without<SaveOperatingSettings,'revision'|'idempotencyKey'>)=>
    port.settings!.write({...change,revision:(await port.settings!.read()).revision,idempotencyKey:key()} as SaveOperatingSettings);
  const place=async(id:string|null,name:string,address:string)=>
    (await settings({action:'location',location:{id,name,address,type:'pickup',active:true}})).lastLocationId!;
  const inventory=async(change:Without<SaveOwnerInventory,'revision'|'idempotencyKey'>)=>
    (await port.inventory!.write({...change,revision:(await port.inventory!.read()).revision,idempotencyKey:key()} as SaveOwnerInventory)).lastObjectId!;
  const calendar=async(change:Without<SaveOwnerCalendar,'revision'|'inventoryRevision'|'timezone'|'idempotencyKey'>)=>{
    const now=await port.calendar!.read(null,1);
    return port.calendar!.write({...change,revision:now.revision,inventoryRevision:now.inventory.revision,timezone,idempotencyKey:key()} as SaveOwnerCalendar);
  };
  const hours=(scope:CalendarSchedule['scope'],targetId:string|null,more:Partial<CalendarSchedule>)=>
    calendar({action:'schedule',schedule:{scope,targetId,windows:[],special:[],policy:null,...more}});
  /** Closes the business, or one unit, and says which entry of the calendar that was. */
  async function close(from:string,to:string,unit:string|null=null){
    const time={start:toInstant(from,timezone)!,end:toInstant(to,timezone)!,label:'Team day'};
    const block=unit?{scope:'resource',targetId:unit,kind:'maintenance',...time} as const:{scope:'business',targetId:null,kind:'closure',...time} as const;
    return (await calendar({action:'block',block})).blocks.find(item=>item.start===time.start&&item.targetId===unit)!.id;
  }
  /** Puts the form of one service online: the form, the look of the website, and the connection between the two. */
  async function publish(serviceId:string){
    const journey=port.journey!,website=port.website!,{services,locations}=await port.inventory!.read(),service=services.find(item=>item.id===serviceId)!;
    const command=async()=>{
      const {revision,inventoryRevision,calendarRevision}=await journey.read(serviceId);
      return {serviceId,revision,inventoryRevision,calendarRevision,idempotencyKey:key()};
    };
    if(!(await journey.read(serviceId)).draft)await journey.write({...await command(),action:'save',document:defaultJourney(service)});
    const pickup=locations.find(item=>item.id===service.locationId);
    const form=await journey.write({...await command(),action:'publish',...(service.rental?{reviewedPickup:{id:pickup!.id,name:pickup!.name}}:{})});
    let site=await website.read(serviceId);
    if(!site.profile)site=await website.write({action:'save',serviceId,revision:site.revision,idempotencyKey:key(),profile:{...LOOK,origin}});
    site=await website.write({action:'install',serviceId,revision:site.revision,idempotencyKey:key(),
      installationId:form.installationId!,versionId:form.activeVersionId!});
    siteIds.push(site.installation!.siteId);
    published.set(serviceId,bindingOf(await port.calendar!.read(null,1),serviceId));
    return {form,site};
  }
  return {...shape,actor,tenant,port,origin,published,settings,place,calendar,hours,close,publish,
    service:(service:Saved<'service'>['service'])=>inventory({action:'service',service}),
    unit:(resource:Saved<'resource'>['resource'])=>inventory({action:'resource',resource}),
    category:(category:Saved<'category'>['category'])=>inventory({action:'category',category})};
}
const unitOf=({name,kind,places,turnaround,plate}:Unit,locationId:string,categoryId:string|null):Saved<'resource'>['resource']=>({
  id:null,name,kind,active:true,maintenance:false,locationId,categoryId,mode:places?'pooled':'exclusive',capacity:places??1,turnaroundMinutes:turnaround??0,
  vehicle:plate?{make:'Sample',model:name,year:2024,plate,odometer:1000,maintenanceNote:''}:null});

/** From an empty account to a business that customers can book, through the port only. What was written is compared with a fresh look. */
async function setUp(shape:Shape){
  const actor=await person(),setup=createOwnerSetupApi(pool),{type,timezone,offers}=shape;
  const document:OwnerSetupDocument={step:'review',source:'manual',websiteUrl:'',businessType:type,name:'New business',slug:'sample-'+actor,timezone,
    currency:shape.currency,facts:[],answers:shape.answers};
  await setup.write(actor,{action:'save',revision:0,document});
  const tenant=(await setup.write(actor,{action:'create',revision:1,document})).profile!.tenantId,owner=owned(shape,actor,tenant,portOn(pool,actor,tenant));
  const {port,origin}=owner,today=localDate((await port.calendar!.read(null,1)).now,timezone);

  await owner.settings({action:'identity',name:'Sample '+type,email:'hello@business.example',phone:'+1 305 555 0100',websiteUrl:origin+'/',locale:'en-US',timezone,
    acknowledgeTimezone:false});
  const base=await owner.place(null,'Base','1 Harbour Road'),office=await owner.place(null,'Office','9 Main Street');
  const settings=await owner.settings({action:'defaults',defaults:{leadTimeMinutes:120,horizonDays:30,slotIntervalMinutes:30}});
  assert.deepEqual(await port.settings!.read(),settings);
  assert.deepEqual([settings.name,settings.phone,settings.websiteUrl,settings.defaults?.horizonDays,settings.locations.map(item=>item.name).sort()],
    ['Sample '+type,'+13055550100',origin+'/',30,['Base','Office']]);

  const categoryId=await owner.category({id:null,name:'Fleet',description:'What we have',active:true}),units:string[]=[],services:string[]=[];
  // Units of one category are of one kind, so the boat with seats and the boat for one party cannot share it.
  for(const unit of shape.units)units.push(await owner.unit(unitOf(unit,base,!unit.places===!shape.units[0].places?categoryId:null)));
  for(const offer of offers)services.push(await owner.service({
    id:null,name:offer.name,description:'As agreed',mode:offer.mode,active:true,price:10000,taxRateBp:700,durationMinutes:offer.minutes,
    locationId:offer.periods?base:null,resourceId:typeof offer.unit==='number'?units[offer.unit]!:null,categoryId:offer.unit==='any'?categoryId:null,
    capacity:offer.guests??1,turnaroundMinutes:offer.turnaround??0,addons:[],questions:[],
    detailing:offer.mode==='CONFIGURABLE_PACKAGE'?{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}:null,
    rental:offer.periods?{periodMinutes:offer.minutes,minPeriods:offer.periods[0],maxPeriods:offer.periods[1],depositAmount:0}:null}));
  const inventory=await port.inventory!.read(),names=(list:readonly {name:string}[])=>list.map(item=>item.name).sort();
  assert.deepEqual([names(inventory.services),names(inventory.resources),names(inventory.categories)],[names(offers),names(shape.units),['Fleet']]);
  assert.deepEqual(inventory.services.map(item=>item.price),offers.map(()=>10000));

  // Four days from now there are other hours, and one of several units works shorter days than the rest.
  await owner.hours('business',null,{windows:daily(480,1080),special:[{date:addDays(today,4),startMinute:600,endMinute:840}]});
  for(const [index,offer] of offers.entries())await owner.hours('service',services[index]!,{windows:index?daily(540,1020):[],policy:{...RULES,...offer.rules}});
  if(units.length>1)await owner.hours('resource',units.at(-1)!,{windows:daily(570,960)});
  const far=addDays(today,30),block=await owner.close(far+'T00:00',addDays(far,2)+'T00:00');
  assert.deepEqual((await port.calendar!.read(null,1)).blocks.map(item=>[item.id,item.label,item.scope]),[[block,'Team day','business']]);
  const {now:_,...calendar}=await owner.calendar({action:'remove',blockId:block}),{now:__,...again}=await port.calendar!.read(null,1);
  assert.deepEqual(again,calendar);
  assert.deepEqual([calendar.blocks,calendar.schedules.length],[[],1+services.length+(units.length>1?1:0)]);

  const loaded=async()=>(await scoped(pool,actor,tenant,readSnapshot)).loadedOrigins;
  assert.deepEqual(await loaded(),[]);
  for(const serviceId of services){
    assert.equal((await port.website!.read(serviceId)).installation,null);
    const {form,site}=await owner.publish(serviceId);
    assert.deepEqual(await port.journey!.read(serviceId),form);
    assert.deepEqual(await port.website!.read(serviceId),site);
    assert.deepEqual([form.publishedIssues,site.health,site.profile!.origin,site.installation!.versionId],[[],'UNKNOWN',origin,form.activeVersionId]);
    // Only a website that has really loaded the form is called healthy. The list of enabled sites is read when a server starts.
    await areasOn(pool).website!.session(origin,site.installation!.siteId);
    assert.deepEqual(await portOn(pool,actor,tenant).website!.read(serviceId),{...site,health:'HEALTHY',issues:[],testBookingAvailable:true});
    const {siteEnabled,originEnabled}=port.website!;
    assert.deepEqual([siteEnabled(site.installation!.siteId),siteEnabled(key()),originEnabled(origin)],[true,false,null]);
    // From now on it is known that support has enabled the address, also after a new version has replaced this one.
    assert.deepEqual(await loaded(),[origin]);
  }
  assert.equal(await port.notifications!.read(),null);
  const messages=await port.notifications!.save({expectedRevision:0,config:{tenantId:tenant,locale:'en-US',timezone,sender:{},reminders:[],
    events:[{event:'booking.confirmed',channels:['email']}],
    templates:[{trigger:'booking.confirmed',channel:'email',locale:'en-US',subject:'Booked',body:'See you on {{slotDate}}.'}]}});
  assert.deepEqual(await port.notifications!.read(),messages);
  return {...owner,today,base,office,units,services,categoryId};
}
type Business=Awaited<ReturnType<typeof setUp>>;

// ---- Which change takes a published form offline ------------------------------------------------

/** Whether a form still loads, according to the assistant's own rule, the editor and the snapshot. All three have to say the same. */
async function online({port,actor,tenant,origin,published,type}:Business,serviceId:string,what:string):Promise<boolean>{
  const predicted=bindingOf(await port.calendar!.read(null,1),serviceId)===published.get(serviceId);
  const {forms,loadedOrigins}=await scoped(pool,actor,tenant,readSnapshot),{publishedIssues}=await port.journey!.read(serviceId);
  assert.deepEqual(loadedOrigins,[origin]);
  const decided={editor:!publishedIssues.length,snapshot:forms.find(form=>form.serviceId===serviceId)!.current};
  assert.deepEqual(decided,{editor:predicted,snapshot:predicted},type+': '+what);
  return predicted;
}
async function tryChanges(business:Business){
  const {port,type,offers,base,office,units,services,categoryId}=business,inventory=()=>port.inventory!.read(),first=services[0]!;
  type Test=(service:InventoryService,units:InventoryResource[])=>boolean;
  const never:Test=()=>false,always:Test=()=>true,onlyFirst:Test=service=>service.id===first,fleet:Test=service=>!!service.categoryId;
  /**
   * Makes one change and compares every form of the business with what is
   * expected. Those that went offline are published again, or they come back by
   * themselves when the change is taken back.
   */
  async function change(what:string,make:()=>Promise<unknown>,offline:Test,undo?:()=>Promise<unknown>){
    await make().catch(error=>{throw new Error(type+': '+what,{cause:error});});
    const now=await inventory(),goes=(service:InventoryService)=>
      offline(service,now.resources.filter(unit=>unit.id===service.resourceId||!!service.categoryId&&unit.categoryId===service.categoryId));
    for(const service of now.services)assert.equal(await online(business,service.id,what),!goes(service),type+': '+what+' and '+service.name);
    await undo?.();
    for(const service of now.services.filter(item=>undo||goes(item))){
      if(!undo)await business.publish(service.id);
      assert.equal(await online(business,service.id,what+(undo?', taken back':', published again')),true,type+': '+what+' and '+service.name+' afterwards');
    }
  }
  const service=(await inventory()).services.find(item=>item.id===first)!,rules={...RULES,...offers[0].rules};
  await change('a price that was a mistake',()=>business.service({...service,price:1}),onlyFirst,()=>business.service(service));
  await change('a new price',()=>business.service({...service,price:12500}),onlyFirst);
  await change('a new description',()=>business.service({...service,price:12500,description:'Better than before'}),onlyFirst);
  await change('other booking rules',()=>business.hours('service',first,{policy:{...rules,leadTimeMinutes:90}}),onlyFirst);

  await change('a new name for the place',()=>business.place(base,'Main base','1 Harbour Road'),
    (item,own)=>item.locationId===base||own.some(unit=>unit.locationId===base));
  await change('a new address of the place',()=>business.place(base,'Main base','2 Harbour Road'),never);
  await change('a new name for a place that nothing uses',()=>business.place(office,'Head office','9 Main Street'),never);

  const {windows,special}=(await port.calendar!.read(null,1)).schedules.find(item=>item.scope==='business')!,far=addDays(special[0]!.date,40),until=addDays(far,1);
  const usual={windows,special},oneMore={windows,special:[...special,{date:far,startMinute:600,endMinute:660}]};
  await change('longer opening hours',()=>business.hours('business',null,{windows:daily(480,1110),special}),always,()=>business.hours('business',null,usual));
  await change('other hours on one day',()=>business.hours('business',null,oneMore),always);
  let closure='';
  const reopen=()=>business.calendar({action:'remove',blockId:closure});
  await change('a closure',async()=>{closure=await business.close(far+'T00:00',until+'T00:00');},never,reopen);
  await change('another telephone number and other standard rules',async()=>{
    const {name,email,websiteUrl,locale,timezone}=await port.settings!.read();
    await business.settings({action:'identity',name,email,phone:'+13055550199',websiteUrl,locale,timezone,acknowledgeTimezone:false});
    await business.settings({action:'defaults',defaults:{leadTimeMinutes:0,horizonDays:14,slotIntervalMinutes:15}});
  },never);

  const id=units[0]!,unit={...(await inventory()).resources.find(item=>item.id===id)!,name:'Number one'},{vehicle}=unit;
  const another=(name:string)=>({...unit,id:null,name,vehicle:vehicle&&{...vehicle,plate:name}}),uses:Test=(_,own)=>own.some(item=>item.id===id);
  await change('a unit that nothing uses',()=>business.unit({...another('Spare'),locationId:office,categoryId:null}),never);
  await change('a new description of the category',()=>business.category({id:categoryId,name:'Fleet',description:'Everything we have',active:true}),never);
  await change('a new name for the category',()=>business.category({id:categoryId,name:'Our fleet',description:'Everything we have',active:true}),fleet);
  await change('one more unit in the category',async()=>{units.push(await business.unit(another('Third')));},fleet);
  await change('a new name for a unit',()=>business.unit(unit),uses);
  await change('hours of a unit',()=>business.hours('resource',id,{windows:daily(480,1050)}),uses);
  await change('a day in the workshop',async()=>{closure=await business.close(far+'T00:00',until+'T00:00',id);},never,reopen);
  await change('a unit out of service',()=>business.unit({...unit,maintenance:true}),uses,()=>business.unit(unit));
  if(vehicle)await change('a new mileage',()=>business.unit({...unit,vehicle:{...vehicle,odometer:2000,maintenanceNote:'New tyres'}}),never);
}

// ---- What is free ---------------------------------------------------------------------------------

/** Books like a customer on the website of the business. Without paying it stays a reservation for some minutes. */
async function book(business:Business,index:number,days:number,{pays=true,guests=3,periods=1}={}){
  const {port,origin,base,today,categoryId}=business,offer=business.offers[index]!,date=addDays(today,days),sessionKey=key();
  const siteId=(await port.website!.read(business.services[index]!)).installation!.siteId,api=createRuntimeApi(pool,CHECKOUT_ORIGIN,{siteIds});
  const send=async(command:unknown)=>BookingState.parse(await api.execute(origin,BookingRequest.parse({siteId,sessionKey,command})));
  const answers={date,...(offer.guests?{guests}:{}),...(offer.mode==='CONFIGURABLE_PACKAGE'?{package:'package',vehicle:'car',location:'shop'}:{}),
    ...(offer.periods?{...(offer.minutes%1440?{periods}:{return_date:addDays(date,periods*offer.minutes/1440)}),
      pickup_location:base,...(offer.unit==='any'?{category:categoryId}:{})}:{})};
  const {options}=await send({action:'availability',answers}),option=options[options.length>>1];
  assert.ok(option,business.type+': nothing is free for a customer');
  const {quote}=await send({action:'quote',answers,option,idempotencyKey:key()});
  const issue=(action:string,more={})=>send({action,quoteId:quote!.id,idempotencyKey:key(),...more});
  assert.equal((await issue('hold')).phase,'HELD');
  if(!pays)return null;
  await issue('customer',{customer:{name:'Ana Guest',email:'ana@guest.example',...(offer.periods?{driver:'Ana Guest'}:{})}});
  const paid=await issue('pay');
  assert.equal(paid.phase,'CONFIRMED');
  return {reference:paid.reference!,start:option.start,end:option.end};
}
/** What somebody can ask for: the shortest, the most, more than is allowed, and one certain unit. */
function wishesFor({guests,periods,unit}:Offer,units:readonly string[]):Omit<CalendarCheck,'serviceId'|'start'>[]{
  const wish={quantity:1,periods:periods?.[0]??1,resourceId:null};
  return [wish,...(guests?[{...wish,quantity:guests},{...wish,quantity:guests+1}]:[]),
    ...(periods?[{...wish,periods:periods[1]},{...wish,periods:periods[1]+1}]:[]),...(unit==='any'?units.map(resourceId=>({...wish,resourceId})):[])];
}
/** Asks the server about many start times one by one, and compares each answer with what the port says from a calendar that was read once. */
async function compare({port,type,timezone,today,offers,services,units}:Business,days:readonly number[],everyWish:boolean){
  const calendars=port.calendar!,said=new Set<string>();
  let free=0,taken=0,forgotten=0;
  const wishes=services.flatMap((serviceId,index)=>
    wishesFor(offers[index]!,units).slice(0,everyWish?undefined:1).map((wish,number)=>({serviceId,name:offers[index]!.name,wish,number})));
  for(const {serviceId,name,wish,number} of wishes)for(const ahead of days){
    const date=addDays(today,ahead),calendar=await calendars.read(addDays(date,-1),7);
    const offered=new Map(calendars.departures(calendar,{serviceId,date,quantity:wish.quantity,periods:wish.periods}).map(proof=>[proof.start,proof]));
    // From before opening until after closing: every half hour and one odd time, or less often for the special wishes.
    const minutes=number?Array.from({length:9},(_,step)=>450+step*75):[610,...Array.from({length:23},(_,step)=>450+step*30)];
    for(const minute of minutes){
      const local=date+'T'+fromMinute(minute),query={serviceId,start:toInstant(local,timezone)!,...wish},label=[type,name,local,JSON.stringify(wish)].join(' ');
      const proof=await calendars.check(query),why=calendars.obstacle(calendar,query);
      assert.equal(why===null,proof.options.length>0,label+': '+why+' '+JSON.stringify(proof.options));
      if(!wish.resourceId)assert.deepEqual(offered.get(query.start)??null,why===null?proof:null,label);
      if(why===null){free++;continue;}
      taken++;said.add(why);
      // The calendar shows a booking only from its start to its end. Without the time around it this one would look free.
      if(calendarObstacle(calendar,query)===null)forgotten++;
    }
  }
  return {free,taken,forgotten,said:[...said]};
}

// ---- Bookings and enquiries --------------------------------------------------------------------------

async function runBookings({port,type,today}:Business,references:readonly string[],days:number){
  const operations=port.operations!,date=addDays(today,days);
  let view=await operations.read();
  assert.deepEqual(view.bookings.map(item=>item.reference).sort(),[...references].sort());
  const booking=(index:number)=>view.bookings.find(item=>item.reference===references[index])!;
  const change=(index:number)=>({bookingId:booking(index).id,revision:booking(index).revision,idempotencyKey:key()});
  view=await operations.write({...change(0),action:'note',note:'The gate code is 1234'});
  assert.equal(booking(0).history.at(-1)!.note,'The gate code is 1234');
  const preview=await operations.preview({action:'reschedule',bookingId:booking(0).id,revision:booking(0).revision,date}),option=preview.options[0];
  assert.ok(option,type+': '+JSON.stringify(preview));
  view=await operations.write({...change(0),action:'reschedule',date,option});
  assert.deepEqual([booking(0).start,booking(0).resourceId],[option.start,option.resourceId]);
  view=await operations.write({...change(1),action:'cancel'});
  assert.equal(booking(1).state,'cancelled');
  assert.deepEqual((await operations.read()).bookings,view.bookings);
}
async function runLeads({port,services}:Business){
  const operations=port.operations!,serviceId=services[0]!;
  const lead=async(input:Parameters<typeof operations.write>[0])=>(await operations.write(input)).leads[0]!;
  let now=await lead({action:'createLead',idempotencyKey:key(),name:'Tom Asks',email:'tom@guest.example',serviceId,notes:'Is Sunday possible?'});
  for(const action of ['contactLead','closeLead'] as const)now=await lead({action,idempotencyKey:key(),leadId:now.id,revision:now.revision});
  assert.deepEqual((await operations.read()).leads.map(item=>[item.id,item.name,item.state]),[[now.id,'Tom Asks','CLOSED']]);
}

// ---- Nobody else gets in, and nothing is lost ----------------------------------------------------------

/** Everything the port can read about a business, without the clock. */
async function wholeState({port,services}:Pick<Business,'port'|'services'>){
  const {now:_,...calendar}=await port.calendar!.read(null,7),{now:__,...operations}=await port.operations!.read();
  const forms=[];
  for(const id of services)forms.push(await port.journey!.read(id),await port.website!.read(id));
  return {settings:await port.settings!.read(),calendar,operations,forms,look:await port.appearance!.read(),messages:await port.notifications!.read()};
}
const lookWith=(accent:string)=>encodeAppearance({...defaultAppearance,accent});
const failure=async(work:Promise<unknown>):Promise<FlowError>=>{
  const error=await work.then(()=>assert.fail('this should have been refused'),error=>error as unknown);
  assert.ok(error instanceof FlowError,String(error));
  return error;
};

/** Every function of the port that reaches the server, with input that is right for one business. */
async function allCalls({port,services,tenant,today,timezone}:Business):Promise<[string,(port:Port)=>Promise<unknown>][]>{
  const serviceId=services[0]!,settings=await port.settings!.read(),calendar=await port.calendar!.read(null,1),{inventory}=calendar;
  const journey=await port.journey!.read(serviceId),website=await port.website!.read(serviceId),messages=(await port.notifications!.read())!;
  const booking=(await port.operations!.read()).bookings[0]!,bookingId=booking.id,date=addDays(today,7),look=await port.appearance!.read();
  const next=({revision}:{revision:number})=>({revision,idempotencyKey:key()}),schedule=calendar.schedules.find(item=>item.targetId===serviceId)!;
  return [
    ['settings.read',it=>it.settings!.read()],
    ['settings.write',it=>it.settings!.write({action:'defaults',...next(settings),defaults:null})],
    ['inventory.read',it=>it.inventory!.read()],
    ['inventory.write',it=>it.inventory!.write({action:'service',...next(inventory),service:{...inventory.services[0]!,price:1}})],
    ['calendar.read',it=>it.calendar!.read(null,7)],
    ['calendar.check',it=>it.calendar!.check({serviceId,start:toInstant(date+'T10:00',timezone)!,quantity:1,periods:1,resourceId:null})],
    ['calendar.write',it=>it.calendar!.write({action:'schedule',...next(calendar),inventoryRevision:inventory.revision,timezone,schedule})],
    ['operations.read',it=>it.operations!.read()],
    ['operations.preview',it=>it.operations!.preview({action:'reschedule',bookingId,revision:booking.revision,date})],
    ['operations.write',it=>it.operations!.write({action:'note',bookingId,...next(booking),note:'I was here'})],
    ['journey.read',it=>it.journey!.read(serviceId)],
    ['journey.write',it=>it.journey!.write({action:'save',serviceId,...next(journey),inventoryRevision:journey.inventoryRevision,
      calendarRevision:journey.calendarRevision,document:journey.draft!})],
    ['website.read',it=>it.website!.read(serviceId)],
    ['website.write',it=>it.website!.write({action:'save',serviceId,...next(website),profile:{...website.profile!,radius:0}})],
    ['appearance.read',it=>it.appearance!.read()],
    ['appearance.write',it=>it.appearance!.write({revision:look.revision,design:lookWith('#BE123C'),name:null,key:key()})],
    ['payments.read',it=>it.payments!.read()],
    ['notifications.read',it=>it.notifications!.read()],
    ['notifications.save',it=>it.notifications!.save({expectedRevision:messages.revision,config:{...messages.config,tenantId:tenant,events:[]}})],
  ];
}
async function nobodyElse(one:Business,two:Business){
  const calls=await allCalls(one),before=await wholeState(one),theirs=await wholeState(two),employee=await person();
  const names=Object.entries(one.port).flatMap(([area,functions])=>Object.keys(functions).map(name=>area+'.'+name));
  assert.deepEqual(calls.map(([name])=>name).sort(),names.filter(name=>!/departures|obstacle|Enabled/.test(name)).sort(),'every function is tried');
  await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[one.tenant,employee]);
  await pool.query(`insert into public.payment_connections(tenant_id,provider,status,account_id,charges_enabled,payouts_enabled,onboarding_complete,blocked_reason,last_observed_at)
    values($1,'stripe_connect','connected','acct_1234567890abcdef',true,false,true,'payouts_disabled','2026-12-28T12:00:00Z')`,[one.tenant]);
  // PostgreSQL renders a timestamptz in its session zone, including in JSON.
  const {rows:[{observed}]}=await pool.query("select to_jsonb(timestamptz '2026-12-28T12:00:00Z') as observed");
  const accounts=[{provider:'stripe_connect',health:'degraded',onboardingComplete:true,blockedReason:'payouts_disabled',lastObservedAt:observed}];
  assert.deepEqual([await one.port.payments!.read(),await two.port.payments!.read()],[accounts,[]],'its own account, without the number');
  for(const [who,actor] of [['another owner',two.actor],['an employee',employee],['a stranger',await person()],['nobody',key()]] as const)
    for(const [name,call] of calls){
      // Staff may see in the Portal that payments do not work. The assistant itself is only there for owners, see assistant_scope.
      if(who==='an employee'&&name==='payments.read')assert.deepEqual(await call(portOn(pool,actor,one.tenant)),accounts);
      else assert.equal((await failure(call(portOn(pool,actor,one.tenant)))).code,'FORBIDDEN',who+' '+name);
    }
  // Asking one's own business about the services and bookings of another one.
  for(const [name,call] of calls.filter(([name])=>/check|preview|journey|website|inventory.write|calendar.write|operations.write/.test(name))){
    const {code}=await failure(call(two.port));
    assert.ok(['NOT_AVAILABLE','CONFLICT','INVALID_REQUEST'].includes(code),name+' '+code);
    if(/read|check/.test(name))assert.equal(code,'NOT_AVAILABLE',name);
  }
  assert.deepEqual([await wholeState(one),await wholeState(two)],[before,theirs]);
}
/** An approval: many functions on one open transaction, which is kept or thrown away as a whole. */
async function oneTransaction(business:Business,keep:boolean){
  const {actor,tenant,services}=business,before=await wholeState(business),client=await pool.connect(),serviceId=services[0]!;
  const priceOutside=async()=>Number((await pool.query('select base_price as price from public.services where id=$1',[serviceId])).rows[0].price);
  let inside:Awaited<ReturnType<typeof wholeState>>;
  try{
    await client.query('begin');
    const nested=nestedPool(client),port=portOn(nested,actor,tenant),owner=owned(business,actor,tenant,port);
    // Asked at the same moment, done one after the other. Side by side they would undo each other on this connection.
    const [inventory,settings,operations]=await Promise.all([port.inventory!.read(),port.settings!.read(),port.operations!.read()]);
    assert.deepEqual([settings,operations.bookings],[before.settings,before.operations.bookings]);
    const service=inventory.services.find(item=>item.id===serviceId)!;
    // The look is saved with the rights of a signed-in owner, and everything after it again with those of the server.
    const look=await port.appearance!.read(),wrong=await failure(port.appearance!.write({revision:look.revision+1,design:lookWith('#0F766E'),name:null,key:key()}));
    assert.deepEqual([wrong.code,nested.failure],['CONFLICT','40001']);
    assert.equal((await port.appearance!.write({revision:look.revision,design:lookWith('#0F766E'),name:null,key:key()})).design,lookWith('#0F766E'));
    assert.deepEqual((await client.query("select current_user as role,coalesce(current_setting('request.jwt.claims',true),'') as claims")).rows,[{role:'service_role',claims:''}]);
    await owner.service({...service,price:service.price+500});
    // One refusal in between undoes only itself, and the reason of the database can still be asked for.
    const stale=await failure(port.settings!.write({action:'defaults',revision:settings.revision-1,idempotencyKey:key(),defaults:null}));
    assert.deepEqual([stale.code,nested.failure],['CONFLICT','40001']);
    await owner.publish(serviceId);
    inside=await wholeState({port,services});
    assert.equal(inside.calendar.inventory.services.find(item=>item.id===serviceId)!.price,service.price+500);
    assert.equal(inside.look.design,lookWith('#0F766E'));
    assert.equal(await priceOutside(),service.price,'nobody else sees it before the end');
    await client.query(keep?'commit':'rollback');
  }finally{client.release();}
  assert.deepEqual(await wholeState(business),keep?inside:before);
  assert.equal((await scoped(pool,actor,tenant,readSnapshot)).forms.find(form=>form.serviceId===serviceId)!.current,true);
}
/** The answer got lost, so the same command is sent again. */
async function twice({port}:Business){
  const {revision}=await port.inventory!.read(),category={id:null,name:'Sent twice',description:'',active:true};
  const command={action:'category',revision,idempotencyKey:key(),category} as const;
  const saved=await port.inventory!.write(command);
  assert.deepEqual(await port.inventory!.write(command),saved);
  assert.equal(saved.categories.filter(item=>item.name==='Sent twice').length,1);
}
async function noConnection(business:Business){
  const nowhere=new Pool({...server,port:1}),port=portOn(nowhere,business.actor,business.tenant);
  for(const [name,call] of await allCalls(business)){
    const {code,cause}=await failure(call(port));
    // The message settings and the payment accounts answer INTERNAL_ERROR themselves and keep the reason to themselves.
    assert.deepEqual([code,(cause as {code?:string}|undefined)?.code],['INTERNAL_ERROR',/^(?:notifications|payments)/.test(name)?undefined:'ECONNREFUSED'],name);
  }
  await nowhere.end();
}

const only=env.ONLY?.split(',').filter(Boolean);
for(const shape of SHAPES.filter(item=>!only?.length||only.includes(item.type))){
  const started=Date.now(),business=await setUp(shape),{type,today,units,offers:[offer]}=business;
  const some=(said:readonly string[],...patterns:RegExp[])=>{
    for(const pattern of patterns)assert.ok(said.some(why=>pattern.test(why)),type+' never said '+pattern+':\n'+said.join('\n'));
  };
  await tryChanges(business);
  // One hour at noon is closed on the third day, and one of the units is in the workshop on the second morning.
  const [second,third]=[addDays(today,2),addDays(today,3)];
  await business.close(third+'T12:00',third+'T13:00');
  await business.close(second+'T08:00',second+'T12:00',units[1]!);
  const before=await compare(business,[-1,2,3,4,25],true);
  assert.ok(before.free>10&&before.taken>10&&!before.forgotten,type+' '+JSON.stringify(before));
  some(before.said,/^This time has already passed\.$/,/^The business is closed then\. It is open 8:00 AM to 6:00 PM on [A-Z][a-z]+days\.$/,
    / is open 10:00 AM to 2:00 PM on [A-Z][a-z]{2} \d+\.$/,/^Start times are every 30 minutes from 8:00 AM\.$/,/^Bookings are possible up to 20 days ahead\.$/,
    /^Closed: Team day, [A-Z][a-z]{2} \d+, 12:00 PM to 1:00 PM\.$/);

  {
    // The hour that is closed on the third day is in the way of every rental that would be out then.
    // One tent cannot cover two overlapping events or a second hold.
    const single=offer.periods&&typeof offer.unit==='number';
    const references:string[]=[],[one,two,later]=single?[5,8,11]:offer.periods?[5,6,10]:[2,3,6];
    for(const [index] of business.offers.entries())for(const day of [one,two])references.push((await book(business,index,day,{periods:2}))!.reference);
    await book(business,0,single?15:one,{pays:false});
    const booked=await compare(business,single?[one,two,later,15]:[one,two],true);
    assert.ok(booked.free>0,type+' '+JSON.stringify(booked));
    some(booked.said,/ busy then|fully booked then|places? (?:is|are) left/);
    // A unit that is taken has a row of its own with all of its time. Where nothing is assigned, only the port adds it.
    if(offer.unit===null)assert.ok(booked.forgotten>0,type+' '+JSON.stringify(booked));
    await runBookings(business,references,later);
    assert.ok((await compare(business,[one,two,later],false)).free>0);
  }
  await runLeads(business);
  console.log('PASS '+type+' '+Math.round((Date.now()-started)/1000)+' s');
}
const [one,two]=[await setUp(SHAPES[0]!),await setUp(SHAPES[1]!)];
await oneTransaction(one,false);
await oneTransaction(one,true);
await twice(one);
await book(one,0,2);
await book(two,0,2);
await nobodyElse(one,two);
await noConnection(one);
console.log('PASS the port shows and changes exactly one business of one owner, and predicts what the server decides');
await pool.end();
