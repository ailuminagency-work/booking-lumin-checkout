import {beforeEach,describe,expect,it} from 'vitest';
import type {BusinessType,InventoryResource,OperatingSettings,OperationBooking} from '@lumin/contracts';
import type {AreaModule} from '../kinds';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {BUSINESS_TYPES,sampleBusiness} from '../testing/samples';
import {addDays,timeLabel,toInstant,toLocal,toMinute} from '../time';
import {bookings} from './bookings';
import {connectWebsite,firstForm,FIRST_PROFILE,publishForm,restoreForm,saveForm,serviceIn,styleWebsite} from './forms-core';
import {schedule} from './schedule';

// It is Thursday, December 24, 2026, 9:00 AM in New York.
const TODAY='2026-12-24',FRIDAY='2026-12-25',SATURDAY='2026-12-26',MONDAY='2026-12-28',TUESDAY='2026-12-29';
const WEEKDAYS={monday:'09:00-17:00',tuesday:'09:00-17:00',wednesday:'09:00-17:00',thursday:'09:00-17:00',friday:'09:00-17:00'};
const EVERY_DAY={...WEEKDAYS,saturday:'09:00-17:00',sunday:'09:00-17:00'};
const forms:AreaModule={kinds:[saveForm,publishForm,restoreForm,styleWebsite,connectWebsite],tools:[]};
let business:PracticeBusiness,talk:PracticeConversation;
function open(type:BusinessType='HOUSEKEEPING',over:Partial<OperatingSettings>={},now?:string){
  business=new PracticeBusiness(type,now,over);
  talk=new PracticeConversation(business,[schedule,bookings,forms]);
}
beforeEach(()=>open());

const CAR={make:'Kia',model:'Rio',year:2024,plate:'A-1',odometer:100,maintenanceNote:''};
/** Two units of one category, by the day. */
function rental(name:string,unit:Partial<InventoryResource>,rent:object={}):string{
  const locationId=business.addLocation(),categoryId=business.addCategory(name);
  for(const n of [1,2])business.addUnit({name:name+' '+n,locationId,categoryId,...unit});
  return business.addService({name,mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,locationId,categoryId,
    rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:0,...rent}});
}
const crews=(capacity=2)=>business.addUnit({name:'Crews',mode:'pooled',capacity});
/** One service of every kind of business, with the units it needs. */
const OFFER:Record<BusinessType,()=>string>={
  HOUSEKEEPING:()=>business.addService({resourceId:crews()}),
  JUNK_REMOVAL:()=>business.addService({name:'Truckload',resourceId:business.addUnit({name:'Truck'})}),
  AUTO_DETAILING:()=>business.addService({name:'Full detail',mode:'CONFIGURABLE_PACKAGE',resourceId:business.addUnit({name:'Bay',kind:'bay'}),
    detailing:{serviceMode:'Shop',serviceArea:'',mobileSurcharge:0,vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}]}}),
  VEHICLE_RENTAL:()=>rental('Compact car',{kind:'vehicle',vehicle:CAR}),
  EQUIPMENT_RENTAL:()=>rental('Excavator',{kind:'equipment'}),
  EVENT_RENTAL:()=>rental('Tent',{kind:'equipment'}),
  TOURS_EXPERIENCES:()=>business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:180,
    resourceId:business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12})}),
};
/** That business, open from Monday to Friday, with everything bookable every hour. */
function running(type:BusinessType):string{
  open(type);
  const service=OFFER[type]();
  business.openWeekdays(service);
  return service;
}

const at=(local:string)=>toInstant(local,business.state.settings.timezone)!;
const hours=(input:object)=>talk.use('propose_hours',input),close=(input:object)=>talk.use('propose_closure',input);
const last=()=>talk.proposals.at(-1)!,card=()=>last().card;
/** One step of the last card, as `Monday: closed -> 9:00 AM - 5:00 PM`. */
const rows=(step=0)=>card().steps[step]!.changes.map(({field,before,after})=>field+': '+(before??'-')+' -> '+(after??'-'));
const refusal=(words:string|RegExp)=>({failed:true,error:typeof words==='string'?expect.stringContaining(words):expect.stringMatching(words)});
/** Approves like the owner, and checks first that the card shows everything the commands hold. */
async function approve(number=talk.proposals.length){
  const {steps}=talk.proposal(number);
  for(const [index,step] of steps.entries())
    if(step.kind.startsWith('calendar.'))expect(await hiddenValues(step,plannedView(realView(business.port()),steps.slice(0,index),talk.kinds),talk.kinds)).toEqual([]);
  return talk.approve(number);
}
/** Prepares it and approves it. */
async function done(result:Promise<{failed:boolean;error?:string}>){
  expect(await result).toMatchObject({failed:false});
  expect(await approve()).toMatchObject({outcome:'applied'});
}
const saved=(scope:string,id:string|null=null)=>business.state.calendar.schedules.find(item=>item.scope===scope&&item.targetId===id);
/** What the server really offers on one day, e.g. `09:00 10:00`. */
async function offered(service:string,date:string,periods=1){
  const {departures,read}=business.port().calendar!,calendar=await read(date,7);
  return departures(calendar,{serviceId:service,date,quantity:1,periods}).map(proof=>toLocal(proof.start,calendar.timezone).slice(11)).join(' ');
}
function book(service:string,start:string,over:Partial<OperationBooking>&{days?:number}={}){
  const {days,...rest}=over;
  return business.addBooking(service,at(start),{...(days?{end:new Date(Date.parse(at(start))+days*86400000).toISOString(),periods:days}:{}),...rest});
}

describe('opening hours',()=>{
  it('open a new business with everything bookable, in one card',async()=>{
    open('HOUSEKEEPING',{defaults:null});
    const clean=OFFER.HOUSEKEEPING(),deep=business.addService({name:'Deep clean',durationMinutes:240});
    business.addService({name:'Old',active:false});
    const drafted=await hours({for:'business',days:WEEKDAYS,service_ids:['all']});
    expect(drafted).toMatchObject({failed:false,next:'The booking form comes next: propose_booking_form.'});
    expect(card()).toMatchObject({risk:'medium',warnings:[],title:'Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed, '+
      'and booking rules of "Standard clean" and "Deep clean"'});
    expect(rows()).toEqual([...['Monday','Tuesday','Wednesday','Thursday','Friday'].map(day=>day+': - -> 9:00 AM - 5:00 PM'),'Saturday: - -> closed','Sunday: - -> closed']);
    expect(rows(1)).toEqual(['Opening hours: - -> the same as the business','Notice before a booking: - -> 2 hours','Can be booked ahead: - -> 60 days',
      'Start times: - -> every 30 minutes','Bookings at the same time: - -> 2','Preparation before: - -> none','Cleanup after: - -> none','Travel before and after: - -> none',
      'Start times on Fri, Dec 25, 2026: - -> 9:00 AM to 3:00 PM, every 30 minutes']);
    expect(card().steps).toHaveLength(3);
    expect(card().consequences).toContain('"Standard clean" and "Deep clean" can be booked as soon as the booking form is published.');
    expect(await approve()).toMatchObject({outcome:'applied',message:expect.stringContaining('Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed.')});
    expect(await offered(deep,FRIDAY)).toBe('09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00');
    expect(await offered(clean,SATURDAY)).toBe('');
  });
  it('add Saturday and leave Monday to Friday as they are',async()=>{
    const service=running('HOUSEKEEPING'),before=saved('business')!.windows;
    await done(hours({for:'business',days:{saturday:'10:00-14:00'}}));
    expect(card().title).toBe('Opening hours: Saturday 10:00 AM - 2:00 PM');
    expect(rows()).toEqual(['Saturday: closed -> 10:00 AM - 2:00 PM',
      'Start times on Sat, Dec 26, 2026: "Standard clean" none -> "Standard clean" 10:00 AM, 11:00 AM, 12:00 PM']);
    expect(saved('business')!.windows).toEqual([...before,{weekday:6,startMinute:600,endMinute:840}]);
    // A service without a week of its own opens with the business.
    expect(await offered(service,SATURDAY)).toBe('10:00 11:00 12:00');
    expect(last().receipt!.lines).toEqual(['Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday 10:00 AM - 2:00 PM, Sunday closed.']);
  });
  it('of one service begin with those of the business, and can follow the business again',async()=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'services',service_ids:[service],days:{friday:'09:00-12:00'}}));
    expect(rows().slice(3,6)).toEqual(['Thursday: business hours (9:00 AM - 5:00 PM) -> 9:00 AM - 5:00 PM','Friday: business hours (9:00 AM - 5:00 PM) -> 9:00 AM - 12:00 PM',
      'Saturday: business hours (closed) -> closed']);
    expect(card().consequences).toContain('"Standard clean" then has its own hours, which no longer change with those of the business.');
    expect([await offered(service,FRIDAY),await offered(service,MONDAY)]).toEqual(['09:00 10:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
    // Now it stays closed when the business opens on one more day, and the owner is told.
    await done(hours({for:'business',days:{saturday:'10:00-14:00'},special_dates:{'2026-12-27':'10:00-12:00'}}));
    expect(card().consequences).toContain('"Standard clean" has its own hours and stays closed on Saturday and Sun, Dec 27, 2026.');
    await done(hours({for:'services',service_ids:[service],days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'business hours']))}));
    expect(card().title).toBe('"Standard clean" follows the business hours again');
    expect(rows()).toContain('Friday: 9:00 AM - 12:00 PM -> business hours (9:00 AM - 5:00 PM)');
    expect(saved('service',service)!.windows).toEqual([]);
    expect(await offered(service,SATURDAY)).toBe('10:00 11:00 12:00');
  });
  it('of a unit limit only what needs this unit',async()=>{
    open();
    const resourceId=business.addUnit({name:'Crew A'}),service=business.addService({resourceId}),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    await done(hours({for:'units',unit_ids:[resourceId],days:{monday:'13:00-17:00'}}));
    expect(card().title).toBe('Hours of "Crew A": Monday 1:00 PM - 5:00 PM, Tuesday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed');
    expect(rows()[0]).toBe('Monday: business hours (9:00 AM - 5:00 PM) -> 1:00 PM - 5:00 PM');
    expect(rows().at(-1)).toBe('Start times on Mon, Dec 28, 2026: "Standard clean" 9:00 AM to 3:00 PM, every hour -> "Standard clean" 1:00 PM, 2:00 PM, 3:00 PM');
    expect([await offered(service,MONDAY),await offered(other,MONDAY)]).toEqual(['13:00 14:00 15:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
  });
  it.each<[BusinessType,string,string|null,string]>([
    ['HOUSEKEEPING','Start times: - -> every 30 minutes','Bookings at the same time: - -> 2','09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00 13:30 14:00 14:30 15:00'],
    ['JUNK_REMOVAL','Start times: - -> every 30 minutes','Bookings at the same time: - -> 1','09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00 13:30 14:00 14:30 15:00'],
    ['AUTO_DETAILING','Start times: - -> every 30 minutes','Bookings at the same time: - -> 1','09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00 13:30 14:00 14:30 15:00'],
    ['TOURS_EXPERIENCES','Start times: - -> every hour','Places at the same time: - -> 12','09:00 10:00 11:00 12:00 13:00 14:00'],
    ['VEHICLE_RENTAL','Pickup times: - -> every hour',null,'09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00'],
    ['EQUIPMENT_RENTAL','Pickup times: - -> every hour',null,'09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00'],
    ['EVENT_RENTAL','Pickup times: - -> every hour',null,'09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00'],
  ])('start %s with sensible booking rules',async(type,every,atOnce,starts)=>{
    open(type);
    const service=OFFER[type]();
    await done(hours({for:'business',days:WEEKDAYS,service_ids:['all']}));
    expect(rows(1)).toEqual(expect.arrayContaining(['Notice before a booking: - -> 2 hours','Can be booked ahead: - -> 60 days',every]));
    expect(rows(1).filter(row=>/at the same time/.test(row))).toEqual(atOnce?[atOnce]:[]);
    expect(card().consequences.some(line=>line.startsWith('For rentals these are the hours for pickup and return.'))).toBe(!atOnce);
    expect(await offered(service,MONDAY)).toBe(starts);
  });
  it('start with the values the owner has saved, and with what the owner says now',async()=>{
    open('HOUSEKEEPING',{defaults:{leadTimeMinutes:1440,horizonDays:30,slotIntervalMinutes:15}});
    const service=business.addService();
    await done(hours({for:'business',days:WEEKDAYS,service_ids:[service],book_ahead_days:90,prep_minutes:15}));
    expect(saved('service',service)!.policy).toEqual({leadTimeMinutes:1440,horizonDays:90,slotIntervalMinutes:15,capacity:1,prepMinutes:15,cleanupMinutes:0,travelMinutes:0});
    // A rule that is changed later leaves the others alone.
    await done(hours({for:'services',service_ids:['all'],notice:'none',cleanup_minutes:10}));
    expect(rows()).toEqual(['Notice before a booking: 1 day -> none','Cleanup after: none -> 10 minutes',
      'Start times on Fri, Dec 25, 2026: 9:15 AM to 3:00 PM, every 15 minutes -> 9:15 AM to 2:45 PM, every 15 minutes']);
    expect(saved('service',service)!.policy).toMatchObject({leadTimeMinutes:0,horizonDays:90,prepMinutes:15,cleanupMinutes:10});
  });
  it.each([['90 minutes',90],['2 hours',120],['1 day and 12 hours',2160],['3 days',4320],['1 week',10080],['none',0],['0',0]])('understand the notice "%s"',async(notice,minutes)=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'services',service_ids:[service],notice}));
    expect(saved('service',service)!.policy!.leadTimeMinutes).toBe(minutes);
  });
  it('let a rental run over a closed day, but not begin or end on one',async()=>{
    const service=running('VEHICLE_RENTAL');
    await done(hours({for:'business',days:{wednesday:'closed'}}));
    expect(card().consequences[1]).toBe('For rentals these are the hours for pickup and return. On a closed day nothing is picked up or returned, but a rental can run over it.');
    expect(rows()[1]).toMatch(/^Pickup times on Tue, Dec 29, 2026: "Compact car" 9:00 AM to 4:00 PM, every hour -> "Compact car" none$/);
    expect([await offered(service,TUESDAY,1),await offered(service,TUESDAY,2)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
  });
});

describe('single dates',()=>{
  it('get other hours without touching the week, and lose them again',async()=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-13:00','2027-01-02':'10:00-12:00'}}));
    expect(card().title).toBe('Special hours on Thu, Dec 31, 2026 and Sat, Jan 2, 2027');
    expect(rows()).toEqual(['Special hours on Thu, Dec 31, 2026: - -> 9:00 AM - 1:00 PM','Special hours on Sat, Jan 2, 2027: - -> 10:00 AM - 12:00 PM',
      'Start times on Thu, Dec 31, 2026: "Standard clean" 9:00 AM to 3:00 PM, every hour -> "Standard clean" 9:00 AM, 10:00 AM, 11:00 AM']);
    expect([await offered(service,'2026-12-31'),await offered(service,'2027-01-02')]).toEqual(['09:00 10:00 11:00','10:00']);
    expect(saved('business')!.windows).toHaveLength(5);
    await done(hours({for:'business',special_dates:{'2026-12-31':'remove'}}));
    expect(card().title).toBe('Usual hours again on Thu, Dec 31, 2026');
    expect(saved('business')!.special.map(item=>item.date)).toEqual(['2027-01-02']);
    expect(await hours({for:'business',special_dates:{'2026-12-31':'remove'}})).toMatchObject(refusal('There are some on 2027-01-02.'));
  });
  it('of a service only count for that service',async()=>{
    const service=running('HOUSEKEEPING'),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    await done(hours({for:'services',service_ids:[service],special_dates:{'2026-12-31':'13:00-17:00'}}));
    expect(card().title).toBe('Special hours of "Standard clean" on Thu, Dec 31, 2026');
    expect([await offered(service,'2026-12-31'),await offered(service,MONDAY),await offered(other,'2026-12-31')])
      .toEqual(['13:00 14:00 15:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
  });
});

describe('departures',()=>{
  function tour(over:object={},boat:Partial<InventoryResource>={}){
    open('TOURS_EXPERIENCES');
    const service=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:180,
      resourceId:business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12,...boat}),...over});
    business.openWeekdays(service);
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:480,endMinute:1200}));
    return service;
  }
  it.each<[string,string[],object,number]>([
    ['two a day',['10:00','14:00'],{},0],['in any order',['14:00','10:00'],{},0],['a single one',['16:00'],{},0],['three',['08:00','12:30','17:00'],{},0],
    ['with time to prepare',['10:00','14:00'],{prep_minutes:30},0],['with cleaning and a boat that needs a break',['09:00','13:00'],{cleanup_minutes:15},30],
    ['with more preparation than there is between two trips',['11:00','12:00','13:00'],{prep_minutes:90},0],
  ])('are exactly those the owner names: %s',async(_,departures,rules,turnaroundMinutes)=>{
    const service=tour({},{turnaroundMinutes});
    await done(hours({for:'services',service_ids:[service],departures,...rules}));
    const exact=[...departures].sort();
    for(const date of [FRIDAY,SATURDAY,MONDAY])expect(await offered(service,date)).toBe(exact.join(' '));
    expect(rows().at(-1)).toMatch(/^Start times on Fri, Dec 25, 2026: 8:00 AM to \d:00 PM, every hour -> /);
    expect(rows().at(-1)!.endsWith(' -> '+exact.map(time=>timeLabel(toMinute(time))).join(', '))).toBe(true);
  });
  it('of a new tour run only on the days that are named',async()=>{
    const service=tour();
    business.state.calendar.schedules.splice(1);
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00'],departure_days:['saturday','sunday']}));
    expect(card()).toMatchObject({title:'Departures of "Sunset tour": 10:00 AM and 2:00 PM'});
    expect(rows()).toEqual(expect.arrayContaining(['Friday: - -> closed','Saturday: - -> 10:00 AM - 5:00 PM','Start times: - -> every 4 hours','Places at the same time: - -> 12']));
    expect([await offered(service,FRIDAY),await offered(service,SATURDAY)]).toEqual(['','10:00 14:00']);
  });
  it('cannot be uneven. The refusal says what comes closest',async()=>{
    expect(await hours({for:'services',service_ids:[tour()],departures:['10:00','13:00','17:00']})).toMatchObject(refusal(
      '10:00 AM, 1:00 PM and 5:00 PM cannot be offered without other times in between. The closest is 10:00 AM, 1:30 PM and 5:00 PM.'));
  });
  it('never change the other days in silence, because all days share one distance',async()=>{
    const service=tour();
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00']}));
    expect(await hours({for:'services',service_ids:[service],departures:['10:00','12:00'],departure_days:['saturday','sunday']})).toMatchObject(refusal(
      /Thursday would then start at 10:00 AM, 12:00 PM, 2:00 PM instead of 10:00 AM, 2:00 PM\. Close that day, give it departures as well/));
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00'],departure_days:['saturday','sunday'],days:{monday:'closed'}}));
    expect([await offered(service,FRIDAY),await offered(service,SATURDAY),await offered(service,MONDAY)]).toEqual(['10:00 14:00','10:00 14:00','']);
  });
  it('that no longer fit after another change are named, with the way to keep them',async()=>{
    const service=tour();
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00']}));
    const drafted=await hours({for:'services',service_ids:[service],cleanup_minutes:30,ref:'clean'});
    expect(rows()).toEqual(['Cleanup after: none -> 30 minutes','Start times on Fri, Dec 25, 2026: 10:00 AM, 2:00 PM -> 10:00 AM']);
    expect(drafted.next).toContain('replace this proposal by one that also has departures ["10:00","14:00"]');
    await done(hours({for:'services',service_ids:[service],cleanup_minutes:30,departures:['10:00','14:00'],ref:'clean'}));
    expect(await offered(service,FRIDAY)).toBe('10:00 14:00');
  });
  it.each<[string,object,string]>([
    ['after closing time',{departures:['10:00','18:00']},'These departures need 10:00 AM - 9:00 PM. On Monday the business is only open 8:00 AM - 8:00 PM.'],
    ['past midnight',{departures:['22:00']},'Trips that run past midnight cannot be offered this way.'],
    ['in the wrong format',{departures:['10am']},'Write departures like 09:30, not "10am".'],
    ['together with hours',{departures:['10:00'],days:{monday:'09:00-17:00'}},'Give Monday either hours in days or departures, not both.'],
    ['together with a distance',{departures:['10:00'],start_every_minutes:60},'Leave out start_every_minutes.'],
    ['too close to each other',{departures:['10:00','10:02']},'at least 5 minutes apart'],
  ])('are refused %s',async(_,input,reason)=>{
    expect(await hours({for:'services',service_ids:[tour()],...input})).toMatchObject(refusal(reason));
  });
  it('need a boat that is there as long',async()=>{
    const service=tour(),boat=business.state.inventory.resources[0]!.id;
    await done(hours({for:'units',unit_ids:[boat],days:{saturday:'12:00-20:00'}}));
    expect(await hours({for:'services',service_ids:[service],departures:['10:00','14:00']})).toMatchObject(refusal('On Saturday no unit of "Sunset tour" is available that long.'));
  });
});

describe('how many at once',()=>{
  it('follows the crews, and never promises more than they can do',async()=>{
    open();
    const resourceId=crews(3),service=business.addService({resourceId});
    await done(hours({for:'business',days:WEEKDAYS,service_ids:['all'],at_the_same_time:2,start_every_minutes:120}));
    book(service,MONDAY+'T09:00');
    expect(await offered(service,MONDAY)).toBe('09:00 11:00 13:00 15:00');
    book(service,MONDAY+'T09:00');
    expect(await offered(service,MONDAY)).toBe('11:00 13:00 15:00');
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:4})).toMatchObject(refusal(
      '"Standard clean" can take at most 3 at the same time because of the units it uses, so more would do nothing. Add units first with propose_new_units.'));
    await done(hours({for:'services',service_ids:[service],at_the_same_time:3}));
    expect(rows()).toEqual(['Bookings at the same time: 2 -> 3']);
    expect(await offered(service,MONDAY)).toBe('09:00 11:00 13:00 15:00');
  });
  it('is the number of places for a tour sold by the seat, and one for a boat that is rented as a whole',async()=>{
    const service=running('TOURS_EXPERIENCES'),charter=business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6,resourceId:business.addUnit({name:'Swift',kind:'vessel'})});
    await done(hours({for:'services',service_ids:[service],at_the_same_time:8}));
    expect(rows()).toEqual(['Places at the same time: 1 -> 8']);
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:20})).toMatchObject(refusal('at most 12 at the same time because of its guest limit'));
    await done(hours({for:'services',service_ids:[charter]}));
    expect(rows()).toContain('Bookings at the same time: - -> 1');
    expect(await hours({for:'services',service_ids:[charter],at_the_same_time:2})).toMatchObject(refusal('because of the units it uses'));
  });
  it('is no rule for rentals, where the units decide',async()=>{
    expect(await hours({for:'services',service_ids:[running('EVENT_RENTAL')],at_the_same_time:2})).toMatchObject(refusal('depends on its units, so leave out at_the_same_time'));
  });
});

describe('bookings that are in the way',()=>{
  it('of shorter hours are named, and a cancellation that already waits counts',async()=>{
    const service=running('HOUSEKEEPING'),booking=book(service,MONDAY+'T15:00'),later={for:'business',days:{monday:'09:00-16:00'}};
    expect(await hours(later)).toMatchObject(refusal('These bookings would be outside the new hours: '+booking.reference+' (Mon, Dec 28, 2026, 3:00 PM). It has to be moved or cancelled first. '+
      'Do that with propose_booking_action. A move or cancellation that already waits for approval counts.'));
    // Other days can still change.
    expect(await hours({for:'business',days:{tuesday:'09:00-16:00'}})).toMatchObject({failed:false});
    await talk.use('propose_booking_action',{booking:booking.reference,action:'cancel'});
    expect(await hours(later)).toMatchObject({failed:false});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(saved('business')!.windows[0]).toEqual({weekday:1,startMinute:540,endMinute:960});
  });
  it('count with the time around them',async()=>{
    const service=running('HOUSEKEEPING');
    business.state.calendar.schedules[1]!.policy!.cleanupMinutes=30;
    book(service,MONDAY+'T13:00');
    expect(await hours({for:'business',days:{monday:'09:00-15:00'}})).toMatchObject(refusal('outside the new hours'));
    expect(await hours({for:'business',days:{monday:'09:00-15:30'}})).toMatchObject({failed:false});
  });
  it.each([['prep_minutes',15],['cleanup_minutes',15],['travel_minutes',15]])('keep %s as it is until they are over',async(rule,minutes)=>{
    const service=running('HOUSEKEEPING'),booking=book(service,MONDAY+'T10:00');
    expect(await hours({for:'services',service_ids:[service],[rule]:minutes})).toMatchObject(refusal('The times for preparation, cleanup and travel of "Standard clean" cannot change '+
      'while it has bookings: '+booking.reference+' (Mon, Dec 28, 2026, 10:00 AM). The last one is over on Mon, Dec 28, 2026, 12:00 PM.'));
    expect(await hours({for:'services',service_ids:[service],notice:'5 hours'})).toMatchObject({failed:false});
  });
  it('keep the number at the same time from going down, not from going up',async()=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'services',service_ids:[service],at_the_same_time:2}));
    book(service,MONDAY+'T10:00');
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:1})).toMatchObject(refusal('cannot take fewer bookings or guests at the same time while it has bookings'));
  });
  it('for a rental are only pickup and return',async()=>{
    const service=running('VEHICLE_RENTAL'),booking=book(service,MONDAY+'T10:00',{days:3,resourceId:business.state.inventory.resources[0]!.id});
    expect(await hours({for:'business',days:{wednesday:'closed'}})).toMatchObject({failed:false});
    expect(await hours({for:'business',days:{thursday:'closed'}})).toMatchObject(refusal(booking.reference));
  });
  it('do not make a card outdated that has nothing to do with them',async()=>{
    const service=running('HOUSEKEEPING');
    await hours({for:'business',days:{saturday:'10:00-14:00',monday:'08:00-17:00'}});
    book(service,MONDAY+'T10:00');
    business.now='2026-12-24T20:00:00.000Z';
    expect(await approve()).toMatchObject({outcome:'applied'});
    // One that arrives in the meantime and does not fit is found when the owner approves.
    await hours({for:'business',days:{saturday:'closed'}});
    const booking=book(service,SATURDAY+'T10:00');
    expect(await talk.approve(2)).toEqual({outcome:'failed',message:expect.stringContaining(booking.reference)});
    expect(saved('business')!.windows).toHaveLength(6);
  });
});

describe('a proposal for hours',()=>{
  it('is outdated when somebody has changed the same day in the meantime, and only then',async()=>{
    running('HOUSEKEEPING');
    await hours({for:'business',days:{monday:'10:00-17:00'}});
    const change=async(weekday:number,endMinute:number)=>{
      const port=business.port().calendar!,calendar=await port.read(null,1),shop=calendar.schedules.find(item=>item.scope==='business')!;
      await port.write({action:'schedule',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,timezone:calendar.timezone,idempotencyKey:'changed-in-the-portal',
        schedule:{...shop,windows:shop.windows.map(item=>item.weekday===weekday?{...item,endMinute}:item)}});
    };
    await change(2,900);
    expect(await approve()).toMatchObject({outcome:'applied'});
    expect(saved('business')!.windows.slice(0,2)).toEqual([{weekday:1,startMinute:600,endMinute:1020},{weekday:2,startMinute:540,endMinute:900}]);
    await hours({for:'business',days:{monday:'11:00-17:00'}});
    await change(1,960);
    expect(await talk.approve(2)).toMatchObject({outcome:'stale'});
    expect(saved('business')!.windows[0]).toEqual({weekday:1,startMinute:600,endMinute:960});
  });
  it('waits while a customer is in the middle of a checkout',async()=>{
    const service=running('HOUSEKEEPING');
    await hours({for:'services',service_ids:[service],days:{friday:'closed'}});
    business.conflicts.add('calendar').add('checkout');
    expect(await talk.approve(1)).toMatchObject({outcome:'busy'});
    business.conflicts.clear();
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
  });
  it('can be corrected under the same name, and builds on others that wait',async()=>{
    open();
    await hours({for:'business',days:WEEKDAYS,ref:'week'});
    await hours({for:'business',days:{...WEEKDAYS,friday:'09:00-12:00'},ref:'week'});
    expect(talk.proposals.map(({status})=>status)).toEqual(['withdrawn','waiting']);
    expect(rows().slice(0,6)).toEqual([...['Monday','Tuesday','Wednesday','Thursday'].map(day=>day+': - -> 9:00 AM - 5:00 PM'),'Friday: - -> 9:00 AM - 12:00 PM','Saturday: - -> closed']);
    const service=business.addService();
    await hours({for:'services',service_ids:[service],notice:'3 hours',ref:'rules'});
    await hours({for:'services',service_ids:[service],notice:'4 hours',ref:'rules'});
    expect(rows()).toHaveLength(9);
    // Another name is another proposal, on top of the first one.
    await hours({for:'services',service_ids:[service],book_ahead_days:90});
    expect(rows()).toEqual(['Can be booked ahead: 60 days -> 90 days']);
    await talk.approveAll();
    expect(saved('service',service)!.policy).toMatchObject({leadTimeMinutes:240,horizonDays:90,slotIntervalMinutes:30});
  });
  it('fixes the time zone when it is the first entry, says so once, and falls with another time zone',async()=>{
    open();
    await hours({for:'business',days:WEEKDAYS});
    expect(rows()).toContain('Time zone, fixed for good with this: - -> America/New_York');
    business.state.settings.timezone='America/Chicago';
    expect(await approve()).toMatchObject({outcome:'stale'});
    await done(hours({for:'business',days:WEEKDAYS}));
    await hours({for:'business',days:{saturday:'10:00-14:00'}});
    expect(rows()).toEqual(['Saturday: closed -> 10:00 AM - 2:00 PM']);
  });
  it('puts published forms back online in the same step',async()=>{
    business=await sampleBusiness('HOUSEKEEPING');talk=new PracticeConversation(business,[schedule,bookings,forms]);
    const [first,second]=business.state.inventory.services,form=async()=>(await business.port().snapshot!.read()).forms[0];
    await done(hours({for:'business',days:{sunday:'10:00-14:00'}}));
    expect(last().steps.map(({kind})=>kind)).toEqual(['calendar.schedule','journey.publish','website.install']);
    expect(card().consequences).toContain('The booking form of "Standard clean" is published again in the same step, with the new details.');
    expect(await form()).toMatchObject({current:true,site:{current:true}});
    // The other service has no form, so its rules take nothing offline.
    await done(hours({for:'services',service_ids:[second!.id],notice:'1 day'}));
    expect(last().steps).toHaveLength(1);
    await done(close({what:'services',service_ids:[first!.id],from:'2027-02-01'}));
    expect(last().steps).toHaveLength(1);
    expect(card().consequences).toContain('Your booking forms stay online, and bookings outside this time stay as they are.');
    expect(await form()).toMatchObject({current:true,site:{current:true}});
  });
  it('warns when nothing could be booked any more, with the reason',async()=>{
    running('HOUSEKEEPING');
    await hours({for:'business',days:Object.fromEntries(Object.keys(WEEKDAYS).map(day=>[day,'09:00-10:00']))});
    expect(card().warnings).toEqual(['With these hours "Standard clean" cannot be booked at all. With the time around it, it does not fit into the opening hours.']);
  });
  it('says which services still have no booking rules, and which cannot be booked for another reason',async()=>{
    open();
    const service=business.addService({active:false,name:'Old'}),bare=business.addService({name:'Windows'});
    const drafted=await hours({for:'business',days:WEEKDAYS});
    expect(drafted.next).toBe('These services have no booking rules yet: ["'+bare+'"]. Call this with for: services to make them bookable.');
    expect(card().consequences).toContain('"Windows" has no booking rules yet, so nobody can book it.');
    await hours({for:'services',service_ids:[service]});
    expect(card().consequences).toContain('"Old" still cannot be booked. It is switched off.');
  });
  it('takes as many services as fit and says which are left',async()=>{
    open();
    const ids=Array.from({length:25},(_,n)=>business.addService({name:'Service '+n}));
    const drafted=await hours({for:'business',days:WEEKDAYS,service_ids:['all']});
    expect(card().steps).toHaveLength(20);
    expect(drafted.next).toContain('There was no room for 6 more services. Call this again for them: '+JSON.stringify(ids.slice(19))+'.');
    expect(await hours({for:'services',service_ids:ids.slice(19)})).toMatchObject({failed:false,title:'Booking rules of 6 services'});
    await talk.approveAll();
    expect(business.state.calendar.schedules).toHaveLength(26);
  });
  it('keeps the hours of several services apart in its title when they differ',async()=>{
    const service=running('HOUSEKEEPING'),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    await done(hours({for:'services',service_ids:[service,other],days:{friday:'closed'}}));
    expect(card().title).toBe('Hours of "Standard clean" and "Windows": Monday to Thursday 9:00 AM - 5:00 PM, Friday to Sunday closed');
    business.state.calendar.schedules[2]!.windows=[];
    await hours({for:'services',service_ids:[service,other],days:{thursday:'closed'}});
    expect(card().title).toBe('Hours of "Standard clean" and "Windows"');
  });
  const service=()=>({for:'services',service_ids:[business.state.inventory.services[0]!.id]}),unit=()=>({for:'units',unit_ids:[business.state.inventory.resources[0]!.id]});
  it.each<[string,()=>object,string|RegExp]>([
    ['a lunch break',()=>({for:'business',days:{monday:'09:00-12:00, 13:00-17:00'}}),/^Monday: Booking Lumin has one opening window per day\. .*a closure cannot repeat/],
    ['hours past midnight',()=>({for:'business',days:{friday:'20:00-02:00'}}),'Hours that run past midnight are not possible.'],
    ['words instead of hours',()=>({for:'business',days:{friday:'9 to 5'}}),'Friday: write the hours like 09:00-17:00.'],
    ['a time that does not exist',()=>({for:'business',days:{friday:'09:00-25:00'}}),'Friday: write the hours like 09:00-17:00.'],
    ['a date that is closed',()=>({for:'business',special_dates:{'2026-12-31':'closed'}}),'Special hours cannot close Thu, Dec 31, 2026. Use propose_closure for that.'],
    ['a date that is over',()=>({for:'business',special_dates:{'2026-12-23':'09:00-12:00'}}),'Wed, Dec 23, 2026 is over.'],
    ['no date',()=>({for:'business',special_dates:{'31.12.':'09:00-12:00'}}),'"31.12." is not a date.'],
    ['special hours that are not there',()=>({for:'business',special_dates:{'2026-12-31':'remove'}}),'There are no special hours on Thu, Dec 31, 2026 for the whole business. There are none at all.'],
    ['an opening in the hour that is skipped',()=>({for:'business',special_dates:{'2027-03-14':'02:30-10:00'}}),'On Sun, Mar 14, 2027 the clocks change, so 2:30 AM does not exist that day.'],
    ['a closing in the hour that comes twice',()=>({for:'business',special_dates:{'2027-11-07':'00:00-01:30'}}),'On Sun, Nov 7, 2027 the clocks change, so 1:30 AM happens twice that day.'],
    ['a business that follows itself',()=>({for:'business',days:{monday:'business hours'}}),'the business has no other hours to follow'],
    ['a service on a day the business is closed',()=>({...service(),days:{sunday:'10:00-12:00'}}),'On Sunday the business itself is closed, so "Standard clean" could not be booked then.'],
    ['a service outside the business hours',()=>({...service(),days:{monday:'18:00-20:00'}}),'On Monday the business itself is only open 9:00 AM - 5:00 PM'],
    ['a service on a date the business is closed',()=>({...service(),special_dates:{'2026-12-27':'10:00-12:00'}}),'Give the business special hours on that date first.'],
    ['a service that is never open',()=>({...service(),days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'closed']))}),'cannot be closed on every day of the week. Switch it off instead.'],
    ['a notice nobody understands',()=>({...service(),notice:'soon'}),'Write the notice like "90 minutes", "2 hours" or "3 days".'],
    ['more notice than there are days',()=>({...service(),notice:'30 days',book_ahead_days:14}),'Minimum notice must be shorter than the booking horizon.'],
    ['rules without a service',()=>({for:'business',notice:'2 hours'}),'Booking rules belong to services. Add service_ids, or ["all"].'],
    ['rules for a unit',()=>({...unit(),days:{monday:'closed'},notice:'2 hours'}),'Units only have hours.'],
    ['departures for the business',()=>({for:'business',departures:['10:00']}),'Departures belong to services.'],
    ['days for departures that are missing',()=>({...service(),departure_days:['monday']}),'departure_days only goes with departures.'],
    ['no service',()=>({for:'services',notice:'2 hours'}),'Say which services: give service_ids, or ["all"].'],
    ['no unit',()=>({for:'units',days:{monday:'closed'}}),'Say which units: give unit_ids.'],
    ['a unit next to a service',()=>({...service(),unit_ids:['x']}),'unit_ids only goes with for: units.'],
    ['nothing at all',()=>({for:'business'}),'Say what changes: days or special_dates.'],
    ['nothing for a unit',()=>unit(),'Say what changes: days or special_dates.'],
    ['a service that does not exist',()=>({for:'services',service_ids:['x'],notice:'2 hours'}),'There is no service with the id x. There is "Standard clean".'],
    ['something that is already so',()=>({for:'business',days:{monday:'09:00-17:00',sunday:'closed'}}),'Nothing would change.'],
  ])('refuses %s, with the reason',async(_,input,reason)=>{
    running('HOUSEKEEPING');
    expect(await hours(input())).toMatchObject(refusal(reason));
    expect(talk.proposals).toEqual([]);
  });
  it('of a service needs those of the business first',async()=>{
    open();
    const id=business.addService();
    expect(await hours({for:'services',service_ids:[id],days:WEEKDAYS})).toMatchObject(refusal('The business has no opening hours yet. Set them first with for: business.'));
    await hours({for:'business',days:WEEKDAYS});
    expect(await hours({for:'services',service_ids:[id],days:{friday:'closed'}})).toMatchObject({failed:false});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
  });
  it('is not possible for the outline of a combined trip',async()=>{
    open('TOURS_EXPERIENCES');
    const id=business.addService({name:'Island package',mode:'RESERVATION_GROUP',active:false,price:0,durationMinutes:0});
    business.openWeekdays();
    expect(await hours({for:'services',service_ids:[id]})).toMatchObject(refusal('only the outline of a combined trip'));
    expect(await hours({for:'services',service_ids:['all']})).toMatchObject(refusal('There is no active service yet.'));
    expect(await close({what:'services',service_ids:[id],from:MONDAY})).toMatchObject(refusal('only the outline of a combined trip'));
  });
});

describe('closures',()=>{
  it('take the business off for the holidays in one card, and leave the booking forms alone',async()=>{
    const service=running('HOUSEKEEPING');
    const drafted=await close({what:'business',from:FRIDAY,to:SATURDAY,label:'Christmas',more_periods:[{from:'2026-12-31T12:00',to:'2027-01-01'}]});
    expect(drafted.steps.map((step:{target:string})=>step.target)).toEqual(['The whole business','The whole business']);
    expect(card()).toMatchObject({risk:'medium',title:'Close the business: Fri, Dec 25, 2026 to Sat, Dec 26, 2026, all day; Thu, Dec 31, 2026, 12:00 PM to the end of Fri, Jan 1, 2027',
      consequences:['Nobody can book anything that falls into this time, not even partly.','Your booking forms stay online, and bookings outside this time stay as they are.']});
    expect([...rows(),...rows(1)]).toEqual(['Closed: - -> Fri, Dec 25, 2026 to Sat, Dec 26, 2026, all day','Shown in your calendar as: - -> Christmas',
      'Closed: - -> Thu, Dec 31, 2026, 12:00 PM to the end of Fri, Jan 1, 2027','Shown in your calendar as: - -> Christmas']);
    // It makes no sense any more once the first of them is over.
    expect(last().expiresAt).toBe(at('2026-12-27T00:00'));
    expect(await approve()).toMatchObject({outcome:'applied',message:expect.stringContaining('Closed: the whole business, Fri, Dec 25, 2026 to Sat, Dec 26, 2026, all day (Christmas).')});
    expect([await offered(service,FRIDAY),await offered(service,MONDAY),await offered(service,'2026-12-31')]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00','09:00 10:00']);
    expect(last().receipt!.objects).toEqual(business.state.calendar.blocks.map(({id,label})=>({type:'block',id,name:label})));
  });
  it('of one service leave the others open',async()=>{
    const service=running('HOUSEKEEPING'),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    await done(close({what:'services',service_ids:[service],from:MONDAY,label:'Training'}));
    expect(card().title).toBe('Close "Standard clean": Mon, Dec 28, 2026, all day');
    expect([await offered(service,MONDAY),await offered(other,MONDAY)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
  });
  it('take one car into the garage and leave the other for customers',async()=>{
    const service=running('VEHICLE_RENTAL'),[first,second]=business.state.inventory.resources;
    book(service,MONDAY+'T10:00',{days:2,resourceId:second!.id});
    await done(close({what:'units',unit_ids:[first!.id],from:MONDAY+'T09:00',to:MONDAY+'T12:00',kind:'maintenance',label:'New tyres'}));
    expect(card()).toMatchObject({risk:'low',title:'Maintenance for "Compact car 1": Mon, Dec 28, 2026, 9:00 AM to 12:00 PM'});
    expect(rows()).toEqual(['Maintenance: - -> Mon, Dec 28, 2026, 9:00 AM to 12:00 PM','Shown in your calendar as: - -> New tyres']);
    expect([await offered(service,MONDAY),await offered(service,TUESDAY)]).toEqual(['12:00 13:00 14:00 15:00 16:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
    expect(await close({what:'units',unit_ids:[second!.id],from:TUESDAY})).toMatchObject(refusal('It has to be moved or cancelled first.'));
  });
  it('of the only crew name the service that cannot be booked then',async()=>{
    running('JUNK_REMOVAL');
    await done(close({what:'units',unit_ids:[business.state.inventory.resources[0]!.id],from:MONDAY,to:TUESDAY}));
    expect(card().title).toBe('Block "Truck": Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day');
    expect(card().consequences).toContain('"Truckload" cannot be booked then, because it needs exactly this unit.');
    expect(business.state.calendar.blocks[0]).toMatchObject({kind:'unavailable',label:'Not available'});
  });
  it('wait for bookings that have to be moved first, and a waiting move counts',async()=>{
    const service=running('HOUSEKEEPING'),first=book(service,MONDAY+'T10:00'),second=book(service,MONDAY+'T13:00',{resourceId:null}),closed={what:'business',from:MONDAY};
    expect(await close(closed)).toMatchObject(refusal('There are bookings in this time: '+first.reference+' (Mon, Dec 28, 2026, 10:00 AM), '+second.reference+
      ' (Mon, Dec 28, 2026, 1:00 PM). They have to be moved or cancelled first. Do that with propose_booking_action.'));
    expect(await talk.use('propose_booking_action',{booking:first.reference,action:'move',new_start:TUESDAY+'T10:00'})).toMatchObject({failed:false});
    expect(await talk.use('propose_booking_action',{booking:second.reference,action:'cancel'})).toMatchObject({failed:false});
    expect(await close(closed)).toMatchObject({failed:false});
    await talk.approve(1);
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.calendar.blocks).toHaveLength(1);
  });
  it('count the time around a booking, and the break a unit needs',async()=>{
    const service=running('HOUSEKEEPING');
    business.state.inventory.resources[0]!.turnaroundMinutes=30;
    business.state.calendar.schedules[1]!.policy!.travelMinutes=15;
    book(service,MONDAY+'T10:00');
    expect(await close({what:'business',from:MONDAY+'T12:44',to:MONDAY+'T14:00'})).toMatchObject(refusal('There are bookings in this time'));
    expect(await close({what:'business',from:MONDAY+'T08:00',to:MONDAY+'T09:46'})).toMatchObject(refusal('There are bookings in this time'));
    expect(await close({what:'business',from:MONDAY+'T12:45',to:MONDAY+'T14:00'})).toMatchObject({failed:false});
  });
  it('are outdated when the time zone has changed, because their times mean something else then',async()=>{
    open();
    await close({what:'business',from:FRIDAY});
    expect(rows()).toContain('Time zone, fixed for good with this: - -> America/New_York');
    business.state.settings.timezone='Europe/Amsterdam';
    expect(await approve()).toMatchObject({outcome:'stale'});
    expect(business.state.calendar.blocks).toEqual([]);
  });
  it('wait while a customer is in the middle of a checkout',async()=>{
    running('HOUSEKEEPING');
    await close({what:'business',from:MONDAY});
    business.conflicts.add('calendar').add('checkout');
    expect(await talk.approve(1)).toMatchObject({outcome:'busy'});
    business.conflicts.clear();
    expect(await talk.approve(1)).toMatchObject({outcome:'applied'});
  });
  it.each([
    ['America/New_York','2027-03-14','2027-03-14T00:00','2027-03-15T00:00',23],['America/New_York','2027-11-07','2027-11-07T00:00','2027-11-08T00:00',25],
    // Where the clocks change at midnight, the day begins an hour later or with an hour that comes twice.
    ['America/Santiago','2027-09-05','2027-09-05T01:00','2027-09-06T00:00',23],['America/Havana','2027-11-07','2027-11-07T01:00','2027-11-08T00:00',24],
  ])('take a whole day off when the clocks change in %s',async(timezone,date,from,to,length)=>{
    open('HOUSEKEEPING',{timezone});
    await done(close({what:'business',from:date}));
    expect(rows()[0]).toMatch(/^Closed: - -> Sun, \w+ \d+, 2027, all day$/);
    const [block]=business.state.calendar.blocks;
    expect([toLocal(block!.start,timezone),toLocal(block!.end,timezone),(Date.parse(block!.end)-Date.parse(block!.start))/3600000]).toEqual([from,to,length]);
  });
  it.each<[string,object,string|RegExp]>([
    ['at a time that is skipped',{what:'business',from:'2027-03-14T02:30',to:'2027-03-14T12:00'},'On Sun, Mar 14, 2027 the clocks change, so 2:30 AM does not exist that day.'],
    ['until a time that comes twice',{what:'business',from:'2027-11-06',to:'2027-11-07T01:30'},'On Sun, Nov 7, 2027 the clocks change, so 1:30 AM happens twice that day.'],
    ['in the past',{what:'business',from:'2026-12-01',to:'2026-12-02'},'Tue, Dec 1, 2026 to Wed, Dec 2, 2026, all day is over.'],
    ['that end before they begin',{what:'business',from:TUESDAY,to:MONDAY},'The end has to be after the start.'],
    ['without an end',{what:'business',from:MONDAY+'T10:00'},'Say until when it is closed: give to.'],
    ['on something that is no date',{what:'business',from:'next Monday'},'"next Monday" is not a date.'],
    ['of a service for repairs',{what:'services',service_ids:['SERVICE'],from:MONDAY,kind:'maintenance'},'For a repair name the unit with what: units.'],
    ['of a unit as a closure',{what:'units',unit_ids:['UNIT'],from:MONDAY,kind:'closure'},'For units choose maintenance or unavailable.'],
    ['of services without saying which',{what:'services',from:MONDAY},'Say which services: give service_ids.'],
    ['of units without saying which',{what:'units',from:MONDAY},'Say which units: give unit_ids.'],
    ['of the business and one service at once',{what:'business',service_ids:['SERVICE'],from:MONDAY},'Give service_ids only with what: services'],
    ['of a unit that does not exist',{what:'units',unit_ids:['x'],from:MONDAY},'There is no unit with the id x. There is "Crews".'],
    ['of more than one card can hold',{what:'units',unit_ids:['UNIT','SECOND'],from:MONDAY,more_periods:Array.from({length:10},(_,n)=>({from:addDays(MONDAY,n+1)}))},
      'One proposal can hold 20 closures, and this would be 22. Split it.'],
  ])('are refused %s',async(_,input,reason)=>{
    const service=running('HOUSEKEEPING'),unit=business.state.inventory.resources[0]!.id,second=business.addUnit({name:'Van'});
    business.state.inventory.resources.reverse();
    business.state.inventory.resources.reverse();
    const ids=JSON.parse(JSON.stringify(input).replaceAll('SERVICE',service).replaceAll('UNIT',unit).replaceAll('SECOND',second));
    expect(await close(ids)).toMatchObject(refusal(reason));
    expect(talk.proposals).toEqual([]);
  });
  it('are not written down twice',async()=>{
    running('HOUSEKEEPING');
    await done(close({what:'business',from:FRIDAY,to:MONDAY,label:'Christmas'}));
    expect(await close({what:'business',from:SATURDAY})).toMatchObject(refusal('There already is an entry for the whole business in this time: "Christmas", Fri, Dec 25, 2026 to Mon, Dec 28, 2026, all day.'));
    expect(await close({what:'business',from:MONDAY,to:TUESDAY})).toMatchObject({failed:false});
  });
});

describe('closing a business with rentals',()=>{
  const christmas={what:'business',from:FRIDAY,to:'2026-12-27',label:'Christmas'};
  it.each(BUSINESS_TYPES)('asks the owner first whether anything may stay out, and only there: %s',async type=>{
    running(type);
    const rents=type.endsWith('_RENTAL');
    expect(await close(christmas)).toMatchObject(rents?refusal(/^Ask the owner first: may vehicles or items that are rented stay out on these days\?.*vehicles_may_stay_out/):{failed:false});
    // Closing the counter alone is not possible, so nothing is proposed that would do something else.
    expect(await close({...christmas,vehicles_may_stay_out:true})).toMatchObject(rents
      ?refusal(/^This is not possible\. Booking Lumin cannot close only the counter for a date.*propose nothing.*Never suggest cancelling rentals/):{failed:false});
    expect(await close({...christmas,vehicles_may_stay_out:false})).toMatchObject({failed:false});
    expect(card().consequences[0]).toBe(rents?'No rental that includes any of these days can be booked, not even one that only passes through them.'
      :'Nobody can book anything that falls into this time, not even partly.');
  });
  it('blocks every rental that passes through, unlike a day that is closed every week',async()=>{
    const service=running('VEHICLE_RENTAL');
    // Thursday to Monday over the weekend, which is always closed.
    expect(await offered(service,TODAY,4)).toBe('10:00 11:00 12:00 13:00 14:00 15:00 16:00');
    await done(close({...christmas,vehicles_may_stay_out:false}));
    expect([await offered(service,TODAY,4),await offered(service,MONDAY,2)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
  });
  it('is not possible while a car is out, and says from when it is',async()=>{
    const service=running('VEHICLE_RENTAL'),[car]=business.state.inventory.resources;
    business.state.inventory.services[0]!.turnaroundMinutes=60;
    const out=book(service,'2026-12-23T10:00',{days:3,resourceId:car!.id,phase:'IN_USE',pickupAt:at('2026-12-23T10:00'),startOdometer:100});
    const refused=await close({...christmas,vehicles_may_stay_out:false});
    expect(refused).toMatchObject(refusal(out.reference+' (Wed, Dec 23, 2026, 10:00 AM) is not over yet, with the time to get ready for the next one. This is possible from Sat, Dec 26, 2026, 11:00 AM on.'));
    expect(refused.error).not.toMatch(/cancel/);
    expect(await close({...christmas,from:'2026-12-26T11:00',vehicles_may_stay_out:false})).toMatchObject({failed:false});
    // It should be back and is not. Nobody knows when it will be.
    business.now='2026-12-26T18:00:00.000Z';
    expect(await close({...christmas,from:'2027-02-01',to:'2027-02-02',vehicles_may_stay_out:false})).toMatchObject(refusal('because the return has not been recorded. That has to happen first.'));
  });
  it('names the rentals that have not begun, also one that only passes through',async()=>{
    const service=running('VEHICLE_RENTAL'),booking=book(service,'2026-12-24T15:00',{days:4,resourceId:business.state.inventory.resources[0]!.id});
    expect(await close({...christmas,vehicles_may_stay_out:false})).toMatchObject(refusal(booking.reference+' (Thu, Dec 24, 2026, 3:00 PM). It has to be moved or cancelled first.'));
    // The other car is free.
    expect(await close({what:'units',unit_ids:[business.state.inventory.resources[1]!.id],from:FRIDAY})).toMatchObject({failed:false});
  });
  it('asks for a tour business only if it rents something out as well',async()=>{
    const tour=running('TOURS_EXPERIENCES'),scooter=rental('Scooter',{kind:'atv'});
    business.openWeekdays(tour,scooter);
    expect(await close({what:'services',service_ids:[tour],from:MONDAY})).toMatchObject({failed:false});
    expect(await close({what:'services',service_ids:[scooter],from:MONDAY})).toMatchObject(refusal('Ask the owner first'));
    expect(await close({what:'business',from:MONDAY})).toMatchObject(refusal('Ask the owner first'));
    await hours({for:'business',days:{saturday:'10:00-14:00'}});
    expect(rows()[1]).toBe('Start times on Sat, Dec 26, 2026: "Sunset tour" none; "Scooter" none -> "Sunset tour" 10:00 AM, 11:00 AM; "Scooter" none');
  });
});

describe('opening again',()=>{
  const reopen=(...closure_ids:string[])=>talk.use('propose_reopening',{closure_ids});
  it('removes a closure as a whole, and says what still closes a part of it',async()=>{
    const service=running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY,to:TUESDAY,label:'Stocktaking'}));
    await done(close({what:'services',service_ids:[service],from:TUESDAY,label:'Training'}));
    const [all,training]=business.state.calendar.blocks;
    expect(await reopen(all!.id)).toMatchObject({failed:false});
    expect(card()).toMatchObject({title:'Open again: "Stocktaking", Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day',risk:'medium',
      consequences:['Customers can book this time again, inside the opening hours.']});
    expect(rows()).toEqual(['Closed: Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day -> -','Shown in your calendar as: Stocktaking -> -']);
    talk.reject(3);
    expect(await reopen(training!.id)).toMatchObject({failed:false});
    expect(card().consequences[1]).toBe('Part of it stays closed because of "Stocktaking" (Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day).');
    await done(reopen(all!.id,training!.id));
    expect(business.state.calendar.blocks).toEqual([]);
    expect(await offered(service,TUESDAY)).toBe('09:00 10:00 11:00 12:00 13:00 14:00 15:00');
  });
  it('is outdated when the closure is gone or different, and refused when there is none',async()=>{
    running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY}));
    const [block]=business.state.calendar.blocks;
    await reopen(block!.id);
    business.state.calendar.blocks=[];
    expect(await approve()).toMatchObject({outcome:'stale'});
    expect(await reopen(block!.id)).toMatchObject(refusal('There is no closure or maintenance with the id '+block!.id+'. Look it up with get_schedule.'));
  });
  it('works for a closure that only waits, and not twice for the same one',async()=>{
    running('HOUSEKEEPING');
    await close({what:'business',from:MONDAY,ref:'monday'});
    expect(await reopen('ref:monday')).toMatchObject({failed:false});
    expect(await reopen('ref:monday')).toMatchObject(refusal(/There is no closure|a proposal that waits already removes it/));
    await talk.approveAll();
    expect(business.state.calendar.blocks).toEqual([]);
  });
});
