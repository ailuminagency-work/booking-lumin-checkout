import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {OwnerCalendar,type CalendarCheck,type CalendarEvent,type InventoryService,type InventoryResource} from '@lumin/contracts';
import {checkCalendarAllocation} from './calendar-allocation';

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
  const options=(change:Partial<CalendarCheck>={})=>checkCalendarAllocation(calendar,{...query,...change}).options;
  const event=(from:number,to:number,kind:CalendarEvent['kind']='confirmed'):CalendarEvent=>({
    id:randomUUID(),label:'Busy',quantity:1,bookingId:randomUUID(),serviceId:service.id,resourceId:resource.id,
    start:at(from),end:at(to),kind,
  });
  return {calendar,options,event,business:calendar.schedules[0]!,schedule:calendar.schedules[1]!,
    policy:calendar.schedules[1]!.policy!,unit:calendar.inventory.resources[0]!,service:calendar.inventory.services[0]!};
}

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
