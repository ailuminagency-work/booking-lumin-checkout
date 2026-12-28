import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {OwnerCalendar,tourDateClosures,type CalendarCheck,type CalendarEvent,type InventoryService,type InventoryResource} from '@lumin/contracts';
import {calendarDepartures,calendarObstacle,checkCalendarAllocation,withOccupancy} from './calendar-allocation';
import {compileJourney,defaultJourney} from '@lumin/workflow';
import {configure} from './runtime-configuration';

const start='2030-06-10T10:00:00.000Z';
const at=(minutes:number)=>new Date(Date.parse(start)+minutes*60000).toISOString();
const day=1440;
const windows=(startMinute=8*60,endMinute=18*60)=>Array.from({length:7},(_,weekday)=>({weekday,startMinute,endMinute}));
function fixture(rental=false){
  const tenantId=randomUUID(),locationId=randomUUID();
  const resource:InventoryResource={id:randomUUID(),locationId,name:'Fixture',kind:rental?'vehicle':'crew',
    active:true,maintenance:false,turnaroundMinutes:0,categoryId:null,mode:'exclusive',capacity:1,
    vehicle:rental?{make:'Test',model:'Car',year:2025,plate:'TEST',odometer:0,maintenanceNote:''}:null};
  const service:InventoryService={id:randomUUID(),name:'Service',active:true,description:'',price:1000,taxRateBp:0,
    durationMinutes:rental?day:60,turnaroundMinutes:0,locationId,capacity:1,mode:rental?'DATE_RANGE_RESOURCE':'TIME_SLOT_SERVICE',
    resourceId:resource.id,categoryId:null,addons:[],questions:[],detailing:null,
    rental:rental?{minPeriods:1,maxPeriods:10,periodMinutes:day,depositAmount:0}:null};
  const calendar=OwnerCalendar.parse({
    tenantId,timezone:'UTC',date:'2030-06-10',now:at(-day),days:7,defaults:null,revision:1,lastMutationId:randomUUID(),
    events:[],blocks:[],schedules:[
      {scope:'business',targetId:null,policy:null,windows:windows(),special:[]},
      {scope:'service',targetId:service.id,windows:[],special:[],policy:{capacity:1,slotIntervalMinutes:15,leadTimeMinutes:30,
        horizonDays:30,prepMinutes:0,cleanupMinutes:0,travelMinutes:0}},
    ],
    inventory:{tenantId,businessType:rental?'VEHICLE_RENTAL':'HOUSEKEEPING',currency:'USD',revision:1,lastMutationId:randomUUID(),
      lastObjectId:service.id,locations:[{id:locationId,active:true,name:'Base'}],services:[service],resources:[resource],categories:[]},
  });
  const query:CalendarCheck={serviceId:service.id,periods:1,resourceId:null,quantity:1,start};
  // A new look at the calendar every time, because the tests change it in between.
  const options=(change:Partial<CalendarCheck>={})=>checkCalendarAllocation({...calendar},{...query,...change}).options;
  const why=(change:Partial<CalendarCheck>={})=>calendarObstacle(calendar,{...query,...change});
  const event=(from:number,to:number,kind:CalendarEvent['kind']='confirmed'):CalendarEvent=>({
    id:randomUUID(),label:'Busy',quantity:1,bookingId:randomUUID(),serviceId:service.id,resourceId:resource.id,
    start:at(from),end:at(to),kind,
  });
  return {calendar,options,why,event,business:calendar.schedules[0]!,schedule:calendar.schedules[1]!,
    policy:calendar.schedules[1]!.policy!,unit:calendar.inventory.resources[0]!,service:calendar.inventory.services[0]!};
}

describe('connected fixed-duration tour packages',()=>{
  function tour(shared=true){
    const f=fixture();
    f.calendar.inventory.businessType='TOURS_EXPERIENCES';
    Object.assign(f.unit,{kind:'vessel',capacity:shared?8:1,mode:shared?'pooled':'exclusive'});
    Object.assign(f.service,{mode:shared?'SCHEDULED_CAPACITY':'EXCLUSIVE_RESOURCE_SLOT',capacity:6,
      durationMinutes:2*day,addons:[{id:'lunch',name:'Lunch',price:500}]});
    f.policy.capacity=shared?6:1;
    f.policy.slotIntervalMinutes=120;
    f.business.windows=windows(0,day);
    return f;
  }
  it.each([true,false])('reserves the entire span and applies the correct guest price (shared=%s)',shared=>{
    const {calendar,service,unit,options,schedule}=tour(shared);
    const contract=compileJourney(calendar,defaultJourney(service));
    const answers={date:calendar.date,guests:4,addons:['lunch']};
    const quote=configure(calendar,contract,answers);
    expect(quote.amounts.due).toBe(shared?4500:1500);
    const chosen=quote.options().find(o=>o.start===start)!;
    expect(chosen).toMatchObject({resourceId:unit.id,end:at(2*day)});
    expect(quote.prove(chosen).check).toMatchObject({serviceId:service.id,quantity:4,periods:1});
    expect(()=>quote.prove({...chosen,end:at(day)})).toThrow();
    expect(()=>configure(calendar,contract,{...answers,guests:7})).toThrow();
    expect(options({periods:2})).toEqual([]);
    schedule.special=[{date:'2030-06-11',startMinute:0,endMinute:day-1}];
    expect(options()).toEqual([]);
    schedule.special=[];
    calendar.blocks=[{scope:'resource',id:randomUUID(),targetId:unit.id,label:'Maintenance',kind:'maintenance',
      start:at(day),end:at(day+1)}];
    expect(options()).toEqual([]);
    expect(()=>configure({...calendar},contract,answers).prove(chosen)).toThrow();
  });
  it('limits only the promotional package and includes the entire occupied interval',()=>{
    const {calendar,service,schedule,policy}=tour();
    const regular={...service,id:randomUUID(),name:'Regular package',price:2000};
    calendar.inventory.services.push(regular);
    calendar.schedules.push({...schedule,targetId:regular.id});
    calendar.blocks=tourDateClosures(service.id,{start:'2030-06-10T00:00:00.000Z',end:'2030-06-13T00:00:00.000Z'})
      .map(b=>({...b,id:randomUUID()}));
    const offer=(s:InventoryService,date:string)=>configure({...calendar},compileJourney(calendar,defaultJourney(s)),{date,guests:3});
    expect(offer(service,'2030-06-09').options()).toEqual([]);
    expect(offer(service,'2030-06-10').amounts.total).toBe(3000);
    const last=offer(service,'2030-06-11').options();
    expect(last).toHaveLength(1);
    expect(last[0]!.end).toBe('2030-06-13T00:00:00.000Z');
    expect(offer(service,'2030-06-12').options()).toEqual([]);
    expect(offer(regular,'2030-06-12').options().length).toBeGreaterThan(0);
    policy.cleanupMinutes=1;
    expect(offer(service,'2030-06-11').options()).toEqual([]);
    expect(()=>offer(service,'2030-06-11').prove(last[0]!)).toThrow();
  });
  it('names the package dates, and not the two closures that keep them, when a trip does not fit in between',()=>{
    const {calendar,service,why}=tour(),name='"'+service.name+'"';
    // From June 11 to June 13, and the trip takes two days.
    calendar.blocks=tourDateClosures(service.id,{start:'2030-06-11T00:00:00.000Z',end:'2030-06-14T00:00:00.000Z'}).map(block=>({...block,id:randomUUID()}));
    const reason=name+' can only be booked for Tue, Jun 11, 2030 to Thu, Jun 13, 2030. The whole trip has to fit between these dates.';
    expect(why({start:'2030-06-10T12:00:00.000Z'})).toBe(reason);
    expect(why({start:'2030-06-11T00:00:00.000Z'})).toBeNull();
    expect(why({start:'2030-06-12T00:00:00.000Z'})).toBeNull();
    expect(why({start:'2030-06-12T02:00:00.000Z'})).toBe(reason);
    expect(why({start:'2030-06-20T12:00:00.000Z'})).toBe(reason);
    // Only one half of them says nothing about the other one.
    calendar.blocks=calendar.blocks.slice(0,1);
    expect(why({start:'2030-06-10T12:00:00.000Z'})).toContain(name+' is not available: Before package dates');
  });
  it('prices independent offers against the same pool and rechecks another package’s intervening hold',()=>{
    const {calendar,service,schedule,event,options}=tour();
    const sister={...service,id:randomUUID(),name:'Another departure package',price:2000};
    calendar.inventory.services.push(sister);
    calendar.schedules.push({...schedule,targetId:sister.id});
    const quote=(s:InventoryService)=>configure(calendar,compileJourney(calendar,defaultJourney(s)),{date:calendar.date,guests:4});
    expect(quote(service).amounts.total).toBe(4000);
    expect(quote(sister).amounts.total).toBe(8000);
    calendar.events=[{...event(day,day+30,'held'),serviceId:sister.id,quantity:5}];
    expect(options({quantity:4})).toEqual([]);
    expect(options({quantity:3})[0]?.remaining).toBe(3);
    expect(quote(service).options()).toEqual([]);
    calendar.events=[];
    expect(options({quantity:6})[0]?.remaining).toBe(6);
  });
  it.each([
    ['2030-03-09','2030-03-09T15:00:00.000Z','2030-03-11T15:00:00.000Z','11:00'],
    ['2030-11-02','2030-11-02T14:00:00.000Z','2030-11-04T14:00:00.000Z','09:00'],
  ])('uses elapsed time through the clock change on %s', (date,departure,end,localEnd)=>{
    const {calendar,service}=tour();
    Object.assign(calendar,{date,timezone:'America/New_York',now:date+'T00:00:00Z'});
    const offer=configure(calendar,compileJourney(calendar,defaultJourney(service)),{date,guests:2});
    const slot=offer.options().find(o=>o.start===departure)!;
    expect(slot.end).toBe(end);
    expect(offer.prove(slot).match.occupiedEnd).toBe(end);
    expect(new Intl.DateTimeFormat('en-GB',{timeZone:calendar.timezone,hour:'2-digit',minute:'2-digit'}).format(new Date(slot.end))).toBe(localEnd);
  });
});

describe('calendar allocation proof',()=>{
  it.each([
    ['week contains existing',-2*day,7,0],['inside',60,1,0],['partial at start',-60,1,0],['partial at end',day+60,1,0],
    ['same start',0,1,0],['same end',day,1,0],['same interval',0,2,0],['adjacent before',-day,1,1],['adjacent after',2*day,1,1],
  ] as const)('rental %s',(_,offset,periods,expected)=>{
    const {event,calendar,options}=fixture(true);
    calendar.now=at(-5*day);
    calendar.events.push(event(0,2*day));
    expect(options({start:at(offset),periods})).toHaveLength(expected);
  });
  it('checks maintenance and closures inside the full trip and handover hours at both ends',()=>{
    const {calendar,options,business,unit}=fixture(true);
    expect(options({periods:7})).toHaveLength(1);
    business.special=[{date:at(7*day).slice(0,10),startMinute:720,endMinute:840}];
    expect(options({periods:7})).toEqual([]);
    business.special=[];
    for(const scope of ['business','resource'] as const){
      calendar.blocks=[{scope,id:randomUUID(),targetId:scope==='business'?null:unit.id,label:'Closure',kind:scope==='business'?'closure':'maintenance',
        start:at(4*day),end:at(4*day+10)}];
      expect(options({periods:7})).toEqual([]);
      expect(options({periods:4})).toHaveLength(1);
    }
    expect(options({periods:11})).toEqual([]);
  });
  it('preserves the stricter turnaround, duration and travel in both directions',()=>{
    const {policy,service,unit,calendar,event,options}=fixture(true);
    service.turnaroundMinutes=60;unit.turnaroundMinutes=90;
    Object.assign(policy,{prepMinutes:15,cleanupMinutes:10,travelMinutes:20});
    expect(options()[0]).toMatchObject({occupiedStart:at(-35),occupiedEnd:at(day+120)});
    calendar.events=[event(-60,-34,'held')];expect(options()).toEqual([]);
    calendar.events=[event(day+119,day+180)];expect(options()).toEqual([]);
    calendar.events=[event(-60,-35),event(day+120,day+180)];expect(options()).toHaveLength(1);
  });
  it('intersects weekly and special business, service and resource hours with the entire occupied appointment',()=>{
    const {calendar,unit,options,policy,business,schedule}=fixture();
    calendar.schedules.push({scope:'resource',targetId:unit.id,windows:windows(600,660),policy:null,special:[]});
    expect(options()).toHaveLength(1);
    policy.prepMinutes=1;expect(options()).toEqual([]);
    policy.prepMinutes=0;policy.cleanupMinutes=1;expect(options()).toEqual([]);
    policy.cleanupMinutes=0;policy.travelMinutes=1;expect(options()).toEqual([]);
    policy.travelMinutes=0;
    schedule.windows=windows(615,780);expect(options()).toEqual([]);
    schedule.special=[{date:calendar.date,startMinute:600,endMinute:660}];expect(options()).toHaveLength(1);
    business.special=[{date:calendar.date,startMinute:600,endMinute:659}];expect(options()).toEqual([]);
  });
  it('cannot grant on a missing policy, disabled resource, foreign ID or wrong location',()=>{
    const {calendar,unit,service,options}=fixture();
    expect(options({resourceId:randomUUID()})).toEqual([]);
    expect(()=>options({serviceId:randomUUID()})).toThrow();
    expect(()=>options({start:at(1).replace(':00.000Z',':02.000Z')})).toThrow();
    expect(options({quantity:2})).toEqual([]);expect(options({periods:2})).toEqual([]);
    unit.maintenance=true;expect(options()).toEqual([]);
    unit.maintenance=false;unit.active=false;expect(options()).toEqual([]);
    unit.active=true;unit.locationId=null;expect(options()).toEqual([]);
    unit.locationId=service.locationId;
    calendar.inventory.locations[0]!.active=false;expect(options()).toEqual([]);
    calendar.inventory.locations[0]!.active=true;
    service.active=false;expect(options()).toEqual([]);
    service.active=true;expect(options()).toHaveLength(1);
    calendar.defaults={leadTimeMinutes:0,horizonDays:30,slotIntervalMinutes:15};
    calendar.schedules.pop();expect(options()).toEqual([]);
    calendar.schedules=[];expect(options()).toEqual([]);
  });
  it('requires exact slot grid, lead time, horizon and source data for every check',()=>{
    const {calendar,options}=fixture();
    expect(options({start:at(1)})).toEqual([]);
    expect(options({start:at(15)})).toHaveLength(1);
    expect(options({start:at(29*day+15)})).toEqual([]);
    calendar.now=at(-30);expect(options()).toHaveLength(1);
    calendar.now=at(-29);expect(options()).toEqual([]);
    calendar.inventory.tenantId=randomUUID();expect(()=>options()).toThrow();
  });
  it('treats missing required allocations conservatively and cancelled rows as released',()=>{
    const {calendar,event,options,service}=fixture();
    const other={...service,id:randomUUID()};calendar.inventory.services.push(other);
    calendar.events=[{...event(0,60),serviceId:other.id,resourceId:null}];expect(options()).toEqual([]);
    for(const kind of ['held','assignment','job','confirmed','pending','completed'] as const){
      calendar.events=[{...event(0,60,kind),serviceId:other.id}];expect(options()).toEqual([]);
    }
    calendar.events=[event(0,60,'cancelled')];expect(options()).toHaveLength(1);
  });
  it('uses elapsed time over spring DST and rejects both interpretations of repeated local times',()=>{
    const {calendar,options,business,policy}=fixture();
    calendar.timezone='America/New_York';business.windows=windows(0,1440);
    calendar.now='2027-03-10T00:00:00Z';
    expect(options({start:'2027-03-14T06:30:00Z'})[0]?.occupiedEnd).toBe('2027-03-14T07:30:00.000Z');
    policy.slotIntervalMinutes=45;
    expect(options({start:'2027-03-14T06:15:00Z'})).toEqual([]);
    policy.slotIntervalMinutes=15;
    business.special=[{date:'2027-03-14',startMinute:150,endMinute:240}];
    expect(options({start:'2027-03-14T07:00:00Z'})).toEqual([]);
    calendar.now='2027-11-01T00:00:00Z';
    for(const time of ['05:30','06:30'])expect(options({start:'2027-11-07T'+time+':00Z'})).toEqual([]);
    expect(options({start:'2027-11-07T07:30:00Z'})).toHaveLength(1);
  });
});

// Monday, June 10, 2030, 10:00 AM. The fixture is open every day from 8:00 AM to 6:00 PM.
type Fixture=ReturnType<typeof fixture>;
const today='2030-06-10';
/** Another car, boat or crew next to the first one, chosen through a category. */
function fleet(f:Fixture,...more:Partial<InventoryResource>[]){
  const categoryId=randomUUID();
  f.calendar.inventory.categories=[{id:categoryId,name:'Fleet',description:'',active:true}];
  f.unit.categoryId=categoryId;
  Object.assign(f.service,{resourceId:null,categoryId});
  f.calendar.inventory.resources.push(...more.map(unit=>({...f.unit,id:randomUUID(),...unit})));
}
/** A shared tour on one boat with room for ten, or a private one. */
function tour(f:Fixture,mode:InventoryService['mode']='SCHEDULED_CAPACITY'){
  f.calendar.inventory.businessType='TOURS_EXPERIENCES';
  Object.assign(f.service,{mode,capacity:10});
  Object.assign(f.unit,{kind:'vessel',...(mode==='SCHEDULED_CAPACITY'?{mode:'pooled',capacity:10}:{})});
  f.policy.capacity=mode==='SCHEDULED_CAPACITY'?10:1;
}
const closure=(f:Fixture,from:number,to:number,over:object={})=>{f.calendar.blocks=[{id:randomUUID(),scope:'business',targetId:null,kind:'closure',
  label:'Christmas',start:at(from),end:at(to),...over}];};

describe('why a time cannot be booked',()=>{
  it.each<[string,(f:Fixture)=>unknown,Partial<CalendarCheck>,string]>([
    ['no opening hours',f=>f.calendar.schedules.shift(),{},'The business has no opening hours yet.'],
    ['no hours for the service',f=>f.calendar.schedules.pop(),{},'"Service" has no booking hours yet.'],
    ['service off',f=>{f.service.active=false;},{},'"Service" is switched off.'],
    ['location off',f=>{f.calendar.inventory.locations[0]!.active=false;},{},'The location "Base" is switched off.'],
    ['category off',f=>{fleet(f);f.calendar.inventory.categories[0]!.active=false;},{},'The category "Fleet" is switched off.'],
    ['longer than the service',()=>{},{periods:2},'"Service" always takes 1 hour. Only rentals can be longer.'],
    ['two at once',()=>{},{quantity:2},'"Service" is booked one at a time.'],
    ['a large party',f=>tour(f),{quantity:11},'One booking can have at most 10 guests.'],
    ['closed on that day',f=>{f.business.windows=f.business.windows.filter(w=>w.weekday!==1);},{},'The business is closed on Mondays.'],
    ['before opening',()=>{},{start:at(-180)},'The business is closed then. It is open 8:00 AM to 6:00 PM on Mondays.'],
    ['after closing',()=>{},{start:at(480)},'The business is closed then. It is open 8:00 AM to 6:00 PM on Mondays.'],
    ['special hours',f=>{f.business.special=[{date:today,startMinute:720,endMinute:840}];},{},
      'The business is closed then. It is open 12:00 PM to 2:00 PM on Jun 10.'],
    ['hours of the service',f=>{f.schedule.windows=windows(720,960);},{},'"Service" is not available then. It is available 12:00 PM to 4:00 PM on Mondays.'],
    ['hours of the unit',f=>f.calendar.schedules.push({scope:'resource',targetId:f.unit.id,windows:windows().slice(2),policy:null,special:[]}),{},
      '"Fixture" is not available on Mondays.'],
    ['between two start times',()=>{},{start:at(1)},'Start times are every 15 minutes from 8:00 AM.'],
    ['between two full hours',f=>{f.policy.slotIntervalMinutes=60;},{start:at(30)},'Start times are every hour from 8:00 AM.'],
    ['too short notice',f=>{f.policy.leadTimeMinutes=120;f.calendar.now=at(-119);},{},'Bookings need 2 hours notice.'],
    ['in the past',f=>{f.policy.leadTimeMinutes=0;f.calendar.now=at(1);},{},'This time has already passed.'],
    ['too far ahead',()=>{},{start:at(30*day)},'Bookings are possible up to 30 days ahead.'],
    ['past closing time',()=>{},{start:at(450)},'This takes until 6:30 PM. The business is open 8:00 AM to 6:00 PM on Mondays.'],
    ['cleaning past closing time',f=>{f.policy.cleanupMinutes=30;},{start:at(420)},
      'With the 30 minutes after it, this takes until 6:30 PM. The business is open 8:00 AM to 6:00 PM on Mondays.'],
    ['travel before opening',f=>{Object.assign(f.policy,{prepMinutes:15,travelMinutes:30});},{start:at(-120)},
      'With the 45 minutes before it, this begins at 7:15 AM. The business is open 8:00 AM to 6:00 PM on Mondays.'],
    ['no time left to prepare',f=>{Object.assign(f.policy,{leadTimeMinutes:0,prepMinutes:45});f.calendar.now=at(-44);},{},
      'It is too late for this time. The 45 minutes before it are needed for preparation and travel.'],
    ['a closure of days',f=>closure(f,-10*60,2*day+14*60),{},'Closed: Christmas, Jun 10 to Jun 12.'],
    ['a closure of one day',f=>closure(f,-10*60,14*60),{},'Closed: Christmas, Jun 10.'],
    ['a closure of hours',f=>closure(f,-60,120),{},'Closed: Christmas, Jun 10, 9:00 AM to 12:00 PM.'],
    ['a closure overnight',f=>closure(f,-60,14*60+day),{},'Closed: Christmas, Jun 10, 9:00 AM to Jun 11, midnight.'],
    ['a closure of the service',f=>closure(f,-10*60,14*60,{scope:'service',targetId:f.service.id}),{},'"Service" is not available: Christmas, Jun 10.'],
    ['a unit in maintenance on a day',f=>closure(f,-60,120,{scope:'resource',targetId:f.unit.id,kind:'maintenance',label:'Inspection'}),{},
      '"Fixture" is in maintenance: Inspection, Jun 10, 9:00 AM to 12:00 PM.'],
    ['a unit away on a day',f=>closure(f,-10*60,14*60,{scope:'resource',targetId:f.unit.id,kind:'unavailable',label:'Lent out'}),{},
      '"Fixture" is not available: Lent out, Jun 10.'],
    ['unit off',f=>{f.unit.active=false;},{},'"Fixture" is switched off.'],
    ['unit in maintenance',f=>{f.unit.maintenance=true;},{},'"Fixture" is in maintenance.'],
    ['unit at a closed location',f=>{
      const id=randomUUID();
      f.calendar.inventory.locations.push({id,name:'Harbour',active:false});
      Object.assign(f.service,{locationId:null});
      f.unit.locationId=id;
    },{},'"Fixture" is at "Harbour", which is switched off.'],
    ['no unit at all',f=>{fleet(f);f.unit.categoryId=null;},{},'"Service" has no unit yet.'],
    ['a unit that does something else',f=>{f.service.resourceId=null;},{resourceId:'unit'},'"Fixture" cannot be used for "Service".'],
    ['the only crew is busy',f=>f.calendar.events.push(f.event(0,60)),{},'All crews are busy then: 1 of 1.'],
    ['the chosen crew is busy',f=>f.calendar.events.push(f.event(0,60)),{resourceId:'unit'},'"Fixture" is busy then.'],
    ['one crew is busy and the other is off',f=>{fleet(f,{name:'Night crew',active:false});f.calendar.events.push(f.event(0,60));},{},
      '1 of 2 crews is busy then. "Night crew" is switched off.'],
    ['a crew is free but the service takes one booking at a time',f=>{
      const taken=f.event(0,60);
      fleet(f,{name:'Second'});
      f.calendar.events.push(taken,{...taken,id:randomUUID(),resourceId:null});
    },{},'"Service" is fully booked then: 1 of 1 at the same time.'],
    ['no units, two bookings at a time',f=>{
      Object.assign(f.service,{resourceId:null});
      f.policy.capacity=2;
      f.calendar.events.push(...[0,30].map(from=>({...f.event(from,60),resourceId:null})));
    },{},'"Service" is fully booked then: 2 of 2 at the same time.'],
    ['a private boat is out',f=>{tour(f,'EXCLUSIVE_RESOURCE_SLOT');f.policy.capacity=5;f.calendar.events.push(f.event(0,60));},{quantity:4},
      'All boats are busy then: 1 of 1.'],
    ['three places left',f=>{tour(f);f.calendar.events.push({...f.event(0,60),quantity:7});},{quantity:4},'Only 3 places are left.'],
    ['one place left',f=>{tour(f);f.calendar.events.push({...f.event(0,60),quantity:9});},{quantity:2},'Only 1 place is left.'],
    ['sold out',f=>{tour(f);f.calendar.events.push({...f.event(0,60),quantity:10});},{},'No places are left.'],
  ])('%s',(_,change,query,sentence)=>{
    const f=fixture();
    change(f);
    const asked={...query,...(query.resourceId?{resourceId:f.unit.id}:{})};
    expect(f.why(asked)).toBe(sentence);
    expect(f.options(asked)).toEqual([]);
  });
  it.each<[string,(f:Fixture)=>unknown,Partial<CalendarCheck>,string]>([
    ['too short',f=>{f.service.rental!.minPeriods=2;},{},'The shortest rental is 2 days.'],
    ['too long',()=>{},{periods:11},'The longest rental is 10 days.'],
    ['returned on a closed day',f=>{f.business.windows=f.business.windows.filter(w=>w.weekday!==4);},{periods:3},
      'It would come back on Jun 13 at 10:00 AM. The business is closed on Thursdays.'],
    ['returned outside the hours of a special day',f=>{f.business.special=[{date:'2030-06-12',startMinute:720,endMinute:960}];},{periods:2},
      'It would come back on Jun 12 at 10:00 AM. The business is open 12:00 PM to 4:00 PM on Jun 12.'],
    ['all cars out for a part of it',f=>{
      fleet(f,{name:'Two'});
      f.calendar.events.push(f.event(day,2*day),{...f.event(3*day,4*day),resourceId:f.calendar.inventory.resources[1]!.id});
    },{periods:7},'All vehicles are busy then: 2 of 2.'],
    ['every car for its own reason',f=>{
      fleet(f,{name:'Two',active:false},{name:'Three',maintenance:true},{name:'Four',locationId:null},{name:'Five',active:false});
      f.unit.maintenance=true;
    },{},'"Fixture" is in maintenance. "Two" is switched off. "Three" is in maintenance. 1 more cannot be used either.'],
  ])('a rental: %s',(_,change,query,sentence)=>{
    const f=fixture(true);
    change(f);
    expect(f.why(query)).toBe(sentence);
    expect(f.options(query)).toEqual([]);
  });
  it('explains the two nights of the year on which the clock changes',()=>{
    const {calendar,why,business}=fixture();
    const change=(date:string)=>'The clock changes on '+date+'. Opening hours and bookings cannot begin or end during the change.';
    calendar.timezone='America/New_York';business.windows=windows(0,1440);
    calendar.now='2027-11-01T00:00:00Z';
    expect(why({start:'2027-11-07T05:30:00Z'})).toBe(change('Nov 7'));
    expect(why({start:'2027-11-07T04:30:00Z'})).toBe(change('Nov 7'));
    calendar.now='2027-03-10T00:00:00Z';
    // Opening at 2:30 AM: that time does not exist on this day.
    business.special=[{date:'2027-03-14',startMinute:150,endMinute:240}];
    expect(why({start:'2027-03-14T07:00:00Z'})).toBe(change('Mar 14'));
  });
  it('speaks the clock of the business',()=>{
    const {calendar,why}=fixture();
    calendar.timezone='America/Los_Angeles';
    expect(why()).toBe('The business is closed then. It is open 8:00 AM to 6:00 PM on Mondays.');
    expect(why({start:at(300)})).toBeNull();
  });
  it('knows that a combined trip is only an outline, and refuses what does not exist',()=>{
    const f=fixture();
    f.calendar.inventory.businessType='TOURS_EXPERIENCES';
    f.unit.kind='vessel';
    f.calendar.schedules.pop();
    Object.assign(f.service,{mode:'RESERVATION_GROUP',active:false,price:0,locationId:null,resourceId:null,durationMinutes:0});
    expect(f.why()).toBe('"Service" is only the outline of a combined trip. It cannot be booked.');
    expect(()=>f.options()).toThrow('NOT_AVAILABLE');
    expect(()=>f.why({serviceId:randomUUID()})).toThrow('NOT_AVAILABLE');
    expect(()=>f.why({start:'soon'})).toThrow('INVALID_REQUEST');
  });
});

/** Numbers that look random and are the same in every run, so that a failure can be looked at again. */
function dice(seed:number){
  const next=()=>{
    seed=seed+0x6d2b79f5|0;
    let t=Math.imul(seed^seed>>>15,1|seed);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return ((t^t>>>14)>>>0)/4294967296;
  };
  const upTo=(n:number)=>Math.floor(next()*n);
  return {upTo,chance:(p:number)=>next()<p,pick:<T>(...list:T[])=>list[upTo(list.length)]!};
}
/** Any business the contracts allow, on ordinary days and on the days on which a clock changes. */
function anyCase(seed:number){
  const {upTo,chance,pick}=dice(seed),[timezone,date]=pick(['UTC','2030-06-10'],['America/Aruba','2030-06-10'],['America/New_York','2027-03-14'],
    ['America/New_York','2027-11-07'],['Europe/Amsterdam','2027-03-28'],['Europe/Amsterdam','2027-10-31'],['Australia/Lord_Howe','2027-04-04'],
    ['Australia/Lord_Howe','2027-10-03'],['America/Havana','2027-03-14'],['America/Havana','2027-11-07'],['Pacific/Apia','2030-06-10']) as [string,string];
  const noon=Date.parse(date+'T12:00:00Z'),utc=(minutes:number)=>new Date(noon+minutes*60000).toISOString();
  const mode=pick<InventoryService['mode']>('TIME_SLOT_SERVICE','CONFIGURABLE_PACKAGE','DATE_RANGE_RESOURCE','SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT');
  const businessType=mode==='TIME_SLOT_SERVICE'?'HOUSEKEEPING' as const:mode==='CONFIGURABLE_PACKAGE'?'AUTO_DETAILING' as const:'TOURS_EXPERIENCES' as const;
  const rental=mode==='DATE_RANGE_RESOURCE',shared=mode==='SCHEDULED_CAPACITY',guests=shared||mode==='EXCLUSIVE_RESOURCE_SLOT',tenantId=randomUUID();
  const on=()=>chance(0.96),locations=[{id:randomUUID(),name:'North',active:on()},{id:randomUUID(),name:'South',active:on()}];
  const place=chance(0.5)||rental?locations[0]!.id:null,categoryId=!shared&&chance(0.5)?randomUUID():null,linked=guests||rental||chance(0.6);
  const minutes=rental?pick(60,480,day):pick(30,60,90,240,day);
  const resources:InventoryResource[]=!linked?[]:Array.from({length:categoryId?1+upTo(4):1},(_,i)=>({id:randomUUID(),name:'Unit '+(i+1),
    kind:businessType==='HOUSEKEEPING'?'crew':businessType==='AUTO_DETAILING'?'bay':pick('vessel','equipment','other'),
    active:on(),maintenance:!on(),locationId:chance(0.95)?place:null,categoryId,
    mode:shared||!guests&&!rental&&chance(0.2)?'pooled':'exclusive',capacity:1,turnaroundMinutes:pick(0,0,30,60),vehicle:null}));
  for(const unit of resources)if(unit.mode==='pooled')unit.capacity=10;
  const service:InventoryService={id:randomUUID(),name:'Offering',description:'',mode,active:on(),price:1000,taxRateBp:0,durationMinutes:minutes,locationId:place,
    resourceId:linked&&!categoryId?resources[0]!.id:null,categoryId:linked?categoryId:null,
    capacity:guests?pick(4,10):1,turnaroundMinutes:rental||mode==='EXCLUSIVE_RESOURCE_SLOT'?pick(0,45):0,
    addons:[],questions:[],rental:rental?{periodMinutes:minutes,minPeriods:pick(1,1,2),maxPeriods:pick(2,5),depositAmount:0}:null,
    detailing:mode==='CONFIGURABLE_PACKAGE'?{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}:null};
  const [allDay,...parts]=[{startMinute:0,endMinute:1440},{startMinute:480,endMinute:1080},{startMinute:90,endMinute:1200},{startMinute:135,endMinute:240}];
  const span=()=>pick(allDay!,allDay!,allDay!,allDay!,...parts);
  const hours=(open:number)=>Array.from({length:7},(_,weekday)=>({weekday,...span()})).filter(()=>chance(open));
  const special=()=>chance(0.25)?[{date,...span()}]:[],within=(from:number,to:number)=>from+upTo(to-from);
  const calendar={tenantId,timezone,date,now:utc(-pick(5,1500,1500,1500,6000)),days:7,defaults:null,revision:1,lastMutationId:randomUUID(),
    schedules:[...(chance(0.97)?[{scope:'business',targetId:null,windows:hours(0.95),special:special(),policy:null}]:[]),
      ...(chance(0.97)?[{scope:'service',targetId:service.id,windows:chance(0.7)?[]:hours(0.95),special:special(),policy:{leadTimeMinutes:pick(0,0,0,60,600),
        horizonDays:pick(1,30,30,30,30),slotIntervalMinutes:pick(15,15,15,15,30,45),capacity:pick(1,2,10),
        prepMinutes:pick(0,0,15),cleanupMinutes:pick(0,0,30),travelMinutes:pick(0,0,20)}}]:[]),
      ...resources.filter(()=>chance(0.2)).map(unit=>({scope:'resource',targetId:unit.id,windows:chance(0.4)?[]:hours(0.95),special:special(),policy:null}))],
    blocks:Array.from({length:pick(0,0,0,1,2)},()=>{
      const start=within(-2000,2000),scope=pick('business','service',...resources.map(()=>'resource'));
      return {id:randomUUID(),scope,targetId:scope==='business'?null:scope==='service'?service.id:resources[upTo(resources.length)]!.id,
        kind:scope==='resource'?pick('maintenance','unavailable'):'closure',label:'Reason',start:utc(start),end:utc(start+within(30,1500))};
    }),
    events:Array.from({length:upTo(4)},()=>{
      const start=within(-2000,3000),kind=pick('confirmed','held','pending','completed','cancelled','assignment');
      return {
        id:randomUUID(),kind,label:'Busy',start:utc(start),end:utc(start+within(30,2000)),serviceId:service.id,bookingId:randomUUID(),quantity:shared?pick(1,4,9):1,
        resourceId:resources.length&&chance(0.7)?resources[upTo(resources.length)]!.id:null};
    }),
    inventory:{tenantId,businessType,currency:'USD',revision:1,lastMutationId:randomUUID(),lastObjectId:service.id,locations,services:[service],resources,
      categories:categoryId?[{id:categoryId,name:'Kind',description:'',active:on()}]:[]}} as OwnerCalendar;
  const query:CalendarCheck={serviceId:service.id,start:utc(within(-48,150)*15+(chance(0.02)?1:0)),periods:rental?pick(1,2,2,2,2,6):chance(0.98)?1:2,
    quantity:guests?pick(1,1,2,2,4,11):chance(0.98)?1:2,resourceId:resources.length&&chance(0.15)?resources[0]!.id:null};
  return {calendar,query,service,date};
}

describe('for any business',()=>{
  it('there is a reason exactly when there is no room, in plain words',()=>{
    let free=0;
    const reasons=new Map<string,number>();
    for(let seed=1;seed<=800;seed++){
      const {calendar,query}=anyCase(seed),{options}=checkCalendarAllocation(calendar,query),why=calendarObstacle(calendar,query);
      if((why===null)!==(options.length>0))expect({seed,why,options}).toBe('a reason or room, never both and never neither');
      if(why===null){free++;continue;}
      if(!/^["A-Z0-9].*\.$/.test(why)||/undefined|null|NaN|Invalid|""|\d{4}-\d\d|[0-9a-f]{8}-/.test(why))expect({seed,why}).toBe('a sentence');
      const kind=why.replace(/"[^"]*"/g,'X').replace(/\d+(:\d+ [AP]M)?/g,'0').split(/[.:]/)[0]!.split(' ').slice(0,5).join(' ');
      reasons.set(kind,(reasons.get(kind)??0)+1);
    }
    // Both answers are common, and nearly every rule had its turn.
    expect(free).toBeGreaterThan(80);
    expect(reasons.size).toBeGreaterThan(25);
  },30_000);
  it('every start time a customer is offered has no reason against it, and every other one of that day has',()=>{
    let offered=0;
    for(let seed=1;seed<=20;seed++){
      const {calendar,query,service,date}=anyCase(seed),starts=calendarDepartures(calendar,service,date,query.quantity,query.periods).map(proof=>proof.start);
      offered+=starts.length;
      const day=new Intl.DateTimeFormat('sv-SE',{timeZone:calendar.timezone}),midnight=Date.parse(date+'T00:00:00Z');
      const others=Array.from({length:75},(_,step)=>new Date(midnight+(step*45-14*60)*60000)).filter(time=>day.format(time)===date).map(time=>time.toISOString());
      for(const start of new Set([...starts,...others])){
        const why=calendarObstacle(calendar,{...query,start,resourceId:null});
        if((why===null)!==starts.includes(start))expect({seed,start,why}).toBe(starts.includes(start)?'offered':'not offered');
      }
    }
    expect(offered).toBeGreaterThan(100);
  },30_000);
});

describe('the time a booking really takes',()=>{
  it('counts preparation, travel, cleaning and turnaround of a booking that the calendar shows without them',()=>{
    const f=fixture();
    f.service.resourceId=null;
    Object.assign(f.policy,{prepMinutes:15,travelMinutes:15,cleanupMinutes:30});
    const seen={...f.event(0,60),resourceId:null},blocked={...f.event(0,60,'closure'),bookingId:null,resourceId:null};
    f.calendar.events=[seen,blocked,{...seen,id:randomUUID(),bookingId:randomUUID(),serviceId:null},{...seen,id:randomUUID(),kind:'job'}];
    const [booking,...others]=withOccupancy(f.calendar).events;
    expect(booking).toEqual({...seen,start:at(-30),end:at(105)});
    expect(others).toEqual(f.calendar.events.slice(1));
    expect(f.calendar.events[0]).toBe(seen);
    f.calendar.events=[seen];
    // 11:30 AM looks free until the crew's way home and the way to the next customer are counted.
    expect(f.why({start:at(90)})).toBeNull();
    f.calendar.events=withOccupancy(f.calendar).events;
    expect(f.why({start:at(90)})).toBe('"Service" is fully booked then: 1 of 1 at the same time.');
    expect(f.why({start:at(135)})).toBeNull();
  });
  it('uses the turnaround of the unit that has the booking, or the longest one while none is chosen',()=>{
    const f=fixture();
    fleet(f,{name:'Slow',turnaroundMinutes:90});
    f.unit.turnaroundMinutes=20;
    const booking={...f.event(0,60),resourceId:null},taken={...booking,id:randomUUID(),kind:'assignment' as const,resourceId:f.unit.id,end:at(80)};
    f.calendar.events=[booking];
    expect(withOccupancy(f.calendar).events[0]!.end).toBe(at(150));
    f.calendar.events=[booking,taken];
    expect(withOccupancy(f.calendar).events).toEqual([{...booking,end:at(80)},taken]);
  });
});

describe('many units and bookings',()=>{
  /** A fleet with ten bookings for each car, from two days later on. Counts how often anything about a booking is looked up. */
  function busy(cars:number){
    const f=fixture(true);
    let looks=0;
    fleet(f,...Array.from({length:cars-1},(_,car)=>({name:'Car '+car,turnaroundMinutes:30})));
    f.calendar.events=f.calendar.inventory.resources.flatMap(({id})=>Array.from({length:10}).flatMap((_,n)=>{
      const booking={...f.event((n+2)*day,(n+3)*day),resourceId:null};
      return [booking,{...booking,id:randomUUID(),kind:'assignment' as const,resourceId:id}];
    })).map(event=>new Proxy(event,{get(target,key){looks++;return Reflect.get(target,key);}}));
    return {...f,each(work:()=>unknown){looks=0;work();return looks/f.calendar.events.length;}};
  }
  it.each<[string,(f:Fixture)=>unknown]>([['a free time',f=>expect(f.why()).toBeNull()],['the time around them',f=>expect(withOccupancy(f.calendar).events[2]!.end).toBe(at(4*day))]])(
    'take no more work each when there are more of them: %s',(_,work)=>{
      const [few,many]=[busy(10),busy(40)].map(f=>f.each(()=>work(f)));
      expect(many).toBeLessThan(few!*1.2);
    });
  it('are checked as a whole once for all questions about one calendar, and again for another one',()=>{
    const f=busy(4),ask=(calendar:OwnerCalendar,minutes:number)=>checkCalendarAllocation(calendar,{serviceId:f.service.id,periods:1,resourceId:null,quantity:1,start:at(minutes)}).options.length;
    expect(ask(f.calendar,0)).toBe(4);
    expect(f.each(()=>expect([15,30,45].map(minutes=>ask(f.calendar,minutes))).toEqual([4,4,4]))).toBe(0);
    const {events}=f.calendar,taken={...events[1]!,start:at(0),end:at(60)};
    expect([ask({...f.calendar,events:[...events,taken]},0),ask(f.calendar,0)]).toEqual([3,4]);
  });
});
