import {beforeEach,describe,expect,it} from 'vitest';
import type {BusinessType,InventoryResource,OperatingSettings,OperationBooking,OwnerCalendar} from '@lumin/contracts';
import {isTourDateClosure,tourDateClosures,tourDateLimits} from '@lumin/contracts';
import type {AreaModule} from '../kinds';
import {plannedView,realView} from '../state';
import {hiddenValues} from '../testing/cards';
import {PracticeBusiness} from '../testing/business';
import {PracticeConversation} from '../testing/conversation';
import {BUSINESS_TYPES,newBusiness,sampleBusiness} from '../testing/samples';
import {addDays,dateLabel,timeLabel,toInstant,toLocal,toMinute} from '../time';
import {bookings} from './bookings';
import {business as details} from './business';
import {catalog} from './catalog';
import {forms as formTools} from './forms';
import {connectWebsite,firstForm,FIRST_PROFILE,publishForm,restoreForm,saveForm,serviceIn,styleWebsite} from './forms-core';
import {canBeReturned,fitsItsHours,schedule} from './schedule';

// It is Thursday, December 24, 2026, 9:00 AM in New York.
const TODAY='2026-12-24',FRIDAY='2026-12-25',SATURDAY='2026-12-26',MONDAY='2026-12-28',TUESDAY='2026-12-29';
const WEEKDAYS={monday:'09:00-17:00',tuesday:'09:00-17:00',wednesday:'09:00-17:00',thursday:'09:00-17:00',friday:'09:00-17:00'};
const EVERY_DAY={...WEEKDAYS,saturday:'09:00-17:00',sunday:'09:00-17:00'};
const forms:AreaModule={kinds:[saveForm,publishForm,restoreForm,styleWebsite,connectWebsite],tools:[]};
let business:PracticeBusiness,talk:PracticeConversation;
function open(type:BusinessType='HOUSEKEEPING',over:Partial<OperatingSettings>={},now?:string){
  business=new PracticeBusiness(type,now,over);
  Object.assign(business.answers,newBusiness(type).answers);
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

/** Gives a service or unit hours of its own, from Monday to Friday like those of the business unless others are given. */
function keepsHours(targetId:string,startMinute=540,endMinute=1020,days=[1,2,3,4,5]){
  const windows=days.map(weekday=>({weekday,startMinute,endMinute})),old=business.state.calendar.schedules.find(item=>item.targetId===targetId);
  if(old)old.windows=windows;else business.state.calendar.schedules.push({scope:'resource',targetId,windows,special:[],policy:null});
}
const at=(local:string)=>toInstant(local,business.state.settings.timezone)!;
const hours=(input:object)=>talk.use('propose_hours',input),close=(input:object)=>talk.use('propose_closure',input);
const last=()=>talk.proposals.at(-1)!,card=()=>last().card;
/** One step of the last card, as `Monday: closed -> 9:00 AM - 5:00 PM`. */
const rows=(step=0)=>card().steps[step]!.changes.map(({field,before,after})=>field+': '+(before??'-')+' -> '+(after??'-'));
const refusal=(words:string|RegExp)=>({failed:true,error:typeof words==='string'?expect.stringContaining(words):expect.stringMatching(words)});
/** Approves like the owner, and checks first that the card shows everything the commands hold. The dates that its sentences are about are only compared. */
async function approve(number=talk.proposals.length){
  const {steps}=talk.proposal(number);
  for(const [index,step] of steps.entries())
    if(step.kind.startsWith('calendar.'))expect(await hiddenValues(step,plannedView(realView(business.port()),steps.slice(0,index),talk.kinds),talk.kinds,[/^about\./])).toEqual([]);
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
    expect(drafted).toMatchObject({failed:false,next:'Ask the owner how long the drive between two customers takes. It belongs in cleanup_minutes. '+
      'The booking form comes next: propose_booking_form.'});
    expect(card()).toMatchObject({risk:'medium',warnings:[],title:'Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed, '+
      'and booking rules of "Standard clean" and "Deep clean"'});
    expect(rows()).toEqual([...['Monday','Tuesday','Wednesday','Thursday','Friday'].map(day=>day+': - -> 9:00 AM - 5:00 PM'),'Saturday: - -> closed','Sunday: - -> closed']);
    expect(rows(1)).toEqual(['Opening hours: - -> the same as the business','Notice before a booking: - -> 2 hours','Can be booked ahead: - -> 60 days',
      'Start times: - -> every 30 minutes','Bookings at the same time: - -> 2','Preparation before: - -> none','Cleanup after: - -> none','Travel before and after: - -> none',
      'Start times on Fri, Dec 25, 2026, as long as nothing is booked: - -> 9:00 AM to 3:00 PM, every 30 minutes']);
    expect(card().steps).toHaveLength(3);
    expect(card().consequences).toEqual(['New bookings then have to fit into these hours. Bookings you already have stay as they are.',
      'No time is kept free between two jobs, for example for the drive from one customer to the next.','Customers cannot book a service before its booking form is published.']);
    expect(await approve()).toMatchObject({outcome:'applied',message:expect.stringContaining('Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed.')});
    expect(await offered(deep,FRIDAY)).toBe('09:00 09:30 10:00 10:30 11:00 11:30 12:00 12:30 13:00');
    expect(await offered(clean,SATURDAY)).toBe('');
  });
  it('add Saturday and leave Monday to Friday as they are',async()=>{
    const service=running('HOUSEKEEPING'),before=saved('business')!.windows;
    await done(hours({for:'business',days:{saturday:'10:00-14:00'}}));
    expect(card().title).toBe('Opening hours: Saturday 10:00 AM - 2:00 PM');
    expect(rows()).toEqual(['Saturday: closed -> 10:00 AM - 2:00 PM',
      'Start times on Sat, Dec 26, 2026, as long as nothing is booked: "Standard clean" none -> "Standard clean" 10:00 AM, 11:00 AM, 12:00 PM']);
    expect(saved('business')!.windows).toEqual([...before,{weekday:6,startMinute:600,endMinute:840}]);
    // A service without a week of its own opens with the business.
    expect(await offered(service,SATURDAY)).toBe('10:00 11:00 12:00');
    expect(last().receipt).toMatchObject({objects:[{type:'schedule',id:business.state.settings.tenantId,name:'Opening hours'}],
      lines:['Opening hours: Monday to Friday 9:00 AM - 5:00 PM, Saturday 10:00 AM - 2:00 PM, Sunday closed.']});
  });
  it('of one service begin with those of the business, and can follow the business again',async()=>{
    const service=running('HOUSEKEEPING');
    const drafted=hours({for:'services',service_ids:[service],days:{friday:'09:00-12:00'}});
    await done(drafted);
    expect(await drafted).not.toHaveProperty('next');
    expect(last().receipt!.objects).toEqual([{type:'schedule',id:service,name:'Hours and booking rules of "Standard clean"'}]);
    expect(rows().slice(3,6)).toEqual(['Thursday: business hours (9:00 AM - 5:00 PM) -> 9:00 AM - 5:00 PM','Friday: business hours (9:00 AM - 5:00 PM) -> 9:00 AM - 12:00 PM',
      'Saturday: business hours (closed) -> closed']);
    expect(card().consequences).toContain('"Standard clean" then has its own hours, which no longer change with those of the business.');
    expect([await offered(service,FRIDAY),await offered(service,MONDAY)]).toEqual(['09:00 10:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
    // Now it stays closed when the business opens on one more day, and the owner is told.
    await done(hours({for:'business',days:{saturday:'10:00-14:00'},special_dates:{'2026-12-27':'10:00-12:00'}}));
    expect(card().consequences).toContain('The new hours add no start times for "Standard clean" on Saturday and Sun, Dec 27, 2026, because it has its own hours.');
    await done(hours({for:'services',service_ids:[service],days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'business hours']))}));
    expect(card().title).toBe('"Standard clean" follows the business hours again');
    expect(rows()).toContain('Friday: 9:00 AM - 12:00 PM -> business hours (9:00 AM - 5:00 PM)');
    expect(saved('service',service)!.windows).toEqual([]);
    expect(await offered(service,SATURDAY)).toBe('10:00 11:00 12:00');
  });
  it('can be around the clock, and end at midnight',async()=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'business',days:{saturday:'00:00-24:00',sunday:'20:00-00:00',monday:'00:00-12:00'}}));
    expect(rows().slice(0,3)).toEqual(['Monday: 9:00 AM - 5:00 PM -> 12:00 AM - 12:00 PM','Saturday: closed -> open 24 hours','Sunday: closed -> 8:00 PM - midnight']);
    expect(await offered(service,'2026-12-27')).toBe('20:00 21:00 22:00 23:00');
    expect(await offered(service,SATURDAY)).toMatch(/^00:00 01:00 .* 21:00 22:00$/);
  });
  it('of a unit limit only what needs this unit',async()=>{
    open();
    const resourceId=business.addUnit({name:'Crew A'}),service=business.addService({resourceId}),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    await done(hours({for:'units',unit_ids:[resourceId],days:{monday:'13:00-17:00'}}));
    expect(card().title).toBe('Hours of "Crew A": Monday 1:00 PM - 5:00 PM, Tuesday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed');
    expect(rows()[0]).toBe('Monday: business hours (9:00 AM - 5:00 PM) -> 1:00 PM - 5:00 PM');
    expect(rows().at(-1)).toBe('Start times on Mon, Dec 28, 2026, as long as nothing is booked: "Standard clean" 9:00 AM to 3:00 PM, every hour -> "Standard clean" 1:00 PM, 2:00 PM, 3:00 PM');
    expect([await offered(service,MONDAY),await offered(other,MONDAY)]).toEqual(['13:00 14:00 15:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00']);
  });
  it('that bring nothing because a service or its units keep hours of their own say so, and whose they are',async()=>{
    open();
    const crew=business.addUnit({name:'Our team'}),ids=['Standard clean','Deep clean','Windows'].map(name=>business.addService({name,resourceId:crew}));
    business.openWeekdays(...ids);
    const said=async(input:object)=>{expect(await hours(input)).toMatchObject({failed:false});talk.reject(talk.proposals.length);return card().consequences.filter(line=>line.startsWith('The new hours add no'));};
    const longer={for:'business',days:{monday:'09:00-20:00',saturday:'10:00-14:00'}},none=(who:string,why:string,days='Monday and Saturday')=>'The new hours add no start times for '+who+' on '+days+', because '+why+' own hours.';
    expect(await said(longer)).toEqual([]);
    keepsHours(ids[1]!);keepsHours(ids[2]!);
    expect(await said(longer)).toEqual([none('"Deep clean" and "Windows"','they have their')]);
    keepsHours(ids[2]!,540,1020,[]);
    keepsHours(crew);
    const team='"Our team" has its';
    expect(await said(longer)).toEqual([none('"Standard clean" and "Windows"',team),none('"Deep clean"','it and "Our team" have their')]);
    expect(await said({for:'business',special_dates:{'2026-12-27':'10:00-14:00'}})).toEqual([none('"Standard clean" and "Windows"',team,'Sun, Dec 27, 2026'),none('"Deep clean"','it and "Our team" have their','Sun, Dec 27, 2026')]);
    // New rules bring new start times, but the hours still do not.
    expect(await said({...longer,service_ids:[ids[0]],start_every_minutes:30})).toContain(none('"Standard clean" and "Windows"',team));
    // The service opens on a day on which only its crew is off.
    await done(hours({for:'business',days:{saturday:'10:00-14:00'}}));
    expect(await said({for:'services',service_ids:[ids[1]],days:{saturday:'10:00-14:00'}})).toEqual([none('"Deep clean"',team,'Saturday')]);
    // The crew would be there, but half an hour more is too short for another start. And a second crew without hours of its own could come.
    keepsHours(crew,480,1200,[1,2,3,4,5,6]);
    expect(await said({for:'business',days:{monday:'09:00-17:30'}})).toEqual([]);
    keepsHours(crew);
    const categoryId=business.addCategory('Crews');
    business.state.inventory.resources[0]!.categoryId=categoryId;
    business.addUnit({name:'Second team',categoryId});
    Object.assign(business.state.inventory.services[0]!,{resourceId:null,categoryId});
    expect(await said({for:'business',days:{monday:'09:00-20:00'}})).toEqual([none('"Deep clean"','it and "Our team" have their','Monday'),none('"Windows"',team,'Monday')]);
  });
  it('of a new business are never only the days on which it is closed',async()=>{
    open();
    for(const days of [{sunday:'closed'},{saturday:'closed',sunday:'closed'}])
      expect(await hours({for:'business',days})).toMatchObject(refusal('The business has no opening hours yet, so this alone would close it on every day. Ask the owner when it is open'));
    // It may open on single dates alone, and once it has hours all of its days can close.
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-13:00'}}));
    expect(await hours({for:'business',days:{sunday:'closed'}})).toMatchObject(refusal('no opening hours yet'));
    running('HOUSEKEEPING');
    expect(await hours({for:'business',days:Object.fromEntries(Object.keys(WEEKDAYS).map(day=>[day,'closed']))})).toMatchObject({failed:false});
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
    expect(card().consequences.some(line=>line.startsWith('For rentals of any length these are the hours for pickup and return, so each has to be back by closing time.'))).toBe(!atOnce);
    expect(await offered(service,MONDAY)).toBe(starts);
    // The model leaves out what the owner did not say, because it knows these.
    const {description}=schedule.tools.find(tool=>tool.name==='propose_hours')!;
    expect(description).toContain('2 hours notice, 60 days ahead, a start every 30 minutes (rentals and tours every hour) and no time around it');
  });
  it('start with the values the owner has saved, and with what the owner says now',async()=>{
    open('HOUSEKEEPING',{defaults:{leadTimeMinutes:1440,horizonDays:30,slotIntervalMinutes:15}});
    const service=business.addService();
    await done(hours({for:'business',days:WEEKDAYS,service_ids:[service],book_ahead_days:90,prep_minutes:15}));
    expect(saved('service',service)!.policy).toEqual({leadTimeMinutes:1440,horizonDays:90,slotIntervalMinutes:15,capacity:1,prepMinutes:15,cleanupMinutes:0,travelMinutes:0});
    // A rule that is changed later leaves the others alone.
    await done(hours({for:'services',service_ids:['all'],notice:'none',cleanup_minutes:10}));
    expect(rows()).toEqual(['Notice before a booking: 1 day -> none','Cleanup after: none -> 10 minutes',
      'Start times on Fri, Dec 25, 2026, as long as nothing is booked: 9:15 AM to 3:00 PM, every 15 minutes -> 9:15 AM to 2:45 PM, every 15 minutes']);
    expect(card().consequences).toEqual(['This counts for new bookings. Bookings you already have stay as they are.']);
    expect(saved('service',service)!.policy).toMatchObject({leadTimeMinutes:0,horizonDays:90,prepMinutes:15,cleanupMinutes:10});
  });
  it('show start times on a day that can still be booked',async()=>{
    running('HOUSEKEEPING');
    await hours({for:'services',service_ids:['all'],notice:'3 days',start_every_minutes:120});
    expect(rows().at(-1)).toBe('Start times on Mon, Dec 28, 2026, as long as nothing is booked: 9:00 AM to 3:00 PM, every hour -> 9:00 AM, 11:00 AM, 1:00 PM, 3:00 PM');
    talk.reject(1);
    await done(close({what:'business',from:FRIDAY,to:MONDAY}));
    await hours({for:'services',service_ids:['all'],start_every_minutes:120});
    expect(rows().at(-1)).toMatch(/^Start times on Tue, Dec 29, 2026, as long as nothing is booked: /);
  });
  it.each([['90 minutes',90],['2 hours',120],['1 day and 12 hours',2160],['3 days',4320],['1 week',10080],['none',0],['0',0]])('understand the notice "%s"',async(notice,minutes)=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'services',service_ids:[service],notice}));
    expect(saved('service',service)!.policy!.leadTimeMinutes).toBe(minutes);
  });
  it('let a rental run over a closed day, but not begin or end on one',async()=>{
    const service=running('VEHICLE_RENTAL');
    await done(hours({for:'business',days:{wednesday:'closed'}}));
    expect(card().consequences[1]).toBe('For rentals of any length these are the hours for pickup and return, so each has to be back by closing time. '+
      'On a closed day nothing is picked up or returned, but a rental can run over it.');
    expect(rows()[1]).toBe('Pickup times on Wed, Dec 30, 2026, for the shortest rental and as long as nothing is booked: "Compact car" 9:00 AM to 4:00 PM, every hour -> "Compact car" none');
    expect([await offered(service,TUESDAY,1),await offered(service,TUESDAY,2)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
  });
  it('say from which days on a rental has to stay out longer, once and only when that is new',async()=>{
    open('EVENT_RENTAL');
    const tent=rental('Tent',{kind:'equipment'}),stage=rental('Stage',{kind:'equipment'},{minPeriods:2}),week={...WEEKDAYS,saturday:'09:00-17:00'};
    const {locationId,categoryId}=business.state.inventory.services[0]!;
    const hourly=business.addService({name:'Grill',mode:'DATE_RANGE_RESOURCE',durationMinutes:60,locationId,categoryId,rental:{periodMinutes:60,minPeriods:2,maxPeriods:8,depositAmount:0}});
    const said=async(input:object)=>{await done(hours(input));return card().consequences.filter(line=>line.includes('picked up on'));};
    expect(await said({for:'business',days:week,service_ids:['all']})).toEqual(['"Tent" cannot be picked up on Saturday for less than 2 days, because Sunday is closed.',
      '"Stage" cannot be picked up on Friday for less than 3 days, because Sunday is closed.']);
    expect([await offered(tent,SATURDAY,1),await offered(tent,SATURDAY,2)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
    expect([await offered(stage,FRIDAY,2),await offered(stage,FRIDAY,3)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
    expect(await offered(hourly,SATURDAY,2)).not.toBe('');
    // Nothing about it changes with other hours on Tuesday or for one date. With a day less it does.
    expect(await said({for:'business',days:{tuesday:'10:00-17:00'},special_dates:{'2026-12-31':'09:00-12:00'}})).toEqual([]);
    expect(await said({for:'business',days:{saturday:'closed'}})).toEqual(['"Tent" cannot be picked up on Friday for less than 3 days, because Saturday and Sunday are closed.',
      '"Stage" cannot be picked up on Thursday for less than 4 days and on Friday for less than 3 days, because Saturday and Sunday are closed.']);
    // What is never rented for that long cannot be picked up on that day at all.
    const chairs=rental('Chairs',{kind:'equipment'}),arch=rental('Arch',{kind:'equipment'},{maxPeriods:2});
    expect(await said({for:'services',service_ids:[arch]})).toEqual(['"Arch" cannot be picked up on Friday, because Saturday and Sunday are closed.']);
    // A new rental learns it with its rules, and one that is closed itself on a day as well.
    expect(await said({for:'services',service_ids:[chairs]})).toEqual(['"Chairs" cannot be picked up on Friday for less than 3 days, because Saturday and Sunday are closed.']);
    expect(await said({for:'services',service_ids:[chairs],days:{wednesday:'closed'}})).toEqual([
      '"Chairs" cannot be picked up on Tuesday for less than 2 days and on Friday for less than 3 days, because Wednesday, Saturday and Sunday are closed.']);
  });
});

it('goes with the hours of a crew that would have made it useless, and names both when only together they are in the way',async()=>{
  open();
  const crew=business.addUnit({name:'Our team'}),service=business.addService({name:'Standard clean',resourceId:crew});
  business.openWeekdays(service);
  await hours({for:'units',unit_ids:[crew],days:{...WEEKDAYS,monday:'10:00-17:00'}});
  await hours({for:'business',days:{friday:'09:00-20:00'}});
  expect(card().consequences.join(' ')).toContain('The new hours add no start times for "Standard clean" on Friday, because "Our team" has its own hours.');
  await talk.reject(1);
  expect(talk.proposal(2).status).toBe('withdrawn');
  // The service would be there in the evening and its team in the morning, but never both.
  keepsHours(service,540,1200);
  keepsHours(crew,420,1020);
  await hours({for:'business',days:{friday:'07:00-20:00'}});
  expect(card().consequences.join(' ')).toContain('because it and "Our team" have their own hours.');
});
it('goes with the days that another card would have opened, when it says how long a rental has to stay out',async()=>{
  open('EVENT_RENTAL');
  rental('Tent',{kind:'equipment'});
  await done(hours({for:'business',days:{...WEEKDAYS,friday:'closed'},service_ids:['all']}));
  await hours({for:'business',days:{saturday:'09:00-17:00'}});
  await hours({for:'business',days:{friday:'09:00-12:00'}});
  expect(card().consequences.join(' ')).toContain('"Tent" cannot be picked up on Saturday for less than 2 days, because Sunday is closed.');
  await talk.reject(2);
  expect(talk.proposal(3).status).toBe('withdrawn');
  // Other hours on a day that is open anyway make no difference.
  await hours({for:'business',days:{monday:'10:00-17:00'}});
  await hours({for:'business',days:{friday:'09:00-12:00'}});
  await talk.reject(4);
  expect(talk.proposal(5).status).toBe('waiting');
});

describe('the rules of a new service',()=>{
  const rules=(id:string,values:object)=>{const own=saved('service',id)!;own.policy={...own.policy!,...values};};
  it('are those that all others share, and the saved ones of the business where they differ',async()=>{
    open('HOUSEKEEPING',{defaults:{leadTimeMinutes:120,horizonDays:20,slotIntervalMinutes:30}});
    const [first,second,fresh]=['Standard clean','Deep clean','Windows'].map(name=>business.addService({name}));
    business.openWeekdays(first!,second!);
    rules(first!,{leadTimeMinutes:1440,horizonDays:30,cleanupMinutes:45});
    rules(second!,{leadTimeMinutes:1440,horizonDays:45,cleanupMinutes:45});
    await done(hours({for:'services',service_ids:[fresh!]}));
    expect(rows().slice(1,8)).toEqual(['Notice before a booking: - -> 1 day','Can be booked ahead: - -> 20 days','Start times: - -> every hour','Bookings at the same time: - -> 1',
      'Preparation before: - -> none','Cleanup after: - -> 45 minutes','Travel before and after: - -> none']);
    // What the owner says counts more.
    const other=business.addService({name:'Ovens'});
    await done(hours({for:'services',service_ids:[other],cleanup_minutes:0,notice:'3 hours'}));
    expect(saved('service',other)!.policy).toMatchObject({leadTimeMinutes:180,cleanupMinutes:0,slotIntervalMinutes:60});
  });
  it('take how many at once from those that use the same units, and otherwise from the units',async()=>{
    open();
    const categoryId=business.addCategory('Crews'),van=business.addUnit({name:'Van',mode:'pooled',capacity:4}),add=(name:string,over:object={categoryId})=>business.addService({name,...over});
    for(const name of ['Crew 1','Crew 2','Crew 3'])business.addUnit({name,categoryId});
    const atOnce=async(id:string)=>{await done(hours({for:'services',service_ids:[id]}));return saved('service',id)!.policy!.capacity;};
    const [first,second,move]=[add('Standard clean'),add('Deep clean'),add('Move',{resourceId:van})];
    business.openWeekdays(first,second,move);
    rules(move,{capacity:3});
    expect(await atOnce(add('Windows'))).toBe(1);
    // The others of the same crews differ.
    rules(second,{capacity:2});
    expect(await atOnce(add('Ovens'))).toBe(3);
    expect(await atOnce(add('Piano',{resourceId:van}))).toBe(3);
    // Never more than its own limit, and a crew that is switched off does no work.
    business.state.calendar.schedules.splice(1);
    business.state.inventory.resources.find(({name})=>name==='Crew 3')!.active=false;
    expect(await atOnce(add('Garage'))).toBe(2);
    expect(await hours({for:'services',service_ids:[add('Roof')],at_the_same_time:3})).toMatchObject(refusal('"Roof" can take at most 2 at the same time because of the units it uses'));
  });
  it('come neither from another sort of offer nor from the timetable of another tour',async()=>{
    const tour=running('TOURS_EXPERIENCES'),scooter=rental('Scooter',{kind:'atv'});
    rules(tour,{leadTimeMinutes:2880,slotIntervalMinutes:240,cleanupMinutes:15});
    const second=business.addService({name:'Reef tour',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:120,resourceId:business.state.inventory.resources[0]!.id});
    await done(hours({for:'services',service_ids:[scooter,second]}));
    expect(saved('service',scooter)!.policy).toMatchObject({leadTimeMinutes:120,slotIntervalMinutes:60,cleanupMinutes:0});
    expect(saved('service',second)!.policy).toMatchObject({leadTimeMinutes:2880,slotIntervalMinutes:60,cleanupMinutes:15});
  });
});

describe('single dates',()=>{
  it('get other hours without touching the week, and lose them again',async()=>{
    const service=running('HOUSEKEEPING');
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-13:00','2027-01-02':'10:00-12:00'}}));
    expect(card().title).toBe('Special hours on Thu, Dec 31, 2026 and Sat, Jan 2, 2027');
    expect(rows()).toEqual(['Special hours on Thu, Dec 31, 2026: - -> 9:00 AM - 1:00 PM','Special hours on Sat, Jan 2, 2027: - -> 10:00 AM - 12:00 PM',
      'Start times on Thu, Dec 31, 2026, as long as nothing is booked: "Standard clean" 9:00 AM to 3:00 PM, every hour -> "Standard clean" 9:00 AM, 10:00 AM, 11:00 AM']);
    expect([await offered(service,'2026-12-31'),await offered(service,'2027-01-02')]).toEqual(['09:00 10:00 11:00','10:00']);
    expect(saved('business')!.windows).toHaveLength(5);
    await done(hours({for:'business',special_dates:{'2026-12-31':'remove'}}));
    expect(card().title).toBe('Usual hours again on Thu, Dec 31, 2026');
    expect(saved('business')!.special.map(item=>item.date)).toEqual(['2027-01-02']);
    expect(await hours({for:'business',special_dates:{'2026-12-31':'remove'}})).toMatchObject(refusal('There are some on 2027-01-02.'));
    // Closing earlier today is possible as well.
    await done(hours({for:'business',special_dates:{[TODAY]:'09:00-13:00'}}));
    expect(await offered(service,TODAY)).toBe('10:00 11:00');
  });
  it('do nothing while a closure covers them, so that has to go first',async()=>{
    const service=running('HOUSEKEEPING'),special={for:'business',special_dates:{'2026-12-31':'10:00-13:00'}};
    await done(close({what:'business',from:'2026-12-30',to:'2027-01-01',label:'New Year'}));
    expect(await hours(special)).toMatchObject(refusal('Thu, Dec 31, 2026 is closed because of "New Year", so special hours would do nothing. Remove that closure first with propose_reopening.'));
    await talk.use('propose_reopening',{closure_ids:[business.state.calendar.blocks[0]!.id]});
    expect(await hours(special)).toMatchObject({failed:false});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(await offered(service,'2026-12-31')).toBe('10:00 11:00');
    // A closure of something else does not matter, and neither does one that leaves a part of the time open.
    const other=business.addService({name:'Windows'}),mine={for:'services',service_ids:[service],special_dates:{'2027-01-05':'10:00-13:00'}};
    await done(close({what:'services',service_ids:[other],from:'2027-01-05'}));
    expect(await hours(mine)).toMatchObject({failed:false});
    talk.reject(5);
    await done(close({what:'services',service_ids:[service],from:'2027-01-05T10:00',to:'2027-01-05T12:00'}));
    expect(await hours(mine)).toMatchObject({failed:false});
    talk.reject(7);
    await done(close({what:'services',service_ids:[service],from:'2027-01-05T10:00',to:'2027-01-05T13:00',label:'Training'}));
    expect(await hours(mine)).toMatchObject(refusal('is closed because of "Training"'));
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

describe('a hundred single dates',()=>{
  it('make room for a new one with those that are over, and only with them',async()=>{
    running('HOUSEKEEPING');
    const shop=saved('business')!,old=Array.from({length:100},(_,index)=>({date:addDays(TODAY,index-100),startMinute:600,endMinute:720}));
    shop.special=structuredClone(old);
    await done(hours({for:'business',special_dates:{'2027-01-05':'10:00-14:00'}}));
    expect(saved('business')!.special).toEqual([...old.slice(1),{date:'2027-01-05',startMinute:600,endMinute:840}]);
    saved('business')!.special=Array.from({length:100},(_,index)=>({date:addDays(TODAY,index),startMinute:600,endMinute:720}));
    expect(await hours({for:'business',special_dates:{'2027-06-05':'10:00-14:00'}})).toMatchObject(refusal('Check the hours and rules.'));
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
    ['two a day',['10:00','14:00'],{},0],['in any order',['14:00','10:00'],{},0],['a single one',['16:00'],{},0],['three',['08:00','12:30','17:00'],{},0],['five minutes apart',['10:00','10:05'],{},0],
    ['with time to prepare',['10:00','14:00'],{prep_minutes:30},0],['with cleaning and a boat that needs a break',['09:00','13:00'],{cleanup_minutes:15},30],
    ['with more preparation than there is between two trips',['11:00','12:00','13:00'],{prep_minutes:90},0],
  ])('are exactly those the owner names: %s',async(_,departures,rules,turnaroundMinutes)=>{
    const service=tour({},{turnaroundMinutes});
    await done(hours({for:'services',service_ids:[service],departures,...rules}));
    const exact=[...departures].sort();
    for(const date of [FRIDAY,SATURDAY,MONDAY])expect(await offered(service,date)).toBe(exact.join(' '));
    expect(rows().at(-1)).toMatch(/^Start times on Fri, Dec 25, 2026, as long as nothing is booked: 8:00 AM to \d:00 PM, every hour -> /);
    expect(rows().at(-1)!.endsWith(' -> '+exact.map(time=>timeLabel(toMinute(time))).join(', '))).toBe(true);
  });
  it('can be at midnight when the business is open then',async()=>{
    const service=tour();
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    await done(hours({for:'services',service_ids:[service],departures:['00:00','12:00']}));
    expect(await offered(service,SATURDAY)).toBe('00:00 12:00');
  });
  it('of a new tour run only on the days that are named',async()=>{
    const service=tour();
    business.state.calendar.schedules.splice(1);
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00'],departure_days:['saturday','sunday']}));
    expect(card().title).toBe('Departures of "Sunset tour" on Saturday and Sunday: 10:00 AM and 2:00 PM');
    expect(rows()).toEqual(expect.arrayContaining(['Friday: - -> closed','Saturday: - -> 10:00 AM - 5:00 PM','Start times: - -> every 4 hours','Places at the same time: - -> 12']));
    expect(rows()).not.toContain('Opening hours: - -> the same as the business');
    expect([await offered(service,FRIDAY),await offered(service,SATURDAY)]).toEqual(['','10:00 14:00']);
  });
  it('of a tour that leaves once a day read like that, and stay when the business opens longer',async()=>{
    open('TOURS_EXPERIENCES');
    const service=OFFER.TOURS_EXPERIENCES(),days=Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'16:00-19:00']));
    await done(hours({for:'business',days,service_ids:['all'],departures:['16:00']}));
    expect(rows(1)).toEqual(expect.arrayContaining(['Monday: - -> 4:00 PM - 7:00 PM','Start times: - -> once a day','Start times on Fri, Dec 25, 2026, as long as nothing is booked: - -> 4:00 PM']));
    expect(rows(1).join()).not.toMatch(/every hour|the same as the business/);
    await done(hours({for:'business',days:{monday:'10:00-20:00'}}));
    expect(await offered(service,MONDAY)).toBe('16:00');
    // With time before the trip the server needs a distance, which says nothing to anybody.
    business.state.calendar.schedules=business.state.calendar.schedules.filter(({scope})=>scope==='business');
    await done(hours({for:'services',service_ids:[service],departures:['16:30'],departure_days:['monday'],prep_minutes:30}));
    expect(rows()).toEqual(expect.arrayContaining(['Monday: - -> 4:00 PM - 7:30 PM','Start times: - -> once a day, at 4:30 PM']));
    expect(last().receipt!.lines[0]).toContain('Start times: once a day, at 4:30 PM.');
    expect(await offered(service,MONDAY)).toBe('16:30');
  });
  it('show another distance between them, also when it makes no difference on ordinary days',async()=>{
    open('TOURS_EXPERIENCES');
    const service=business.addService({name:'Island package',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:5760,resourceId:business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12})});
    await done(hours({for:'business',days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'00:00-24:00'])),service_ids:[service],departures:['15:00'],departure_days:['friday']}));
    expect(rows(1)).toContain('Start times: - -> on Friday at 3:00 PM');
    await done(hours({for:'services',service_ids:[service],start_every_minutes:30}));
    expect(rows()).toEqual(['Start times: once a day -> every 30 minutes']);
    expect(await offered(service,'2027-01-01')).toBe('15:00');
  });
  it('of a single departure end when the service opens for whole days, and other services do not take them over',async()=>{
    open('TOURS_EXPERIENCES');
    const cruise=OFFER.TOURS_EXPERIENCES(),boat=business.state.inventory.resources[0]!.id,seats=()=>saved('service',late)!.policy!.capacity;
    Object.assign(business.state.inventory.services[0]!,{capacity:8});
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[cruise],departures:['10:00']}));
    const charter=business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:6,resourceId:business.addUnit({name:'Swift',kind:'vessel'})});
    const late=business.addService({name:'Snorkel tour',mode:'SCHEDULED_CAPACITY',capacity:12,resourceId:boat});
    await done(hours({for:'services',service_ids:[charter]}));
    expect(rows()).toContain('Start times: - -> every hour');
    // The places of a tour come from its own guest limit and the boat, not from another tour.
    await done(hours({for:'services',service_ids:[late],departures:['14:00']}));
    expect(seats()).toBe(12);
    await done(hours({for:'services',service_ids:[cruise],days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'business hours']))}));
    expect(rows()).toEqual(expect.arrayContaining(['Start times: once a day -> every hour','Start times on Fri, Dec 25, 2026, as long as nothing is booked: 10:00 AM -> 9:00 AM, 10:00 AM, 11:00 AM, 12:00 PM, 1:00 PM, 2:00 PM']));
    expect(await offered(cruise,MONDAY)).toBe('09:00 10:00 11:00 12:00 13:00 14:00');
  });
  it('can be set in the same call as the opening hours of a new business',async()=>{
    open('TOURS_EXPERIENCES');
    const service=OFFER.TOURS_EXPERIENCES(),call={for:'business',service_ids:['all'],departures:['10:00','14:00']};
    expect(await hours({...call,days:{friday:'09:00-17:00',saturday:'09:00-16:00'}})).toMatchObject(refusal(
      'On Saturday the business is only open 9:00 AM - 4:00 PM. Change those hours, choose other times, or name the days in departure_days.'));
    await done(hours({...call,days:{friday:'09:00-17:00',saturday:'09:00-16:00',sunday:'08:00-20:00'},departure_days:['friday','sunday']}));
    expect(card().title).toBe('Opening hours: Monday to Thursday closed, Friday 9:00 AM - 5:00 PM, Saturday 9:00 AM - 4:00 PM, Sunday 8:00 AM - 8:00 PM, '+
      'and departures of "Sunset tour" on Friday and Sunday: 10:00 AM and 2:00 PM');
    expect(saved('business')!.windows.map(({weekday})=>weekday)).toEqual([0,5,6]);
    expect([await offered(service,FRIDAY),await offered(service,SATURDAY),await offered(service,'2026-12-27')]).toEqual(['10:00 14:00','','10:00 14:00']);
    // The days belong to the business, so the tour keeps those it has.
    await done(hours({for:'business',days:{monday:'09:00-17:00'},service_ids:[service],departures:['10:00','14:00']}));
    expect(rows(0)).toEqual(['Monday: closed -> 9:00 AM - 5:00 PM']);
    expect(card().steps).toHaveLength(1);
    expect(card().consequences).toContain('The new hours add no start times for "Sunset tour" on Monday, because it has its own hours.');
  });
  it('are asked for when guests could book trips that overlap on the same boat',async()=>{
    open('TOURS_EXPERIENCES');
    const service=OFFER.TOURS_EXPERIENCES(),overlap='"Sunset tour" can start every hour, but takes 3 hours. While seats are free, guests can book start times that overlap, '+
      'for the same boat or guide.';
    const drafted=await hours({for:'business',days:EVERY_DAY,service_ids:['all']});
    expect(card().warnings).toEqual([overlap+' If it leaves at fixed times, those have to be set as departures.']);
    expect(drafted.next).toContain('Ask the owner when "Sunset tour" leaves, and set those times with departures.');
    await approve();
    await done(hours({for:'services',service_ids:[service],departures:['09:00','13:00']}));
    expect(card().warnings).toEqual([]);
    await hours({for:'services',service_ids:[service],departures:['09:00','11:00','13:00']});
    expect(card().warnings).toEqual([overlap.replace('every hour','every 2 hours')]);
    await hours({for:'services',service_ids:[service],departures:['09:00','12:00'],cleanup_minutes:30});
    const around=[overlap.replace('every hour, but takes 3 hours','every 3 hours, but takes 3 hours 30 minutes with the time around it')];
    expect(card().warnings).toEqual(around);
    // Also when the start times stay as they are, and not again with a rule that has nothing to do with it.
    talk.reject(3);talk.reject(4);
    await done(hours({for:'services',service_ids:[service],departures:['09:00','12:00']}));
    expect(card().warnings).toEqual([]);
    await done(hours({for:'services',service_ids:[service],departures:['09:00','12:00'],cleanup_minutes:30}));
    expect(rows()).not.toContainEqual(expect.stringContaining('Start times'));
    expect(card().warnings).toEqual(around);
    await done(hours({for:'services',service_ids:[service],notice:'3 hours'}));
    expect(card().warnings).toEqual([]);
    // A boat that is rented as a whole is never sold twice.
    const charter=business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:180,capacity:6,resourceId:business.addUnit({name:'Swift',kind:'vessel'})});
    await hours({for:'services',service_ids:[charter]});
    expect(card().warnings).toEqual([]);
  });
  it('that overlap only because the business opens longer are named, and not again with the next change',async()=>{
    open('TOURS_EXPERIENCES');
    const service=OFFER.TOURS_EXPERIENCES();
    await done(hours({for:'business',days:{friday:'09:00-12:00'},service_ids:['all']}));
    expect(card().warnings).toEqual([]);
    await done(hours({for:'business',days:{friday:'09:00-13:00'}}));
    expect(await offered(service,FRIDAY)).toBe('09:00 10:00');
    expect(card().warnings).toEqual([expect.stringMatching(/^"Sunset tour" can start every hour, but takes 3 hours\./)]);
    await done(hours({for:'business',days:{friday:'09:00-17:00'}}));
    expect(card().warnings).toEqual([]);
  });
  it('of several tours on one boat are said together, and not at all while the boat cannot be used',async()=>{
    open('TOURS_EXPERIENCES');
    OFFER.TOURS_EXPERIENCES();
    const resourceId=business.state.inventory.resources[0]!.id,setup={for:'business',days:EVERY_DAY,service_ids:['all']};
    for(const [name,durationMinutes] of [['Harbour round',60],['Island day',240]] as const)
      business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes,resourceId});
    const drafted=await hours(setup);
    expect(card().warnings).toEqual(['"Sunset tour" can start every hour, but takes 3 hours. "Island day" can start every hour, but takes 4 hours. While seats are free, '+
      'guests can book start times that overlap, for the same boat or guide. If they leave at fixed times, those have to be set as departures.',
    '"Sunset tour", "Harbour round" and "Island day" use the same boat or guide, and some of their trips overlap. While seats are free, guests can still book them. '+
      'Set departures that never overlap.']);
    expect(drafted.next).toContain('Ask the owner when "Sunset tour" and "Island day" leave, and set those times with departures.');
    talk.reject(1);
    business.state.inventory.resources[0]!.maintenance=true;
    await hours(setup);
    expect(card().warnings).toEqual([]);
    expect(card().consequences).toContain('"Island day" still cannot be booked. Everything it needs is switched off or out of service: "Catamaran".');
  });
  it('of a tour between two others are said for both, also when the first and the last never meet',async()=>{
    const early=tour({name:'Early',durationMinutes:60}),shared={mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:60,resourceId:business.state.inventory.resources[0]!.id} as const;
    const middle=business.addService({name:'Middle',...shared}),late=business.addService({name:'Late',...shared}),all=[early,middle,late];
    for(const [index,id] of all.entries()){
      const days=Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,9+index+':00-20:00']));
      await done(hours({for:'services',service_ids:[id],start_every_minutes:1440,days}));
      expect(await offered(id,FRIDAY)).toBe(['09:00','10:00','11:00'][index]);
    }
    await done(hours({for:'services',service_ids:all,cleanup_minutes:15}));
    expect(rows()).toEqual(['Cleanup after: none -> 15 minutes']);
    expect(card().warnings).toEqual([expect.stringMatching(/^"Early" and "Middle" use the same boat/),expect.stringMatching(/^"Middle", "Early" and "Late" use the same boat/)]);
  });
  it('of two tours that share a boat are named when they overlap on any day, once for both',async()=>{
    const snorkel=tour({name:'Snorkel trip'}),boat=business.state.inventory.resources[0]!.id;
    const round=business.addService({name:'Harbour round',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:60,resourceId:boat});
    const swift=business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12});
    const both='"Snorkel trip" and "Harbour round" use the same boat or guide, and some of their trips overlap. While seats are free, guests can still book them. Set departures that never overlap.';
    const leave=async(id:string,departures:string[],more:object={})=>{await done(hours({for:'services',service_ids:[id],departures,...more}));return card().warnings;};
    await done(hours({for:'services',service_ids:[snorkel,round],start_every_minutes:120}));
    expect(card().warnings.filter(text=>text===both)).toHaveLength(1);
    expect(await leave(snorkel,['10:00','14:00'])).toEqual([both]);
    const other=both.replace('"Snorkel trip" and "Harbour round"','"Harbour round" and "Snorkel trip"');
    expect(await leave(round,['13:15'])).toEqual([other]);
    expect(await leave(round,['13:00'])).toEqual([]);
    // The time before a trip and after it belongs to it.
    expect(await leave(round,['13:00'],{prep_minutes:10})).toEqual([other]);
    expect(await leave(round,['13:00'],{prep_minutes:0})).toEqual([]);
    expect(await leave(snorkel,['09:55'],{cleanup_minutes:10})).toEqual([both]);
    expect(await leave(snorkel,['10:00','14:00'],{cleanup_minutes:0})).toEqual([]);
    expect(await leave(snorkel,['09:55'],{prep_minutes:10})).toEqual([]);
    expect(await leave(snorkel,['10:00','14:00'],{prep_minutes:0})).toEqual([]);
    // The two only meet on Saturdays, although the card shows the start times of Friday.
    expect(await leave(snorkel,['08:00'],{departure_days:['saturday']})).toEqual([]);
    expect(await leave(round,['09:00'])).toEqual([other]);
    expect(rows().at(-1)).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: 1:00 PM -> 9:00 AM');
    // Another boat, or one of them switched off.
    business.state.inventory.services[1]!.active=false;
    expect(await leave(snorkel,['09:00'],{departure_days:['saturday']})).toEqual([]);
    const ferry=business.addService({name:'Ferry',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:60,resourceId:swift});
    expect(await leave(ferry,['09:00'])).toEqual([]);
  });
  it('cannot be uneven. The refusal says what comes closest',async()=>{
    expect(await hours({for:'services',service_ids:[tour()],departures:['10:00','13:00','17:00']})).toMatchObject(refusal(
      '10:00 AM, 1:00 PM and 5:00 PM cannot be offered without other times in between. The closest is 10:00 AM, 1:30 PM and 5:00 PM.'));
  });
  it('never change the other days in silence, because all days share one distance',async()=>{
    const service=tour();
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00']}));
    expect(await hours({for:'services',service_ids:[service],departures:['10:00','12:00'],departure_days:['saturday','sunday']})).toMatchObject(refusal(
      /Friday would then start at 10:00 AM, 12:00 PM, 2:00 PM instead of 10:00 AM, 2:00 PM\. Close that day, give it departures as well/));
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00'],departure_days:['saturday','sunday'],days:{monday:'closed'}}));
    expect([await offered(service,FRIDAY),await offered(service,SATURDAY),await offered(service,MONDAY)]).toEqual(['10:00 14:00','10:00 14:00','']);
  });
  it('that no longer fit after another change are named, with the way to keep them',async()=>{
    const service=tour();
    await done(hours({for:'services',service_ids:[service],departures:['10:00','14:00']}));
    const drafted=await hours({for:'services',service_ids:[service],cleanup_minutes:30,ref:'clean'});
    expect(rows()).toEqual(['Cleanup after: none -> 30 minutes','Start times on Fri, Dec 25, 2026, as long as nothing is booked: 10:00 AM, 2:00 PM -> 10:00 AM']);
    expect(drafted.next).toContain('replace this proposal by one that also has departures ["10:00","14:00"]');
    await done(hours({for:'services',service_ids:[service],cleanup_minutes:30,departures:['10:00','14:00'],ref:'clean'}));
    expect(await offered(service,FRIDAY)).toBe('10:00 14:00');
  });
  it('that differ from day to day are kept by the hours that the hint names, and never by a hint that does not work',async()=>{
    const service=tour(),week=async()=>Promise.all(Array.from({length:7},(_,index)=>offered(service,addDays(MONDAY,index)))),rules={for:'services',service_ids:[service]};
    await done(hours({...rules,departures:['10:00','14:00'],departure_days:['monday'],days:Object.fromEntries(['tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day,'closed']))}));
    await done(hours({...rules,departures:['08:00','12:00'],departure_days:['saturday']}));
    const was=await week(),drafted=await hours({...rules,cleanup_minutes:30,ref:'clean'}),keep='To keep them all, replace this proposal by one that also has days {"monday":"10:00-17:30","saturday":"08:00-15:30"}.';
    expect(was).toEqual(['10:00 14:00','','','','','08:00 12:00','']);
    expect(drafted.next).toContain(keep);
    await done(hours({...rules,cleanup_minutes:30,days:JSON.parse(keep.slice(keep.indexOf('{'),-1)),ref:'clean'}));
    expect(await week()).toEqual(was);
    // The business closes at eight. Then nothing helps, and nothing is promised.
    await done(hours({...rules,departures:['13:00','17:00'],departure_days:['monday'],days:{saturday:'closed'},cleanup_minutes:0}));
    const tight=await hours({...rules,cleanup_minutes:30});
    expect(tight.next).toContain('"Sunset tour" loses start times with this. Ask the owner whether that is fine.');
    // Another distance is what the owner wants.
    expect((await hours({...rules,start_every_minutes:480})).next??'').not.toContain('loses start times');
  });
  it.each<[string,object,string]>([
    ['after closing time',{departures:['10:00','18:00']},'These departures need 10:00 AM - 9:00 PM. On Monday the business is only open 8:00 AM - 8:00 PM.'],
    ['before anybody can prepare them',{departures:['00:15'],prep_minutes:30},'The time before the trip would have to begin on the day before, which is not possible. '+
      'Choose a later departure, or put that time into cleanup_minutes.'],
    ['with time before them when they are further apart than the first is from midnight',{departures:['08:00','17:00'],prep_minutes:30},
      'Departures this far apart cannot have time before the trip, because start times are counted from opening. Put that time into cleanup_minutes, or make a second service for one of the departures.'],
    ['in the wrong format',{departures:['10am']},'Write departures like 09:30, not "10am".'],
    ['together with hours',{departures:['10:00'],days:{monday:'09:00-17:00'}},'Give Monday either hours in days or departures, not both.'],
    ['together with a distance',{departures:['10:00'],start_every_minutes:60},'Leave out start_every_minutes.'],
    ['too close to each other',{departures:['10:00','10:02']},'at least 5 minutes apart'],
  ])('are refused %s',async(_,input,reason)=>{
    expect(await hours({for:'services',service_ids:[tour()],...input})).toMatchObject(refusal(reason));
  });
  describe('of trips that are under way at midnight',()=>{
    const CLOCK=Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'00:00-24:00'])),NIGHTS=/The whole trip has to lie within the opening hours, nights too\./;
    /** A new trip that takes this many hours, in a business that is open day and night. */
    function voyage(hoursLong:number,over:object={},boat:Partial<InventoryResource>={}){
      const service=tour({name:'Island package',durationMinutes:hoursLong*60,...over},boat);
      business.state.calendar.schedules.splice(1);
      business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
      return service;
    }
    /** The same in the business that is open already. */
    function voyageLater(name:string,hoursLong:number){
      const service=business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:hoursLong*60,resourceId:business.addUnit({name:'Catamaran',kind:'vessel',mode:'pooled',capacity:12})});
      business.openWeekdays();
      business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
      return service;
    }
    /** What the server offers in the next two weeks, e.g. `friday 08:00`. */
    const fortnight=async(service:string)=>(await Promise.all(Array.from({length:14},async(_,index)=>{
      const date=addDays(FRIDAY,index),day=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date).getUTCDay()]!,times=await offered(service,date);
      return times?[day+' '+times]:[];
    }))).flat();
    it.each<[string,number,string[],string[],object,number]>([
      ['three days from Friday morning',72,['08:00'],['friday'],{},0],['one night',4,['22:00'],['friday'],{},0],['two in one night',6,['20:00','22:00'],['saturday'],{},0],
      ['two days, twice a week',48,['08:00'],['monday','thursday'],{},0],['exactly until midnight',16,['08:00'],['friday','saturday'],{},0],
      ['with time around it',72,['08:00'],['friday'],{prep_minutes:60,cleanup_minutes:120,travel_minutes:30},45],['nearly a week',154,['08:00'],['saturday'],{},0],
      ['several with time before them',30,['12:00','13:00','14:00'],['sunday'],{prep_minutes:90},0],
    ])('are exactly those the owner names: %s',async(_,long,departures,departure_days,rules,turnaroundMinutes)=>{
      for(const mode of ['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT']){
        const service=voyage(long,{mode},{turnaroundMinutes});
        await done(hours({for:'services',service_ids:[service],departures,departure_days,...rules}));
        const week=departure_days.map(day=>day+' '+departures.join(' '));
        const from=[...week,...week].sort((a,b)=>0),got=await fortnight(service);
        expect(got.length).toBe(from.length);
        expect(new Set(got)).toEqual(new Set(week));
      }
    });
    it('are shown with the days they need',async()=>{
      const service=voyage(72);
      await done(hours({for:'services',service_ids:[service],departures:['08:00'],departure_days:['friday']}));
      expect(card().title).toBe('Departures of "Island package" on Friday: 8:00 AM');
      expect(rows().slice(0,9)).toEqual(['Monday: - -> 12:00 AM - 8:00 AM','Tuesday: - -> closed','Wednesday: - -> closed','Thursday: - -> closed','Friday: - -> 8:00 AM - midnight',
        'Saturday: - -> open 24 hours','Sunday: - -> open 24 hours','Notice before a booking: - -> 2 hours','Can be booked ahead: - -> 60 days']);
      expect(rows()).toEqual(expect.arrayContaining(['Start times: - -> on Friday at 8:00 AM','Start times on Fri, Dec 25, 2026, as long as nothing is booked: - -> 8:00 AM']));
      expect(card().warnings).toEqual([]);
      expect(last().receipt!.lines[0]).toContain('Start times: on Friday at 8:00 AM.');
    });
    it('leave the other days as they are, and say how the owner gets only the new ones',async()=>{
      const service=voyage(48),input={for:'services',service_ids:[service]},spare={friday:'closed',saturday:'closed',sunday:'closed'};
      await done(hours({...input,departures:['08:00'],departure_days:['friday']}));
      const tuesday={...input,departures:['09:00'],departure_days:['tuesday']},drafted=await hours(tuesday);
      expect(drafted.next).toContain('"Island package" still starts on Friday as well. If the owner wants only the days named in departure_days, give days '+JSON.stringify(spare)+' too.');
      await done(Promise.resolve(drafted));
      expect(await fortnight(service)).toEqual(['friday 08:00','tuesday 09:00','friday 08:00','tuesday 09:00']);
      // Asked for once more, nothing changes, which is no proof that it only leaves on Tuesday.
      expect(await hours(tuesday)).toMatchObject(refusal(/^Nothing would change\. .*"Island package" still starts on Friday as well\./));
      const only=await hours({...tuesday,days:spare});
      expect(only.next??'').not.toContain('as well');
      await done(Promise.resolve(only));
      expect(await fortnight(service)).toEqual(['tuesday 09:00','tuesday 09:00']);
      expect(saved('service',service)!.windows.map(({weekday})=>weekday)).toEqual([2,3,4]);
    });
    it('can be set together with the hours of the business, which then has to be open at night as well',async()=>{
      const service=voyage(72),input={for:'business',service_ids:[service],departures:['08:00'],departure_days:['friday']};
      expect(await hours({...input,days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'08:00-20:00']))})).toMatchObject(refusal(
        'These departures need Monday 12:00 AM - 8:00 AM, Friday 8:00 AM - midnight, Saturday and Sunday open 24 hours. The whole trip has to lie within the opening hours, '+
        'nights too. On Friday the business is only open 8:00 AM - 8:00 PM. Change those hours'));
      await done(hours({...input,days:{...CLOCK,tuesday:'08:00-20:00',wednesday:'08:00-20:00'}}));
      expect(await fortnight(service)).toEqual(['friday 08:00','friday 08:00']);
    });
    it.each<[string,number,object,string|RegExp]>([
      ['every day',3,{departures:['22:00']},'A trip of "Island package" that leaves on Monday is not over before Tuesday, when another one leaves. '+
        'A day has only one opening window, so both cannot be offered. Name days that are further apart in departure_days, or make a second service'],
      ['before the last one is back',72,{departures:['08:00'],departure_days:['friday','monday']},'that leaves on Friday is not over before Monday, when another one leaves.'],
      ['a whole week later',168,{departures:['08:00'],departure_days:['saturday']},'is not over before the next Saturday, when another one leaves. A day has only one opening window, '+
        'so both cannot be offered. Ask the owner when it really ends, and set a duration that is over on the day before.'],
      ['with other hours for a day at sea',72,{departures:['08:00'],departure_days:['friday'],days:{sunday:'10:00-14:00'}},
        'that leaves on Friday is still under way on Sunday. Leave Sunday out of days. It gets the hours the trip needs.'],
    ])('are refused %s',async(_,long,input,reason)=>{
      expect(await hours({for:'services',service_ids:[voyage(long)],...input})).toMatchObject(refusal(reason));
    });
    it('never take the departures of another day away, or add some, without the word of the owner',async()=>{
      const service=voyage(48),input={for:'services',service_ids:[service],departures:['08:00']};
      await done(hours({...input,departure_days:['monday']}));
      const saturday={...input,departure_days:['saturday']};
      expect(await hours(saturday)).toMatchObject(refusal('A trip of "Island package" that leaves on Saturday is still under way on Monday, so nothing could start there any more. Until now 8:00 AM. '+
        'If the owner wants that, call this again with days {"monday":"closed"} as well.'));
      // "closed" is that word: nothing starts there, and the trip still has the hours it needs.
      await done(hours({...saturday,days:{monday:'closed',tuesday:'closed',wednesday:'closed'}}));
      expect(await fortnight(service)).toEqual(['saturday 08:00','saturday 08:00']);
      expect(rows()).toContain('Monday: 8:00 AM - midnight -> 12:00 AM - 8:00 AM');
      // The same for an evening trip that ends after midnight.
      const sail=business.addService({name:'Evening sail',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:360,resourceId:business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12})});
      await done(hours({for:'services',service_ids:[sail],departures:['10:00'],departure_days:['saturday']}));
      expect(await hours({for:'services',service_ids:[sail],departures:['20:00'],departure_days:['friday']})).toMatchObject(refusal('is still under way on Saturday, so nothing could start there any more. Until now 10:00 AM.'));
      expect(await fortnight(sail)).toEqual(['saturday 10:00','saturday 10:00']);
    });
    it('name every other service that follows the business, when the business opens for the trip',async()=>{
      const service=voyage(72);
      business.state.calendar.schedules[0]!.windows=[1,2,3,4,5].map(weekday=>({weekday,startMinute:540,endMinute:1020}));
      const dive=business.addService({name:'Dive course',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:4,durationMinutes:180,resourceId:business.addUnit({name:'Instructor',kind:'vessel'})});
      await done(hours({for:'services',service_ids:[dive]}));
      const own='"Dive course" follows the business hours and opens with them, at night as well. If the owner does not want that, propose its present hours as its own right after: for: services, service_ids '+
        JSON.stringify([dive])+', days {"monday":"09:00-17:00","tuesday":"09:00-17:00","wednesday":"09:00-17:00","thursday":"09:00-17:00","friday":"09:00-17:00","saturday":"closed","sunday":"closed"}.';
      const trip={service_ids:[service],departures:['08:00'],departure_days:['friday']};
      expect(await hours({for:'services',...trip})).toMatchObject(refusal(own));
      const drafted=await hours({for:'business',days:{friday:'08:00-24:00',saturday:'00:00-24:00',sunday:'00:00-24:00',monday:'00:00-17:00'},...trip});
      expect(rows().at(-1)).toMatch(/^Start times on Fri, Dec 25, 2026, as long as nothing is booked: "Dive course" 9:00 AM, .* -> "Dive course" 8:00 AM to 11:00 PM, every hour$/);
      expect(drafted.next).toContain(own);
      await done(Promise.resolve(drafted));
      expect(await offered(dive,SATURDAY)).toContain('03:00');
      // Exactly what it says puts the course back, and says nothing more once that is done.
      const back=JSON.parse(own.slice(own.indexOf('days ')+5,-1)) as Record<string,string>;
      const restored=await hours({for:'services',service_ids:[dive],days:back});
      expect(restored.next??'').not.toContain('follows the business hours');
      await done(Promise.resolve(restored));
      expect(await offered(dive,SATURDAY)).toBe('');
      expect(await fortnight(service)).toEqual(['friday 08:00','friday 08:00']);
    });
    it('leave every service that follows the business its special dates as well, when it keeps its present hours',async()=>{
      const service=voyage(72),dive=business.addService({name:'Dive course',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:4,durationMinutes:180,resourceId:business.addUnit({name:'Instructor',kind:'vessel'})}),
        walk=business.addService({name:'Reef walk',mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:4,durationMinutes:60,resourceId:business.addUnit({name:'Guide',kind:'other'})});
      business.state.calendar.schedules[0]!.windows=[1,2,3,4,5].map(weekday=>({weekday,startMinute:540,endMinute:1020}));
      await done(hours({for:'services',service_ids:[dive,walk]}));
      await done(hours({for:'business',special_dates:{'2026-12-31':'18:00-24:00','2027-01-05':'12:00-17:00'}}));
      await done(hours({for:'services',service_ids:[walk],special_dates:{'2026-12-31':'19:00-21:00'}}));
      const now=()=>Promise.all([dive,walk].flatMap(id=>[SATURDAY,'2026-12-31','2027-01-05','2027-01-06'].map(date=>offered(id,date)))),was=await now();
      const drafted=await hours({for:'business',days:{friday:'08:00-24:00',saturday:'00:00-24:00',sunday:'00:00-24:00',monday:'00:00-17:00'},service_ids:[service],departures:['08:00'],departure_days:['friday']});
      await done(Promise.resolve(drafted));
      // Each of them exactly as it is written there.
      const hints=[...drafted.next!.matchAll(/for: services, service_ids (\[.*?\]), days (\{.*?\}), special_dates (\{.*?\})\./g)].map(([,ids,days,dates])=>({service_ids:JSON.parse(ids!),days:JSON.parse(days!),special_dates:JSON.parse(dates!)}));
      expect(hints.map(({service_ids,special_dates})=>[service_ids,special_dates])).toEqual([[[dive],{'2026-12-31':'18:00-24:00','2027-01-05':'12:00-17:00'}],[[walk],{'2027-01-05':'12:00-17:00'}]]);
      for(const hint of hints)await done(hours({for:'services',...hint}));
      expect(await now()).toEqual(was);
      expect(was.filter(times=>!times)).toHaveLength(2);
    });
    it('leave what starts once a day at its time, and what is closed closed, when the hint is followed',async()=>{
      const charter=(name:string)=>business.addService({name,mode:'EXCLUSIVE_RESOURCE_SLOT',capacity:4,durationMinutes:240,resourceId:business.addUnit({name:name+' yacht',kind:'vessel'})});
      const service=voyage(72),once=charter('Day charter'),hourly=charter('Half day charter'),now=()=>Promise.all([once,hourly].flatMap(id=>[MONDAY,SATURDAY,'2026-12-31','2027-01-05'].map(date=>offered(id,date))));
      business.state.calendar.schedules[0]!.windows=[1,2,3,4,5].map(weekday=>({weekday,startMinute:540,endMinute:1020}));
      await done(hours({for:'services',service_ids:[once],start_every_minutes:1440}));
      await done(hours({for:'services',service_ids:[hourly],start_every_minutes:60}));
      await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-13:00','2027-01-05':'12:00-17:00'}}));
      await done(close({what:'business',from:'2026-12-31'}));
      const was=await now(),drafted=await hours({for:'business',days:{friday:'08:00-24:00',saturday:'00:00-24:00',sunday:'00:00-24:00',monday:'00:00-17:00'},service_ids:[service],departures:['08:00'],departure_days:['friday']});
      expect(was).toEqual(['09:00','','','12:00','09:00 10:00 11:00 12:00 13:00','','','12:00 13:00']);
      await done(Promise.resolve(drafted));
      const hints=[...drafted.next!.matchAll(/for: services, service_ids (\[.*?\]), days (\{.*?\}), special_dates (\{.*?\})(?:, start_every_minutes (\d+))?\./g)]
        .map(([,ids,days,dates,every])=>({service_ids:JSON.parse(ids!),days:JSON.parse(days!),special_dates:JSON.parse(dates!),...(every?{start_every_minutes:Number(every)}:{})}));
      expect(hints.map(({service_ids,special_dates,start_every_minutes})=>[service_ids,special_dates,start_every_minutes])).toEqual([[[once],{'2027-01-05':'12:00-17:00'},1440],[[hourly],{'2027-01-05':'12:00-17:00'},undefined]]);
      for(const hint of hints)await done(hours({for:'services',...hint}));
      expect(await now()).toEqual(was);
    });
    it('are judged by a usual week, also when a day under the next trip has special hours',async()=>{
      const service=voyage(48);
      await done(hours({for:'services',service_ids:[service],departures:['08:00'],departure_days:['thursday']}));
      expect(await fortnight(service)).toEqual(['thursday 08:00','thursday 08:00']);
      // New Year's Day is short, and only the trip that leaves the day before does not fit any more.
      await done(hours({for:'business',special_dates:{'2027-01-01':'09:00-13:00'}}));
      expect(card().warnings).toEqual([]);
      expect(rows()).toContain('Start times on Thu, Dec 31, 2026, as long as nothing is booked: "Island package" 8:00 AM -> "Island package" none');
      expect([await offered(service,'2026-12-31'),await offered(service,'2027-01-07')]).toEqual(['','08:00']);
      // Other departures are still compared with a week that says something.
      expect(await hours({for:'services',service_ids:[service],departures:['09:00'],departure_days:['wednesday']})).toMatchObject(refusal('Until now 8:00 AM.'));
    });
    it('of two seasons on one boat do not meet when their package dates never do',async()=>{
      const summer=voyage(72),resourceId=business.state.inventory.resources[0]!.id;
      const winter=business.addService({name:'Winter package',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:4320,resourceId});
      const leave=async(id:string,time:string)=>{await done(hours({for:'services',service_ids:[id],departures:[time],departure_days:['friday'],book_ahead_days:365}));return card().warnings;};
      const dates=(service_id:string,first_day:string,last_day:string)=>done(talk.use('propose_package_dates',{service_id,dates:{first_day,last_day}}));
      await leave(summer,'08:00');
      await dates(summer,'2027-06-01','2027-08-31');
      expect(await leave(winter,'08:00')).toEqual([expect.stringMatching(/^"Winter package" and "Island package" use the same boat or guide/)]);
      await dates(winter,'2027-12-01','2027-12-31');
      expect(await leave(winter,'09:00')).toEqual([]);
      await dates(winter,'2027-08-15','2027-12-31');
      expect(await leave(winter,'08:00')).toHaveLength(1);
    });
    it('of a season that is over, or that ends on the day another one begins, never need the boat of the others',async()=>{
      open('TOURS_EXPERIENCES',{},'2027-03-20T15:00:00.000Z');
      const summer=voyageLater('Summer package',72),resourceId=business.state.inventory.resources[0]!.id,autumn=business.addService({name:'Autumn package',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:4320,resourceId});
      const leave=async(id:string,time:string,...departure_days:string[])=>{await done(hours({for:'services',service_ids:[id],departures:[time],departure_days,book_ahead_days:365}));return card().warnings;};
      const dates=(service_id:string,first_day:string,last_day:string)=>done(talk.use('propose_package_dates',{service_id,dates:{first_day,last_day}}));
      await leave(summer,'08:00','friday');
      await leave(autumn,'08:00','friday');
      await dates(summer,'2027-06-01','2027-08-31');
      await dates(autumn,'2027-08-31','2027-10-31');
      // The last summer trip is back on Monday, August 30, and the first autumn trip leaves on Friday, September 3.
      expect(await leave(autumn,'09:00','friday')).toEqual([]);
      // With a day in common on which both are out, they meet.
      await dates(autumn,'2027-08-27','2027-10-31');
      expect(await leave(autumn,'08:00','friday')).toEqual([expect.stringMatching(/^"Autumn package" and "Summer package" use the same boat or guide/)]);
      // Limits that are taken away bring the summer into the autumn, which only that card can say.
      await dates(autumn,'2027-11-01','2027-12-31');
      expect(card().warnings).toEqual([]);
      await done(talk.use('propose_package_dates',{service_id:autumn,dates:null}));
      expect(card().warnings).toEqual(['"Autumn package" and "Summer package" use the same boat or guide, and some of their trips overlap. While seats are free, guests can still book them. Set departures that never overlap.']);
      expect([await offered(summer,'2027-07-02'),await offered(autumn,'2027-07-02')]).toEqual(['08:00','08:00']);
      // Next year nobody can book the summer of this one.
      business.now='2027-10-02T15:00:00.000Z';
      expect(await leave(autumn,'09:00','friday')).toEqual([]);
    });
    it('through a night on which the clocks change are named, with the hours that put it right',async()=>{
      open('TOURS_EXPERIENCES',{},'2027-03-01T15:00:00.000Z');
      business.openWeekdays();
      business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
      const sail=business.addService({name:'Night sail',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:480,resourceId:business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12})});
      const input={for:'services',service_ids:[sail],departures:['22:00'],departure_days:['saturday'],prep_minutes:30,book_ahead_days:365},drafted=await hours(input);
      expect(card().consequences).toEqual(expect.arrayContaining(['"Night sail" cannot be booked for 10:00 PM on Sat, Mar 13, 2027. The clocks go forward while it is under way, so it would end after its hours.',
        '"Night sail" can also be booked for 10:30 PM and 11:00 PM on Sat, Nov 6, 2027. The clocks go back while it is under way.']));
      const right={'2027-03-14':'00:00-07:00','2027-11-07':'00:00-05:00'};
      expect(drafted.next).toContain('To put that right, propose special_dates '+JSON.stringify(right)+' for "Night sail" with for: services.');
      await done(Promise.resolve(drafted));
      expect(await Promise.all(['2027-03-06','2027-03-13','2027-11-06'].map(date=>offered(sail,date)))).toEqual(['22:00','','22:00 22:30 23:00']);
      await done(hours({for:'services',service_ids:[sail],special_dates:right}));
      expect(await Promise.all(['2027-03-06','2027-03-13','2027-03-14','2027-11-06','2027-11-07'].map(date=>offered(sail,date)))).toEqual(['22:00','22:00','','22:00','']);
      // Once it is right nobody hears of it again.
      const again=await hours({...input,notice:'3 hours'});
      expect([card().consequences.filter(text=>text.includes('clocks')),again.next??'']).toEqual([[],expect.not.stringContaining('special_dates')]);
    });
    it('through such a night say why where no other hours help, and what helps when the trip ends at midnight',async()=>{
      const around=async(timezone:string,durationMinutes:number,departure:string)=>{
        open('TOURS_EXPERIENCES',{timezone},'2027-03-01T15:00:00.000Z');
        business.openWeekdays();
        business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
        const sail=business.addService({name:'Night sail',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes,resourceId:business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12})});
        const drafted=await hours({for:'services',service_ids:[sail],departures:[departure],departure_days:['saturday'],book_ahead_days:365}),said=card().consequences.filter(line=>/clock/.test(line));
        return {sail,said,next:drafted.next??'',drafted};
      };
      // In Cuba the clocks go forward at midnight, so Saturday has no end and Sunday no beginning.
      const cuba=await around('America/Havana',240,'22:00');
      expect(cuba.said).toEqual(['Sat, Mar 13, 2027','Sat, Nov 6, 2027'].map(day=>'"Night sail" cannot be booked for 10:00 PM on '+day+
        '. The clock changes then. Opening hours cannot begin or end during the change.'));
      expect(cuba.next).not.toContain('put that right');
      await done(Promise.resolve(cuba.drafted));
      expect(await Promise.all(['2027-03-06','2027-03-13','2027-11-06'].map(date=>offered(cuba.sail,date)))).toEqual(['22:00','','']);
      // Two whole days: with the lost hour the trip needs one hour of Monday.
      const days=await around('America/New_York',2880,'00:00');
      expect(days.said).toEqual(['"Night sail" cannot be booked for 12:00 AM on Sat, Mar 13, 2027. The clocks go forward while it is under way, so it would end after its hours.']);
      const right={'2027-03-15':'00:00-01:00'};
      expect(days.next).toContain('propose special_dates '+JSON.stringify(right)+' for "Night sail"');
      await done(Promise.resolve(days.drafted));
      await done(hours({for:'services',service_ids:[days.sail],special_dates:right}));
      expect(await Promise.all(['2027-03-13','2027-11-06'].map(date=>offered(days.sail,date)))).toEqual(['00:00','00:00']);
    });
    it('can also leave at a time and on a day nobody named, when the clocks go back, and that is said for every service',async()=>{
      open('TOURS_EXPERIENCES',{},'2027-10-04T15:00:00.000Z');
      business.openWeekdays();
      business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
      const boat=()=>business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12}),sail=(name:string)=>business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:480,resourceId:boat()});
      const late=sail('Night crossing'),drafted=await hours({for:'services',service_ids:[late],departures:['23:00'],departure_days:['saturday'],book_ahead_days:60});
      expect(card().consequences).toContain('"Night crossing" can also be booked for 12:00 AM on Sun, Nov 7, 2027. The clocks go back while it is under way.');
      const right={'2027-11-07':'00:00-06:00','2028-03-12':'00:00-08:00'};
      expect(drafted.next).toContain('To put that right, propose special_dates '+JSON.stringify(right)+' for "Night crossing" with for: services.');
      await done(Promise.resolve(drafted));
      expect([await offered(late,'2027-11-06'),await offered(late,'2027-11-07')]).toEqual(['23:00','00:00']);
      await done(hours({for:'services',service_ids:[late],special_dates:right}));
      expect([await offered(late,'2027-11-06'),await offered(late,'2027-11-07')]).toEqual(['23:00','']);
      // Seven alike are said in one sentence, and the hours that help go to all of them.
      const many=[1,2,3,4,5,6,7].map(n=>sail('Sail '+n)),all=await hours({for:'services',service_ids:many,departures:['22:00'],departure_days:['saturday'],prep_minutes:30,book_ahead_days:60}),said=card().consequences.filter(line=>/clocks/.test(line)),who='"Sail 1", "Sail 2", "Sail 3", "Sail 4", "Sail 5", "Sail 6" and "Sail 7"';
      expect(said).toEqual([who+' can also be booked for 10:30 PM and 11:00 PM on Sat, Nov 6, 2027. The clocks go back while they are under way.',
        who+' cannot be booked for 10:00 PM on Sat, Mar 11, 2028. The clocks go forward while they are under way, so they would end after their hours.']);
      expect(all.next).toContain('propose special_dates {"2027-11-07":"00:00-05:00","2028-03-12":"00:00-07:00"} for '+JSON.stringify(many)+' with for: services.');
    });
    it('are compared with trips on the days after them, for the same boat',async()=>{
      const service=voyage(72),resourceId=business.state.inventory.resources[0]!.id;
      const day=business.addService({name:'Day trip',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:240,resourceId});
      await done(hours({for:'services',service_ids:[service],departures:['08:00'],departure_days:['friday']}));
      const leave=async(departure_days:string[],time='10:00')=>{
        await hours({for:'services',service_ids:[day],departures:[time],departure_days});
        talk.reject(talk.proposals.length);
        return card().warnings;
      };
      const both='"Day trip" and "Island package" use the same boat or guide, and some of their trips overlap. While seats are free, guests can still book them. '+
        'Set departures that never overlap.';
      expect([await leave(['sunday']),await leave(['monday'],'07:00')]).toEqual([[both],[both]]);
      expect([await leave(['tuesday','wednesday','thursday']),await leave(['monday'])]).toEqual([[],[]]);
      // The other way round, and a trip that could leave again while it is still away.
      await done(hours({for:'services',service_ids:[day],departures:['10:00'],departure_days:['tuesday','sunday']}));
      await hours({for:'services',service_ids:[service],departures:['09:00'],departure_days:['friday']});
      expect(card().warnings).toEqual([both.replace('"Day trip" and "Island package"','"Island package" and "Day trip"')]);
      const again=business.addService({name:'Two nights',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:2880,resourceId:business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12})});
      await hours({for:'services',service_ids:[again],start_every_minutes:1440});
      expect(card().warnings).toEqual(['"Two nights" can start once a day, but takes 2 days. While seats are free, guests can book start times that overlap, for the same boat or guide. '+
        'If it leaves at fixed times, those have to be set as departures.']);
    });
    it('need a boat that is there day and night',async()=>{
      const service=voyage(72),boat=business.state.inventory.resources[0]!.id;
      await done(hours({for:'units',unit_ids:[boat],days:{sunday:'08:00-20:00'}}));
      const refused=await hours({for:'services',service_ids:[service],departures:['08:00'],departure_days:['friday']});
      expect(refused).toMatchObject(refusal('On Friday no unit of "Island package" is available that long.'));
      expect(refused).toMatchObject(refusal(NIGHTS));
    });
    it('never open more than what the owner named, also when the next day is open from midnight on',async()=>{
      const service=voyage(16);
      await done(hours({for:'services',service_ids:[service],days:CLOCK,start_every_minutes:60}));
      // Until midnight on Friday and open on Saturday, the boat could leave at 9 as well.
      expect(await hours({for:'services',service_ids:[service],departures:['08:00'],departure_days:['friday']})).toMatchObject(refusal(
        /^Together with the hours of the days around it, Friday would start at 8:00 AM to 11:00 PM, every hour instead of 8:00 AM\. Close the day before or after it/));
    });
  });
  it('need a boat that is there as long',async()=>{
    const service=tour(),boat=business.state.inventory.resources[0]!.id;
    await done(hours({for:'units',unit_ids:[boat],days:{saturday:'12:00-20:00'}}));
    expect(await hours({for:'services',service_ids:[service],departures:['10:00','14:00']})).toMatchObject(refusal('On Saturday no unit of "Sunset tour" is available that long.'));
    // One of several is enough.
    const categoryId=business.addCategory('Speedboats'),[first]=[1,2].map(n=>business.addUnit({name:'Swift '+n,kind:'vessel',categoryId}));
    const charter=business.addService({name:'Charter',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:180,capacity:6,categoryId});
    await done(hours({for:'units',unit_ids:[first],days:{saturday:'12:00-20:00'}}));
    await done(hours({for:'services',service_ids:[charter],departures:['10:00','14:00']}));
    expect(await offered(charter,SATURDAY)).toBe('10:00 14:00');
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
      '"Standard clean" can take at most 3 at the same time because of the units it uses, so more would do nothing. Raise the number of that unit with propose_unit_changes'));
    await done(hours({for:'services',service_ids:[service],at_the_same_time:3}));
    expect(rows()).toEqual(['Bookings at the same time: 2 -> 3']);
    expect(await offered(service,MONDAY)).toBe('09:00 11:00 13:00 15:00');
  });
  it('grows with another crew when the crews are in a category',async()=>{
    open();
    const categoryId=business.addCategory('Crews'),service=business.addService({categoryId});
    business.addUnit({name:'Our team',mode:'pooled',capacity:2,categoryId});
    business.openWeekdays(service);
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:3})).toMatchObject(refusal('Add another one with propose_new_units first.'));
    business.addUnit({name:'Second team',mode:'pooled',capacity:1,categoryId});
    await done(hours({for:'services',service_ids:[service],at_the_same_time:3}));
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
  it('is never more than the seats of the boat, also while it is out of the water',async()=>{
    open('TOURS_EXPERIENCES');
    const resourceId=business.addUnit({name:'Small boat',kind:'vessel',mode:'pooled',capacity:8,active:false});
    const service=business.addService({name:'Sunset tour',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:180,resourceId});
    await done(hours({for:'business',days:WEEKDAYS,service_ids:['all']}));
    expect(rows(1)).toContain('Places at the same time: - -> 8');
    expect(card().consequences).toContain('"Sunset tour" still cannot be booked. Everything it needs is switched off or out of service: "Small boat".');
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:10})).toMatchObject(refusal('at most 8 at the same time because of the units it uses'));
  });
  it('is no rule for rentals, where the units decide',async()=>{
    expect(await hours({for:'services',service_ids:[running('EVENT_RENTAL')],at_the_same_time:2})).toMatchObject(refusal('depends on its units, so leave out at_the_same_time'));
  });
});

describe('bookings that are in the way',()=>{
  it('of shorter hours are named, and a cancellation that already waits counts',async()=>{
    const service=running('HOUSEKEEPING'),booking=book(service,MONDAY+'T15:00'),later={for:'business',days:{monday:'09:00-16:00'}};
    expect(await hours(later)).toMatchObject(refusal('These bookings would be outside the new hours: '+booking.reference+' of Maria Lopez (Mon, Dec 28, 2026, 3:00 PM). It has to be moved or cancelled first. '+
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
    expect(await hours({for:'services',service_ids:[service],notice:'5 hours'})).toMatchObject({failed:false});
  });
  it.each([['prep_minutes',15],['cleanup_minutes',15],['travel_minutes',15]])('keep %s as it is until they are over',async(rule,minutes)=>{
    const service=running('HOUSEKEEPING'),booking=book(service,MONDAY+'T10:00');
    expect(await hours({for:'services',service_ids:[service],[rule]:minutes})).toMatchObject(refusal('The times for preparation, cleanup and travel of "Standard clean" cannot change '+
      'while it has bookings: '+booking.reference+' of Maria Lopez (Mon, Dec 28, 2026, 10:00 AM). With the time between two bookings, this is possible from Mon, Dec 28, 2026, 12:00 PM on.'));
    expect(await hours({for:'services',service_ids:[service],notice:'5 hours'})).toMatchObject({failed:false});
  });
  it('keep the number at the same time from going down, not from going up',async()=>{
    const service=running('HOUSEKEEPING');
    book(service,MONDAY+'T10:00');
    await done(hours({for:'services',service_ids:[service],at_the_same_time:2}));
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:1})).toMatchObject(refusal('cannot take fewer bookings or guests at the same time while it has bookings'));
  });
  it('keep their crew as long as planned when they are finished early or paid back, but not when they are cancelled',async()=>{
    const service=running('HOUSEKEEPING'),crew=business.state.inventory.resources[0]!.id,now={what:'units',unit_ids:[crew],from:TODAY};
    business.state.calendar.schedules[1]!.policy!.cleanupMinutes=30;
    const early=book(service,TODAY+'T08:00',{state:'completed',phase:'COMPLETED',actions:['note']});
    expect(await close(now)).toMatchObject(refusal(early.reference+' of Maria Lopez (Thu, Dec 24, 2026, 8:00 AM) is over. '+
      'With the time between two bookings, this is possible from Thu, Dec 24, 2026, 10:30 AM on.'));
    // Without a crew nothing is reserved any more.
    early.resourceId=null;
    expect(await close(now)).toMatchObject({failed:false});
    const paidBack=book(service,MONDAY+'T10:00',{state:'refunded',actions:['note']});
    book(service,MONDAY+'T10:00',{state:'cancelled',phase:'CANCELLED',actions:['note']});
    expect(await close({...now,from:MONDAY})).toMatchObject(refusal(new RegExp('^'+paidBack.reference+' of Maria Lopez \\(Mon, .* is not over yet\\. .*from Mon, Dec 28, 2026, 12:30 PM on\\.$')));
  });
  it('for a rental are only pickup and return',async()=>{
    const service=running('VEHICLE_RENTAL'),booking=book(service,MONDAY+'T10:00',{days:3,resourceId:business.state.inventory.resources[0]!.id});
    for(const days of [{wednesday:'closed'},{monday:'10:00-17:00'},{thursday:'09:00-10:00'}])expect(await hours({for:'business',days})).toMatchObject({failed:false});
    for(const days of [{thursday:'closed'},{thursday:'10:30-17:00'},{thursday:'09:00-09:30'},{monday:'10:30-17:00'},{monday:'09:00-10:00'}])
      expect(await hours({for:'business',days})).toMatchObject(refusal(booking.reference));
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
    // What the server says is kept, so it never has the name of a customer.
    expect(await talk.approve(2)).toEqual({outcome:'failed',message:'These bookings would be outside the new hours: '+booking.reference+' (Sat, Dec 26, 2026, 10:00 AM). '+
      'It has to be moved or cancelled first.'});
    expect(saved('business')!.windows).toHaveLength(6);
  });
});

describe('a business that is closed for months',()=>{
  const season=(from=FRIDAY,to='2027-03-31')=>done(close({what:'business',from,to,label:'Winter break',vehicles_may_stay_out:false}));
  it('is still told that trips overlap for one boat, by the card for hours and by the one for a longer tour',async()=>{
    open('TOURS_EXPERIENCES');
    const service=OFFER.TOURS_EXPERIENCES(),setup={for:'business',days:EVERY_DAY,service_ids:['all'],book_ahead_days:180};
    talk=new PracticeConversation(business,[schedule,catalog]);
    await season();
    const drafted=await hours({...setup,start_every_minutes:60});
    expect(card().warnings).toEqual([expect.stringMatching(/^"Sunset tour" can start every hour, but takes 3 hours\. While seats are free, guests can book start times that overlap/)]);
    expect(drafted.next).toContain('Ask the owner when "Sunset tour" leaves');
    // The start times on the card are those of the first day that is open.
    expect(rows(1).at(-1)).toBe('Start times on Thu, Apr 1, 2027, as long as nothing is booked: - -> 9:00 AM, 10:00 AM, 11:00 AM, 12:00 PM, 1:00 PM, 2:00 PM');
    talk.reject(talk.proposals.length);
    await done(hours({...setup,start_every_minutes:180}));
    expect(card().warnings).toEqual([]);
    const result=await talk.use('propose_service_changes',{changes:[{service_id:service,duration_minutes:240}]});
    expect(card().warnings).toEqual(['Trips of "Sunset tour" then overlap, for the same boat or guide. While seats are free, guests can still book them.']);
    expect(result.next).toContain('Until now it could start at ["09:00","12:00"].');
  });
  it('is not told that something can never be booked, and neither is one that only opens on single dates',async()=>{
    const service=running('HOUSEKEEPING');
    await season();
    await hours({for:'services',service_ids:[service],notice:'1 day',book_ahead_days:180});
    expect(card().warnings).toEqual([]);
    open('EVENT_RENTAL');
    const tent=rental('Tent',{kind:'equipment'}),dates={'2027-07-03':'10:00-18:00','2027-07-04':'10:00-18:00'};
    await done(hours({for:'business',special_dates:dates,service_ids:[tent],book_ahead_days:300}));
    expect(card().warnings).toEqual([]);
    const fits=async()=>{const calendar=await business.port().calendar!.read(null,1);return fitsItsHours(calendar,calendar.inventory.services[0]!);};
    expect(await fits()).toBe(true);
    // Nobody can bring it back when only one of the dates is left, and no closure is to blame.
    await season('2027-07-01','2027-07-31');
    await hours({for:'business',special_dates:{'2027-07-04':'remove'}});
    expect(card().warnings).toEqual([expect.stringMatching(/^With these hours "Tent" cannot be booked at all\. (?!.*Winter)/)]);
    business.state.calendar.schedules[0]!.special.pop();
    expect(await fits()).toBe(false);
  });
});

describe('a change of services or units',()=>{
  /** What the card says about start times, whatever else is on it. */
  async function warned(tool:string,change:object){
    expect(await talk.use(tool,{changes:[change]})).toMatchObject({failed:false});
    talk.reject(talk.proposals.length);
    return card().warnings.filter(line=>/ then /.test(line));
  }
  const never=(name:string,why='no longer fits into its hours')=>'"'+name+'" then '+why+', so nobody can book it.';
  function start(type:BusinessType){open(type);talk=new PracticeConversation(business,[schedule,catalog]);}
  it('names a rental that nobody could bring back any more, and none that nobody could before',async()=>{
    start('EVENT_RENTAL');
    const service_id=rental('Tent',{kind:'equipment'},{maxPeriods:7});
    business.openWeekdays(service_id);
    business.state.calendar.schedules[0]!.windows=[1,5].map(weekday=>({weekday,startMinute:540,endMinute:1020}));
    const terms=(rent:object)=>warned('propose_service_changes',{service_id,rental:rent});
    expect([await terms({maximum:2}),await terms({maximum:3}),await terms({deposit:'50'})]).toEqual([[never('Tent')],[],[]]);
    business.state.inventory.services[0]!.rental!.maxPeriods=1;
    expect(await terms({maximum:2})).toEqual([]);
    // Switched on again it is worth a word.
    business.state.inventory.services[0]!.active=false;
    expect(await warned('propose_service_changes',{service_id,active:true})).toEqual([never('Tent','does not fit into its hours')]);
  });
  it('names the start times that are lost with a crew, and who is left',async()=>{
    start('HOUSEKEEPING');
    const categoryId=business.addCategory('Crews'),[team,morning]=['Our team','Morning team'].map(name=>business.addUnit({name,categoryId})),service=business.addService({categoryId});
    business.openWeekdays(service);
    keepsHours(morning!,540,720);
    const lost='"Standard clean" can then no longer start at 11:00 AM, 12:00 PM, 1:00 PM, 2:00 PM and 3:00 PM, because "Morning team" has its own hours.';
    expect([await warned('propose_unit_changes',{unit_id:team,active:false}),await warned('propose_unit_changes',{unit_id:team,maintenance:true}),
      await warned('propose_unit_changes',{unit_id:morning,active:false}),await warned('propose_unit_changes',{unit_id:team,name:'Red team'})]).toEqual([[lost],[lost],[],[]]);
    business.state.inventory.services[0]!.durationMinutes=240;
    expect(await warned('propose_unit_changes',{unit_id:team,active:false})).toEqual([never('Standard clean','no longer fits into the hours of "Morning team"')]);
    // Nobody can book it while the only crew is away, so nothing is lost when that one comes back with its short hours.
    Object.assign(business.state.inventory.services[0]!,{durationMinutes:120,categoryId:null,resourceId:morning});
    business.state.inventory.resources[1]!.maintenance=true;
    expect(await warned('propose_unit_changes',{unit_id:morning,maintenance:false})).toEqual([]);
  });
  it('names what does not fit into the hours when it is switched on, or lost its boat to another one on some days',async()=>{
    start('HOUSEKEEPING');
    const service_id=business.addService({name:'Move-out clean',durationMinutes:480,active:false});
    business.openWeekdays(service_id);
    expect(await warned('propose_service_changes',{service_id,active:true})).toEqual([]);
    business.state.calendar.schedules[0]!.windows.forEach(window=>{window.endMinute=780;});
    expect(await warned('propose_service_changes',{service_id,active:true})).toEqual([never('Move-out clean','does not fit into its hours')]);
    start('TOURS_EXPERIENCES');
    const tour=OFFER.TOURS_EXPERIENCES(),old=business.addUnit({name:'Old boat',kind:'vessel',mode:'pooled',capacity:12});
    business.openWeekdays(tour);
    keepsHours(old,540,720,[1,2]);
    business.state.calendar.schedules[1]!.policy!.slotIntervalMinutes=240;
    expect(await warned('propose_service_changes',{service_id:tour,unit_id:old})).toEqual(
      ['"Sunset tour" can then no longer start at 1:00 PM and at 9:00 AM on Wednesdays, Thursdays and Fridays, because "Old boat" has its own hours.']);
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
  it('waits for others only as far as it depends on them',async()=>{
    const service=running('HOUSEKEEPING');
    await hours({for:'business',days:{friday:'09:00-15:00'}});
    await hours({for:'services',service_ids:[service],notice:'3 hours'});
    await hours({for:'services',service_ids:[service],days:{monday:'closed'}});
    // The week of a service begins with that of the business. Its notice has nothing to do with it.
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(saved('service',service)!.windows.at(-1)).toEqual({weekday:5,startMinute:540,endMinute:900});
  });
  it('with start times on its card waits for the units, the services and the hours they come from, and for nothing else',async()=>{
    const service=running('HOUSEKEEPING'),other=business.addService({name:'Windows'}),crew=business.state.inventory.resources[0]!.id;
    business.openWeekdays(service,other);
    talk=new PracticeConversation(business,[schedule,catalog]);
    const every=(id:string,start_every_minutes:number)=>hours({for:'services',service_ids:[id],start_every_minutes});
    expect(await hours({for:'units',unit_ids:[crew],days:{friday:'12:00-17:00'}})).not.toHaveProperty('decidedAfter');
    expect(await every(service,30)).toMatchObject({decidedAfter:[1]});
    expect(rows().at(-1)).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: 12:00 PM, 1:00 PM, 2:00 PM, 3:00 PM -> 12:00 PM to 3:00 PM, every 30 minutes');
    // The rules of one service have nothing to do with another one. The hours of the business show both.
    expect(await every(other,30)).toMatchObject({decidedAfter:[1]});
    expect(await hours({for:'business',days:{friday:'09:00-14:00'}})).toMatchObject({decidedAfter:[1,2,3]});
    talk.proposals.forEach(({number})=>talk.reject(number));
    await talk.use('propose_service_changes',{changes:[{service_id:service,duration_minutes:60}]});
    expect(await every(service,30)).toMatchObject({decidedAfter:[5]});
    await talk.use('propose_unit_changes',{changes:[{unit_id:crew,capacity:4}]});
    expect(await hours({for:'services',service_ids:[service],at_the_same_time:4})).toMatchObject({decidedAfter:expect.arrayContaining([7])});
    expect(await talk.approve(8)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
  });
  it('with start times on its card is outdated when the business opens differently on that day, and only then',async()=>{
    const service=running('HOUSEKEEPING'),shop=saved('business')!;
    await hours({for:'services',service_ids:[service],start_every_minutes:120});
    expect(rows()[1]).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: 9:00 AM to 3:00 PM, every hour -> 9:00 AM, 11:00 AM, 1:00 PM, 3:00 PM');
    shop.windows[0]!.endMinute=900;
    expect(await approve()).toMatchObject({outcome:'applied'});
    await hours({for:'services',service_ids:[service],start_every_minutes:60});
    shop.windows[4]!.endMinute=900;
    expect(await approve()).toMatchObject({outcome:'stale'});
    // Other hours that wait are decided first, because its start times count on them.
    await hours({for:'business',days:{friday:'09:00-13:00'}});
    await hours({for:'services',service_ids:[service],start_every_minutes:60});
    expect(rows()[1]).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: 9:00 AM, 11:00 AM -> 9:00 AM, 10:00 AM, 11:00 AM');
    expect(await talk.approve(4)).toMatchObject({outcome:'blocked'});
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
  it('fixes the time zone that waits, not the old one, and is decided after it',async()=>{
    open();
    talk=new PracticeConversation(business,[schedule,details]);
    await talk.use('propose_business_details',{time_zone:'America/Aruba'});
    await hours({for:'business',days:WEEKDAYS});
    expect(rows()).toContain('Time zone, fixed for good with this: - -> America/Aruba');
    await close({what:'business',from:MONDAY});
    expect(await talk.approve(2)).toMatchObject({outcome:'blocked'});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.settings).toMatchObject({timezone:'America/Aruba',timezoneLocked:true});
    expect(business.state.calendar.blocks[0]!.start).toBe(MONDAY+'T04:00:00.000Z');
  });
  it('says that it fixes the time zone also next to others that wait, because each of them can become the first',async()=>{
    open();
    talk=new PracticeConversation(business,[schedule,catalog]);
    const fixed='Time zone, fixed for good with this: - -> America/New_York';
    expect(await talk.use('propose_new_units',{units:[{name:'Crew 1'}]})).toMatchObject({failed:false});
    await hours({for:'business',days:WEEKDAYS});
    expect(rows()).toContain(fixed);
    await close({what:'business',from:MONDAY});
    expect(rows()).toContain(fixed);
    talk.reject(1);
    await talk.approveAll();
    await close({what:'business',from:TUESDAY});
    expect(rows()).toEqual(['Closed: - -> Tue, Dec 29, 2026, all day','Shown in your calendar as: - -> Closed']);
  });
  it('is taken back when the crews or the length of its service are corrected, and stays when only the price is',async()=>{
    open();
    talk=new PracticeConversation(business,[schedule,catalog]);
    const offer=(more:object)=>talk.use('propose_new_services',{services:[{name:'Standard clean',price:'120',duration_minutes:120,...more}],jobs_at_the_same_time:'price' in more?3:2,ref:'work'});
    const rules=()=>hours({for:'services',service_ids:['ref:work']});
    await offer({});
    await hours({for:'business',days:WEEKDAYS});
    await rules();
    expect(rows()).toContain('Bookings at the same time: - -> 2');
    expect(await offer({price:'120'})).toMatchObject({alsoTakenBack:[3]});
    await rules();
    expect(rows()).toContain('Bookings at the same time: - -> 3');
    expect(rows().at(-1)).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: - -> 9:00 AM to 3:00 PM, every 30 minutes');
    expect(await offer({price:'130'})).not.toHaveProperty('alsoTakenBack');
    expect(await offer({price:'130',duration_minutes:240})).toMatchObject({alsoTakenBack:[5]});
    await rules();
    expect(rows().at(-1)).toBe('Start times on Fri, Dec 25, 2026, as long as nothing is booked: - -> 9:00 AM to 1:00 PM, every 30 minutes');
    await talk.approveAll();
    expect(await offered(business.state.inventory.services[0]!.id,FRIDAY)).toMatch(/^09:00 .* 13:00$/);
  });
  it('is outdated when a crew joins or a service takes longer before it is approved, if its card counts on that',async()=>{
    open();
    const categoryId=business.addCategory('Crews'),service=business.addService({categoryId}),join=()=>business.addUnit({name:'Crew '+business.state.inventory.resources.length,mode:'pooled',capacity:1,categoryId});
    for(let n=0;n<3;n++)join();
    business.openWeekdays(service);
    await hours({for:'services',service_ids:[service],at_the_same_time:3});
    await hours({for:'services',service_ids:[service],notice:'3 hours'});
    join();
    expect(await talk.approve(1)).toMatchObject({outcome:'stale'});
    expect(await talk.approve(2)).toMatchObject({outcome:'applied'});
    // The card of the business names the start times of its services.
    await hours({for:'business',days:{saturday:'10:00-14:00'}});
    await hours({for:'business',days:{sunday:'10:00-10:30'}});
    business.state.inventory.services[0]!.durationMinutes=180;
    expect(await talk.approve(3)).toMatchObject({outcome:'stale'});
    expect(await talk.approve(4)).toMatchObject({outcome:'applied'});
  });
  it('asks once for the drive between two customers, where somebody goes to them',async()=>{
    const drive='No time is kept free between two jobs, for example for the drive from one customer to the next.',
      mobile={mode:'CONFIGURABLE_PACKAGE' as const,detailing:{serviceMode:'Mobile' as const,serviceArea:'Miami, FL',mobileSurcharge:0,vehicles:[{id:'car',label:'Car',multiplierBp:10000}]}};
    const says=async(input={})=>{const {next=''}=await hours({for:'business',days:WEEKDAYS,service_ids:['all'],...input});return [card().consequences.includes(drive),/drive between two customers/.test(next)];};
    open('AUTO_DETAILING');
    const service=OFFER.AUTO_DETAILING();
    expect(await says()).toEqual([false,false]);
    talk.reject(1);
    Object.assign(business.state.inventory.services[0]!,mobile);
    expect(await says()).toEqual([true,true]);
    talk.reject(2);
    expect(await says({cleanup_minutes:0})).toEqual([false,false]);
    await approve();
    // The owner has decided by then, and a new service takes over the rules of the others.
    business.addService({name:'Wash',...mobile});
    expect(await says({service_ids:[business.state.inventory.services.find(({id})=>id!==service)!.id],days:undefined})).toEqual([false,false]);
  });
  it('leads to the booking form, unless one waits already or could never be used',async()=>{
    open();
    talk=new PracticeConversation(business,[schedule,catalog,formTools]);
    const hint='The booking form comes next: propose_booking_form.',week={for:'business',days:WEEKDAYS,service_ids:['ref:clean'],cleanup_minutes:30,ref:'week'};
    await talk.use('propose_new_services',{services:[{name:'Standard clean',price:'120',duration_minutes:120}],jobs_at_the_same_time:1,ref:'clean'});
    expect(await hours(week)).toMatchObject({next:hint});
    expect(await talk.use('propose_booking_form',{service_ids:['ref:clean']})).toMatchObject({failed:false,proposal:3});
    expect(await hours({...week,notice:'1 day'})).not.toHaveProperty('next');
    // The service exists by now, but the card of the form still has the name it had before.
    await talk.approve(1);
    expect(await hours({...week,notice:'2 days'})).not.toHaveProperty('next');
    expect(card().consequences).toContain('Customers cannot book a service before its booking form is published.');
  });
  it.each<[BusinessType,Record<string,string>,string]>([['EQUIPMENT_RENTAL',{ageRule:'Yes'},'saved driver rules do not match'],['EVENT_RENTAL',{minimumAge:'20'},'saved driver rules do not match'],
    ['TOURS_EXPERIENCES',{paymentPolicy:'Deposit'},'only be booked on a website with full payment'],['VEHICLE_RENTAL',{ageRule:''},'an answer about the minimum driver age']])(
    'promises no bookings on a website where they are not possible: %s',async(type,answers,reason)=>{
      open(type);
      Object.assign(business.answers,answers);
      const service=OFFER[type]();
      expect(await hours({for:'business',days:WEEKDAYS,service_ids:['all'],...(type==='TOURS_EXPERIENCES'?{departures:['10:00']}:{})})).not.toHaveProperty('next');
      expect(card().consequences.join(' ')).toContain(reason);
      expect(card().consequences.join(' ')).not.toMatch(/before its booking form|[Cc]ustomers can/);
      await approve();
      expect((await talk.use('check_availability',{service_id:service,date:MONDAY})).note).toContain(reason);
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
    expect(card().consequences).toContain('It takes no booking form offline, and bookings outside this time stay as they are.');
    expect(await form()).toMatchObject({current:true,site:{current:true}});
  });
  it('warns when nothing could be booked any more, with the reason',async()=>{
    running('HOUSEKEEPING');
    await hours({for:'business',days:Object.fromEntries(Object.keys(WEEKDAYS).map(day=>[day,'09:00-10:00']))});
    expect(card().warnings).toEqual(['With these hours "Standard clean" cannot be booked at all. With the time around it, it does not fit into the opening hours.']);
  });
  it('says so of a service the owner named that already has these rules',async()=>{
    running('HOUSEKEEPING');
    const crew=business.state.inventory.resources[0]!.id,long=business.addService({name:'Day and night clean',durationMinutes:1440,resourceId:crew}),short=business.addService({name:'Window clean',resourceId:crew});
    await done(hours({for:'services',service_ids:[long]}));
    await hours({for:'services',service_ids:['all']});
    expect(last().steps.map(({command})=>(command as {targetId:string}).targetId)).toEqual([short]);
    expect(card().warnings).toEqual(['With these hours "Day and night clean" cannot be booked at all. With the time around it, it does not fit into the opening hours.']);
    // Nobody asked about it here.
    talk.reject(talk.proposals.length);
    await hours({for:'services',service_ids:[short]});
    expect(card().warnings).toEqual([]);
  });
  it('warns when no rental fits into the hours, neither the shortest nor a longer one',async()=>{
    open('EQUIPMENT_RENTAL');
    const service=rental('Excavator',{kind:'equipment'},{minPeriods:3,maxPeriods:6}),warnings=async(days:object)=>{await hours({for:'business',days,service_ids:[service]});talk.reject(talk.proposals.length);return card().warnings;};
    expect(await warnings({monday:'09:00-17:00'})).toEqual(['With these hours "Excavator" cannot be booked at all. It would come back on Thu, Dec 31, 2026, 9:00 AM. It is closed then.']);
    business.state.inventory.services[0]!.rental!.maxPeriods=7;
    expect(await warnings({monday:'09:00-17:00'})).toEqual([]);
    await hours({for:'business',days:{monday:'09:00-17:00',thursday:'09:00-17:00'},service_ids:[service]});
    expect(card().warnings).toEqual([]);
    expect(rows(1).at(-1)).toBe('Pickup times on Mon, Dec 28, 2026, for the shortest rental and as long as nothing is booked: - -> 9:00 AM to 4:00 PM, every hour');
  });
  it('shows start times on a day on which something changes for customers, or none at all',async()=>{
    const service=running('HOUSEKEEPING'),fresh=business.addService({name:'Windows'});
    await done(close({what:'services',service_ids:[service,fresh],from:FRIDAY,to:SATURDAY}));
    await done(hours({for:'services',service_ids:[fresh]}));
    expect(rows().at(-1)).toMatch(/^Start times on Mon, Dec 28, 2026, as long as nothing is booked: - -> /);
    // It is closed on this Saturday, and the business on a part of this Monday.
    business.state.calendar.schedules.pop();
    await done(close({what:'business',from:MONDAY+'T15:00',to:MONDAY+'T17:00'}));
    const shown=async(days:object)=>{await hours({for:'business',days});talk.reject(talk.proposals.length);return rows().slice(1);};
    expect(await shown({saturday:'10:00-12:00'})).toEqual(['Start times on Sat, Jan 2, 2027, as long as nothing is booked: "Standard clean" none -> "Standard clean" 10:00 AM']);
    expect(await shown({monday:'14:00-17:00'})).toEqual(['Start times on Mon, Jan 4, 2027, as long as nothing is booked: "Standard clean" 9:00 AM to 3:00 PM, every hour -> "Standard clean" 2:00 PM, 3:00 PM']);
    await done(close({what:'services',service_ids:[service],from:FRIDAY,to:'2027-12-31'}));
    expect(await shown({saturday:'10:00-12:00'})).toEqual([]);
    expect(last().steps[0]!.command).not.toHaveProperty('starts');
  });
  it('shows no start times of something that cannot be booked anyway',async()=>{
    const service=running('HOUSEKEEPING'),broken=business.addService({name:'Windows',resourceId:business.addUnit({name:'Lift',kind:'equipment',maintenance:true})});
    business.openWeekdays(service,broken);
    await hours({for:'business',days:{saturday:'10:00-12:00'}});
    expect(rows()[1]).toBe('Start times on Sat, Dec 26, 2026, as long as nothing is booked: "Standard clean" none -> "Standard clean" 10:00 AM');
  });
  it('works where bookings and forms are not switched on',async()=>{
    const service=running('HOUSEKEEPING'),{calendar,settings,notes}=business.port();
    business.port=()=>({calendar:calendar!,settings:settings!,notes});
    await done(hours({for:'business',days:{saturday:'10:00-12:00'},service_ids:[service],notice:'2 hours'}));
    await done(close({what:'business',from:MONDAY}));
    expect(await talk.use('check_availability',{service_id:service,date:SATURDAY})).toEqual({failed:false,service:'Standard clean',time_zone:'America/New_York',
      days:[{date:SATURDAY,day:'Saturday',starts:['10:00']}]});
    expect(await talk.use('get_schedule')).toMatchObject({closures:[{label:'Closed'}]});
    // Without the settings nobody could say that the first entry fixes the time zone.
    business.port=()=>({calendar:calendar!,notes});
    expect([await hours({for:'business',days:WEEKDAYS}),await close({what:'business',from:TUESDAY})]).toMatchObject([refusal('There is no tool'),refusal('There is no tool')]);
    expect(await talk.use('get_schedule')).toMatchObject({failed:false});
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
  it('counts the steps that put booking forms back online, so that none is left offline',async()=>{
    open();
    const ids=Array.from({length:8},(_,n)=>business.addService({name:'Service '+n})),port=business.port();
    business.openWeekdays(...ids);
    for(const [n,serviceId] of ids.entries()){
      const base=async()=>{const {revision,inventoryRevision,calendarRevision}=await port.journey!.read(serviceId);return {serviceId,revision,inventoryRevision,calendarRevision};};
      const key=(step:number)=>'c0000000-0000-4000-8000-'+String(n*10+step).padStart(12,'0'),origin='https://sunny.example';
      await port.journey!.write({...await base(),action:'save',idempotencyKey:key(1),document:firstForm(serviceIn(business.state.inventory,serviceId),'HOUSEKEEPING')});
      const live=await port.journey!.write({...await base(),action:'publish',idempotencyKey:key(2),reviewedTimezone:'America/New_York'});
      await port.website!.write({action:'save',serviceId,revision:0,idempotencyKey:key(3),profile:{...FIRST_PROFILE,origin}});
      await port.website!.write({action:'install',serviceId,revision:1,idempotencyKey:key(4),installationId:live.installationId!,versionId:live.activeVersionId!});
    }
    const drafted=await hours({for:'services',service_ids:['all'],notice:'3 hours'});
    expect(card().steps).toHaveLength(18);
    expect(card().warnings.join(' ')).not.toContain('goes offline');
    expect(drafted.next).toContain('There was no room for 2 more services. Call this again for them: '+JSON.stringify(ids.slice(6)));
    expect(await hours({for:'services',service_ids:ids.slice(6),notice:'3 hours'})).toMatchObject({failed:false});
    await talk.approveAll();
    expect((await port.snapshot!.read()).forms.every(form=>form.current&&form.site!.current)).toBe(true);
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
    ['hours past midnight',()=>({for:'business',days:{friday:'20:00-02:00'}}),'What lies after midnight belongs to the next day, which can then have no other hours.'],
    ['words instead of hours',()=>({for:'business',days:{friday:'9 to 5'}}),'Friday: write the hours like 09:00-17:00.'],
    ['hours with a remark',()=>({for:'business',days:{friday:'09:00-17:00 by appointment'}}),'Friday: write the hours like 09:00-17:00.'],
    ['a time that does not exist',()=>({for:'business',days:{friday:'09:00-25:00'}}),'Friday: write the hours like 09:00-17:00.'],
    ['a date that is closed',()=>({for:'business',special_dates:{'2026-12-31':'closed'}}),'Special hours cannot close Thu, Dec 31, 2026. Use propose_closure for that.'],
    ['a date that is over',()=>({for:'business',special_dates:{'2026-12-23':'09:00-12:00'}}),'Wed, Dec 23, 2026 is over.'],
    ['no date',()=>({for:'business',special_dates:{'31.12.':'09:00-12:00'}}),'"31.12." is not a date.'],
    ['special hours that are not there',()=>({for:'business',special_dates:{'2026-12-31':'remove'}}),'There are no special hours on Thu, Dec 31, 2026 for the whole business. There are none at all.'],
    ['an opening in the hour that is skipped',()=>({for:'business',special_dates:{'2027-03-14':'02:30-10:00'}}),'On Sun, Mar 14, 2027 the clocks change, so 2:30 AM does not exist that day.'],
    ['a closing in the hour that comes twice',()=>({for:'business',special_dates:{'2027-11-07':'00:00-01:30'}}),'On Sun, Nov 7, 2027 the clocks change, so 1:30 AM happens twice that day.'],
    ['a business that follows itself',()=>({for:'business',days:{monday:'business hours'}}),'the business has no other hours to follow'],
    ['a service on a day the business is closed',()=>({...service(),days:{sunday:'10:00-12:00'}}),'On Sunday the business itself is closed, so "Standard clean" could not be booked then.'],
    ['a service outside the business hours',()=>({...service(),days:{monday:'17:00-20:00'}}),'On Monday the business itself is only open 9:00 AM - 5:00 PM'],
    ['a service before the business opens',()=>({...service(),days:{monday:'07:00-09:00'}}),'On Monday the business itself is only open 9:00 AM - 5:00 PM'],
    ['a service on a date the business is closed',()=>({...service(),special_dates:{'2026-12-27':'10:00-12:00'}}),'Give the business special hours on that date first.'],
    ['a service on a date after the business has closed',()=>({...service(),special_dates:{[MONDAY]:'17:00-19:00'}}),'On Mon, Dec 28, 2026 the business itself is only open 9:00 AM - 5:00 PM'],
    ['a service on a date before the business opens',()=>({...service(),special_dates:{[MONDAY]:'07:00-09:00'}}),'On Mon, Dec 28, 2026 the business itself is only open 9:00 AM - 5:00 PM'],
    ['a service that is never open',()=>({...service(),days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'closed']))}),'cannot be closed on every day of the week. Switch it off instead.'],
    ['a notice nobody understands',()=>({...service(),notice:'soon'}),'Write the notice like "90 minutes", "2 hours" or "3 days".'],
    ['a notice that is only half understood',()=>({...service(),notice:'2 hours on Sundays'}),'Write the notice like'],
    ['more notice than there are days',()=>({...service(),notice:'30 days',book_ahead_days:14}),'Minimum notice must be shorter than the booking horizon.'],
    ['rules without a service',()=>({for:'business',notice:'2 hours'}),'Booking rules and departures belong to services. Add service_ids, or ["all"].'],
    ['rules for a unit',()=>({...unit(),days:{monday:'closed'},notice:'2 hours'}),'Units only have hours.'],
    ['departures without a service',()=>({for:'business',departures:['10:00']}),'Booking rules and departures belong to services. Add service_ids, or ["all"].'],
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
    expect(await hours({for:'services',service_ids:[id],days:WEEKDAYS})).toMatchObject(refusal('The business has no opening hours yet. Give them in days with for: business.'));
    expect(await hours({for:'business',service_ids:[id],departures:['10:00']})).toMatchObject(refusal('The business has no opening hours yet. Give them in days'));
    // Its rules alone do not need them.
    expect(await hours({for:'services',service_ids:[id],notice:'2 hours'})).toMatchObject({failed:false});
    expect(card().consequences).toContain('"Standard clean" still cannot be booked. The business has no opening hours yet.');
    talk.reject(1);
    await hours({for:'business',days:WEEKDAYS});
    expect(await hours({for:'services',service_ids:[id],days:{friday:'closed'}})).toMatchObject({failed:false});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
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
      consequences:['Nobody can book anything that falls into this time, not even partly.','It takes no booking form offline, and bookings outside this time stay as they are.']});
    expect(rows()).toEqual(['Closed: - -> Fri, Dec 25, 2026 to Sat, Dec 26, 2026, all day','Shown in your calendar as: - -> Christmas']);
    expect(rows(1)[0]).toBe('Closed: - -> Thu, Dec 31, 2026, 12:00 PM to the end of Fri, Jan 1, 2027');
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
    expect(card().consequences[0]).toBe('Nothing new is booked on "Compact car 1" in this time, not even a rental that only passes through it.');
    expect(rows()).toEqual(['Maintenance: - -> Mon, Dec 28, 2026, 9:00 AM to 12:00 PM','Shown in your calendar as: - -> New tyres']);
    expect([await offered(service,MONDAY),await offered(service,TUESDAY)]).toEqual(['12:00 13:00 14:00 15:00 16:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00']);
    expect(await close({what:'units',unit_ids:[second!.id],from:TUESDAY})).toMatchObject(refusal('It has to be moved or cancelled first.'));
  });
  it('of units with the same name say which ones: by the plate, the location or a number',async()=>{
    const service=running('VEHICLE_RENTAL'),{resources}=business.state.inventory,garage={what:'units',unit_ids:resources.map(({id})=>id),from:MONDAY,kind:'maintenance'};
    resources.forEach((unit,index)=>{unit.name=index?'KIA Picanto':'Kia Picanto';unit.vehicle={...CAR,plate:'A-'+(index+1)};});
    await done(close(garage));
    expect(card().title).toBe('Maintenance for "Kia Picanto (A-1)" and "KIA Picanto (A-2)": Mon, Dec 28, 2026, all day');
    expect(card().steps.map(({target})=>target.name)).toEqual(['"Kia Picanto (A-1)"','"KIA Picanto (A-2)"']);
    expect(card().consequences).toContain('"Compact car" cannot be booked then, because it has no other unit.');
    expect(last().receipt!.lines[1]).toContain('Maintenance: "KIA Picanto (A-2)", Mon, Dec 28, 2026');
    await done(hours({for:'units',unit_ids:garage.unit_ids,days:{friday:'closed'}}));
    expect(card().title).toMatch(/^Hours of "Kia Picanto \(A-1\)" and "KIA Picanto \(A-2\)"/);
    expect(await talk.use('get_schedule')).toMatchObject({closures:[{for:'Kia Picanto (A-1)'},{for:'KIA Picanto (A-2)'}],units_with_own_hours:[{name:'Kia Picanto (A-1)'},{name:'KIA Picanto (A-2)'}]});
    expect(await talk.use('check_availability',{service_id:service,date:TUESDAY,time:'10:00'})).toMatchObject({units:['Kia Picanto (A-1)','KIA Picanto (A-2)']});
    book(service,TUESDAY+'T09:00',{days:1,resourceId:resources[1]!.id});
    expect((await talk.use('get_schedule',{date:TUESDAY})).calendar).toMatchObject([{unit:'KIA Picanto (A-2)'}]);
    running('EVENT_RENTAL');
    const tents=business.state.inventory.resources.map(unit=>{unit.name='Tent';return unit.id;});
    await close({...garage,unit_ids:tents});
    expect(card().steps.map(({target})=>target.name)).toEqual(['"Tent (1)"','"Tent (2)"']);
    business.state.inventory.resources[1]!.locationId=business.addLocation('North yard');
    await close({...garage,unit_ids:[tents[1]],from:TUESDAY});
    expect(card().title).toBe('Maintenance for "Tent (North yard)": Tue, Dec 29, 2026, all day');
  });
  it('of a unit that stands for several crews take all of them out, and the owner is told',async()=>{
    running('HOUSEKEEPING');
    business.addService({name:'Windows'});
    await done(close({what:'units',unit_ids:[business.state.inventory.resources[0]!.id],from:MONDAY}));
    expect(card().consequences).toContain('"Crews" can do several jobs at the same time. This blocks all of that work, not only one job.');
    running('TOURS_EXPERIENCES');
    await done(close({what:'units',unit_ids:[business.state.inventory.resources[0]!.id],from:MONDAY,kind:'maintenance'}));
    expect(card().consequences.join(' ')).not.toContain('at the same time');
  });
  it('of the only crew name the service that cannot be booked then',async()=>{
    running('JUNK_REMOVAL');
    await done(close({what:'units',unit_ids:[business.state.inventory.resources[0]!.id],from:MONDAY,to:TUESDAY}));
    expect(card().title).toBe('Block "Truck": Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day');
    expect(card().consequences[0]).toBe('Nothing new is booked on "Truck" in this time.');
    expect(card().consequences).toContain('"Truckload" cannot be booked then, because it has no other unit.');
    expect(card().consequences.join(' ')).not.toContain('at the same time');
    expect(business.state.calendar.blocks[0]).toMatchObject({kind:'unavailable',label:'Not available'});
  });
  it('of a crew in a category name the services only when no other one is left',async()=>{
    open();
    const categoryId=business.addCategory('Crews'),team=business.addUnit({name:'Our team',mode:'pooled',categoryId}),stuck='"Standard clean" cannot be booked then, because it has no other unit.';
    business.openWeekdays(business.addService({categoryId}));
    const blocked=async(...unit_ids:string[])=>{await done(close({what:'units',unit_ids,from:addDays(MONDAY,talk.proposals.length)}));return card().consequences.includes(stuck);};
    expect(await blocked(team)).toBe(true);
    const second=business.addUnit({name:'Second team',mode:'pooled',categoryId,maintenance:true});
    expect(await blocked(team)).toBe(true);
    business.state.inventory.resources[1]!.maintenance=false;
    expect([await blocked(team),await blocked(team,second),await blocked(team,second,business.addUnit({name:'Van'}))]).toEqual([false,true,true]);
  });
  it('of a unit name what cannot be booked because the other ones cannot take it either, and for which days',async()=>{
    open('TOURS_EXPERIENCES');
    const categoryId=business.addCategory('Yachts'),[one,two]=[1,2].map(n=>business.addUnit({name:'Yacht '+n,kind:'vessel',categoryId})) as [string,string];
    const offer=(name:string,durationMinutes:number)=>business.addService({name,mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes,categoryId}),short=offer('Private charter',120),long=offer('Island charter',240);
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[short,long],start_every_minutes:120}));
    const repair=(unit:string,from:string,to:string)=>close({what:'units',unit_ids:[unit],kind:'maintenance',from,to}),said=()=>card().consequences.filter(line=>line.includes('cannot take'));
    // One that only waits counts as well.
    await repair(one,'2027-01-04','2027-01-10');
    await repair(two,'2027-01-04','2027-01-10');
    expect(said()).toEqual(['"Private charter" and "Island charter" cannot be booked then, because "Yacht 1" cannot take them either.']);
    await talk.approveAll();
    expect(await Promise.all([MONDAY,'2027-01-04','2027-01-10','2027-01-11'].map(date=>offered(short,date)))).toEqual(['09:00 11:00 13:00 15:00','','','09:00 11:00 13:00 15:00']);
    // Only some of the days, and only some of the hours.
    await done(repair(one,'2027-02-03','2027-02-05'));
    await done(repair(one,'2027-02-08T12:00','2027-02-08T14:00'));
    await done(repair(two,'2027-02-01','2027-02-09'));
    expect(said()).toEqual(['"Private charter" can then no longer start on Wed, Feb 3, 2027 to Fri, Feb 5, 2027, because "Yacht 1" cannot take it either.',
      '"Private charter" can then no longer start on Mon, Feb 8, 2027 at 11:00 AM, 1:00 PM, because "Yacht 1" cannot take it either.',
      '"Island charter" can then no longer start on Wed, Feb 3, 2027 to Fri, Feb 5, 2027 and Mon, Feb 8, 2027, because "Yacht 1" cannot take it either.']);
    expect([await offered(short,'2027-02-08'),await offered(long,'2027-02-08')]).toEqual(['09:00 15:00','']);
    // With nothing in the way of the other yacht there is nothing to say.
    await done(repair(two,'2027-03-01','2027-03-02'));
    expect(said()).toEqual([]);
    // Its own hours are in the way as well.
    await done(hours({for:'units',unit_ids:[one],days:{...Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'09:00-17:00'])),saturday:'closed',sunday:'closed'}}));
    await done(repair(two,'2027-03-04','2027-03-08'));
    expect(said()).toEqual(['"Private charter" and "Island charter" can then no longer start on Sat, Mar 6, 2027 and Sun, Mar 7, 2027, because "Yacht 1" cannot take them either.']);
    // Switched off for good, the same days are named on the card of the yacht.
    talk=new PracticeConversation(business,[schedule,catalog]);
    await done(repair(one,'2027-04-05','2027-04-07'));
    await talk.use('propose_unit_changes',{changes:[{unit_id:two,active:false}]});
    expect(card().warnings.filter(line=>/Apr/.test(line))).toEqual(['"Private charter" can then no longer start on Mon, Apr 5, 2027 to Wed, Apr 7, 2027, because something it needs is closed or in maintenance then.',
      '"Island charter" can then no longer start on Mon, Apr 5, 2027 to Wed, Apr 7, 2027, because something it needs is closed or in maintenance then.']);
  });
  it('wait for bookings that have to be moved first, and a waiting move counts',async()=>{
    const service=running('HOUSEKEEPING'),first=book(service,MONDAY+'T10:00'),second=book(service,MONDAY+'T13:00',{resourceId:null}),closed={what:'business',from:MONDAY};
    const refused=await close(closed);
    expect(refused).toMatchObject({wordsOfOthers:expect.any(String),...refusal('There are bookings in this time: '+first.reference+' of Maria Lopez (Mon, Dec 28, 2026, 10:00 AM), '+second.reference+
      ' of Maria Lopez (Mon, Dec 28, 2026, 1:00 PM). They have to be moved or cancelled first. Do that with propose_booking_action.')});
    // The provider has refused the words of customers in this turn, and a name is one of them.
    expect((await talk.use('propose_closure',closed,{withholdGuestText:true})).error).toContain(first.reference+' of (withheld) (Mon');
    expect(await talk.use('propose_booking_action',{booking:first.reference,action:'move',new_start:TUESDAY+'T10:00'})).toMatchObject({failed:false});
    expect(await talk.use('propose_booking_action',{booking:second.reference,action:'cancel'})).toMatchObject({failed:false});
    expect(await close(closed)).toMatchObject({failed:false});
    await talk.approve(1);
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.calendar.blocks).toHaveLength(1);
  });
  it('of a unit also wait for a booking that has no unit yet but could get this one',async()=>{
    const service=running('HOUSEKEEPING'),crew=business.state.inventory.resources[0]!.id,van=business.addUnit({name:'Van'});
    const booking=book(service,MONDAY+'T10:00',{resourceId:null});
    expect(await close({what:'units',unit_ids:[crew],from:MONDAY})).toMatchObject(refusal(booking.reference));
    expect(await close({what:'units',unit_ids:[van],from:MONDAY})).toMatchObject({failed:false});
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
  it('can be told apart by their titles when a card has many of them',async()=>{
    const lunch=(label?:string)=>close({what:'business',from:MONDAY+'T12:00',to:MONDAY+'T13:00',more_periods:[TUESDAY,FRIDAY].map(day=>({from:day+'T12:00',to:day+'T13:00'})),...(label?{label}:{})});
    await lunch('Lunch break');
    expect(card().title).toBe('Close the business: "Lunch break", 3 periods from Fri, Dec 25, 2026 to Tue, Dec 29, 2026');
    talk.reject(1);
    await lunch();
    expect(card().title).toBe('Close the business: 3 periods from Fri, Dec 25, 2026 to Tue, Dec 29, 2026');
  });
  it('let others have their turn while each of them is compared with the bookings',async()=>{
    const booking=book(running('HOUSEKEEPING'),MONDAY+'T10:00');
    let turns=0,spin=setImmediate(function next(){turns++;spin=setImmediate(next);});
    const result=await close({what:'business',from:'2027-02-01',more_periods:[...Array.from({length:18},(_,day)=>({from:addDays('2027-02-02',day)})),{from:MONDAY}]});
    clearImmediate(spin);
    expect(result).toMatchObject(refusal(booking.reference));
    expect(turns).toBeGreaterThanOrEqual(20);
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
    ['America/Santiago','2027-09-05','2027-09-05T01:00','2027-09-06T00:00',23],['America/Havana','2027-11-07','2027-11-07T01:00','2027-11-08T00:00',23],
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
    ['that end this minute',{what:'business',from:TODAY+'T08:00',to:TODAY+'T09:00'},'Thu, Dec 24, 2026, 8:00 AM to 9:00 AM is over.'],
    ['that end before they begin',{what:'business',from:TUESDAY,to:MONDAY},'The end has to be after the start.'],
    ['without an end',{what:'business',from:MONDAY+'T10:00'},'Say until when it is closed: give to.'],
    ['on something that is no date',{what:'business',from:'next Monday'},'"next Monday" is not a date.'],
    ['on a day that does not exist',{what:'business',from:'2027-02-30'},'"2027-02-30" is not a date.'],
    ['at a time that does not exist',{what:'business',from:MONDAY,to:MONDAY+'T25:00'},'"2026-12-28T25:00" is not a date.'],
    ['of a service for repairs',{what:'services',service_ids:['SERVICE'],from:MONDAY,kind:'maintenance'},'For a repair name the unit with what: units.'],
    ['of a unit as a closure',{what:'units',unit_ids:['UNIT'],from:MONDAY,kind:'closure'},'For units choose maintenance or unavailable.'],
    ['of services without saying which',{what:'services',from:MONDAY},'Say which services: give service_ids.'],
    ['of units without saying which',{what:'units',from:MONDAY},'Say which units: give unit_ids.'],
    ['of the business and one service at once',{what:'business',service_ids:['SERVICE'],from:MONDAY},'Give service_ids only with what: services'],
    ['of a unit that does not exist',{what:'units',unit_ids:['x'],from:MONDAY},'There is no unit with the id x. There is "Crews" and "Van".'],
    ['of more than one card can hold',{what:'units',unit_ids:['UNIT','SECOND'],from:MONDAY,more_periods:Array.from({length:10},(_,n)=>({from:addDays(MONDAY,n+1)}))},
      'One proposal can hold 20 closures, and this would be 22. Split it.'],
  ])('are refused %s',async(_,input,reason)=>{
    const service=running('HOUSEKEEPING'),unit=business.state.inventory.resources[0]!.id,second=business.addUnit({name:'Van'});
    const ids=JSON.parse(JSON.stringify(input).replaceAll('SERVICE',service).replaceAll('UNIT',unit).replaceAll('SECOND',second));
    expect(await close(ids)).toMatchObject(refusal(reason));
    expect(talk.proposals).toEqual([]);
  });
  it('are named in the receipt, also next to others for the same time',async()=>{
    running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY+'T09:00',to:MONDAY+'T12:00',label:'Short'}));
    await done(close({what:'business',from:MONDAY+'T08:00',to:MONDAY+'T12:00',label:'Earlier'}));
    await done(close({what:'business',from:MONDAY+'T08:00',to:MONDAY+'T13:00',label:'Longer'}));
    expect(talk.proposals.map(({receipt})=>receipt!.objects[0]!.name)).toEqual(['Short','Earlier','Longer']);
    expect(last().receipt!.lines).toEqual(['Closed: the whole business, Mon, Dec 28, 2026, 8:00 AM to 1:00 PM (Longer).']);
  });
  it('and hours tell the server what a customer in the middle of a checkout could be holding',async()=>{
    const targets=[['business',null],['service','S'],['resource','R']] as const;
    for(const kind of ['calendar.schedule','calendar.block'] as const)
      expect(targets.map(([scope,targetId])=>talk.kinds.get(kind)!.contended!({scope,targetId})))
        .toEqual([{serviceId:null,resourceId:null},{serviceId:'S',resourceId:null},{serviceId:null,resourceId:'R'}]);
  });
  it('wait for the reopening that makes room for them',async()=>{
    running('VEHICLE_RENTAL');
    const unit_ids=[business.state.inventory.resources[0]!.id],garage={what:'units',unit_ids,from:MONDAY};
    await done(close({...garage,label:'Reserved for us'}));
    expect(await close({...garage,kind:'maintenance'})).toMatchObject(refusal('There already is an entry'));
    await talk.use('propose_reopening',{closure_ids:[business.state.calendar.blocks[0]!.id]});
    expect(await close({...garage,kind:'maintenance'})).toMatchObject({failed:false,decidedAfter:[2]});
    // Another closure has nothing to do with this one.
    expect(await close({...garage,from:TUESDAY})).toMatchObject({failed:false,decidedAfter:[2]});
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await talk.approveAll();
    expect(business.state.calendar.blocks.map(({kind})=>kind)).toEqual(['maintenance','unavailable']);
  });
  it('are not written down twice',async()=>{
    running('HOUSEKEEPING');
    await done(close({what:'business',from:FRIDAY,to:MONDAY,label:'Christmas'}));
    expect(await close({what:'business',from:FRIDAY,to:MONDAY})).toMatchObject(refusal('There already is an entry for the whole business in this time: "Christmas", Fri, Dec 25, 2026 to Mon, Dec 28, 2026, all day.'));
    expect(await close({what:'business',from:MONDAY,to:TUESDAY})).toMatchObject({failed:false});
  });
  it('can keep most of a longer one closed while one day of it opens, and no day is open in between',async()=>{
    const service=running('HOUSEKEEPING'),open=async()=>Object.fromEntries(await Promise.all([MONDAY,TUESDAY,'2026-12-30'].map(async date=>[date,!!await offered(service,date)])));
    await done(close({what:'business',from:MONDAY,to:'2026-12-30',label:'Renovation'}));
    const long=business.state.calendar.blocks[0]!.id;
    expect(await close({what:'business',from:MONDAY,more_periods:[{from:'2026-12-30'}],label:'Rest'})).toMatchObject({failed:false});
    expect(card().consequences).toContain('This time is closed already because of "Renovation" (Mon, Dec 28, 2026 to Wed, Dec 30, 2026, all day). With this it stays closed when that is removed.');
    expect(await talk.use('propose_reopening',{closure_ids:[long]})).toMatchObject({failed:false,decidedAfter:[2]});
    // Whatever the owner presses first, nobody can book a day that stays closed.
    expect(await talk.approve(3)).toMatchObject({outcome:'blocked'});
    await approve(2);
    expect(await open()).toEqual({[MONDAY]:false,[TUESDAY]:false,'2026-12-30':false});
    await approve(3);
    expect(await open()).toEqual({[MONDAY]:false,[TUESDAY]:true,'2026-12-30':false});
    // Two new closures have nothing to do with each other.
    await close({what:'business',from:'2027-02-01'});
    expect(await close({what:'business',from:'2027-02-02'})).not.toHaveProperty('decidedAfter');
  });
  it('are not opened as a whole when the owner rejects or corrects what should have stayed closed',async()=>{
    const service=running('HOUSEKEEPING'),rest={what:'business',from:MONDAY,more_periods:[{from:'2026-12-30'}],label:'Rest',ref:'rest'};
    await done(close({what:'business',from:MONDAY,to:'2026-12-30',label:'Renovation'}));
    const reopen=()=>talk.use('propose_reopening',{closure_ids:[business.state.calendar.blocks[0]!.id]});
    await close(rest);
    await reopen();
    expect(card().consequences.join(' ')).toContain('except for what stays closed because of "Rest" (Mon, Dec 28, 2026, all day) and "Rest" (Wed, Dec 30, 2026, all day)');
    await talk.reject(2);
    expect(talk.proposal(3).status).toBe('withdrawn');
    await close(rest);
    await reopen();
    // Only Monday stays closed now, so the card about opening has to be written again.
    await close({what:'business',from:MONDAY,label:'Rest',ref:'rest'});
    expect(talk.proposal(5).status).toBe('withdrawn');
    talk.reject(6);
    // What is closed at another time does not hold it up, and one more closure at this time does no harm.
    await close({what:'business',from:'2027-02-14'});
    expect(await reopen()).not.toHaveProperty('decidedAfter');
    business.state.calendar.blocks.push({...business.state.calendar.blocks[0]!,id:business.id(),label:'Audit'});
    expect(await talk.approve(8)).toMatchObject({outcome:'applied'});
    expect(await offered(service,TUESDAY)).toBe('');
  });
});

describe('closing a business with rentals',()=>{
  const christmas={what:'business',from:FRIDAY,to:'2026-12-27',label:'Christmas'};
  it.each(BUSINESS_TYPES)('asks the owner first whether anything may stay out, and only there: %s',async type=>{
    running(type);
    if(type.endsWith('_RENTAL')){
      expect(await close(christmas)).toMatchObject(refusal(/^Ask the owner first: may vehicles or items that are rented stay out on these days\?.*vehicles_may_stay_out/));
      // Closing the counter alone is not possible, so nothing is proposed that would do something else.
      expect(await close({...christmas,vehicles_may_stay_out:true})).toMatchObject(refusal(
        /^This is not possible\. Booking Lumin cannot close only the counter for a date.*propose nothing.*Never suggest cancelling rentals/));
      await done(close({...christmas,vehicles_may_stay_out:false}));
      expect(card().consequences[0]).toBe('No rental that includes any of these days can be booked, not even one that only passes through them.');
    }else{
      await done(close(christmas));
      expect(card().consequences[0]).toBe('Nobody can book anything that falls into this time, not even partly.');
    }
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
    expect(refused).toMatchObject(refusal(out.reference+' of Maria Lopez (Wed, Dec 23, 2026, 10:00 AM) is not over yet. '+
      'With the time between two bookings, this is possible from Sat, Dec 26, 2026, 11:00 AM on.'));
    expect(refused.error).not.toMatch(/cancel/);
    expect(await close({...christmas,from:'2026-12-26T11:00',vehicles_may_stay_out:false})).toMatchObject({failed:false});
    // It should be back and is not. Nobody knows when it will be.
    business.now='2026-12-26T18:00:00.000Z';
    expect(await close({...christmas,from:'2027-02-01',to:'2027-02-02',vehicles_may_stay_out:false})).toMatchObject(refusal('because the return has not been recorded. That has to happen first.'));
  });
  it('is not possible either while a returned car is made ready, and nobody is told to cancel what is over',async()=>{
    const service=running('VEHICLE_RENTAL'),[car,other]=business.state.inventory.resources,garage={what:'units',unit_ids:[car!.id],from:TODAY,to:MONDAY,kind:'maintenance'};
    business.state.inventory.services[0]!.turnaroundMinutes=180;
    const rented={days:4,resourceId:car!.id,phase:'IN_USE' as const,pickupAt:at('2026-12-21T09:30'),startOdometer:100},ready=/is over\. With the time between two bookings, this is possible from Thu, Dec 24, 2026, 11:30 AM on\./;
    const back=book(service,'2026-12-21T09:00',rented);
    // The return only waits so far, and the car needs its three hours all the same.
    expect(await talk.use('propose_booking_action',{booking:back.reference,action:'return',odometer:300,time:TODAY+'T08:30'})).toMatchObject({failed:false});
    expect(await close(garage)).toMatchObject(refusal(ready));
    talk.reject(1);
    Object.assign(back,{state:'completed',phase:'RETURNED',returnAt:at(TODAY+'T08:30'),turnaroundUntil:at(TODAY+'T11:30'),actions:['note']});
    const refused=await close(garage);
    expect(refused).toMatchObject(refusal(ready));
    expect(refused.error).not.toMatch(/cancel|propose_booking_action/);
    expect(await close({...garage,from:TODAY+'T11:30'})).toMatchObject({failed:false});
    // Next to one that can still be moved, only that one is to be moved.
    const later=book(service,MONDAY+'T10:00',{days:1,resourceId:car!.id});
    expect(await close(garage)).toMatchObject(refusal(new RegExp(later.reference+'.*It has to be moved or cancelled first\\. Do that with propose_booking_action\\..* counts\\. '+back.reference+'.*'+ready.source)));
    expect(await close({...garage,unit_ids:[other!.id]})).toMatchObject({failed:false});
  });
  it('names the rentals that have not begun, also one that only passes through',async()=>{
    const service=running('VEHICLE_RENTAL'),booking=book(service,'2026-12-24T15:00',{days:4,resourceId:business.state.inventory.resources[0]!.id});
    expect(await close({...christmas,vehicles_may_stay_out:false})).toMatchObject(refusal(booking.reference+' of Maria Lopez (Thu, Dec 24, 2026, 3:00 PM). It has to be moved or cancelled first.'));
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
    expect(rows()[1]).toBe('Start times on Sat, Dec 26, 2026, as long as nothing is booked: "Sunset tour" none -> "Sunset tour" 10:00 AM, 11:00 AM');
  });
});

describe('opening again',()=>{
  const reopen=(...closure_ids:string[])=>talk.use('propose_reopening',{closure_ids});
  it('reports package dates together and refuses either individual closure before proposing a change',async()=>{
    const service=running('TOURS_EXPERIENCES');
    const blocks=tourDateClosures(service,{start:MONDAY+'T05:00:00.000Z',end:'2026-12-31T05:00:00.000Z'})
      .map((b,i)=>({...b,id:'dd000000-0000-4000-8000-00000000000'+i}));
    business.state.calendar.blocks.push(...blocks);
    const overview=await talk.use('get_schedule',{service_id:service});
    expect(overview).toMatchObject({closures:[],services:[{package_dates:'Mon, Dec 28, 2026 to Wed, Dec 30, 2026'}]});
    const day=await talk.use('get_schedule',{service_id:service,date:FRIDAY});
    expect(JSON.stringify(day)).toContain('package date limit');
    for(const result of [day,overview])expect(JSON.stringify(result)).not.toMatch(/1899|9999|dd000000/);
    for(const block of blocks)expect(await reopen(block.id)).toMatchObject(refusal(/Scheduling and edit Limit package dates/));
    for(const block of blocks)expect(await reopen(block.id)).toMatchObject(refusal('propose_package_dates'));
    expect(talk.proposals).toHaveLength(0);
    expect(business.state.calendar.blocks).toEqual(blocks);
  });
  const free='This time can be booked again, inside the opening hours',except=free+', except for what stays closed because of ';
  it('removes a closure as a whole, and says what still closes a part of it',async()=>{
    const service=running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY,to:TUESDAY,label:'Stocktaking'}));
    await done(close({what:'services',service_ids:[service],from:TUESDAY,label:'Training'}));
    const [all,training]=business.state.calendar.blocks;
    expect(await reopen(all!.id)).toMatchObject({failed:false});
    expect(card()).toMatchObject({title:'Open again: "Stocktaking", Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day',risk:'medium',
      consequences:[except+'"Training" for "Standard clean" (Tue, Dec 29, 2026, all day).']});
    expect(rows()).toEqual(['Closed: Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day -> -','Shown in your calendar as: Stocktaking -> -']);
    talk.reject(3);
    expect(await reopen(training!.id)).toMatchObject({failed:false});
    talk.reject(4);
    expect(card().consequences).toEqual([except+'"Stocktaking" (Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day).']);
    await done(reopen(all!.id,training!.id));
    expect(card().consequences).toEqual([free+'.']);
    expect(business.state.calendar.blocks).toEqual([]);
    expect(await offered(service,TUESDAY)).toBe('09:00 10:00 11:00 12:00 13:00 14:00 15:00');
  });
  it('does not mention closures of something else or of another time',async()=>{
    const service=running('HOUSEKEEPING'),other=business.addService({name:'Windows'});
    business.openWeekdays(service,other);
    for(const input of [{what:'services',service_ids:[service],from:MONDAY},{what:'services',service_ids:[other],from:MONDAY},{what:'business',from:TUESDAY},{what:'business',from:'2026-12-27'}])
      await done(close(input));
    await reopen(business.state.calendar.blocks[0]!.id);
    expect(card().consequences).toEqual([free+'.']);
    talk.reject(5);
    await done(close({what:'services',service_ids:[service],from:MONDAY,to:TUESDAY,label:'Training'}));
    await reopen(business.state.calendar.blocks[0]!.id);
    expect(card().consequences).toEqual([except+'"Training" for "Standard clean" (Mon, Dec 28, 2026 to Tue, Dec 29, 2026, all day).']);
  });
  it('says what a crew and its services close for each other, whichever of them comes back',async()=>{
    const clean=running('HOUSEKEEPING'),crew=business.state.inventory.resources[0]!.id,others=['Deep clean','Windows','Ovens'].map(name=>business.addService({name,resourceId:crew}));
    business.openWeekdays(clean,...others);
    const [team,...closed]=[{what:'units',unit_ids:[crew],label:'Team trip'},...[clean,...others].map((id,n)=>({what:'services',service_ids:[id],label:'Reason '+n}))],ids:string[]=[];
    for(const input of [team!,...closed]){await done(close({...input,from:MONDAY}));ids.push(business.state.calendar.blocks.at(-1)!.id);}
    const day=' (Mon, Dec 28, 2026, all day)',told=async(...wanted:string[])=>{await reopen(...wanted);talk.reject(talk.proposals.length);return card().consequences;};
    expect(await told(ids[1]!)).toEqual([except+'"Team trip" for "Crews"'+day+'.']);
    expect(await told(ids[0]!)).toEqual([except+['"Reason 0" for "Standard clean"','"Reason 1" for "Deep clean"','"Reason 2" for "Windows"'].map(text=>text+day).join(', ')+' and 1 more.']);
    expect(await told(...ids)).toEqual([free+'.']);
  });
  it('is outdated when the closure is gone or different, and refused when there is none',async()=>{
    running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY}));
    const [block]=business.state.calendar.blocks;
    await reopen(block!.id);
    business.state.calendar.blocks=[{...block!,end:at(TUESDAY+'T12:00')}];
    expect(await approve()).toMatchObject({outcome:'stale'});
    business.state.calendar.blocks=[];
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

it('knows whether the weekly hours let anybody bring a rental back',async()=>{
  const service=running('EQUIPMENT_RENTAL'),[first,second]=business.state.inventory.resources.map(({id})=>id),ANY=[0,1,2,3,4,5,6],MORNING=[540,720] as const,DAY=[540,1020] as const;
  /** For so many periods of one length, with the hours of the business, the service and its units. */
  const back=async(periodMinutes:number,minPeriods:number,maxPeriods:number,...weeks:[scope:string|null,span:readonly [number,number],days:number[]][])=>{
    Object.assign(business.state.inventory.services[0]!,{durationMinutes:periodMinutes,rental:{periodMinutes,minPeriods,maxPeriods,depositAmount:0}});
    business.state.calendar.schedules.forEach(item=>{item.windows=[];});
    for(const [targetId,[startMinute,endMinute],days] of weeks){
      const windows=days.map(weekday=>({weekday,startMinute,endMinute})),old=business.state.calendar.schedules.find(item=>item.targetId===targetId);
      if(old)old.windows=windows;else business.state.calendar.schedules.push({scope:'resource',targetId,windows,special:[],policy:null});
    }
    const calendar=await business.port().calendar!.read(null,1);
    return canBeReturned(calendar,calendar.inventory.services[0]!);
  };
  // At least four hours while it is only open for three, unless it may stay out until the next morning. Three hours just fit.
  expect([await back(60,4,12,[null,MORNING,ANY]),await back(60,4,24,[null,MORNING,ANY]),await back(60,3,3,[null,MORNING,ANY])]).toEqual([false,true,true]);
  // Back in the minute it opens, or only possible for those who come later in the day.
  expect([await back(1440,1,1,[null,[540,600],ANY]),await back(1440,1,1,[null,DAY,ANY],[first!,DAY,[1]],[second!,DAY,[1]]),
    await back(1440,1,1,[null,DAY,ANY],[service,DAY,[1,2]],[first!,[780,1020],ANY],[second!,DAY,[5]])]).toEqual([true,false,true]);
  // One to three days and only open on Saturdays, or up to a week.
  expect([await back(1440,1,3,[null,DAY,[6]]),await back(1440,1,7,[null,DAY,[6]])]).toEqual([false,true]);
  // The hours of the service and of one of its units count as well.
  expect([await back(1440,1,1,[null,DAY,ANY],[service,DAY,[0]]),await back(1440,1,1,[null,DAY,ANY],[first!,DAY,[1]],[second!,DAY,[1,2]])]).toEqual([false,true]);
  // A unit that is switched off does not help.
  business.state.inventory.resources[1]!.active=false;
  expect(await back(1440,1,1,[null,DAY,ANY],[first!,DAY,[1]],[second!,DAY,[1,2]])).toBe(false);
  // Starts count from opening. At half past nine the units are there, but the hourly start comes too late for two and a half hours.
  const late:Parameters<typeof back>=[150,1,1,[null,MORNING,ANY],[first!,[570,720],ANY]],policy=business.state.calendar.schedules[1]!.policy!;
  expect(await back(...late)).toBe(false);
  policy.slotIntervalMinutes=30;
  expect(await back(...late)).toBe(true);
  // Special hours do not make it a business that is open every week.
  business.state.calendar.schedules[0]!.special=[{date:MONDAY,startMinute:540,endMinute:1020}];
  expect(await back(1440,1,1,[null,DAY,[]])).toBe(false);
  // Without rules of its own it starts every hour.
  business.state.calendar.schedules.splice(1);
  expect([await back(1440,1,1,[null,DAY,ANY]),await back(60,4,4,[null,MORNING,ANY])]).toEqual([true,false]);
  running('HOUSEKEEPING');
  const calendar=await business.port().calendar!.read(null,1);
  expect(canBeReturned({...calendar,schedules:[]},calendar.inventory.services[0]!)).toBe(true);
});

describe('package dates',()=>{
  const dates=(service_id:string,first_day?:string,last_day=first_day)=>talk.use('propose_package_dates',{service_id,dates:first_day?{first_day,last_day}:null});
  const limits=()=>business.state.calendar.blocks.filter(isTourDateClosure);
  const NEVER='Outside these dates nobody can book it, and the whole trip has to fit between them.',SAME='Its price and its booking form stay as they are.';
  /** In the Portal, next to the assistant. */
  async function inPortal(service:string,next:{start:string;end:string}|null){
    const port=business.port().calendar!,{revision,inventory,timezone,schedules,blocks}=await port.read(null,1),old=tourDateLimits(blocks,service);
    await port.write({action:'schedule',revision,inventoryRevision:inventory.revision,timezone,idempotencyKey:'package-dates-in-the-portal',
      schedule:schedules.find(item=>item.targetId===service)!,tourDates:{previous:old.length?[old[0]!.id,old[1]!.id]:null,next}});
  }
  it('are set, changed and taken away as a whole, and touch no other closure',async()=>{
    const tour=running('TOURS_EXPERIENCES');
    await done(close({what:'services',service_ids:[tour],from:'2027-01-06',label:'Dry dock'}));
    await done(dates(tour,MONDAY,'2027-01-08'));
    expect(card()).toMatchObject({title:'Sell "Sunset tour" only for Mon, Dec 28, 2026 to Fri, Jan 8, 2027',risk:'medium',warnings:[],consequences:[NEVER,SAME]});
    expect(card().steps[0]).toMatchObject({target:{type:'schedule',id:tour,name:'Package dates of "Sunset tour"'}});
    expect(rows()).toEqual(['Can be booked for: every date -> Mon, Dec 28, 2026 to Fri, Jan 8, 2027']);
    expect([await offered(tour,FRIDAY),await offered(tour,MONDAY),await offered(tour,'2027-01-06'),await offered(tour,'2027-01-08'),await offered(tour,'2027-01-11')])
      .toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00','','09:00 10:00 11:00 12:00 13:00 14:00','']);
    expect(await talk.use('get_schedule',{service_id:tour})).toMatchObject({closures:[{label:'Dry dock'}],services:[{package_dates:'Mon, Dec 28, 2026 to Fri, Jan 8, 2027'}]});
    const why='"Sunset tour" can only be booked for Mon, Dec 28, 2026 to Fri, Jan 8, 2027. The whole trip has to fit between these dates.';
    expect(await talk.use('check_availability',{service_id:tour,date:FRIDAY,time:'10:00'})).toMatchObject({free:false,why});
    expect(await talk.use('check_availability',{service_id:tour,date:'2027-01-11'})).toMatchObject({days:[{starts:[],why:[why]}]});
    const old=limits().map(({id})=>id);
    await done(dates(tour,TUESDAY));
    expect(card().title).toBe('Sell "Sunset tour" only for Tue, Dec 29, 2026');
    expect(rows()).toEqual(['Can be booked for: Mon, Dec 28, 2026 to Fri, Jan 8, 2027 -> Tue, Dec 29, 2026']);
    expect(limits()).toHaveLength(2);
    expect(limits().filter(({id})=>old.includes(id))).toEqual([]);
    expect([await offered(tour,MONDAY),await offered(tour,TUESDAY)]).toEqual(['','09:00 10:00 11:00 12:00 13:00 14:00']);
    await done(dates(tour));
    expect(card()).toMatchObject({title:'Sell "Sunset tour" on every date again',consequences:['It can be booked on every date again, inside its opening hours.',SAME]});
    expect(rows()).toEqual(['Can be booked for: Tue, Dec 29, 2026 -> every date']);
    expect(business.state.calendar.blocks.map(({label})=>label)).toEqual(['Dry dock']);
    expect(await offered(tour,FRIDAY)).not.toBe('');
  });
  it('say when the first day can be booked at all',async()=>{
    const tour=running('TOURS_EXPERIENCES');
    await done(dates(tour,'2027-06-01','2027-08-31'));
    expect(card().consequences).toEqual([NEVER,'With its present rules it can be booked 60 days ahead, so nobody can book the first day before Fri, Apr 2, 2027.',SAME]);
  });
  it('are refused where they cannot work, with the way out',async()=>{
    const tour=running('TOURS_EXPERIENCES'),scooter=rental('Scooter',{kind:'atv'}),resourceId=business.addUnit({name:'Yacht',kind:'vessel'});
    const fresh=business.addService({name:'Moonlight tour',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:180,resourceId});
    const long=business.addService({name:'Island week',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:3*1440,resourceId});
    business.openWeekdays(tour,scooter,long);
    expect(await dates(scooter,MONDAY,'2027-01-08')).toMatchObject(refusal('"Scooter" is no tour. Only shared and private tours can have package dates.'));
    expect(await dates(fresh,MONDAY,'2027-01-08')).toMatchObject(refusal('"Moonlight tour" has no hours and booking rules yet. Propose them with propose_hours first, then the dates.'));
    expect(await dates(tour,TUESDAY,MONDAY)).toMatchObject(refusal('The last day has to be after the first one.'));
    expect(await dates(tour,'2026-12-01','2026-12-23')).toMatchObject(refusal('Wed, Dec 23, 2026 is over.'));
    expect(await dates(tour)).toMatchObject(refusal('"Sunset tour" can already be booked for every date.'));
    // Three days have to fit in. Two are too few, three are enough.
    expect(await dates(long,MONDAY,TUESDAY)).toMatchObject(refusal('"Island week" takes 3 days, which is longer than these dates.'));
    expect(await dates(long,MONDAY,'2026-12-30')).toMatchObject({failed:false});
    expect(await talk.use('propose_package_dates',{service_id:tour,dates:{first_day:'2027-02-30',last_day:'2027-03-01'}})).toMatchObject({failed:true});
    expect(talk.proposals).toHaveLength(1);
  });
  it('are refused for anything that is no tour business, whatever it is called',async()=>{
    for(const type of BUSINESS_TYPES.filter(type=>type!=='TOURS_EXPERIENCES'))expect(await dates(running(type),MONDAY,'2027-01-08'),type).toMatchObject(refusal('is no tour'));
  });
  it('never leave a booking outside, not even one that ends a minute too late',async()=>{
    const tour=running('TOURS_EXPERIENCES'),booking=book(tour,TUESDAY+'T10:00');
    expect(await dates(tour,'2026-12-30','2027-01-08')).toMatchObject(refusal('There are bookings outside these dates: '+booking.reference+' of Maria Lopez (Tue, Dec 29, 2026, 10:00 AM)'));
    expect(await dates(tour,MONDAY)).toMatchObject(refusal(booking.reference));
    expect(await dates(tour,TUESDAY)).toMatchObject({failed:false});
    // It comes in while the card waits.
    const late=book(tour,'2026-12-30T10:00');
    expect(await talk.approve(1)).toMatchObject({outcome:'failed',message:expect.stringContaining('There are bookings outside these dates: '+late.reference)});
    expect(limits()).toEqual([]);
  });
  it('fit the clock of the business, also around the days on which it changes',async()=>{
    const tour=running('TOURS_EXPERIENCES');
    for(const schedule of business.state.calendar.schedules)if(schedule.policy)schedule.policy.horizonDays=365;
    await done(dates(tour,'2027-03-14','2027-11-07'));
    expect(limits().map(({start,end})=>[start,end])).toEqual([['1899-01-01T00:00:00.000Z','2027-03-14T05:00:00.000Z'],['2027-11-08T05:00:00.000Z','9999-01-01T00:00:00.000Z']]);
    expect((await talk.use('get_schedule',{service_id:tour})).services).toMatchObject([{package_dates:'Sun, Mar 14, 2027 to Sun, Nov 7, 2027'}]);
    // In Cairo there is no midnight on the day on which summer time begins.
    business.state.calendar={...business.state.calendar,blocks:[]};business.state.settings.timezone='Africa/Cairo';
    expect(await dates(tour,'2027-04-30','2027-05-31')).toMatchObject(refusal('clock'));
  });
  it('are outdated when somebody else has changed them, and only then',async()=>{
    const tour=running('TOURS_EXPERIENCES'),span=(first:string,next:string)=>({start:at(first+'T00:00'),end:at(next+'T00:00')});
    await dates(tour,MONDAY,'2027-01-08');
    await inPortal(tour,span(TUESDAY,'2027-01-01'));
    expect(await approve()).toMatchObject({outcome:'stale'});
    expect(limits().map(({end})=>end)[0]).toBe(at(TUESDAY+'T00:00'));
    await dates(tour,MONDAY,'2027-01-08');
    expect(rows()).toEqual(['Can be booked for: Tue, Dec 29, 2026 to Thu, Dec 31, 2026 -> Mon, Dec 28, 2026 to Fri, Jan 8, 2027']);
    // A closure of something else has nothing to do with them.
    const {write,read}=business.port().calendar!,now=await read(null,1);
    await write({action:'block',revision:now.revision,inventoryRevision:now.inventory.revision,timezone:now.timezone,idempotencyKey:'a-closure-in-the-portal',
      block:{scope:'service',targetId:tour,kind:'closure',label:'Training',start:at('2027-02-01T09:00'),end:at('2027-02-01T12:00')}});
    expect(await approve()).toMatchObject({outcome:'applied'});
    expect(business.state.calendar.blocks.map(({label})=>label).sort()).toEqual(['After package dates','Before package dates','Training']);
  });
  it('leave room for what is kept free around a trip, and warn when the opening hours let none begin',async()=>{
    open('TOURS_EXPERIENCES');
    const resourceId=business.addUnit({name:'Yacht',kind:'vessel'}),trip=business.addService({name:'Island trip',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:2*1440,resourceId});
    business.openWeekdays(trip);
    const [shop,own]=business.state.calendar.schedules;
    shop!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    await dates(trip,MONDAY,TUESDAY);
    expect(card()).toMatchObject({warnings:[],consequences:[NEVER,SAME]});
    talk.reject(1);
    own!.policy!.cleanupMinutes=60;own!.policy!.prepMinutes=30;
    expect(await dates(trip,MONDAY,TUESDAY)).toMatchObject(refusal('"Island trip" takes 2 days, and 1 hour 30 minutes before and after it have to stay free. Together that is longer than these dates.'));
    await dates(trip,MONDAY,'2026-12-30');
    expect(card()).toMatchObject({warnings:[],consequences:['Outside these dates nobody can book it, and the whole trip, with the time that is kept free around it, has to fit between them.',SAME]});
    // Closed every Wednesday: two days fit in, but not without a night on that day.
    shop!.windows=shop!.windows.filter(({weekday})=>weekday!==3);
    await dates(trip,TUESDAY,'2026-12-31');
    expect(card().warnings).toEqual(['With its opening hours as they are, no trip fits between these dates, so nobody could book it.']);
    await dates(trip,'2026-12-31','2027-01-05');
    expect(card().warnings).toEqual([]);
  });
  it('are left alone when only one half of them is saved',async()=>{
    const tour=running('TOURS_EXPERIENCES'),[before]=tourDateClosures(tour,{start:at(MONDAY+'T00:00'),end:at(TUESDAY+'T00:00')});
    business.state.calendar.blocks.push({...before!,id:'dd000000-0000-4000-8000-000000000001'});
    const half='The saved package dates are incomplete. Only Booking Lumin support can repair them.';
    expect((await talk.use('get_schedule',{service_id:tour})).services).toMatchObject([{package_dates:half}]);
    expect(await dates(tour,MONDAY,'2027-01-08')).toMatchObject(refusal(half));
  });
  it('can be drafted together with the tour and its hours, and corrected while they wait',async()=>{
    open('TOURS_EXPERIENCES');
    talk=new PracticeConversation(business,[catalog,schedule]);
    const unit_id=business.addUnit({name:'Yacht',kind:'vessel',mode:'exclusive'});
    expect(await talk.use('propose_new_services',{services:[{name:'Summer island trip',kind:'private_tour',price:'1800',duration_minutes:2*1440,guest_limit:6,unit_id}],ref:'trip'})).toMatchObject({failed:false});
    expect(await dates('ref:trip','2027-06-01','2027-08-31')).toMatchObject(refusal('has no hours and booking rules yet'));
    expect(await hours({for:'business',days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'00:00-24:00'])),service_ids:['ref:trip'],book_ahead_days:300})).toMatchObject({failed:false});
    expect(await talk.use('propose_package_dates',{service_id:'ref:trip',dates:{first_day:'2027-06-01',last_day:'2027-08-31'},ref:'summer'})).toMatchObject({failed:false,decidedAfter:[1,2]});
    expect(await talk.use('propose_package_dates',{service_id:'ref:trip',dates:{first_day:'2027-07-01',last_day:'2027-08-31'},ref:'summer'})).toMatchObject({failed:false});
    expect(rows()).toEqual(['Can be booked for: every date -> Thu, Jul 1, 2027 to Tue, Aug 31, 2027']);
    // Another card counts on the one that waits.
    await dates('ref:trip','2027-07-01','2027-09-30');
    expect(rows()).toEqual(['Can be booked for: Thu, Jul 1, 2027 to Tue, Aug 31, 2027 -> Thu, Jul 1, 2027 to Thu, Sep 30, 2027']);
    await talk.approveAll();
    const service=business.state.inventory.services[0]!.id;
    expect(talk.proposals.map(({status})=>status)).toEqual(['applied','applied','withdrawn','applied','applied']);
    expect([await offered(service,'2027-06-30'),await offered(service,'2027-07-01'),await offered(service,'2027-09-30')].map(Boolean)).toEqual([false,true,false]);
  });
  it('take no booking form offline',async()=>{
    business=await sampleBusiness('TOURS_EXPERIENCES');talk=new PracticeConversation(business,[schedule,bookings,forms]);
    const service=(await business.port().snapshot!.read()).forms.find(form=>form.versionId&&form.current)!.serviceId;
    business.state.bookings=[];
    await done(dates(service,'2027-01-04','2027-01-29'));
    expect(last().steps).toHaveLength(1);
    expect((await business.port().snapshot!.read()).forms.find(form=>form.serviceId===service)).toMatchObject({current:true});
  });
});

describe('get_schedule',()=>{
  const look=(input:object={})=>talk.use('get_schedule',input);
  const WEEK={monday:'09:00-17:00',tuesday:'09:00-17:00',wednesday:'09:00-17:00',thursday:'09:00-17:00',friday:'09:00-17:00',saturday:'closed',sunday:'closed'};
  it('answers in the words propose_hours takes, so the answer can be used for the next change',async()=>{
    const service=running('HOUSEKEEPING'),unit=business.state.inventory.resources[0]!.id,bare=business.addService({name:'Windows'});
    business.addUnit({name:'Van'});
    await done(hours({for:'services',service_ids:[service],days:{friday:'closed'},special_dates:{'2026-12-31':'09:00-13:00'},notice:'1 day and 12 hours'}));
    await done(hours({for:'units',unit_ids:[unit],days:{monday:'10:00-17:00'}}));
    await done(close({what:'business',from:FRIDAY,label:'Christmas'}));
    await close({what:'business',from:'2027-01-01',label:'New Year'});
    const [block]=business.state.calendar.blocks,row={hours:{...WEEK,friday:'closed'},special_dates:{'2026-12-31':'09:00-13:00'}};
    const closures=[{id:block!.id,what:'closure',for:'whole business',from:FRIDAY+'T00:00',to:SATURDAY+'T00:00',label:'Christmas'}];
    expect(await look()).toEqual({failed:false,time_zone:'America/New_York',business:{hours:WEEK},closures,
      services:[{id:service,name:'Standard clean',...row,rules:{notice:'1 day 12 hours',book_ahead_days:60,start_every_minutes:60,at_the_same_time:1,prep_minutes:0,cleanup_minutes:0,travel_minutes:0}},
        {id:bare,name:'Windows',cannot_be_booked:'It has no booking rules yet.'}],
      units_with_own_hours:[{id:unit,name:'Crews',hours:{...WEEK,monday:'10:00-17:00'}}],
      waitingForApproval:[{number:4,title:'Close the business: Fri, Jan 1, 2027, all day'}]});
    expect(await look({service_id:service})).toMatchObject({services:[{id:service}],units_with_own_hours:[{id:unit}]});
    expect((await look({service_id:bare})).services).toHaveLength(1);
    expect(await look({service_id:bare})).not.toHaveProperty('units_with_own_hours');
    expect(await look({unit_id:unit})).toMatchObject({unit:{name:'Crews',hours:{monday:'10:00-17:00'}},closures});
    expect(await look({unit_id:unit})).not.toHaveProperty('services');
  });
  it('shows the closures of the units a service needs, and none that are over',async()=>{
    const service=running('VEHICLE_RENTAL'),[first]=business.state.inventory.resources,other=business.addUnit({name:'Van',kind:'vehicle',vehicle:CAR});
    await done(close({what:'units',unit_ids:[first!.id,other],from:MONDAY,kind:'maintenance',label:'Garage'}));
    expect((await look({service_id:service})).closures.map((row:{for:string})=>row.for)).toEqual(['Compact car 1']);
    expect((await look()).closures).toHaveLength(2);
    business.now=at(TUESDAY+'T09:00');
    expect((await look()).closures).toEqual([]);
  });
  it('shows one day with bookings, checkouts and closures, and without the names of customers',async()=>{
    open('AUTO_DETAILING');
    const bay=business.addUnit({name:'Bay 1',kind:'bay',turnaroundMinutes:30}),service=business.addService({name:'Full detail',resourceId:bay});
    business.openWeekdays(service);
    const booking=book(service,MONDAY+'T10:00');
    business.holds.push({serviceId:service,resourceId:bay,start:at(MONDAY+'T13:00'),end:at(MONDAY+'T15:00')});
    await done(close({what:'units',unit_ids:[bay],from:TUESDAY,label:'New floor'}));
    const day=await look({date:MONDAY}),week=await look({date:MONDAY,days:7});
    expect(day).toEqual({failed:false,time_zone:'America/New_York',business_hours:{[MONDAY]:'09:00-17:00'},shown:2,total:2,calendar:[
      {from:MONDAY+'T10:00',to:MONDAY+'T12:00',what:'booked',service:'Full detail',unit:'Bay 1',booking_id:booking.id},
      {from:MONDAY+'T13:00',to:MONDAY+'T15:00',what:'checkout in progress',service:'Full detail',unit:'Bay 1'}]});
    expect(week.calendar).toHaveLength(3);
    expect(Object.keys(week.business_hours)).toHaveLength(7);
    expect(week.calendar[2]).toMatchObject({what:'unavailable',for:'Bay 1',label:'New floor'});
    expect(JSON.stringify([day,week])).not.toMatch(/Maria|Lopez|guest\.example|555/);
    expect((await look({date:TUESDAY})).calendar).toHaveLength(1);
    expect((await look({date:'2026-12-30'})).calendar).toEqual([]);
  });
  it('says since when a car should be back, and no end that nobody knows',async()=>{
    const service=running('VEHICLE_RENTAL'),[car]=business.state.inventory.resources,port=business.port.bind(business),bookingId=business.id();
    business.state.inventory.services[0]!.turnaroundMinutes=60;
    // As the database reports it: the unit stays taken from when it would have been ready again until the end of the days that are asked for.
    const shared={serviceId:service,bookingId,quantity:1},event={...shared,id:'overdue:'+bookingId,kind:'assignment' as const,resourceId:car!.id,start:at('2026-12-23T11:00'),end:at(FRIDAY+'T00:00'),label:'Return overdue'};
    let events:OwnerCalendar['events']=[event];
    business.port=()=>{const {calendar,...rest}=port();return {...rest,calendar:{...calendar!,read:async(date,days)=>({...await calendar!.read(date,days),events})}};};
    const late={due_back:'2026-12-23T10:00',what:'return is overdue',service:'Compact car',unit:'Compact car 1',booking_id:bookingId};
    expect((await look({date:TODAY})).calendar).toEqual([late]);
    // On the day it was due there is the booking itself as well.
    const taken={...event,id:'allocation:'+bookingId,start:at('2026-12-21T10:00'),end:event.start};
    events=[{...shared,id:'booking:'+bookingId,kind:'confirmed',resourceId:null,start:taken.start,end:at('2026-12-23T10:00'),label:'Compact car'},taken,event];
    expect((await look({date:'2026-12-23',days:7})).calendar).toEqual([late]);
  });
  it('shows the calendar of one service or unit alone',async()=>{
    const service=running('HOUSEKEEPING'),crew=business.state.inventory.resources[0]!.id,van=business.addUnit({name:'Van'}),other=business.addService({name:'Windows',resourceId:van});
    business.openWeekdays(service,other);
    const [mine,theirs]=[book(service,MONDAY+'T09:00'),book(other,MONDAY+'T09:00')];
    await done(close({what:'units',unit_ids:[van],from:MONDAY+'T13:00',to:MONDAY+'T14:00',label:'Garage'}));
    const ids=async(input:object)=>(await look({date:MONDAY,...input})).calendar.map((row:{booking_id?:string;label?:string})=>row.booking_id??row.label);
    expect([await ids({service_id:service}),await ids({service_id:other}),await ids({unit_id:crew}),await ids({unit_id:van})])
      .toEqual([[mine.id],[theirs.id,'Garage'],[mine.id],[theirs.id,'Garage']]);
  });
  it('gives long lists in parts',async()=>{
    open();
    const ids=Array.from({length:60},(_,n)=>business.addService({name:'Service '+n}));
    business.openWeekdays(...ids);
    const first=await look();
    expect(JSON.stringify(first).length).toBeLessThan(20000);
    const second=await look({cursor:first.next});
    expect([...first.services,...second.services].map((row:{id:string})=>row.id)).toEqual(ids.slice(0,first.shown+second.shown));
    expect(first).toMatchObject({total:60});
  });
  it('says how many units and closures it leaves out, and how to see them',async()=>{
    open();
    const ids=Array.from({length:25},(_,n)=>business.addUnit({name:'Van '+n}));
    business.openWeekdays();
    for(const targetId of ids)business.state.calendar.schedules.push({scope:'resource',targetId,windows:[{weekday:1,startMinute:600,endMinute:900}],special:[],policy:null});
    for(let n=0;n<60;n++)business.state.calendar.blocks.push({id:business.id(),scope:'business',targetId:null,kind:'closure',start:at(addDays(MONDAY,n)+'T00:00'),end:at(addDays(MONDAY,n)+'T12:00'),label:'Morning '+n});
    const result=await look();
    expect(result).toMatchObject({more_units:(25-result.units_with_own_hours.length)+' more with own hours. Ask with unit_id.',
      more_closures:(60-result.closures.length)+' later ones. Ask with a date.'});
    expect(result.closures.at(-1).label).toBe('Morning '+(result.closures.length-1));
  });
  it('says so when nothing is set up yet',async()=>{
    open();
    expect(await look()).toMatchObject({business:'No opening hours yet, so nothing can be booked.',services:[],closures:[]});
  });
  it.each<[object,string]>([[{service_id:'x',unit_id:'y'},'Ask for a service or a unit, not both.'],[{days:7},'days only goes with date.'],[{date:'tomorrow'},'"tomorrow" is not a date.'],
    [{service_id:'x'},'There is no service with the id x.'],[{unit_id:'x'},'There is no unit with the id x.']])('refuses %j',async(input,reason)=>{
    running('HOUSEKEEPING');
    expect(await look(input)).toMatchObject(refusal(reason));
  });
});

describe('start times that the row of a card has no room for',()=>{
  /** A business that is open day and night, and its trips: `own` ones leave at fixed times, the others follow the business. */
  function harbour(){
    open('TOURS_EXPERIENCES');
    business.openWeekdays();
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
  }
  const trip=(name:string,durationMinutes:number)=>business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes,resourceId:business.addUnit({name:name+' boat',kind:'vessel',mode:'pooled',capacity:12})});
  const leaves=(id:string,departures:string[],...departure_days:string[])=>done(hours({for:'services',service_ids:[id],departures,departure_days}));
  const follows=(...ids:string[])=>done(hours({for:'services',service_ids:ids,start_every_minutes:60}));
  const week=async(id:string,from=MONDAY,days=7)=>(await Promise.all(Array.from({length:days},async(_,index)=>{const date=addDays(from,index),times=await offered(id,date);return times?[date.slice(5)+' '+times]:[];}))).flat();
  const starts=(step=0)=>rows(step).filter(row=>row.startsWith('Start times on'));

  it('are named when a trip is still under way at the time that is closed now',async()=>{
    harbour();
    const tour=trip('Sunset tour',120),island=trip('Island package',2880);
    await follows(tour);
    await leaves(island,['08:00'],'wednesday','saturday');
    await done(hours({for:'business',days:{sunday:'closed'}}));
    expect(starts()).toEqual(['Start times on Sun, Dec 27, 2026, as long as nothing is booked: "Sunset tour" 12:00 AM to 11:00 PM, every hour -> "Sunset tour" none']);
    // The last two hours of Saturday are gone for the tour as well: it would end after midnight.
    expect(card().warnings).toEqual(['"Sunset tour" can then no longer start on Saturdays at 11:00 PM, because it would not fit into these hours.',
      '"Island package" can then no longer start on Saturdays, because it would not fit into these hours.']);
    expect(await week(island)).toEqual(['12-30 08:00']);
  });
  it('are named for a single date that a trip passes, also beside other services',async()=>{
    harbour();
    const tour=trip('Sunset tour',120),island=trip('Island package',2880);
    await follows(tour);
    await leaves(island,['08:00'],'thursday');
    await done(hours({for:'business',special_dates:{'2027-01-01':'09:00-13:00'}}));
    expect(starts()).toEqual([expect.stringMatching(/^Start times on Fri, Jan 1, 2027, .*: "Sunset tour" 12:00 AM to 11:00 PM, every hour -> "Sunset tour" 9:00 AM, 10:00 AM, 11:00 AM$/)]);
    expect(card().warnings).toContain('"Island package" can then no longer start on Thu, Dec 31, 2026, because it would not fit into these hours.');
    expect(await week(island,MONDAY,14)).toEqual(['01-07 08:00']);
  });
  it('are named when the same card gives the trip other days',async()=>{
    harbour();
    const island=trip('Island package',1440);
    await leaves(island,['11:00'],'saturday');
    await done(hours({for:'business',days:{sunday:'closed'},service_ids:[island],departures:['11:00'],departure_days:['wednesday']}));
    expect(card().warnings).toEqual(['"Island package" can then no longer start on Saturdays, because it would not fit into these hours.']);
    expect(await week(island)).toEqual(['12-30 11:00']);
  });
  it('are of the services that change, however many others there are',async()=>{
    open('TOURS_EXPERIENCES');
    business.openWeekdays();
    for(const letter of ['A','B','C','D'])await leaves(trip('Morning tour '+letter,120),['10:00'],'monday','tuesday','wednesday','thursday','friday');
    const cruise=trip('Harbour cruise',120),walk=trip('Reef walk',60);
    await follows(cruise,walk);
    await leaves(walk,['12:00'],'friday');
    await done(hours({for:'business',days:{monday:'10:00-14:00',friday:'09:00-12:30'}}));
    expect(starts()).toEqual(['Start times on Fri, Dec 25, 2026, as long as nothing is booked: "Harbour cruise" 9:00 AM to 3:00 PM, every hour; "Reef walk" 12:00 PM -> "Harbour cruise" 9:00 AM, 10:00 AM; "Reef walk" none']);
    expect(card().warnings).toEqual([]);
    expect(await week(cruise)).toEqual(expect.arrayContaining(['12-28 10:00 11:00 12:00','01-01 09:00 10:00']));
    await done(hours({for:'business',days:{saturday:'10:00-14:00'}}));
    expect(starts()).toEqual(['Start times on Sat, Dec 26, 2026, as long as nothing is booked: "Harbour cruise" none -> "Harbour cruise" 10:00 AM, 11:00 AM, 12:00 PM']);
  });
  it('are not listed one by one for a day on which the clocks change at midnight',async()=>{
    open('TOURS_EXPERIENCES',{timezone:'America/Havana'},'2027-02-24T15:00:00.000Z');
    business.openWeekdays();
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    const tour=trip('Sunset tour',60);
    await follows(tour);
    await done(hours({for:'services',service_ids:[tour],departures:['16:30'],departure_days:['friday']}));
    const said=card().consequences.filter(line=>/Mar 14|Nov 7/.test(line));
    expect(said).toEqual(['2027-03-14','2027-11-07'].map(date=>'"Sunset tour" cannot be booked on '+dateLabel(date)+'. The clock changes then. Opening hours cannot begin or end during the change.'));
    expect(await offered(tour,'2027-03-14')).toBe('');
  });
  it('are said once for a service that only changes on another day than the row is about',async()=>{
    open('TOURS_EXPERIENCES');
    business.openWeekdays();
    const cruise=trip('Harbour cruise',120),island=trip('Island ferry',60);
    await follows(cruise,island);
    await done(hours({for:'services',service_ids:[island],days:{friday:'10:00-12:00'}}));
    await done(hours({for:'business',days:{friday:'10:00-15:00',monday:'09:00-13:00'}}));
    expect(starts()).toEqual([expect.stringMatching(/^Start times on Fri, Dec 25, 2026, .*: "Harbour cruise" /)]);
    expect(card().consequences).toContain('"Island ferry" then starts on Mondays at 9:00 AM, 10:00 AM, 11:00 AM, 12:00 PM instead of 9:00 AM to 4:00 PM, every hour.');
  });
  it('are named for every day that new rules touch, and not for days that the card closes',async()=>{
    open('TOURS_EXPERIENCES');
    business.openWeekdays();
    const cruise=trip('Harbour cruise',120),long=trip('Long trip',180);
    await done(hours({for:'business',days:{saturday:'10:00-13:30'}}));
    await follows(cruise,long);
    const said=()=>[...card().warnings,...card().consequences].filter(line=>/no longer|instead of|also start/.test(line));
    // The row has one day. Saturdays do not lose the same as the others, so nobody could tell from it what becomes of them.
    await done(hours({for:'services',service_ids:[cruise,long],cleanup_minutes:45}));
    expect([starts(0),starts(1)].map(([row])=>row!.slice(0,32))).toEqual(['Start times on Fri, Dec 25, 2026','Start times on Fri, Dec 25, 2026']);
    expect(said()).toEqual(['"Harbour cruise" can then no longer start on Mondays, Tuesdays, Wednesdays and Thursdays at 3:00 PM and on Saturdays at 11:00 AM, because it would not fit into its hours.',
      '"Long trip" can then no longer start on Saturdays, because it would not fit into its hours.',
      '"Long trip" can then no longer start on Mondays, Tuesdays, Wednesdays and Thursdays at 2:00 PM, because it would not fit into its hours.']);
    await done(hours({for:'business',days:{thursday:'closed',friday:'closed',saturday:'closed'}}));
    expect(said()).toEqual([]);
  });
  it('are named when the card has a line for that day and it does not show why',async()=>{
    harbour();
    const tour=trip('Sunset tour',120);
    await follows(tour);
    // Hours of its own come with these departures, so there is a line for every day. Two of them look as before and lose their last start all the same.
    await done(hours({for:'business',days:{monday:'07:30-13:30',thursday:'closed'},service_ids:[tour],departures:['16:30'],departure_days:['friday']}));
    expect(rows(1)).toEqual(expect.arrayContaining(['Wednesday: business hours (open 24 hours) -> open 24 hours','Sunday: business hours (open 24 hours) -> open 24 hours']));
    expect(card().warnings).toContain('"Sunset tour" can then no longer start on Wednesdays and Sundays at 11:00 PM, because it would not fit into these hours.');
    expect((await offered(tour,'2026-12-27')).split(' ').at(-1)).toBe('22:00');
    // The row has Friday, and Saturday closes at the same hour. Only there the last trips would run into a closed day.
    const night=trip('Night sail',180);
    await follows(night);
    await done(hours({for:'business',days:{friday:'10:00-24:00',saturday:'10:00-24:00',sunday:'closed'}}));
    expect(starts()).toEqual([expect.stringMatching(/^Start times on Fri, Dec 25, 2026, .*"Night sail" 10:00 AM to 9:00 PM, every hour$/)]);
    expect(await week(night,FRIDAY,2)).toEqual([expect.stringMatching(/^12-25 10:00 .* 21:00$/),expect.stringMatching(/^12-26 10:00 .* 21:00$/)]);
    expect(card().warnings.filter(line=>line.includes('Night sail'))).toEqual([]);
    await done(hours({for:'business',days:{friday:'09:00-24:00',saturday:'00:00-24:00',sunday:'closed'}}));
    await done(hours({for:'business',days:{friday:'10:00-24:00',saturday:'10:00-24:00',sunday:'00:00-24:00'}}));
    expect(await week(night,FRIDAY,2)).toEqual([expect.stringMatching(/ 21:00$/),expect.stringMatching(/ 23:00$/)]);
    expect(card().consequences).toContain('"Night sail" can then also start on Saturdays at 10:00 PM, 11:00 PM.');
    await done(hours({for:'business',days:{friday:'11:00-24:00',saturday:'11:00-24:00',sunday:'closed'}}));
    expect(starts()).toEqual([expect.stringMatching(/^Start times on Fri, Dec 25, 2026, /)]);
    expect(card().warnings).toContain('"Night sail" can then no longer start on Saturdays at 10:00 PM, 11:00 PM, because it would not fit into these hours.');
  });
  it('are not said again for days that change like the one in the row',async()=>{
    open('VEHICLE_RENTAL');
    const car=OFFER.VEHICLE_RENTAL();
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[car]}));
    await done(hours({for:'business',days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'10:00-18:00']))}));
    expect(rows().at(-1)).toMatch(/^Pickup times on Fri, Dec 25, 2026, .* -> "Compact car" 10:00 AM to 5:00 PM, every hour$/);
    expect([...card().warnings,...card().consequences].filter(line=>/also be picked up|no longer|instead of/.test(line))).toEqual([]);
  });
  it('are named on the card of a unit, which does not say who needs it',async()=>{
    harbour();
    const island=trip('Island package',2160),boat=business.state.inventory.resources[0]!.id,taxi=business.addService({name:'Water taxi',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:60,resourceId:boat});
    await follows(island,taxi);
    await done(hours({for:'units',unit_ids:[boat],days:{tuesday:'closed'}}));
    // The row has Sunday, on which only the long trip changes. The short one has no Tuesday any more.
    expect(starts()).toEqual([expect.stringMatching(/^Start times on Sun, Dec 27, 2026, [^:]*: "Island package" [^"]* -> "Island package" [^"]*$/)]);
    expect(card().warnings).toEqual(['"Island package" can then no longer start on Mondays, because it would not fit into these hours.','"Water taxi" can then no longer start on Tuesdays.']);
    expect(await week(taxi,MONDAY,3)).toEqual([expect.stringMatching(/^12-28 /),expect.stringMatching(/^12-30 /)]);
  });
  it('are named for a rental that would come back on a day on which its only unit is not there',async()=>{
    open('VEHICLE_RENTAL');
    const locationId=business.addLocation(),categoryId=business.addCategory('Van'),van=business.addUnit({name:'Van 1',kind:'vehicle',vehicle:CAR,locationId,categoryId});
    const service=business.addService({name:'Van',mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,locationId,categoryId,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:0}});
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[service]}));
    await done(hours({for:'units',unit_ids:[van],days:{sunday:'10:00-14:00',tuesday:'closed'}}));
    expect((await week(service)).map(day=>day.slice(0,5))).toEqual(['12-30','12-31','01-01','01-02','01-03']);
    expect(rows().at(-1)).toMatch(/^Pickup times on Sat, Dec 26, 2026, /);
    expect(card().warnings).toEqual(['"Van" can then no longer be picked up on Mondays for 1 day, because it could not be brought back within these hours.']);
    // A closed day of the business is said as before, once.
    await done(hours({for:'business',days:{saturday:'closed'}}));
    expect([...card().warnings,...card().consequences].filter(line=>line.includes('"Van"'))).toEqual(['"Van" cannot be picked up on Friday for less than 2 days, because Saturday is closed.']);
  });
  it('are not those of the departures on this card when special hours are in the way',async()=>{
    harbour();
    const sail=trip('Night sail',480),dive=trip('Dive trip',360);
    await done(hours({for:'services',service_ids:[dive],special_dates:{'2027-01-08':'05:00-06:30','2027-01-14':'00:00-24:00'},start_every_minutes:1440}));
    await leaves(dive,['07:00'],'thursday','friday');
    const said=()=>card().consequences.filter(line=>line.includes('special hours'));
    expect(said()).toEqual(['"Dive trip" does not start on Fri, Jan 8, 2027, because of special hours.','"Dive trip" starts at 12:00 AM instead of 7:00 AM on Thu, Jan 14, 2027, because of special hours.']);
    expect(await Promise.all(['2027-01-07','2027-01-08','2027-01-14','2027-01-15'].map(date=>offered(dive,date)))).toEqual(['07:00','','00:00','07:00']);
    // Special hours of the same card, on the day on which the trip comes back.
    await done(hours({for:'services',service_ids:[sail],departures:['22:00'],departure_days:['monday','saturday'],special_dates:{'2027-01-05':'04:30-05:30'}}));
    expect(said()).toEqual(['"Night sail" does not start on Mon, Jan 4, 2027, because of special hours.']);
    expect(await week(sail,'2027-01-02',10)).toEqual(['01-02 22:00','01-09 22:00','01-11 22:00']);
    // A departure that was there before is lost, which the row says.
    await done(hours({for:'services',service_ids:[sail],departures:['22:00'],departure_days:['monday','saturday'],special_dates:{'2027-01-10':'04:30-05:30'}}));
    expect(said()).toEqual([]);
    expect(starts()).toEqual(['Start times on Sat, Jan 9, 2027, as long as nothing is booked: 10:00 PM -> none']);
  });
  it('can also be new on a day nobody spoke about',async()=>{
    harbour();
    business.state.calendar.schedules[0]!.windows=business.state.calendar.schedules[0]!.windows.filter(({weekday})=>weekday!==0);
    const night=trip('Night sail',240);
    await follows(night);
    await done(hours({for:'business',days:{sunday:'00:00-04:00'}}));
    expect(starts()).toEqual(['Start times on Sun, Dec 27, 2026, as long as nothing is booked: "Night sail" none -> "Night sail" 12:00 AM']);
    expect(card().consequences).toContain('"Night sail" can then also start on Saturdays at 9:00 PM, 10:00 PM, 11:00 PM.');
  });
  it('are named for every day that new rules touch in another way than the one in the row',async()=>{
    harbour();
    const reef=trip('Reef trip',120);
    await leaves(reef,['10:00','14:00'],'monday','tuesday');
    await leaves(reef,['08:00','12:00'],'saturday');
    const changed=async(input:object)=>{await done(hours({for:'services',service_ids:[reef],...input}));return [...card().warnings,...card().consequences].filter(line=>line.includes('"Reef trip" can then'));};
    expect(await changed({cleanup_minutes:30})).toEqual(['"Reef trip" can then no longer start on Mondays and Tuesdays at 2:00 PM, because it would not fit into its hours.']);
    expect(starts()).toEqual(['Start times on Sat, Dec 26, 2026, as long as nothing is booked: 8:00 AM, 12:00 PM -> 8:00 AM']);
    expect(await week(reef)).toEqual(['12-28 10:00','12-29 10:00','01-02 08:00']);
    expect(await changed({cleanup_minutes:0,start_every_minutes:120})).toEqual(['"Reef trip" can then also start on Mondays and Tuesdays at 12:00 PM, 2:00 PM.']);
    expect(await week(reef)).toEqual(['12-28 10:00 12:00 14:00','12-29 10:00 12:00 14:00','01-02 08:00 10:00 12:00']);
  });
  it('are named for a tour that is not sold on the day in the row, and for the fifth and sixth one',async()=>{
    harbour();
    const winter=trip('Winter crossing',1440),summer=trip('Summer crossing',1440),dates={first_day:'2027-06-01',last_day:'2027-08-31'};
    for(const id of [winter,summer])await done(hours({for:'services',service_ids:[id],departures:['08:00'],departure_days:['wednesday','saturday'],book_ahead_days:365}));
    await done(talk.use('propose_package_dates',{service_id:summer,dates}));
    expect(await offered(summer,'2027-06-12')).toBe('08:00');
    await done(hours({for:'business',days:{sunday:'closed'}}));
    expect(starts()).toEqual(['Start times on Sat, Dec 26, 2026, as long as nothing is booked: "Winter crossing" 8:00 AM -> "Winter crossing" none']);
    expect(card().warnings).toEqual(['"Summer crossing" can then no longer start on Saturdays, because it would not fit into these hours.']);
    expect(await offered(summer,'2027-06-12')).toBe('');
    harbour();
    const all=[...'ABCDEF'].map(letter=>trip('Crossing '+letter,1440));
    await done(hours({for:'services',service_ids:all,departures:['08:00'],departure_days:['wednesday','saturday']}));
    await done(hours({for:'business',days:{sunday:'closed'}}));
    expect(starts()).toEqual([expect.stringMatching(/"Crossing D" 8:00 AM; and 2 more services -> .*"Crossing D" none; and 2 more services$/)]);
    expect(card().warnings).toEqual(['"Crossing E" and "Crossing F" can then no longer start on Saturdays, because they would not fit into these hours.']);
  });
  it('are told as those of one date when only that date has special hours',async()=>{
    open('TOURS_EXPERIENCES');
    const party=trip('Party cruise',180),said=()=>[...card().warnings,...card().consequences].filter(line=>line.includes('"Party cruise" can'));
    business.openWeekdays();
    await done(hours({for:'business',days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'12:00-24:00'])),service_ids:[party],start_every_minutes:60}));
    await done(hours({for:'business',special_dates:{'2027-01-01':'00:00-24:00'}}));
    expect(said()).toEqual(['"Party cruise" can then also start on Thu, Dec 31, 2026 at 10:00 PM, 11:00 PM.']);
    expect((await Promise.all(['2026-12-31','2027-01-07'].map(date=>offered(party,date)))).map(times=>times.slice(-5))).toEqual(['23:00','21:00']);
    await done(hours({for:'business',special_dates:{'2027-01-01':'remove'}}));
    expect(said()).toEqual(['"Party cruise" can then no longer start on Thu, Dec 31, 2026 at 10:00 PM, 11:00 PM, because it would not fit into these hours.']);
  });
  it('are named on the day after special hours when time is needed before a trip',async()=>{
    harbour();
    const kayak=trip('Night kayak',60);
    await done(hours({for:'services',service_ids:[kayak],prep_minutes:30,start_every_minutes:60}));
    expect((await offered(kayak,'2027-01-01')).slice(0,11)).toBe('00:00 01:00');
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-18:00'}}));
    expect(card().warnings).toContain('"Night kayak" can then no longer start on Fri, Jan 1, 2027 at 12:00 AM, because it would not fit into these hours.');
    expect((await offered(kayak,'2027-01-01')).slice(0,11)).toBe('01:00 02:00');
  });
  it('of a rental are told for its shortest length, as long as longer ones are possible',async()=>{
    open('VEHICLE_RENTAL');
    const locationId=business.addLocation(),resourceId=business.addUnit({name:'Kia',kind:'vehicle',locationId,vehicle:CAR});
    const car=(name:string,maxPeriods:number)=>business.addService({name,mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,locationId,resourceId,rental:{periodMinutes:1440,minPeriods:1,maxPeriods,depositAmount:0}});
    const compact=car('Compact car',30),day=car('Day car',1);
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[compact,day]}));
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-13:00'}}));
    expect(rows().at(-1)).toMatch(/^Pickup times on Thu, Dec 31, 2026, for the shortest rental and as long as nothing is booked: /);
    expect(card().warnings).toEqual(['"Compact car" can then no longer be picked up on Wed, Dec 30, 2026 at 2:00 PM, 3:00 PM, 4:00 PM for 1 day, because it could not be brought back within these hours.',
      '"Day car" can then no longer be picked up on Wed, Dec 30, 2026 at 2:00 PM, 3:00 PM, 4:00 PM, because it could not be brought back within these hours.']);
    expect(card().consequences).toContain('For rentals of any length these are the hours for pickup and return, so each has to be back by closing time. On a closed day nothing is picked up or returned, but a rental can run over it.');
    expect([await offered(compact,'2026-12-30',1),await offered(compact,'2026-12-30',2),await offered(compact,'2026-12-29',2)]).toEqual(['09:00 10:00 11:00 12:00 13:00','09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00','09:00 10:00 11:00 12:00 13:00']);
  });
  it('are not said to be lost on days that are closed anyway, and are named where only another unit was there',async()=>{
    open('TOURS_EXPERIENCES');
    const categoryId=business.addCategory('Yachts'),[one,two]=[1,2].map(n=>business.addUnit({name:'Yacht '+n,kind:'vessel',categoryId})) as [string,string];
    const charter=business.addService({name:'Private charter',mode:'EXCLUSIVE_RESOURCE_SLOT',durationMinutes:120,categoryId}),said=()=>card().warnings.filter(line=>line.includes('"Private charter"'));
    await done(hours({for:'business',days:EVERY_DAY,service_ids:[charter],start_every_minutes:120}));
    await done(hours({for:'business',special_dates:{'2026-12-31':'09:00-12:00'}}));
    await done(close({what:'business',from:'2026-12-31'}));
    await done(close({what:'units',unit_ids:[two],kind:'maintenance',from:'2027-01-04',to:'2027-01-06'}));
    await done(hours({for:'services',service_ids:[charter],cleanup_minutes:90}));
    expect(said()).toEqual([]);
    // On most days the other yacht takes over. While that is in maintenance nobody does.
    await done(hours({for:'units',unit_ids:[one],days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'12:00-17:00']))}));
    expect(card().consequences).toContain('"Private charter" then starts on Mon, Jan 4, 2027 to Wed, Jan 6, 2027 at 1:00 PM instead of 9:00 AM, 11:00 AM, 1:00 PM.');
    expect(await week(charter,'2027-01-03',5)).toEqual(['01-03 09:00 11:00 13:00','01-04 13:00','01-05 13:00','01-06 13:00','01-07 09:00 11:00 13:00']);
  });
  it('make the card outdated when what it says about another day is no longer so, and not when time passes',async()=>{
    harbour();
    const tour=trip('Sunset tour',120),shop=saved('business')!,sunday=shop.windows.findIndex(({weekday})=>weekday===0),monday=shop.windows.findIndex(({weekday})=>weekday===1);
    await follows(tour);
    const drafted=()=>hours({for:'business',days:{sunday:'closed'}});
    await drafted();
    expect(card().warnings).toEqual(['"Sunset tour" can then no longer start on Saturdays at 11:00 PM, because it would not fit into these hours.']);
    // Another day, about which the card says nothing.
    shop.windows[monday]!.endMinute=1080;
    expect(await approve()).toMatchObject({outcome:'applied'});
    harbour();
    const next=trip('Sunset tour',120),shut=saved('business')!;
    await follows(next);
    await drafted();
    // Nobody can start on Saturday evening any more, card or not.
    shut.windows[shut.windows.findIndex(({weekday})=>weekday===6)]!.endMinute=1080;
    expect(await approve()).toMatchObject({outcome:'stale'});
    expect(sunday).toBeGreaterThanOrEqual(0);
    harbour();
    const late=trip('Sunset tour',120);
    await follows(late);
    await hours({for:'business',special_dates:{'2026-12-27':'09:00-18:00'}});
    expect(card().warnings).toEqual(['"Sunset tour" can then no longer start on Sat, Dec 26, 2026 at 11:00 PM, because it would not fit into these hours.']);
    business.now='2026-12-27T13:00:00.000Z';
    expect(await approve()).toMatchObject({outcome:'applied'});
  });
});

describe('check_availability',()=>{
  const check=(service:string,input:object={})=>talk.use('check_availability',{service_id:service,date:MONDAY,...input});
  it('lists the start times of several days, and why there are none',async()=>{
    const service=running('HOUSEKEEPING');
    await done(close({what:'business',from:FRIDAY,label:'Christmas'}));
    const result=await check(service,{date:TODAY,days:5});
    expect(result.days).toEqual([
      {date:TODAY,day:'Thursday',starts:['10:00','11:00','12:00','13:00','14:00','15:00']},
      {date:FRIDAY,day:'Friday',starts:[],why:expect.arrayContaining([expect.stringContaining('Christmas')])},
      {date:SATURDAY,day:'Saturday',starts:[],why:['The business or this service is not open then.']},
      {date:'2026-12-27',day:'Sunday',starts:[],why:['The business or this service is not open then.']},
      {date:MONDAY,day:'Monday',starts:['09:00','10:00','11:00','12:00','13:00','14:00','15:00']}]);
    expect(result).toMatchObject({service:'Standard clean',time_zone:'America/New_York',note:'Its booking form is not online, so customers cannot book these times yet.'});
  });
  it('names every day on which a service starts when only some of its trips pass midnight',async()=>{
    open('TOURS_EXPERIENCES');
    const service=business.addService({name:'Sail',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:360,resourceId:business.addUnit({name:'Explorer',kind:'vessel',mode:'pooled',capacity:12})});
    business.openWeekdays();
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    for(const [time,day] of [['20:00','friday'],['10:00','monday']])await done(hours({for:'services',service_ids:[service],departures:[time],departure_days:[day]}));
    expect((await check(service,{date:'2027-01-09',days:3})).days).toEqual([{date:'2027-01-09',day:'Saturday',starts:[],why:['"Sail" does not start on Saturdays, only on Mondays and Fridays.']},
      expect.objectContaining({day:'Sunday',starts:[]}),{date:'2027-01-11',day:'Monday',starts:[{at:'10:00',places_left:12}]}]);
  });
  it('says on which days a trip leaves, and not that it would take too long on the days it is under way',async()=>{
    open('TOURS_EXPERIENCES');
    const service=business.addService({name:'Island package',mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:4320,resourceId:business.addUnit({name:'Explorer',kind:'vessel',mode:'pooled',capacity:12})});
    business.openWeekdays();
    await done(hours({for:'business',days:Object.fromEntries(Object.keys(EVERY_DAY).map(day=>[day,'00:00-24:00'])),service_ids:[service],departures:['08:00'],departure_days:['friday']}));
    const {days}=await check(service,{date:'2027-01-07',days:3});
    expect(days).toEqual([{date:'2027-01-07',day:'Thursday',starts:[],why:['The business or this service is not open then.']},{date:'2027-01-08',day:'Friday',starts:[{at:'08:00',places_left:12}]},
      {date:'2027-01-09',day:'Saturday',starts:[],why:['"Island package" does not start on Saturdays, only on Fridays.']}]);
    // When something is in the way on the day it leaves, that is the reason.
    await done(close({what:'units',unit_ids:[business.state.inventory.resources[0]!.id],from:'2027-01-10',label:'New sails'}));
    expect((await check(service,{date:'2027-01-08'})).days[0]).toMatchObject({starts:[],why:[expect.stringContaining('New sails')]});
  });
  it('names what is really in the way of a whole day, and not that a visit would end too late',async()=>{
    const service=running('HOUSEKEEPING');
    await done(close({what:'business',from:MONDAY,label:'Stocktaking'}));
    expect((await check(service)).days[0]).toMatchObject({starts:[],why:['Closed: Stocktaking.']});
    // When nothing fits into the day at all, that is the reason.
    business.state.inventory.services[0]!.durationMinutes=600;
    expect((await check(service,{date:TUESDAY})).days[0]).toMatchObject({starts:[],why:['With the time around it, it does not fit into the opening hours.']});
  });
  it('says which of two cars with one name is in the way',async()=>{
    const service=running('VEHICLE_RENTAL'),cars=business.state.inventory.resources;
    for(const [index,car] of cars.entries())Object.assign(car,{name:'Toyota Corolla',active:index===0,vehicle:{...car.vehicle!,plate:'COR-'+(index+1)}});
    await done(close({what:'units',unit_ids:[cars[0]!.id],from:MONDAY,label:'New brakes'}));
    expect((await check(service)).days[0].why).toEqual(['"Toyota Corolla (COR-2)" is switched off.']);
  });
  it('says that the clocks change when they skip the only start of the day',async()=>{
    const service=running('HOUSEKEEPING'),early=(weekday:number)=>({weekday,startMinute:150,endMinute:360});
    saved('business')!.windows=[0,6].map(early);
    Object.assign(saved('service',service)!.policy!,{slotIntervalMinutes:240,horizonDays:365});
    expect((await check(service,{date:'2027-03-13',days:2})).days).toEqual([{date:'2027-03-13',day:'Saturday',starts:['02:30']},
      {date:'2027-03-14',day:'Sunday',starts:[],why:['On Sun, Mar 14, 2027 the clocks change, so 2:30 AM does not exist that day. Choose a time at least an hour earlier or later.']}]);
  });
  it('leaves out pickup times that the website does not offer, because the rental would end on another date',async()=>{
    const service=running('VEHICLE_RENTAL'),times=async(date:string)=>(await check(service,{date})).days[0].starts.map((start:{at:string})=>start.at);
    saved('business')!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    saved('service',service)!.policy!.horizonDays=365;
    const [usual,shorter,longer]=[await times('2027-03-12'),await times('2027-03-13'),await times('2027-11-07')];
    // Over a day of 23 hours one that begins late ends a day later, and over one of 25 hours one that begins early ends on the same day.
    expect([usual[0],usual.at(-1),shorter[0],shorter.at(-1),longer[0],longer.at(-1)]).toEqual(['00:00','23:00','00:00','22:00','02:00','23:00']);
    expect(await check(service,{date:'2027-03-13',time:'23:00'})).toMatchObject({free:false,
      why:'The clocks change during this rental, so it would end on another date than the one the customer chooses.'});
    expect(await check(service,{date:'2027-03-13',time:'22:00'})).toMatchObject({free:true,end:'2027-03-14T23:00'});
    // A rental by the hour is asked for with a time, not with two dates.
    Object.assign(business.state.inventory.services[0]!,{durationMinutes:60,rental:{periodMinutes:60,minPeriods:1,maxPeriods:48,depositAmount:0}});
    expect(await check(service,{date:'2027-03-13',time:'23:00',periods:24})).toMatchObject({free:true,end:'2027-03-15T00:00'});
  });
  it('finds out why nothing is free with the bookings that matter alone',async()=>{
    const service=running('VEHICLE_RENTAL'),cars=business.state.inventory.resources.map(({id})=>id),van=rental('Van',{kind:'vehicle',vehicle:CAR});
    const taken=cars.map(resourceId=>book(service,MONDAY+'T09:00',{days:3,resourceId}).id);
    // Another car at the same time, and one of these at another time.
    book(van,MONDAY+'T09:00',{days:3,resourceId:business.state.inventory.resources[2]!.id});
    book(service,'2027-01-01T09:00',{days:1,resourceId:cars[0]!});
    const port=business.port.bind(business),seen=new Set<string|null>();
    business.port=()=>{const {calendar,...rest}=port();return {...rest,calendar:{...calendar!,obstacle:(state,input)=>{
      state.events.forEach(event=>seen.add(event.bookingId));
      return calendar!.obstacle(state,input);
    }}};};
    expect((await check(service,{date:TUESDAY})).days[0]).toMatchObject({starts:[],why:['It is fully booked then.']});
    expect([...seen].sort()).toEqual(taken.sort());
  });
  it('gives reasons that only differ in the time of day once',async()=>{
    const service=running('VEHICLE_RENTAL'),port=business.port.bind(business);
    // As the server words them.
    business.port=()=>{const {calendar,...rest}=port();return {...rest,calendar:{...calendar!,departures:()=>[],obstacle:(_,{start})=>
      'It would come back on Jan 2 at '+timeLabel(toMinute(toLocal(start,'America/New_York').slice(11)))+'. The business is closed on Saturdays.'}};};
    expect((await check(service)).days[0].why).toEqual(['It would come back on Jan 2 at 9:00 AM. The business is closed on Saturdays.']);
  });
  it('counts the places that are left on a tour, and answers for the number of guests',async()=>{
    const service=running('TOURS_EXPERIENCES');
    await done(hours({for:'services',service_ids:[service],departures:['09:00','13:00'],at_the_same_time:12}));
    book(service,MONDAY+'T09:00',{quantity:9});
    expect(await check(service)).toMatchObject({guests:1,days:[{starts:[{at:'09:00',places_left:3},{at:'13:00',places_left:12}]}]});
    expect(await talk.use('get_schedule',{date:MONDAY})).toMatchObject({calendar:[{what:'booked',unit:'Catamaran',guests:9}]});
    expect((await check(service,{guests:4})).days[0].starts).toEqual([{at:'13:00',places_left:12}]);
    expect(await check(service,{guests:4,time:'09:00'})).toMatchObject({free:false,why:'Only 3 places are left.',other_starts_that_day:[{at:'13:00',places_left:12}]});
    expect(await check(service,{guests:3,time:'09:00'})).toMatchObject({free:true,places_left:3,start:MONDAY+'T09:00',end:MONDAY+'T12:00'});
    expect(await check(service,{guests:13})).toMatchObject(refusal('takes at most 12 guests in one booking'));
  });
  it('counts the units that are free for the whole rental, also when a booking begins days later',async()=>{
    const service=running('VEHICLE_RENTAL'),[first,second]=business.state.inventory.resources;
    business.addLocation('Airport');business.addCategory('Vans');
    book(service,'2027-01-05T10:00',{days:2,resourceId:first!.id});
    expect((await check(service)).days[0].starts[0]).toEqual({at:'09:00',units_free:2});
    const long=await check(service,{periods:10});
    expect(long).toMatchObject({rented_for:'10 days'});
    expect(long.days[0].starts[0]).toEqual({at:'09:00',units_free:1});
    expect(await check(service,{periods:10,time:'10:00'})).toMatchObject({free:true,units_free:1,units:['Compact car 2'],end:'2027-01-07T10:00'});
    book(service,'2027-01-06T10:00',{days:1,resourceId:second!.id});
    expect(await check(service,{periods:10,time:'10:00'})).toMatchObject({free:false,why:'It is fully booked then.',other_starts_that_day:[]});
    expect(await check(service,{periods:31})).toMatchObject(refusal('"Compact car" can be rented for 1 day to 30 days, which is 1 to 30 periods.'));
  });
  it('asks the server about a large fleet in parts, and lets others go first in between',async()=>{
    const service=running('VEHICLE_RENTAL'),{categoryId,locationId}=business.state.inventory.resources[0]!,port=business.port.bind(business);
    for(let n=3;n<=23;n++)business.addUnit({name:'Compact car '+n,kind:'vehicle',categoryId,locationId,vehicle:{...CAR,plate:'B-'+n}});
    const cars=business.state.inventory.resources,other=business.addService({name:'Long rental',mode:'DATE_RANGE_RESOURCE',durationMinutes:1440,categoryId,locationId,rental:{periodMinutes:1440,minPeriods:1,maxPeriods:30,depositAmount:0}});
    // One in each part, one of them for another service, and one that has no car yet and could get any of them.
    for(const [n,id] of [[1,service],[12,other],[21,service]] as const)book(id,MONDAY+'T09:00',{days:1,resourceId:cars[n]!.id});
    book(other,MONDAY+'T09:00',{days:1,resourceId:null});
    // Far away, so it matters on none of these days.
    book(service,'2027-01-02T09:00',{days:1,resourceId:cars[2]!.id});
    let turns=0,spin=setImmediate(function next(){turns++;spin=setImmediate(next);});
    const seen:OwnerCalendar['events'][]=[],asked:number[]=[],whole=port().calendar!.departures(await port().calendar!.read(MONDAY,7),{serviceId:service,date:MONDAY,quantity:1,periods:1});
    business.port=()=>{const {calendar,...rest}=port();return {...rest,calendar:{...calendar!,departures:(state,input)=>{
      expect(state.inventory.resources.filter(unit=>unit.active).length).toBeLessThanOrEqual(10);
      asked.push(turns);seen.push(state.events);
      return calendar!.departures(state,input);
    }}};};
    const {days}=await check(service,{days:2});
    clearImmediate(spin);
    // The booking of the other service with a car only matters for that car.
    expect(seen.map(events=>events.filter(event=>event.serviceId===other).length)).toEqual([1,3,1,1,3,1]);
    expect(days[0].starts).toEqual(whole.map(proof=>({at:toLocal(proof.start,'America/New_York').slice(11),units_free:proof.options.length})));
    expect(days[0].starts[0]).toEqual({at:'09:00',units_free:20});
    expect(days[1].starts[0]).toEqual({at:'09:00',units_free:23});
    expect(asked).toHaveLength(6);
    expect(new Set(asked).size).toBe(6);
    expect(seen.flat().some(event=>event.start>'2027-01-01')).toBe(false);
  });
  it('asks no further when every start of a day has been found and nobody counts the crews',async()=>{
    open();
    const categoryId=business.addCategory('Crews'),service=business.addService({categoryId}),port=business.port.bind(business);
    for(let n=0;n<12;n++)business.addUnit({name:'Crew '+n,mode:'pooled',categoryId});
    business.openWeekdays(service);
    let asked=0;
    business.port=()=>{const {calendar,...rest}=port();return {...rest,calendar:{...calendar!,departures:(state,input)=>{asked++;return calendar!.departures(state,input);}}};};
    expect((await check(service,{date:FRIDAY,days:2})).days.map((day:{starts:string[]})=>day.starts.length)).toEqual([7,0]);
    expect(asked).toBe(1);
    // Only one at a time, whichever crew does it.
    book(service,FRIDAY+'T10:00',{resourceId:business.state.inventory.resources[11]!.id});
    expect((await check(service,{date:FRIDAY})).days[0].starts).toEqual(['12:00','13:00','14:00','15:00']);
  });
  it('sees a booking for which the unit would not be ready in time',async()=>{
    const service=running('VEHICLE_RENTAL'),[first,second]=business.state.inventory.resources;
    business.state.inventory.services[0]!.turnaroundMinutes=4320;
    // The car would be back on January 5 and ready again on January 8.
    book(service,'2027-01-08T09:00',{days:3,resourceId:first!.id});
    const starts=(await check(service,{periods:8})).days[0].starts;
    expect([starts[0],starts[1]]).toEqual([{at:'09:00',units_free:2},{at:'10:00',units_free:1}]);
    // And one that ended before still blocks the other car for three days.
    book(service,'2026-12-25T12:00',{days:1,resourceId:second!.id});
    expect((await check(service,{periods:8})).days[0].starts[0]).toEqual({at:'09:00',units_free:1});
  });
  it('says so when a list cannot look far enough ahead for a very long rental',async()=>{
    open('EQUIPMENT_RENTAL');
    const service=rental('Excavator',{kind:'equipment'},{maxPeriods:90});
    business.openWeekdays(service);
    expect((await check(service,{periods:60})).note).toContain('only the next six weeks of bookings were looked at. Ask again with a time to be sure.');
    expect((await check(service,{periods:5})).note).not.toContain('six weeks');
    // The server itself looks at every booking when it is asked about one time.
    expect((await check(service,{periods:60,time:'10:00'})).note).not.toContain('six weeks');
  });
  it('gives the reason of the server for one exact time',async()=>{
    const service=running('JUNK_REMOVAL'),booking=book(service,MONDAY+'T10:00');
    expect(await check(service,{time:'10:00'})).toMatchObject({free:false,why:'It is fully booked then.',other_starts_that_day:['12:00','13:00','14:00','15:00']});
    expect(await check(service,{time:'10:30'})).toMatchObject({free:false,why:'Start times are every 1 hour from 9:00 AM.'});
    expect(await check(service,{date:TODAY,time:'09:00'})).toMatchObject({free:false,why:'Bookings need 1 hour notice.'});
    expect(await check(service,{time:'12:00'})).toMatchObject({free:true,units:['Truck'],end:MONDAY+'T14:00'});
    expect(JSON.stringify(await check(service))).not.toContain(booking.reference);
  });
  it.each<[string,(service:string)=>void,string]>([
    ['it is switched off',()=>{business.state.inventory.services[0]!.active=false;},'It is switched off.'],
    ['the business has no hours',()=>{business.state.calendar.schedules=business.state.calendar.schedules.slice(1);},'The business has no opening hours yet.'],
    ['it has no rules',()=>{business.state.calendar.schedules=business.state.calendar.schedules.slice(0,1);},'It has no booking rules yet.'],
    ['its units are in the garage',()=>business.state.inventory.resources.forEach(unit=>{unit.maintenance=true;}),
      'Everything it needs is switched off or out of service: "Compact car 1" and "Compact car 2".'],
    ['it has no units',()=>{business.state.inventory.resources=[];},'It has no unit that could be booked.'],
    ['its location is closed',()=>{business.state.inventory.locations[0]!.active=false;},'Its location is closed.'],
    ['its category is switched off',()=>{business.state.inventory.categories[0]!.active=false;},'Everything it needs is switched off or out of service'],
  ])('says that nothing can be booked at all because %s',async(_,change,reason)=>{
    const service=running('VEHICLE_RENTAL');
    change(service);
    const result=await check(service,{days:7});
    expect(result.cannot_be_booked).toContain(reason);
    expect(result).not.toHaveProperty('days');
  });
  it('mentions a booking form that is offline, and nothing when it is online',async()=>{
    business=await sampleBusiness('TOURS_EXPERIENCES');talk=new PracticeConversation(business,[schedule,bookings,forms]);
    const [sunset,charter]=business.state.inventory.services,site=business.state.sites[sunset!.id]!.site!,unseen={note:expect.stringMatching(/^Its booking form has not loaded on a website since it was last published.* get_website says what is missing\.$/)};
    expect(await check(sunset!.id)).toMatchObject(unseen);
    site.loaded=business.now;
    expect(await check(sunset!.id)).not.toHaveProperty('note');
    // Published again, and the website still has the code of the version before.
    site.versionId=charter!.id;
    expect(await check(sunset!.id,{time:'16:00'})).toMatchObject({free:true,...unseen});
    // Without websites there is nothing to look up.
    const port=business.port.bind(business);
    business.port=()=>{const {website:_,...rest}=port();return rest;};
    expect(await check(sunset!.id)).not.toHaveProperty('note');
    business.port=port;
    expect(await check(charter!.id)).toMatchObject({note:'Its booking form is not online, so customers cannot book these times yet.'});
    // A private boat has no places to count.
    expect((await check(charter!.id)).days[0].starts[0]).toBe('08:00');
    // Customers see a form there, and still nobody can book with it. That it has not loaded yet matters less.
    const only='Its booking form only takes quote requests, so customers cannot book these times there.';
    talk=new PracticeConversation(business,[schedule,bookings,formTools]);
    expect(await talk.use('propose_booking_form',{service_ids:[sunset!.id],quote_requests_only:true})).toMatchObject({failed:false});
    await talk.approveAll();
    expect(await check(sunset!.id,{time:'16:00'})).toMatchObject({free:true,note:only});
    Object.assign(site,{versionId:business.state.forms[sunset!.id]!.active,loaded:business.now});
    expect(await check(sunset!.id)).toMatchObject({note:only});
  });
  it('gives the reason of the server for a rental, which can start on a day when it is long enough',async()=>{
    open('VEHICLE_RENTAL');
    const car=OFFER.VEHICLE_RENTAL();
    await done(hours({for:'business',days:{...WEEKDAYS,saturday:'09:00-17:00'},service_ids:[car]}));
    const {days}=await check(car,{date:'2027-01-09'});
    expect(days[0]).toMatchObject({starts:[],why:[expect.not.stringContaining('does not start on')]});
    expect((await check(car,{date:'2027-01-09',periods:2})).days[0].starts).toHaveLength(8);
  });
  it('knows that a day can be open only for the cleaning after a trip, or for the preparation of one',async()=>{
    open('TOURS_EXPERIENCES');
    business.openWeekdays();
    business.state.calendar.schedules[0]!.windows=[0,1,2,3,4,5,6].map(weekday=>({weekday,startMinute:0,endMinute:1440}));
    const boat=()=>business.addUnit({name:'Swift',kind:'vessel',mode:'pooled',capacity:12}),sail=(name:string)=>business.addService({name,mode:'SCHEDULED_CAPACITY',capacity:12,durationMinutes:180,resourceId:boat()});
    const [late,early]=[sail('Evening sail'),sail('Night fishing')];
    await done(hours({for:'services',service_ids:[late],departures:['21:00'],departure_days:['friday'],cleanup_minutes:60}));
    expect((await check(late,{date:'2027-01-09'})).days[0].why).toEqual(['"Evening sail" does not start on Saturdays, only on Fridays.']);
    await done(hours({for:'services',service_ids:[early],days:{friday:'23:00-24:00',saturday:'00:00-05:00',sunday:'closed',monday:'closed',tuesday:'closed',wednesday:'closed',thursday:'closed'},start_every_minutes:120,prep_minutes:60}));
    expect((await check(early,{date:'2027-01-08'})).days[0].why).toEqual(['"Night fishing" does not start on Fridays, only on Saturdays.']);
  });
  it('shows the business as it is, and what waits',async()=>{
    const service=running('HOUSEKEEPING');
    await hours({for:'business',days:{saturday:'10:00-14:00'}});
    expect(await check(service,{date:SATURDAY})).toMatchObject({days:[{starts:[]}],waitingForApproval:[{number:1,title:'Opening hours: Saturday 10:00 AM - 2:00 PM'}]});
  });
  it.each<[object,string]>([[{date:'2026-12-23'},'Wed, Dec 23, 2026 is over.'],[{date:'Monday'},'"Monday" is not a date.'],[{time:'10 am'},'Write the time like 09:30.'],
    [{time:'10:00',days:3},'Ask for one exact time or for several days, not both.'],[{guests:2},'is not booked by the number of guests'],[{periods:2},'is not a rental'],
    [{service_id:'x'},'There is no service with the id x.'],[{date:'2027-03-14',time:'02:30'},'2:30 AM does not exist that day']])('refuses %j',async(input,reason)=>{
    expect(await check(running('HOUSEKEEPING'),input)).toMatchObject(refusal(reason));
  });
});

describe('every kind of business',()=>{
  it.each(BUSINESS_TYPES)('can be looked at, opened, closed and reopened: %s',async type=>{
    business=await sampleBusiness(type);talk=new PracticeConversation(business,[schedule,bookings,forms]);
    const {services}=business.state.inventory,free='2027-02-02';
    const everything=await talk.use('get_schedule');
    expect(everything.services.map((row:{name:string})=>row.name)).toEqual(services.map(({name})=>name));
    for(const {id} of services){
      const starts=await talk.use('check_availability',{service_id:id,date:free,days:2});
      expect(starts.days.every((day:{starts:object[]})=>day.starts.length>0)).toBe(true);
    }
    const rents=services.some(service=>service.rental);
    await done(hours({for:'business',days:{sunday:'10:00-18:00'},service_ids:['all'],notice:'4 hours'}));
    await done(close({what:'business',from:free,...(rents?{vehicles_may_stay_out:false}:{})}));
    expect(await offered(services[0]!.id,free)).toBe('');
    await done(talk.use('propose_reopening',{closure_ids:[business.state.calendar.blocks[0]!.id]}));
    expect(await offered(services[0]!.id,free)).not.toBe('');
    // Its published form went offline with the new hours, and came back with them.
    expect((await business.port().snapshot!.read()).forms[0]).toMatchObject({current:true,site:{current:true}});
  });
});
