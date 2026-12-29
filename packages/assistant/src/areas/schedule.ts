import {z} from 'zod';
import {
  BusinessTimezone,CalendarBlock,CalendarDate,CalendarSchedule,isTourDateClosure,tourDateClosures,tourDateLimits,
  type CalendarEvent,type CalendarProof,type InventoryResource,type InventoryService,type OperationBooking,type OwnerCalendar,
} from '@lumin/contracts';
import {describeChanges,same,touched,type Description} from '../changes';
import {namedBookings} from '../impact';
import {defineKind,type AreaModule} from '../kinds';
import {createdObjects} from '../plan';
import {CURSOR,pageOf,waitingFor} from '../results';
import type {BusinessView} from '../state';
import {
  addDays,CLOSING_TIME,dateLabel,durationLabel,fromMinute,instantLabel,LOCAL_DATE_TIME,LOCAL_TIME,localDate,pause,timeLabel,toInstant,
  toLocal,toMinute,WEEKDAYS,type Weekday,
} from '../time';
import {CannotPropose,defineTool,type Json,type ReadPort,type StepDraft,type ToolContext} from '../types';
import {neverOnWebsite} from './business';
import {fold,nameOnCard} from './catalog-core';
import {backOnline,onlyRequests} from './forms-core';

/**
 * Opening hours, booking rules, closures and free times. The business, every
 * service and, if wanted, a unit have a schedule of their own, and only the time
 * in which all of them are open can be booked.
 */

type Scope=CalendarSchedule['scope'];
interface Target {scope:Scope;targetId:string|null}
type Policy=NonNullable<CalendarSchedule['policy']>;
const Hours=z.strictObject({startMinute:z.number().int().min(0).max(1439),endMinute:z.number().int().min(1).max(1440)})
  .refine(hours=>hours.startMinute<hours.endMinute,'Closing has to be after opening.');
type Hours=z.output<typeof Hours>;
/** Null is a closed day. */
type Week=Record<Weekday,Hours|null>;
type CalendarPort=NonNullable<ReadPort['calendar']>;

const id=z.guid(),MINUTE=60000,BUSINESS:Target={scope:'business',targetId:null};
const theService=(service:InventoryService):Target=>({scope:'service',targetId:service.id});
const theUnit=(unit:InventoryResource):Target=>({scope:'resource',targetId:unit.id});
/** The way owners read a week. */
const DAYS:readonly Weekday[]=[...WEEKDAYS.slice(1),'sunday'];
const dayName=(day:Weekday)=>day[0]!.toUpperCase()+day.slice(1);
/** Each once, in that order. */
const dayNames=(days:readonly Weekday[])=>DAYS.filter(day=>days.includes(day)).map(dayName);
const quoted=(name:string)=>'"'+name+'"';
const joined=(words:readonly string[])=>words.length<2?words.join(''):words.slice(0,-1).join(', ')+' and '+words.at(-1);
const named=(items:readonly {name:string}[])=>
  joined([...items.slice(0,5).map(item=>quoted(item.name)),...(items.length>5?[(items.length-5)+' more']:[])]);
/** Where every one of them matters. */
const allNamed=(items:readonly {name:string}[])=>joined(items.map(item=>quoted(item.name)));

// ---- Reading a schedule -----------------------------------------------------

const spanOf=({startMinute,endMinute}:Hours):Hours=>({startMinute,endMinute});
/** For something about dates that is asked thousands of times for one card. */
function kept<T>(work:(date:string)=>T):(date:string)=>T{
  const known=new Map<string,T>();
  return date=>{
    const done=known.get(date);
    if(done!==undefined)return done;
    if(known.size>9999)known.clear();
    const value=work(date);
    known.set(date,value);
    return value;
  };
}
const weekdayOf=kept(date=>WEEKDAYS[new Date(date+'T00:00:00Z').getUTCDay()]!),dayAfter=kept(date=>addDays(date,1)),dayBefore=kept(date=>addDays(date,-1));
/** How many days later the second date is. */
const between=(first:string,last:string)=>Math.round((Date.parse(last)-Date.parse(first))/86400000);
const scheduleOf=(calendar:OwnerCalendar,{scope,targetId}:Target)=>
  calendar.schedules.find(item=>item.scope===scope&&item.targetId===targetId);
function openOn(schedule:CalendarSchedule|undefined,day:Weekday):Hours|null{
  const window=schedule?.windows.find(item=>WEEKDAYS[item.weekday]===day);
  return window?spanOf(window):null;
}
function specialOn(schedule:CalendarSchedule|undefined,date:string):Hours|null{
  const special=schedule?.special.find(item=>item.date===date);
  return special?spanOf(special):null;
}
const weekOf=(schedule:CalendarSchedule|undefined)=>Object.fromEntries(WEEKDAYS.map(day=>[day,openOn(schedule,day)])) as Week;
/** Null when a service or unit has no week of its own. It is open whenever the business is then. */
const ownWeek=(calendar:OwnerCalendar,target:Target)=>
  target.scope==='business'||scheduleOf(calendar,target)?.windows.length?weekOf(scheduleOf(calendar,target)):null;
/** The hours of a schedule by date, quick to look up, because a card compares every day of a year. No schedule is ever changed in place. */
const lookups=new WeakMap<CalendarSchedule,{special:ReadonlyMap<string,Hours>;week:Week}>();
/** The hours of one schedule on one date. Undefined: whenever the business is open. */
function hoursOn(schedule:CalendarSchedule|undefined,date:string):Hours|null|undefined{
  if(!schedule)return undefined;
  const known=lookups.get(schedule)??{special:new Map(schedule.special.map(item=>[item.date,spanOf(item)] as const)),week:weekOf(schedule)};
  lookups.set(schedule,known);
  return known.special.get(date)??(schedule.scope==='business'||schedule.windows.length?known.week[weekdayOf(date)]:undefined);
}
/** `"Our team" has its own hours`. */
const keepHours=(who:string,count:number)=>who+(count===1?' has its':' have their')+' own hours';
/** For the model, in the format it also writes. */
const plain=(hours:Hours|null|undefined)=>hours?fromMinute(hours.startMinute)+'-'+fromMinute(hours.endMinute):'closed';
/** For the owner. */
const said=(hours:Hours|null|undefined)=>!hours?'closed':hours.startMinute===0&&hours.endMinute===1440?'open 24 hours'
  :timeLabel(hours.startMinute)+' - '+timeLabel(hours.endMinute);
/** `Monday to Friday 9:00 AM - 5:00 PM, Saturday and Sunday closed`. Only the days that are given. */
function weekText(week:Partial<Week>):string{
  const groups:{days:Weekday[];hours:string}[]=[];
  for(const day of DAYS){
    if(week[day]===undefined)continue;
    const hours=said(week[day]),last=groups.at(-1);
    if(last?.hours===hours&&DAYS.indexOf(last.days.at(-1)!)===DAYS.indexOf(day)-1)last.days.push(day);
    else groups.push({days:[day],hours});
  }
  return groups.map(({days,hours})=>(days.length===7?'every day':days.length<3?days.map(dayName).join(' and ')
    :dayName(days[0]!)+' to '+dayName(days.at(-1)!))+' '+hours).join(', ');
}
/** `every 30 minutes`, `every hour`, `once a day`. */
const everyText=(minutes:number)=>minutes===1440?'once a day':'every '+durationLabel(minutes).replace(/^1 (\w+)$/,'$1');
const clocks=(times:readonly number[])=>joined(times.map(timeLabel));
/** `9:00 AM, 10:00 AM`, or `9:00 AM to 3:00 PM, every 30 minutes` when there are many. */
function startText(at:readonly number[]):string{
  if(at.length<7)return at.map(timeLabel).join(', ')||'none';
  const every=Math.min(...at.slice(1).map((minute,index)=>minute-at[index]!)),runs:number[][]=[];
  for(const minute of at){
    const run=runs.at(-1);
    if(run&&every===minute-run.at(-1)!)run.push(minute);else runs.push([minute]);
  }
  const parts=runs.map(run=>run.length<3?run.map(timeLabel).join(', '):timeLabel(run[0]!)+' to '+timeLabel(run.at(-1)!));
  return parts.join(', ')+(runs.some(run=>run.length>2)?', '+everyText(every):'');
}
const serviceIn=(calendar:OwnerCalendar,{scope,targetId}:Target)=>
  scope==='service'?calendar.inventory.services.find(item=>item.id===targetId):undefined;
const unitIn=(calendar:OwnerCalendar,{scope,targetId}:Target)=>
  scope==='resource'?calendar.inventory.resources.find(item=>item.id===targetId):undefined;
/** A unit with a name that tells it from another one of the same name, as on the cards of the catalog. */
const told=({inventory}:OwnerCalendar,unit:InventoryResource):InventoryResource=>({...unit,name:nameOnCard(inventory,unit)});
const unitsNamed=(calendar:OwnerCalendar,units:readonly InventoryResource[])=>named(units.map((unit,index)=>index<5?told(calendar,unit):unit));
/** The same calendar with names of services that tell those with one name apart, as the rows of a card do. */
function apart(calendar:OwnerCalendar):OwnerCalendar{
  const {inventory}=calendar,{services}=inventory,names=services.map(service=>nameOnCard(inventory,service));
  return names.every((name,index)=>name===services[index]!.name)?calendar
    :{...calendar,inventory:{...inventory,services:services.map((service,index)=>({...service,name:names[index]!}))}};
}
function nameOf(calendar:OwnerCalendar,target:Target):string{
  if(target.scope==='business'&&!target.targetId)return 'the whole business';
  const item=serviceIn(calendar,target)??unitIn(calendar,target);
  if(!item)throw Object.assign(new Error('NOT_AVAILABLE'),{code:'NOT_AVAILABLE'});
  return quoted(nameOnCard(calendar.inventory,item));
}
/** Why a service or unit cannot have hours or closures at all, or null. */
function targetProblem(calendar:OwnerCalendar,target:Target):string|null{
  const service=serviceIn(calendar,target);
  if(target.scope==='service'&&!service)return 'This service does not exist.';
  if(target.scope==='resource'&&!unitIn(calendar,target))return 'This unit does not exist.';
  return service?.mode==='RESERVATION_GROUP'
    ?quoted(service.name)+' is only the outline of a combined trip. It cannot be booked, so it has neither hours nor closures.':null;
}
/** Why a local time cannot be used, for a time that `toInstant` does not accept. */
function clockProblem(local:string,zone:string):string{
  const nominal=Date.parse(local+':00Z'),shown=[-36,36].some(hours=>{
    const near=nominal+hours*60*MINUTE,instant=nominal-(Date.parse(toLocal(near,zone)+':00Z')-near);
    return toLocal(instant,zone)===local;
  });
  return 'On '+dateLabel(local.slice(0,10))+' the clocks change, so '+timeLabel(toMinute(local.slice(11)))+
    (shown?' happens twice':' does not exist')+' that day. Choose a time at least an hour earlier or later.';
}

// ---- Bookings the server protects -------------------------------------------

/** Whether a booking of this service can get this unit. */
const serves=(service:InventoryService,unit:InventoryResource)=>
  (service.resourceId===unit.id||service.categoryId!==null&&service.categoryId===unit.categoryId)&&
  (!service.locationId||unit.locationId===service.locationId);
/** Minutes that stay free before and after a visit: preparation, travel, cleanup and the time a unit needs until the next one. */
function around(calendar:OwnerCalendar,service:InventoryService,unitId:string|null,
  policy=scheduleOf(calendar,theService(service))?.policy):{before:number;after:number}{
  const units=calendar.inventory.resources.filter(unit=>unitId?unit.id===unitId:serves(service,unit)),travel=policy?.travelMinutes??0;
  return {before:(policy?.prepMinutes??0)+travel,
    after:(policy?.cleanupMinutes??0)+travel+Math.max(service.turnaroundMinutes,...units.map(unit=>unit.turnaroundMinutes))};
}
interface Visit {
  booking:OperationBooking;rental:boolean;
  /** With everything around it. A rental that should be back and is not has no end. */
  from:number;to:number;
  movable:boolean;
  /** Nothing is left of it but the time between two bookings. */
  over:boolean;
}
/**
 * Every booking that still needs its time or its unit, as `lumin.calendar_commitments`
 * sees it. A checkout that is running right now is only found when the change is approved.
 */
async function visitsOf(view:BusinessView,calendar:OwnerCalendar,target:Target):Promise<Visit[]>{
  if(!view.has('operations'))return [];
  const {bookings,now}=await view.operations(),instant=Date.parse(now),unit=unitIn(calendar,target),{services}=calendar.inventory;
  const mine=new Map(services.flatMap(service=>target.scope!=='service'||service.id===target.targetId?[[service.id,service] as const]:[]));
  return bookings.flatMap(booking=>{
    const service=mine.get(booking.serviceId);
    if(!service||unit&&(booking.resourceId?booking.resourceId!==unit.id:!serves(service,unit)))return [];
    const {state,phase,resourceId,turnaroundUntil}=booking,{before,after}=around(calendar,service,resourceId),rental=!!service.rental;
    // From its return on, a rental only needs the time to get its unit ready. For a return that still waits this is worked out here.
    const done=phase==='RETURNED'||phase==='COMPLETED',end=Date.parse(rental&&done?booking.returnAt??now:booking.end);
    const late=rental&&(phase==='IN_USE'||phase==='CHECKED_IN')&&end<=instant;
    // Only a cancellation gives the unit back at once. A visit that was finished early or paid back keeps it as long as planned.
    const to=state==='cancelled'||state!=='confirmed'&&!resourceId?0:late?Infinity:turnaroundUntil?Date.parse(turnaroundUntil):end+after*MINUTE;
    const movable=booking.actions.some(action=>action==='cancel'||action==='reschedule');
    return to>instant?[{booking,rental,from:Date.parse(booking.start)-before*MINUTE,to,movable,over:done||!late&&end<=instant}]:[];
  }).sort((a,b)=>a.from-b.from);
}
const MOVE_FIRST='to be moved or cancelled first.';
const possibleFrom=(until:number,zone:string)=>'With the time between two bookings, this is possible from '+instantLabel(until,zone)+' on.';
/** Names the bookings and says what has to happen. What has begun or is over cannot be moved or cancelled any more. */
function inTheWay(visits:readonly Visit[],zone:string,what:string):string|null{
  const names=(list:readonly Visit[])=>namedBookings(list.map(visit=>visit.booking),zone);
  const are=(list:readonly Visit[])=>names(list)+(list.length===1?' is ':' are ');
  const later=visits.filter(visit=>visit.movable),rest=visits.filter(visit=>!visit.movable),until=Math.max(...rest.map(visit=>visit.to));
  const over=rest.filter(visit=>visit.over),begun=rest.filter(visit=>!visit.over);
  return [
    ...(later.length?[what+' '+names(later)+'. '+(later.length===1?'It has ':'They have ')+MOVE_FIRST]:[]),
    ...(over.length?[are(over)+'over.']:[]),
    ...(begun.length?[are(begun)+'not over yet'+(until===Infinity?', because the return has not been recorded. That has to happen first.':'.')]:[]),
    ...(rest.length&&until<Infinity?[possibleFrom(until,zone)]:[]),
  ].join(' ')||null;
}
/**
 * Whether a schedule is open for a whole visit, which begins and ends at these minutes counted from the beginning of one day. `on` has its
 * hours that many days later. Of a rental only pickup and return count. Mirrors `lumin.calendar_hours_cover`.
 */
function covers(on:(days:number)=>Hours|null|undefined,from:number,to:number,rental:boolean):boolean{
  const midnight=!rental&&to%1440===0,first=Math.floor(from/1440),last=midnight?to/1440-1:Math.floor(to/1440),start=from-first*1440,end=midnight?1440:to-last*1440;
  for(let day=first;day<=last;day=rental&&day<last?last:day+1){
    const hours=on(day);
    if(hours===null||hours&&(rental?day===first&&(start<hours.startMinute||start>=hours.endMinute)||day===last&&(end<hours.startMinute||end>hours.endMinute)
      :(day===first?start:0)<hours.startMinute||(day===last?end:1440)>hours.endMinute))return false;
  }
  return true;
}
/** The minute of a local time, counted from the beginning of this day. */
const minuteFrom=(date:string,local:string)=>between(date,local.slice(0,10))*1440+toMinute(local.slice(11));

// ---- Opening hours and booking rules ----------------------------------------

const whole=(min:number,max:number)=>z.number().int().min(min).max(max);
const Rules=z.strictObject({leadTimeMinutes:whole(0,525600),horizonDays:whole(1,365),slotIntervalMinutes:whole(5,1440),
  capacity:whole(1,100000),prepMinutes:whole(0,10080),cleanupMinutes:whole(0,10080),travelMinutes:whole(0,10080)}).partial();
const ScheduleCommand=z.strictObject({
  scope:z.enum(['business','service','resource']),targetId:id.nullable(),
  /** The weekdays that change. Or no week of its own any more, so that it follows the business. */
  week:z.union([z.literal('business hours'),z.partialRecord(z.enum(WEEKDAYS),Hours.nullable())]).optional(),
  /** The dates that change. Null takes the special hours away. */
  special:z.record(CalendarDate,Hours.nullable()).optional(),
  rules:Rules.optional(),
  /** Only when this fixes the time zone for good, so that the owner sees it and a waiting change of the time zone is decided first. */
  zone:BusinessTimezone.optional(),
  /**
   * What customers are offered on one day before and after the change if nothing
   * else is booked, worked out while drafting. It is only shown. It is not among
   * the facts, or every new booking and passing hour would make this outdated.
   */
  starts:z.strictObject({date:CalendarDate,more:whole(0,1000),of:z.array(z.strictObject({
    name:z.string().nullable(),was:z.array(whole(0,1439)).nullable(),at:z.array(whole(0,1439))}))}).optional(),
  /** The services and other dates about which the card says something in words. Nothing is done with them, but an approval checks that it is still so. */
  about:z.array(z.strictObject({names:z.array(z.string()).min(1),dates:z.array(CalendarDate).max(400)})).optional(),
});
type ScheduleCommand=z.output<typeof ScheduleCommand>;
type Starts=NonNullable<ScheduleCommand['starts']>;
type Days={[day:string]:Hours|null};

/** The whole schedule as it has to be saved. Rentals are limited by their units, so their number of places has no meaning. */
function merged(calendar:OwnerCalendar,{scope,targetId,week,special={},rules}:ScheduleCommand):CalendarSchedule{
  const saved=scheduleOf(calendar,{scope,targetId}),days=week==='business hours'?weekOf(undefined):{...weekOf(saved),...week};
  const dates=new Map(saved?.special.map(item=>[item.date,spanOf(item)] as const));
  for(const [date,hours] of Object.entries(special))if(hours)dates.set(date,hours);else dates.delete(date);
  // There is only room for a hundred. The oldest ones that are over make place, and nobody sees those anywhere.
  const all=[...dates].sort(([a],[b])=>a.localeCompare(b)),today=localDate(calendar.now,calendar.timezone);
  return {scope,targetId,
    windows:WEEKDAYS.flatMap((day,weekday)=>days[day]?[{weekday,...days[day]}]:[]),
    special:all.filter(([date],index)=>index>=all.length-100||date>=today).map(([date,hours])=>({date,...hours})),
    policy:scope==='service'?{capacity:1,...saved?.policy,...rules} as Policy:null};
}
const outcomes=new WeakMap<OwnerCalendar,Map<string,OwnerCalendar>>();
/** The calendar with this schedule, always the same one, so that what has been worked out about it is known the next time. */
function withSchedule(calendar:OwnerCalendar,{scope,targetId,week,special,rules}:ScheduleCommand):OwnerCalendar{
  const known=outcomes.get(calendar)??outcomes.set(calendar,new Map()).get(calendar)!,command={scope,targetId,week,special,rules},key=JSON.stringify(command);
  if(!known.has(key)){
    const next=CalendarSchedule.safeParse(merged(calendar,command)),old=scheduleOf(calendar,command);
    known.set(key,next.success?{...calendar,schedules:[...calendar.schedules.filter(item=>item!==old),next.data]}:calendar);
  }
  return known.get(key)!;
}
/** Of the rules that are given. `calendar` is the one in which they hold. With `plain` the distance between start times, whatever comes of it. */
function ruleRows(calendar:OwnerCalendar,service:InventoryService|undefined,rules:Partial<Policy>,plain=false):Description{
  const time=(minutes:number|undefined)=>minutes===undefined?null:durationLabel(minutes);
  const every=rules.slotIntervalMinutes,only=every&&service&&!plain?onlyStart(calendar,service):null;
  return ([
    ['Notice before a booking',time(rules.leadTimeMinutes)],
    ['Can be booked ahead',rules.horizonDays===undefined?null:rules.horizonDays+(rules.horizonDays===1?' day':' days')],
    [service?.rental?'Pickup times':'Start times',every===undefined?null:only??everyText(every)],
    [service?.mode==='SCHEDULED_CAPACITY'?'Places at the same time':'Bookings at the same time',
      rules.capacity===undefined?null:String(rules.capacity)],
    ['Preparation before',time(rules.prepMinutes)],['Cleanup after',time(rules.cleanupMinutes)],
    ['Travel before and after',time(rules.travelMinutes)],
  ] as const).filter(([,value])=>value!==null);
}
const titleOf=(calendar:OwnerCalendar,target:Target)=>target.scope==='business'?'Opening hours'
  :(target.scope==='service'?'Hours and booking rules of ':'Hours of ')+nameOf(calendar,target);

/** Why bookings do not allow these hours or rules, or null. */
async function hoursClash(view:BusinessView,calendar:OwnerCalendar,command:ScheduleCommand):Promise<string|null>{
  const visits=await visitsOf(view,calendar,command);
  if(!visits.length)return null;
  const next=merged(calendar,command),old=scheduleOf(calendar,command)?.policy,zone=calendar.timezone,at=(time:string|number)=>toLocal(time,zone);
  const has=()=>{
    const last=Math.max(...visits.map(visit=>visit.to));
    return ' while it has bookings: '+namedBookings(visits.map(visit=>visit.booking),zone)+'. '+(last===Infinity
      ?'One of them should be back and its return has not been recorded.':possibleFrom(last,zone));
  };
  if(next.policy&&(['prepMinutes','cleanupMinutes','travelMinutes'] as const).some(key=>next.policy![key]!==(old?.[key]??0)))
    return 'The times for preparation, cleanup and travel of '+nameOf(calendar,command)+' cannot change'+has();
  if(next.policy&&next.policy.capacity<(old?.capacity??1))
    return nameOf(calendar,command)+' cannot take fewer bookings or guests at the same time'+has();
  const outside=visits.filter(({booking,rental,from,to})=>{
    const [first,last]=rental?[at(booking.start),at(booking.end)]:[at(from),at(to)],date=first.slice(0,10);
    return !covers(days=>hoursOn(next,addDays(date,days)),minuteFrom(date,first),minuteFrom(date,last),rental);
  });
  return inTheWay(outside,zone,'These bookings would be outside the new hours:');
}
/** Whether hours of the business change no start time, because services or units keep hours of their own. The card says so then. */
function inVain(calendar:OwnerCalendar,{starts,scope,week,special={},...rest}:ScheduleCommand):boolean{
  if(starts||scope!=='business')return false;
  const then=withSchedule(calendar,{...rest,scope,special,...(week?{week}:{})});
  return calendar.inventory.services.filter(service=>service.active&&!!scheduleOf(calendar,theService(service))).slice(0,20)
    .every(service=>!shiftsOf(calendar,then,service,Object.keys(special)).shifts.length);
}
/** What is said about start times on some days, as a short mark for each. */
type Told={[day:string]:string};
function markOf(text:string):string{
  let [one,two]=[0x9e3779b9,0x41c6ce57];
  for(let index=0;index<text.length;index++){
    const code=text.charCodeAt(index);
    one=Math.imul(one^code,2654435761);
    two=Math.imul(two^code,1597334677);
  }
  return ((one^one>>>15)>>>0).toString(36)+((two^two>>>13)>>>0).toString(36);
}
/** When the services start that a card speaks about, on the dates it speaks about, before and after. */
function startsAbout(calendar:OwnerCalendar,then:OwnerCalendar,{about}:ScheduleCommand):StartsTold|null{
  const {inventory,now,timezone}=calendar,days:Told={};
  for(const {names,dates} of about??[]){
    const services=names.map(name=>inventory.services.find(item=>item.active&&nameOnCard(inventory,item)===name)??null);
    for(const date of dates)days[date]=markOf((days[date]??'')+JSON.stringify(services.map(service=>service&&[unbookable(then,service),sold(calendar,service)(date),sold(then,service)(date)])));
  }
  return about?{from:localDate(now,timezone),fits:true,days}:null;
}
type ScheduleFacts={saved:boolean;week:Days|'business hours'|null;business:Days|null;special:Days;rules:Json;room:number|null;starts:Json;vain:boolean;zone:string|null;
  /** The start times that the sentences below the rows are about. */
  told:StartsTold|null;
  /** The days without pickup and return then, for what is rented by the day: they decide how long a rental has to be. */
  closed:Weekday[][]|null};
/**
 * The start times on the card, before and after, worked out from everything they
 * depend on: hours, rules, units, the length of the service and what is closed on
 * this day. Without bookings, or every new one would make the card outdated.
 */
function startsShown(calendar:OwnerCalendar,command:ScheduleCommand):Json{
  const {starts,targetId}=command,then=withSchedule(calendar,command);
  return starts?starts.of.map(({name})=>{
    const service=calendar.inventory.services.find(item=>name===null?item.id===targetId:nameOnCard(calendar.inventory,item)===name);
    return service?[calendar,then].map(state=>[...sold(state,service)(starts.date)]):null;
  }):null;
}
const saveSchedule=defineKind<ScheduleCommand,ScheduleFacts>({
  kind:'calendar.schedule',area:'schedule',object:'schedule',command:ScheduleCommand,
  writes:command=>['hours:'+command.scope+':'+(command.targetId??'business')],touches:({scope})=>['hours',...(scope==='resource'?['hours:units']:[])],
  // What the card counts on is decided first: for start times all hours, units and services, for the number at the same time
  // the units, and for a day that is still closed the reopening that waits.
  reads:({scope,week,special,rules,starts=null,about=null,zone})=>['bookings',...(scope!=='business'&&(week||starts||about)?['hours:business:business']:[]),
    ...(starts||about||scope==='business'?[scope==='service'?'hours:units':'hours']:[]),...(starts||about||rules?.capacity?['catalog']:[]),
    ...(starts||about||special?['closures']:[]),...(zone?['business']:[])],
  async facts(view,command){
    const calendar=await view.calendar(),{week,special={},rules={}}=command,saved=scheduleOf(calendar,command),own=ownWeek(calendar,command);
    const days=!week?[]:week==='business hours'?WEEKDAYS:Object.keys(week) as Weekday[],service=serviceIn(calendar,command);
    const pick=(from:Week)=>Object.fromEntries(days.map(day=>[day,from[day]])),then=withSchedule(calendar,command);
    const byDay=(!!week||!saved)&&(service?[service]:calendar.inventory.services).some(({active,rental})=>active&&rental&&rental.periodMinutes%1440===0);
    return {
      saved:!!saved,week:week?own?pick(own):'business hours':null,
      business:week&&(!own||week==='business hours')?pick(weekOf(scheduleOf(calendar,BUSINESS))):null,
      special:Object.fromEntries(Object.keys(special).map(date=>[date,specialOn(saved,date)])),
      rules:saved?.policy?touched(saved.policy,rules):null,
      // The number at the same time was chosen for the crews, bays or seats there are.
      room:service&&rules.capacity?unitLimit(calendar,service):null,starts:startsShown(calendar,command),vain:inVain(calendar,command),zone:command.zone?calendar.timezone:null,
      told:startsAbout(calendar,then,command),
      closed:byDay?[BUSINESS,command].flatMap(target=>{const hours=ownWeek(then,target);return hours?[DAYS.filter(day=>!hours[day])]:[];}):null,
    };
  },
  holds:(then,now)=>same({...then,told:null},{...now,told:null})&&(then.told&&now.told?stillSo(then.told,now.told):!then.told===!now.told),
  async loses(view,command){
    const calendar=await view.calendar(),then=withSchedule(calendar,command),losses:string[]=[];
    for(const service of calendar.inventory.services)if(matters(calendar,command,theService(service))&&!unbookable(calendar,service).length){
      await pause();
      losses.push(...lossesIn(shiftsOf(calendar,then,service).shifts,nameOnCard(calendar.inventory,service)));
    }
    return losses;
  },
  async show(command,facts,view){
    const calendar=await view.calendar(),{week,special={},rules={},starts}=command,service=serviceIn(calendar,command),then=withSchedule(calendar,command);
    const days=week==='business hours'?DAYS:DAYS.filter(day=>week&&day in week),dates=Object.keys(special).sort();
    const follows=(day:Weekday)=>'business hours ('+said(facts.business?.[day])+')';
    // A unit without a schedule is open whenever the business is. A service without one cannot be booked at all.
    const known=facts.saved||command.scope==='resource',old=facts.rules as Partial<Policy>??{};
    // A trip that still leaves once a week, and a distance between its start times that is another one.
    const alike=!!service&&!!rules.slotIntervalMinutes&&!!old.slotIntervalMinutes&&onlyStart(calendar,service)===onlyStart(then,service);
    const dateRows=(from:Days):Description=>dates.map(date=>['Special hours on '+dateLabel(date),from[date]?said(from[date]):null]);
    const pickup=(service?[service]:calendar.inventory.services.filter(item=>item.active)).every(item=>item.rental);
    const shortest=starts?.of.some(({name})=>{const rental=(name===null?service:calendar.inventory.services.find(item=>nameOnCard(calendar.inventory,item)===name))?.rental;return !!rental&&rental.minPeriods<rental.maxPeriods;});
    // Bookings are left out, or every new one would make the card outdated.
    const startRow=(which:'was'|'at'):Description=>!starts||starts.of.every(item=>item[which]===null)?[]:[[
      (pickup?'Pickup times on ':'Start times on ')+dateLabel(starts.date)+(shortest?', for the shortest rental and':',')+' as long as nothing is booked',
      starts.of.map(item=>(item.name===null?'':quoted(item.name)+' ')+startText(item[which]??[])).join('; ')+
        (starts.more?'; and '+starts.more+' more services':'')]];
    return {target:{id:command.targetId,name:titleOf(calendar,command)},changes:describeChanges([
      ...(known?days.map(day=>[dayName(day),facts.week==='business hours'?follows(day):said(facts.week?.[day])] as const):[]),
      ...dateRows(facts.special),...ruleRows(calendar,service,old,alike),...startRow('was'),
    ],[
      ...(known||week||command.scope==='business'?[]:[['Opening hours','the same as the business'] as const]),
      ...days.map(day=>[dayName(day),week==='business hours'?follows(day):said(week![day])] as const),
      ...dateRows(special),...ruleRows(then,service,rules,alike),
      ...(command.zone?[['Time zone, fixed for good with this',command.zone] as const]:[]),
      ...startRow('at'),
    ])};
  },
  async refusal(view,command){
    const calendar=await view.calendar(),problem=targetProblem(calendar,command);
    if(problem)return problem;
    const next=CalendarSchedule.safeParse(merged(calendar,command)),today=localDate(calendar.now,calendar.timezone);
    if(!next.success)return 'Check the hours and rules. '+next.error.issues.slice(0,4).map(issue=>issue.message).join(' ');
    const over=Object.entries(command.special??{}).find(([date,hours])=>hours&&date<today);
    if(over)return dateLabel(over[0])+' is over.';
    // Without any day of its own the server takes the hours of the business, so this would open it instead.
    if(command.scope!=='business'&&command.week&&command.week!=='business hours'&&!next.data.windows.length)
      return nameOf(calendar,command)+' cannot be closed on every day of the week. Switch it off instead.';
    return hoursClash(view,calendar,command);
  },
  project:{calendar:withSchedule,settings:value=>({...value,timezoneLocked:true})},
  contended:({scope,targetId})=>({serviceId:scope==='service'?targetId:null,resourceId:scope==='resource'?targetId:null}),
  async apply({port,view,command,key}){
    const calendar=await view.calendar();
    const saved=await port.calendar!.write({action:'schedule',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,
      timezone:calendar.timezone,idempotencyKey:key,schedule:merged(calendar,command)});
    const now=scheduleOf(saved,command)!,own=ownWeek(saved,command),{special={},rules}=command;
    const changed=rules?ruleRows(saved,serviceIn(saved,command),touched(now.policy!,rules) as Partial<Policy>):[];
    return {object:{type:'schedule',id:command.targetId??saved.tenantId,name:titleOf(saved,command)},lines:[[
      titleOf(saved,command)+': '+(own?weekText(own):'the same as the business'),
      ...Object.keys(special).sort().map(date=>dateLabel(date)+': '+(specialOn(now,date)?said(specialOn(now,date)):'usual hours')),
      ...changed.map(([field,value])=>field+': '+value)].join('. ')+'.']};
  },
});

// ---- Closures and maintenance -----------------------------------------------

type Block=Omit<CalendarBlock,'id'>;
const BLOCKED:Record<Block['kind'],string>={closure:'Closed',maintenance:'Maintenance',unavailable:'Not available'};
/** The first minute of a day. Where the clocks skip or repeat midnight that is one o'clock. */
const dayStart=(date:string,zone:string)=>date+(toInstant(date+'T00:00',zone)?'T00:00':'T01:00');
/** `Thu, Dec 24, 2026 to Sat, Dec 26, 2026, all day` for whole days, otherwise with the times. */
function periodText(from:string,to:string,zone:string):string{
  const first=from.slice(0,10),end=to.slice(0,10),last=addDays(end,-1),time=(local:string)=>timeLabel(toMinute(local.slice(11)));
  const untilNight=to===dayStart(end,zone)&&first<=last;
  if(untilNight&&from===dayStart(first,zone))return (first===last?'':dateLabel(first)+' to ')+dateLabel(last)+', all day';
  return dateLabel(first)+', '+time(from)+' to '+(untilNight?'the end of '+(first===last?'the day':dateLabel(last))
    :(first===end?'':dateLabel(end)+', ')+time(to));
}
const blockText=(block:Pick<Block,'start'|'end'>,zone:string)=>periodText(toLocal(block.start,zone),toLocal(block.end,zone),zone);
/** The product keeps package dates as two closures, one before and one after them, which are only changed together. */
const packageDatesHelp='This closure belongs to the package dates of a tour. Change them with propose_package_dates, or in the Portal: open the service, choose Scheduling and edit Limit package dates.';
/** Neither the owner nor the assistant can save them again then: the Portal and the server both refuse to change one half. */
const halfDates='The saved package dates are incomplete. Only Booking Lumin support can repair them.';
type Dates={first:string;last:string};
const daysIn=({first,last}:Dates)=>Math.round((Date.parse(last)-Date.parse(first))/86400000)+1;
const datesText=({first,last}:Dates)=>dateLabel(first)+(first===last?'':' to '+dateLabel(last));
/** The first and the last day on which a tour can be booked. Null when every date is possible. */
function datesOf(calendar:OwnerCalendar,serviceId:string):Dates|'incomplete'|null{
  const [before,after]=tourDateLimits(calendar.blocks,serviceId);
  if(!before&&!after)return null;
  if(!before||!after)return 'incomplete';
  return {first:localDate(before.end,calendar.timezone),last:localDate(Date.parse(after.start)-1,calendar.timezone)};
}
function packageDates(calendar:OwnerCalendar,serviceId:string):string|null{
  const dates=datesOf(calendar,serviceId);
  return dates&&(dates==='incomplete'?halfDates:datesText(dates));
}
/** `"Team trip" for "Our team" (Mon, Dec 28, 2026, all day) and 2 more`. */
const entries=(calendar:OwnerCalendar,blocks:readonly CalendarBlock[])=>joined([...blocks.slice(0,3).map(block=>quoted(block.label)+
  (block.scope==='business'?'':' for '+nameOf(calendar,block))+' ('+
  (isTourDateClosure(block)?packageDates(calendar,block.targetId!):blockText(block,calendar.timezone))+')'),...(blocks.length>3?[(blocks.length-3)+' more']:[])]);
const blockRows=(kind:Block['kind'],period:string,label:string):Description=>[[BLOCKED[kind],period],['Shown in your calendar as',label]];

const BlockCommand=z.strictObject({
  scope:z.enum(['business','service','resource']),targetId:id.nullable(),kind:CalendarBlock.shape.kind,
  /** In the business's own clock. At `to` it is open again. */
  from:z.string().regex(LOCAL_DATE_TIME),to:z.string().regex(LOCAL_DATE_TIME),label:CalendarBlock.shape.label,
  zone:BusinessTimezone.optional(),
});
type BlockCommand=z.output<typeof BlockCommand>;
const toBlock=({scope,targetId,kind,from,to,label}:BlockCommand,zone:string):Block|null=>{
  const start=toInstant(from,zone),end=toInstant(to,zone);
  return start&&end?{scope,targetId,kind,start,end,label}:null;
};
/** Bookings during a closure. The server compares them with everything around them. */
async function closureClash(view:BusinessView,calendar:OwnerCalendar,command:BlockCommand):Promise<string|null>{
  const block=toBlock(command,calendar.timezone);
  if(!block)return null;
  const during=(await visitsOf(view,calendar,command)).filter(visit=>visit.from<Date.parse(block.end)&&visit.to>Date.parse(block.start));
  return inTheWay(during,calendar.timezone,'There are bookings in this time:');
}
/** What a service loses while units are taken out, day by day. `whole`: nothing is left on the days themselves, and no other day is touched. */
interface Gap {whole:boolean;changes:Change[];/** What it could have instead, if only they were there. */others:readonly InventoryResource[]}
/**
 * That for these units and times: because the other ones are not there all the time then, keep shorter hours or need longer between
 * two bookings, or because there are none. A trip that leaves before can still be under way then. `since`: only what can still be
 * booked from this moment on. Null when nothing is lost.
 */
function gapOf(calendar:OwnerCalendar,then:OwnerCalendar,service:InventoryService,units:readonly {id:string}[],periods:readonly {from:string;to:string}[],since:string|null=null):Gap|null{
  const mine=usable(calendar,service),others=mine.filter(unit=>!units.some(({id})=>id===unit.id)),closed=closures(calendar,service);
  const own=(unit:InventoryResource)=>{const hours=scheduleOf(calendar,theUnit(unit));return hours&&hours.windows.length+hours.special.length?[hours.windows,hours.special]:null;};
  // Where another one is there whenever these would be, no day has to be compared.
  if(mine.every(unit=>others.some(other=>other===unit||!closed.has(other.id)&&other.turnaroundMinutes<=unit.turnaroundMinutes&&(!own(other)||same(own(other),own(unit))))))return null;
  const left=(times:Fits):Fits=>date=>times(date).filter(time=>!since||momentOf(date,time)>=since),was=left(sold(calendar,service)),at=left(sold(then,service));
  const {before,after}=around(calendar,service,null),back=Math.ceil((lengthOf(service)+after)/1440),on=Math.ceil(before/1440),days=new Map<string,boolean>();
  for(const {from,to} of periods){
    const first=from.slice(0,10),end=to.slice(0,10),last=to===dayStart(end,calendar.timezone)?dayBefore(end):end;
    for(const date of datesFromHere(addDays(first,-back),Math.min(400,back+between(first,last)+1+on)))days.set(date,days.get(date)||date>=first&&date<=last);
  }
  const changes=[...days.keys()].sort().flatMap((date):Change[]=>{
    const shift:Shift={date,weekly:false,was:was(date),at:at(date),fits:[],moved:[]},lost=shift.was.filter(time=>!shift.at.includes(time));
    return lost.length?[{shift,lost,more:[]}]:[];
  });
  return changes.length?{whole:changes.every(({shift})=>days.get(shift.date)&&!shift.at.length)&&[...days].every(([date,own])=>!own||!at(date).length),changes,others}:null;
}
/** The same in the words of a card. */
const gapNotes=(calendar:OwnerCalendar,service:InventoryService,{whole,changes,others}:Gap):Note[]=>{
  const why=(one:boolean)=>others.length?unitsNamed(calendar,others)+' cannot take '+(one?'it':'them')+' either':(one?'it has':'they have')+' no other unit';
  return whole?[{lost:true,tell:(who,one)=>who+' cannot be booked then, because '+why(one)+'.'}]:notesOn(service,changes,{why});
};
type BlockFacts={zone:string;/** What its card says about the services that need this unit, by name. */gaps:Told};
/** What each service that needs the unit loses with this entry. It does not depend on what time it is, so a card can wait. */
function gapsTold(calendar:OwnerCalendar,command:BlockCommand):Told{
  const unit=unitIn(calendar,command),block=toBlock(command,calendar.timezone);
  if(!unit||!block)return {};
  const then={...calendar,blocks:[...calendar.blocks,{...block,id:''}]};
  return Object.fromEntries(calendar.inventory.services.filter(service=>usable(calendar,service).includes(unit)&&!unbookable(calendar,service).length).flatMap(service=>{
    const gap=gapOf(calendar,then,service,[unit],[command]);
    return gap?[[nameOnCard(calendar.inventory,service),gap.whole||service.rental&&!gap.others.length?gap.others.length?'whole':'no other':markOf(JSON.stringify(gap.changes.map(({shift:{date,at},lost})=>[date,at.length?lost:null])))] as const]:[];
  }));
}
const addBlock=defineKind<BlockCommand,BlockFacts>({
  kind:'calendar.block',area:'schedule',object:'block',command:BlockCommand,
  // The same one cannot be entered twice, so one that waits to be removed is decided first.
  creates:()=>true,reads:command=>['bookings','closures',...(command.zone?['business']:[])],
  // The times on the card are meant in this time zone. Whether others can take over is on it as well, even when it has no word about that.
  async facts(view,command){
    const calendar=await view.calendar();
    return {zone:calendar.timezone,gaps:gapsTold(calendar,command)};
  },
  async show(command,facts,view){
    const name=nameOf(await view.calendar(),command);
    return {target:{id:null,name:command.scope==='business'?'The whole business':name},changes:describeChanges(null,[
      ...blockRows(command.kind,periodText(command.from,command.to,facts.zone),command.label),
      ...(command.zone?[['Time zone, fixed for good with this',command.zone] as const]:[])])};
  },
  async refusal(view,command){
    const calendar=await view.calendar(),zone=calendar.timezone,problem=targetProblem(calendar,command);
    if(problem)return problem;
    if((command.scope==='resource')===(command.kind==='closure'))
      return 'A unit is in maintenance or not available. The business and its services are closed.';
    const wrong=[command.from,command.to].find(local=>!toInstant(local,zone)),block=toBlock(command,zone);
    if(wrong||!block)return clockProblem(wrong!,zone);
    if(block.start>=block.end)return 'The end has to be after the start.';
    if(Date.parse(block.end)<=Date.parse(calendar.now))return periodText(command.from,command.to,zone)+' is over.';
    const twin=calendar.blocks.find(item=>item.scope===block.scope&&item.targetId===block.targetId&&item.start===block.start&&item.end===block.end);
    if(twin)return 'There already is an entry for '+nameOf(calendar,command)+' in this time: '+quoted(twin.label)+', '+blockText(twin,zone)+'.';
    return closureClash(view,calendar,command);
  },
  project:{
    calendar(value,command,created){
      const block=toBlock(command,value.timezone);
      return block?{...value,blocks:[...value.blocks,{...block,id:created}]}:value;
    },
    settings:value=>({...value,timezoneLocked:true}),
  },
  contended:({scope,targetId})=>({serviceId:scope==='service'?targetId:null,resourceId:scope==='resource'?targetId:null}),
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),block=toBlock(command,calendar.timezone)!;
    const saved=await port.calendar!.write({action:'block',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,
      timezone:calendar.timezone,idempotencyKey:key,block});
    // The answer does not name the new entry, but only one can have this target and these times.
    const now=saved.blocks.find(item=>
      item.scope===block.scope&&item.targetId===block.targetId&&item.start===block.start&&item.end===block.end)!;
    return {object:{type:'block',id:now.id,name:now.label},
      lines:[BLOCKED[now.kind]+': '+nameOf(saved,now)+', '+blockText(now,saved.timezone)+' ('+now.label+').']};
  },
});

/** Other closures at the time of these: of the business, of a service or of a unit. Each of them holds up the others. */
const alsoClosed=(calendar:OwnerCalendar,blocks:readonly CalendarBlock[])=>calendar.blocks.filter(other=>blocks.some(block=>other.id!==block.id&&
  other.start<block.end&&other.end>block.start&&(matters(calendar,other,block.scope==='business'?null:block)||matters(calendar,block,other.scope==='business'?null:other))));
const UnblockCommand=z.strictObject({blockId:id});
const removeBlock=defineKind<z.output<typeof UnblockCommand>,Json>({
  kind:'calendar.unblock',area:'schedule',object:'block',command:UnblockCommand,
  writes:command=>['block:'+command.blockId],touches:()=>['closures'],
  async facts(view,command){
    const calendar=await view.calendar(),block=calendar.blocks.find(item=>item.id===command.blockId);
    if(!block)return null;
    const {id:_,...rest}=block;
    // The card says what stays closed. A closure that waits is decided first then, and this goes with it.
    return {...rest,stays:alsoClosed(calendar,[block])};
  },
  // When more is closed by now, that does no harm.
  holds(then,now){
    const [was,is]=[then,now] as unknown as ({stays:CalendarBlock[]}|null)[];
    return !was||!is?same(then,now):same({...was,stays:0},{...is,stays:0})&&was.stays.every(one=>is.stays.some(other=>same(one,other)));
  },
  async show(command,facts,view){
    const calendar=await view.calendar(),block=facts as unknown as Block;
    return {target:{id:command.blockId,name:quoted(block.label)+' for '+nameOf(calendar,block)},
      changes:describeChanges(blockRows(block.kind,blockText(block,calendar.timezone),block.label),null)};
  },
  async refusal(view,command){
    const block=(await view.calendar()).blocks.find(item=>item.id===command.blockId);
    if(!block)return 'This closure or maintenance does not exist any more, or a proposal that waits already removes it.';
    return isTourDateClosure(block)?packageDatesHelp:null;
  },
  project:{calendar:(value,command)=>({...value,blocks:value.blocks.filter(block=>block.id!==command.blockId)})},
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),block=calendar.blocks.find(item=>item.id===command.blockId)!;
    await port.calendar!.write({action:'remove',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,
      timezone:calendar.timezone,idempotencyKey:key,blockId:block.id});
    return {object:null,lines:['Removed '+quoted(block.label)+' for '+nameOf(calendar,block)+': '+blockText(block,calendar.timezone)+'.']};
  },
});

// ---- Package dates ------------------------------------------------------------

const DatesCommand=z.strictObject({serviceId:id,
  /** Both days are included. Null: every date again. */
  dates:z.strictObject({first:CalendarDate,last:CalendarDate}).nullable()});
type DatesCommand=z.output<typeof DatesCommand>;
export const isTour=({mode}:Pick<InventoryService,'mode'>)=>mode==='SCHEDULED_CAPACITY'||mode==='EXCLUSIVE_RESOURCE_SLOT';
const limitsOf=({first,last}:Dates,zone:string)=>{
  const start=toInstant(first+'T00:00',zone),end=toInstant(addDays(last,1)+'T00:00',zone);
  return start&&end?{start,end}:null;
};
/** Bookings outside these dates. The server compares them with everything around them. */
async function datesClash(view:BusinessView,calendar:OwnerCalendar,{serviceId,dates}:DatesCommand):Promise<string|null>{
  const limits=dates&&limitsOf(dates,calendar.timezone);
  if(!limits)return null;
  const outside=(await visitsOf(view,calendar,{scope:'service',targetId:serviceId})).filter(visit=>visit.from<Date.parse(limits.start)||visit.to>Date.parse(limits.end));
  return inTheWay(outside,calendar.timezone,'There are bookings outside these dates:');
}
const setDates=defineKind<DatesCommand,{dates:Json;zone:string;length:number|null}>({
  kind:'calendar.dates',area:'schedule',object:'schedule',command:DatesCommand,
  writes:({serviceId})=>['dates:'+serviceId],touches:()=>['closures'],
  // The trip has to fit in, and the server stores the dates together with the hours of the service.
  reads:({serviceId})=>['service:'+serviceId,'hours:service:'+serviceId,'bookings'],
  async facts(view,{serviceId}){
    const calendar=await view.calendar(),service=serviceIn(calendar,{scope:'service',targetId:serviceId});
    return {dates:datesOf(calendar,serviceId),zone:calendar.timezone,length:service?.durationMinutes??null};
  },
  async show({serviceId,dates},facts,view){
    const words=(value:Dates|null)=>value?datesText(value):'every date';
    return {target:{id:serviceId,name:'Package dates of '+nameOf(await view.calendar(),{scope:'service',targetId:serviceId})},
      changes:describeChanges([['Can be booked for',words(facts.dates as Dates|null)]],[['Can be booked for',words(dates)]])};
  },
  async refusal(view,command){
    const calendar=await view.calendar(),{serviceId,dates}=command,target:Target={scope:'service',targetId:serviceId},problem=targetProblem(calendar,target);
    if(problem)return problem;
    const service=serviceIn(calendar,target)!,name=nameOf(calendar,target);
    if(!isTour(service))return name+' is no tour. Only shared and private tours can have package dates.';
    if(!scheduleOf(calendar,target))return name+' has no hours and booking rules yet. They come first.';
    if(datesOf(calendar,serviceId)==='incomplete')return halfDates;
    if(!dates)return null;
    if(dates.first>dates.last)return 'The last day has to be after the first one.';
    if(dates.last<localDate(calendar.now,calendar.timezone))return dateLabel(dates.last)+' is over.';
    const limits=limitsOf(dates,calendar.timezone);
    if(!limits)return clockProblem([dates.first+'T00:00',addDays(dates.last,1)+'T00:00'].find(local=>!toInstant(local,calendar.timezone))!,calendar.timezone);
    if(Date.parse(limits.end)-Date.parse(limits.start)<service.durationMinutes*MINUTE)return name+' takes '+durationLabel(service.durationMinutes)+', which is longer than these dates.';
    return datesClash(view,calendar,command);
  },
  project:{calendar(value,{serviceId,dates}){
    const limits=dates&&limitsOf(dates,value.timezone),marked=(index:number)=>serviceId.slice(0,-1)+((parseInt(serviceId.slice(-1),16)+index)%16).toString(16);
    return {...value,blocks:[...value.blocks.filter(block=>block.targetId!==serviceId||!isTourDateClosure(block)),
      ...(limits?tourDateClosures(serviceId,limits).map((block,index)=>({...block,id:marked(index+1)})):[])]};
  }},
  contended:({serviceId})=>({serviceId,resourceId:null}),
  async apply({port,view,command:{serviceId,dates},key}){
    const calendar=await view.calendar(),target:Target={scope:'service',targetId:serviceId},limits=tourDateLimits(calendar.blocks,serviceId);
    const saved=await port.calendar!.write({action:'schedule',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,timezone:calendar.timezone,idempotencyKey:key,
      schedule:scheduleOf(calendar,target)!,tourDates:{previous:limits.length?[limits[0]!.id,limits[1]!.id]:null,next:dates&&limitsOf(dates,calendar.timezone)}});
    const now=datesOf(saved,serviceId),name=nameOf(saved,target);
    return {object:{type:'schedule',id:serviceId,name:'Package dates of '+name},lines:[name+' can be booked for '+(now&&now!=='incomplete'?datesText(now):'every date')+'.']};
  },
});

// ---- When something can start -----------------------------------------------

/** Why this service cannot be booked on any day. Everything else depends on the day, and the server gives the reason. */
function unbookable(calendar:OwnerCalendar,service:InventoryService):string[]{
  const {locations,categories,resources}=calendar.inventory,open=(place:string|null)=>!place||locations.some(item=>item.id===place&&item.active);
  if(service.mode==='RESERVATION_GROUP')return ['It is only the outline of a combined trip.'];
  const units=resources.filter(unit=>serves(service,unit)),ready=units.some(unit=>unit.active&&!unit.maintenance&&open(unit.locationId));
  const linked=service.resourceId||service.categoryId,on=!service.categoryId||categories.some(item=>item.id===service.categoryId&&item.active);
  return [
    ...(service.active?[]:['It is switched off.']),
    ...(scheduleOf(calendar,BUSINESS)?[]:['The business has no opening hours yet.']),
    ...(scheduleOf(calendar,theService(service))?[]:['It has no booking rules yet.']),
    ...(open(service.locationId)?[]:['Its location is closed.']),
    ...(!linked||ready&&on?[]:[units.length?'Everything it needs is switched off or out of service: '+unitsNamed(calendar,units)+'.'
      :'It has no unit that could be booked.']),
  ];
}
/** The units a booking of this service can get as things are. */
const usable=({inventory}:OwnerCalendar,service:InventoryService)=>inventory.resources.filter(unit=>unit.active&&!unit.maintenance&&serves(service,unit));
/** One of every sort of them. Units with the same hours and the same time between two bookings make no difference, unless something sets one `apart`. */
function sortsOf(calendar:OwnerCalendar,service:InventoryService,apart:(unit:InventoryResource)=>string=()=>''):Map<string,{unit:InventoryResource;own:CalendarSchedule|undefined}>{
  const hours=new Map(calendar.schedules.map(item=>[item.targetId,item] as const));
  return new Map(usable(calendar,service).map(unit=>{
    const own=hours.get(unit.id);
    return [apart(unit)+JSON.stringify([unit.turnaroundMinutes,own?.windows,own?.special]),{unit,own}] as const;
  }));
}
/** The calendar as if these services and units kept no hours of their own. */
function unbound(calendar:OwnerCalendar,targets:readonly Target[]):OwnerCalendar{
  const ids=new Set(targets.map(({targetId})=>targetId));
  return {...calendar,schedules:calendar.schedules.map(item=>ids.has(item.targetId)?{...item,windows:[],special:[]}:item)};
}
/** The hours and rules alone: nothing is booked, and every day can be booked already. */
const empty=(calendar:OwnerCalendar):OwnerCalendar=>({...calendar,events:[],
  schedules:calendar.schedules.map(item=>item.policy?{...item,policy:{...item.policy,horizonDays:365}}:item)});
/** Every time the rules would try on one day, in minutes of the business's clock, counted from opening. */
function gridOn(calendar:OwnerCalendar,service:InventoryService,date:string):number[]{
  const own=scheduleOf(calendar,theService(service)),every=own?.policy?.slotIntervalMinutes,mine=hoursOn(own,date);
  const hours=mine===undefined?hoursOn(scheduleOf(calendar,BUSINESS),date):mine;
  return hours&&every?Array.from({length:Math.ceil((hours.endMinute-hours.startMinute)/every)},(_,index)=>hours.startMinute+index*every):[];
}
/** How far the clock of a business is ahead of world time at noon, in minutes. */
const noons=new Map<string,(date:string)=>number>();
const noonsIn=(zone:string)=>noons.get(zone)??noons.set(zone,kept(date=>(Date.parse(date+'T12:00:00Z')-Date.parse(toInstant(date+'T12:00',zone)??date+'T12:00:00Z'))/MINUTE)).get(zone)!;
const offsetOn=(date:string,zone:string)=>noonsIn(zone)(date);
/** A minute of this day, which can also be one of the days before or after it. */
function momentOf(date:string,minute:number):string{
  const days=Math.floor(minute/1440);
  return (days?addDays(date,days):date)+'T'+fromMinute(minute-days*1440);
}
/** Everything that decides when a service starts on a day: the hours, with the days a visit can reach, and what the clocks do if they change. */
type Like=readonly [hours:string,clock:string];
/** Remembers what was worked out about a service, for a rental by its length, as long as somebody holds the calendar. Nobody changes a calendar in place. */
function remembered<T>(work:(calendar:OwnerCalendar,service:InventoryService,periods:number)=>T){
  const all=new WeakMap<OwnerCalendar,WeakMap<InventoryService,Map<number,T>>>();
  return (calendar:OwnerCalendar,service:InventoryService,periods=service.rental?.minPeriods??1):T=>{
    const mine=all.get(calendar)??new WeakMap<InventoryService,Map<number,T>>(),lengths=mine.get(service)??new Map<number,T>();
    if(!lengths.has(periods)){
      all.set(calendar,mine);
      mine.set(service,lengths);
      lengths.set(periods,work(calendar,service,periods));
    }
    return lengths.get(periods)!;
  };
}
/**
 * What a day is like for a service. Days that are alike have the same start times. Another day only counts where a visit can reach
 * it: through midnight when the business is open on both sides, and the day on which a rental comes back.
 */
const likeness=remembered((calendar,service,periods):((date:string)=>Like)=>{
  const {rental}=service,{before,after}=around(calendar,service,null),length=rental?rental.periodMinutes*periods:service.durationMinutes,zone=calendar.timezone;
  const shop=scheduleOf(calendar,BUSINESS),all=[shop,scheduleOf(calendar,theService(service)),...[...sortsOf(calendar,service).values()].flatMap(({own})=>own??[])];
  const hours=(date:string)=>all.map(schedule=>{const open=hoursOn(schedule,date);return open?open.startMinute+'-'+open.endMinute:open===null?'x':'';}).join();
  /** Whether the clocks change where it can matter. They do so at night, so only hours that begin early or end late are touched. */
  const noon=noonsIn(zone),early=(date:string)=>all.some(schedule=>(hoursOn(schedule,date)?.startMinute??1440)<240),late=(date:string)=>all.some(schedule=>(hoursOn(schedule,date)?.endMinute??0)>1260);
  const turns=(first:string,last:string)=>noon(dayBefore(first))!==noon(dayAfter(last))&&noon(early(first)?dayBefore(first):first)!==noon(late(last)?dayAfter(last):last);
  return kept(date=>{
    if(rental){
      const ends=[...new Set([Math.floor(length/1440),Math.ceil(length/1440)])].map(days=>addDays(date,days)),moved=ends.map(end=>noon(end)-noon(date));
      return [[date,...ends].map(hours).join('>'),[date,...ends].some(day=>turns(day,day))?date:moved.some(Boolean)?moved.join():''];
    }
    let like=hours(date),first=date,last=date;
    for(let days=0;days*1440<length+after&&hoursOn(shop,last)?.endMinute===1440;days++)like+='>'+hours(last=dayAfter(last));
    for(let days=0;days*1440<before&&hoursOn(shop,first)?.startMinute===0;days++)like+='<'+hours(first=dayBefore(first));
    return [like,turns(first,last)?date:''];
  });
});
type Fits=(date:string)=>readonly number[];
/**
 * Those of them that fit into all hours, a rental for its shortest length if none
 * is given. The server has the last word, but it is far too slow to be asked
 * about every day just to find the one worth showing.
 */
export const fitting=remembered((calendar,service,periods):Fits=>{
  const {rental}=service,length=rental?rental.periodMinutes*periods:service.durationMinutes,zone=calendar.timezone;
  const units=[...sortsOf(calendar,service).values()],shared=[BUSINESS,theService(service)].flatMap(target=>scheduleOf(calendar,target)??[]);
  const ways=(units.length?units:[{unit:null,own:undefined}]).map(({unit,own})=>({...around(calendar,service,unit?.id??null),schedules:own?[...shared,own]:shared}));
  /** The hours of the days around this one, each looked up once. */
  function near(date:string){
    const found=new Map<CalendarSchedule,Map<number,Hours|null|undefined>>();
    return (schedule:CalendarSchedule)=>{
      const mine=found.get(schedule)??found.set(schedule,new Map()).get(schedule)!;
      return (days:number)=>mine.has(days)?mine.get(days):mine.set(days,hoursOn(schedule,days?addDays(date,days):date)).get(days);
    };
  }
  // One day more on both sides: where the clocks change at midnight, the day before has no end and the day itself no beginning.
  const back=2+Math.floor(Math.max(...ways.map(({before})=>before))/1440),reach=2+Math.floor((length+Math.max(...ways.map(({after})=>after)))/1440);
  /** The server counts real time. Through a night on which the clocks change, something begins or ends at another time on the clock. */
  function onTheClock(date:string,start:number,before:number,after:number):readonly [string,string]|null{
    const begin=toInstant(momentOf(date,start),zone),end=begin&&toLocal(Date.parse(begin)+length*MINUTE,zone);
    // A time that the clock skips, or shows twice, is none.
    return begin&&toInstant(end!,zone)&&endsOnDate(service,date,periods,begin,zone)?[toLocal(Date.parse(begin)-(rental?0:before)*MINUTE,zone),toLocal(Date.parse(begin)+(length+(rental?0:after))*MINUTE,zone)]:null;
  }
  /** Hours that begin or end at a time that the clock skips or shows twice do not count on that day. */
  const lame=(schedule:CalendarSchedule,date:string)=>{
    const hours=hoursOn(schedule,date);
    return !!hours&&[hours.startMinute,hours.endMinute].some(minute=>!toInstant(momentOf(date,minute),zone));
  };
  /** A rental only needs the hours when it is picked up and brought back. What is over at midnight does not need the next day. */
  const needed=(day:string,[from,to]:readonly [string,string])=>rental?[from,to].some(time=>time.startsWith(day)):day>=from.slice(0,10)&&day+'T00:00'<to;
  function work(date:string,turning:boolean):number[]{
    const grid=gridOn(calendar,service,date),on=near(date);
    if(!grid.length||!turning)return grid.filter(start=>ways.some(({before,after,schedules})=>
      schedules.every(schedule=>covers(on(schedule),rental?start:start-before,start+length+(rental?0:after),!!rental))));
    const nights=Array.from({length:back+reach},(_,index)=>addDays(date,index-back)).flatMap(day=>offsetOn(day,zone)===offsetOn(addDays(day,1),zone)?[]:[day,addDays(day,1)]);
    return grid.filter(start=>ways.some(({before,after,schedules})=>{
      const span=onTheClock(date,start,before,after);
      return !!span&&schedules.every(schedule=>covers(on(schedule),minuteFrom(date,span[0]),minuteFrom(date,span[1]),!!rental)&&
        !nights.some(day=>needed(day,span)&&lame(schedule,day)));
    }));
  }
  const like=likeness(calendar,service,periods),known=new Map<string,number[]>();
  return date=>{
    const [hours,clock]=like(date),key=hours+'~'+clock;
    return known.get(key)??known.set(key,work(date,!!clock)).get(key)!;
  };
});
/** The length of a visit in minutes, of a rental for so many periods. */
const lengthOf=({rental,durationMinutes}:InventoryService,periods=rental?.minPeriods??1)=>rental?rental.periodMinutes*periods:durationMinutes;
/**
 * From when to when something is closed that this service needs, in real time: the business, the service itself or one of its units.
 * What is over counts for some time more. A card waits up to a week, and preparation and travel can begin two weeks before a visit.
 */
const closures=remembered((calendar,service)=>{
  const long=Date.parse(calendar.now)-22*1440*MINUTE,mine=new Set<string|null>([null,service.id,...usable(calendar,service).map(unit=>unit.id)]),all=new Map<string|null,(readonly [number,number])[]>();
  for(const {targetId,start,end} of calendar.blocks)if(mine.has(targetId)&&Date.parse(end)>long)all.set(targetId,[...all.get(targetId)??[],[Date.parse(start),Date.parse(end)]]);
  return all;
});
/** The units it could have, one for all that make no difference, with the time around it and everything that is closed for it. */
const waysOf=remembered((calendar,service)=>{
  const closed=closures(calendar,service),units=[...sortsOf(calendar,service,unit=>closed.has(unit.id)?unit.id:'').values()];
  return (units.length?units:[{unit:null,own:undefined}]).map(({unit,own})=>({unit,own,...around(calendar,service,unit?.id??null),
    closed:[null,service.id,...(unit?[unit.id]:[])].flatMap(target=>closed.get(target)??[])}));
});
/** The real time of a minute of a day. Where the clocks do not change that only has to be counted, which is far faster. */
function clockOn(date:string,zone:string):{midnight:number;at:(minute:number)=>number}{
  const noon=noonsIn(zone),midnight=Date.parse(date+'T00:00:00Z')-noon(date)*MINUTE,calm=noon(dayBefore(date))===noon(dayAfter(date));
  return {midnight,at:minute=>calm?midnight+minute*MINUTE:Date.parse(toInstant(momentOf(date,minute),zone)??'')};
}
/**
 * The start times that are left with everything that is closed, as long as nothing is booked. The package dates of a tour are
 * closures as well. Where one unit is closed, another one can still be free.
 */
const sold=remembered((calendar,service,periods):Fits=>{
  const at=fitting(calendar,service,periods),{timezone:zone,inventory}=calendar,length=lengthOf(service,periods),DAY=1440*MINUTE;
  if(!closures(calendar,service).size)return at;
  const ways=waysOf(calendar,service).map((way,_,{length:several})=>({...way,at:several>1?fitting({...calendar,inventory:{...inventory,resources:[way.unit!]}},service,periods):at}));
  return kept(date=>{
    const clock=clockOn(date,zone),{midnight}=clock;
    /** Of these only what a visit can touch that starts on this day. */
    const near=ways.map(({before,after,closed})=>closed.filter(([from,to])=>from<midnight+2*DAY+(length+after)*MINUTE&&to>midnight-DAY-before*MINUTE));
    return near.every(list=>!list.length)?at(date):at(date).filter(start=>{
      const begin=clock.at(start);
      return ways.some((way,index)=>way.at(date).includes(start)&&!near[index]!.some(([from,to])=>from<begin+(length+way.after)*MINUTE&&to>begin-way.before*MINUTE));
    });
  });
});
/**
 * When a rental can be picked up for any of the lengths the owner allows. For a trip its start times. There can be a thousand
 * lengths, so a time is only looked for where one of them can be the right one.
 */
const pickups=remembered((calendar,service):Fits=>{
  const {rental}=service,shared=[BUSINESS,theService(service)].map(target=>scheduleOf(calendar,target)),ways=waysOf(calendar,service);
  if(!rental)return sold(calendar,service);
  const last=Math.min(rental.maxPeriods,rental.minPeriods+999),open=(schedule:CalendarSchedule|undefined,date:string,minute:number)=>{
    const hours=hoursOn(schedule,date);
    return hours===undefined||!!hours&&minute>=hours.startMinute&&minute<hours.endMinute;
  };
  return kept(date=>{
    const clock=clockOn(date,calendar.timezone),found:number[]=[];
    /** For how many periods it can be out at most, by start time: whatever is closed next ends every longer rental as well. Where nobody can hand it out no length helps. */
    const left=new Map(gridOn(calendar,service,date).flatMap(start=>{
      const begin=clock.at(start),most=Math.max(0,...ways.filter(({own})=>[...shared,own].every(schedule=>open(schedule,date,start))).map(({before,after,closed})=>
        closed.reduce((most,[from,to])=>to>begin-before*MINUTE?Math.min(most,Math.floor(((from-begin)/MINUTE-after)/rental.periodMinutes)):most,last)));
      return Number.isNaN(begin)||most<rental.minPeriods?[]:[[start,most] as const];
    }));
    // Nearly always the shortest ones are enough to find every time.
    for(let periods=rental.minPeriods;periods<=last&&left.size;periods++){
      for(const start of sold(calendar,service,periods)(date))if(left.delete(start))found.push(start);
      for(const [start,most] of left)if(most<=periods)left.delete(start);
    }
    return found.sort((a,b)=>a-b);
  });
});
/** What a day is like for those: with the hours of every day in the next two weeks on which it can come back. */
const pickupLikeness=remembered((calendar,service):((date:string)=>Like)=>{
  const {rental}=service,own=likeness(calendar,service);
  if(!rental)return own;
  const {periodMinutes,minPeriods,maxPeriods}=rental,lengths=[...new Set(Array.from({length:15},(_,day)=>Math.min(maxPeriods,Math.ceil((minPeriods*periodMinutes+day*1440)/periodMinutes))))].map(periods=>likeness(calendar,service,periods));
  return date=>[lengths.map(like=>like(date)[0]).join('/'),own(date)[1]];
});
/** Whether something that is closed takes start times of this day away. */
const isHit=(calendar:OwnerCalendar,service:InventoryService,times=sold):((date:string)=>boolean)=>{
  if(!closures(calendar,service).size)return ()=>false;
  const left=times(calendar,service),all=times(nothingClosed(calendar),service);
  return date=>all(date).length>left(date).length;
};
const opened=new WeakMap<OwnerCalendar,OwnerCalendar>();
const nothingClosed=(calendar:OwnerCalendar)=>opened.get(calendar)??opened.set(calendar,{...calendar,blocks:[]}).get(calendar)!;
const finer=new WeakMap<OwnerCalendar,OwnerCalendar>();
/** The same hours with a start time every five minutes, to tell what does not fit from what is only no start time. */
const everyFive=(calendar:OwnerCalendar)=>finer.get(calendar)??finer.set(calendar,{...calendar,blocks:[],
  schedules:calendar.schedules.map(item=>item.policy?{...item,policy:{...item.policy,slotIntervalMinutes:5}}:item)}).get(calendar)!;
/**
 * When a service starts that has one start time a day and own hours that do not show it: they begin earlier to prepare
 * it, or go on while the trip is under way on the next days. Null for any other.
 */
function onlyStart(calendar:OwnerCalendar,service:InventoryService):string|null{
  const own=scheduleOf(calendar,theService(service)),alone={...calendar,schedules:own?[own]:[]},at=fitting(alone,service);
  const days=usualDays(alone,[service]).filter(date=>at(date).length),[only,...more]=new Set(days.flatMap(at));
  if(only===undefined||more.length)return null;
  return only+service.durationMinutes>1440?'on '+joined(dayNames(days.map(weekdayOf)))+' at '+timeLabel(only)
    :own?.windows.some(({startMinute})=>startMinute===only)?null:'once a day, at '+timeLabel(only);
}
/**
 * Whether the weekly hours of the business, the service and at least one of its units
 * let anybody pick up a rental and bring it back, for at least one length the owner
 * allows. Always true for what nobody has to bring back.
 */
export function canBeReturned(calendar:OwnerCalendar,service:InventoryService):boolean{
  if(!service.rental)return true;
  const {periodMinutes,minPeriods,maxPeriods}=service.rental,rests=new Set<number>(),WEEK=7*1440;
  // Every week is the same, so of a longer rental only what is left after whole weeks matters.
  for(let periods=minPeriods;periods<=maxPeriods&&!rests.has(periods*periodMinutes%WEEK);periods++)rests.add(periods*periodMinutes%WEEK);
  const lengths=[...rests],shop=weekOf(scheduleOf(calendar,BUSINESS)),own=ownWeek(calendar,theService(service))??shop;
  const every=scheduleOf(calendar,theService(service))?.policy?.slotIntervalMinutes??60;
  const units=[...sortsOf(calendar,service).values()].map(({own})=>own);
  return (units.length?units:[undefined]).some(unit=>{
    // When all of them are open. A closed day ends before it begins.
    const weeks=[shop,own,unit?.windows.length?weekOf(unit):shop],open=WEEKDAYS.map(day=>{
      const spans=weeks.map(week=>week[day]??{startMinute:1440,endMinute:0});
      return {from:Math.max(...spans.map(span=>span.startMinute)),to:Math.min(...spans.map(span=>span.endMinute))};
    });
    return open.some(({from,to},day)=>{
      const first=own[WEEKDAYS[day]!]?.startMinute??to;
      return Array.from({length:Math.max(0,Math.ceil((to-first)/every))},(_,index)=>first+index*every).some(start=>start>=from&&lengths.some(length=>{
        const end=start+length,back=open[(day+Math.floor(end/1440))%7]!;
        return end%1440>=back.from&&end%1440<=back.to;
      }));
    });
  });
}
/** The bookings that can be in the way of this service on one day, with all the time that is needed before and after both, for some of its units. */
function eventsNear(calendar:OwnerCalendar,service:InventoryService,date:string,periods:number):(units:readonly InventoryResource[])=>CalendarEvent[]{
  const {timezone,inventory}=calendar,length=service.rental?service.rental.periodMinutes*periods:service.durationMinutes;
  const spare=2*Math.max(0,...inventory.services.flatMap(item=>Object.values(around(calendar,item,null))));
  const [from,to]=[date,addDays(date,1)].map(day=>Date.parse(toInstant(dayStart(day,timezone),timezone)!)) as [number,number];
  const near=new Set(calendar.events.filter(({start,end})=>Date.parse(end)>from-spare*MINUTE&&Date.parse(start)<to+(length+spare)*MINUTE)
    .map(event=>event.bookingId));
  // A booking and the unit it has are two events that belong together.
  const events=calendar.events.filter(event=>near.has(event.bookingId));
  const unitOf=new Map(events.flatMap(({bookingId,resourceId})=>bookingId&&resourceId?[[bookingId,resourceId] as const]:[]));
  return units=>{
    const part=new Set(units.map(unit=>unit.id));
    // Bookings of other services only matter on these units, and one without a unit could need any of them. Rentals are limited by their units alone.
    return events.filter(({serviceId,resourceId,bookingId})=>{
      const unit=resourceId??unitOf.get(bookingId??'');
      return !service.rental&&serviceId===service.id||!unit||part.has(unit);
    });
  };
}
/** The website asks for dates. Around a clock change a rental by the day can end on another one than the customer chose, and is then not offered. */
const endsOnDate=({rental}:InventoryService,date:string,periods:number,start:string,zone:string)=>!rental||rental.periodMinutes%1440>0||
  localDate(Date.parse(start)+periods*rental.periodMinutes*MINUTE,zone)===addDays(date,periods*rental.periodMinutes/1440);
/** Says why customers cannot book a start time of this day, or null when they can. */
function obstaclesOn(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService,date:string,quantity:number,periods:number):(start:string)=>string|null{
  const {inventory}=calendar,names=inventory.resources.flatMap(unit=>serves(service,unit)?[fold(unit.name)]:[]);
  // The server says the plain name of a unit, and another one can have the same.
  const resources=inventory.resources.map(unit=>serves(service,unit)&&names.filter(name=>name===fold(unit.name)).length>1?told(calendar,unit):unit);
  const near={...calendar,inventory:{...inventory,resources},events:eventsNear(calendar,service,date,periods)(usable(calendar,service))};
  return start=>port.obstacle(near,{serviceId:service.id,start,quantity,periods,resourceId:null})??(endsOnDate(service,date,periods,start,calendar.timezone)?null
    :'The clocks change during this rental, so it would end on another date than the one the customer chooses.');
}
/**
 * What the server offers on one day, with what is free at each start. It compares
 * every start with every unit and every booking, which takes long for a large
 * fleet. So it is asked about ten units at a time, until there are `enough` starts.
 */
async function startsOn(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService,date:string,
  {quantity=1,periods=service.rental?.minPeriods??1,enough=Infinity}={}):Promise<{at:string;options:CalendarProof['options']}[]>{
  const {inventory}=calendar,units=usable(calendar,service),near=eventsNear(calendar,service,date,periods),found=new Map<string,CalendarProof['options']>();
  for(let first=0;found.size<enough&&(!first||first<units.length);first+=10){
    const part=units.slice(first,first+10);
    await pause();
    for(const {start,options} of port.departures({...calendar,events:near(part),
      inventory:{...inventory,resources:inventory.resources.map(unit=>({...unit,active:part.includes(unit)}))}},{serviceId:service.id,date,quantity,periods}))
      if(endsOnDate(service,date,periods,start,calendar.timezone))found.set(start,[...found.get(start)??[],...options]);
  }
  return [...found].sort(([a],[b])=>a.localeCompare(b)).map(([start,options])=>({at:toLocal(start,calendar.timezone).slice(11),options}));
}
/** Tomorrow, or later when the notice of these services is longer. */
const soonest=(calendar:OwnerCalendar,services:readonly InventoryService[])=>addDays(localDate(Date.parse(calendar.now)+MINUTE*
  Math.max(0,...services.map(service=>scheduleOf(calendar,theService(service))?.policy?.leadTimeMinutes??0)),calendar.timezone),1);
/** The dates from this one on. */
function datesFromHere(first:string,days=365):string[]{
  const dates=[first];
  while(dates.length<days)dates.push(dayAfter(dates.at(-1)!));
  return dates;
}
/**
 * Dates by what they are like: of every weekday the first one that is like most of them, the ones with other hours, and those on
 * which only the clocks change. A day that is `closed` does not stand for others.
 */
function sorted(dates:readonly string[],like:(date:string)=>Like,closed:(date:string)=>boolean=()=>false):{usual:string[];odd:string[];turning:string[]}{
  const kinds=new Map<Weekday,Map<string,string[]>>(),usual:string[]=[],odd:string[]=[],turning:string[]=[];
  for(const date of dates){
    const day=weekdayOf(date),kind=kinds.get(day)??kinds.set(day,new Map()).get(day)!,[hours]=like(date);
    kind.set(hours,[...kind.get(hours)??[],date]);
  }
  for(const kind of kinds.values()){
    const calm=(list:readonly string[])=>list.filter(date=>!like(date)[1]),[most,...others]=[...kind.values()].sort((a,b)=>calm(b).length-calm(a).length);
    const first=calm(most!).find(date=>!closed(date));
    if(first)usual.push(first);
    turning.push(...most!.filter(date=>like(date)[1]));
    odd.push(...others.flat());
  }
  return {usual:usual.sort(),odd:odd.sort(),turning:turning.sort()};
}
/** The coming year for these services, from the first day on which they can be booked. With `open` no day stands for its weekday that is closed for all of them. */
function yearOf(calendar:OwnerCalendar,services:readonly InventoryService[],open=false){
  const likes=services.map(service=>likeness(calendar,service)),like=kept((date):Like=>{const all=likes.map(own=>own(date));return [all.map(([hours])=>hours).join('|'),all.map(([,clock])=>clock).join('')];});
  const each=open?services.map(service=>({at:fitting(calendar,service),hit:isHit(calendar,service)})):[];
  return sorted(datesFromHere(soonest(calendar,services)),like,date=>each.some(({hit})=>hit(date))&&each.every(({at,hit})=>!at(date).length||hit(date)));
}
/** The next Monday, Tuesday and so on with their usual hours, without a change of the clocks. */
const usualDays=(calendar:OwnerCalendar,services:readonly InventoryService[],open=false):string[]=>yearOf(calendar,services,open).usual;
/** Those, and every coming date with other hours: special ones of the business, of these services or of their units, on that day or on one that a visit reaches. */
function daysAhead(calendar:OwnerCalendar,services:readonly InventoryService[],open=false):string[]{
  const {usual,odd}=yearOf(calendar,services,open);
  return [...usual,...odd];
}
interface Shift {date:string;/** Whether this day stands for all of its weekday. */weekly:boolean;was:readonly number[];at:readonly number[];/** What the hours alone would allow now. */fits:readonly number[];
  /** What would still fit into the hours and is no start time any more, because those are counted in another way. */moved:readonly number[]}
/**
 * Every day of the coming year on which a service starts at other times than before: by weekday, and each date on which something
 * happens that its weekday does not say. `uniform`: the same happens on every day on which it starts. `week` has the unchanged
 * weekdays too, and `dates` are looked at as well. A rental counts with its shortest length.
 */
const shiftsOf=(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,dates:readonly string[]=[])=>compared(before,after,service,dates,service,sold,likeness);
/**
 * The same for a service that was the `old` one until now. Its lengths may be others then, so a rental counts with any of them. That
 * can be a thousand for each day, so the year is worked out in small parts and others have their turn in between.
 */
async function shiftsSince(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,old:InventoryService){
  let since=performance.now();
  if(service.rental)for(const [calendar,one] of [[before,old],[after,service]] as const)for(const state of [calendar,nothingClosed(calendar)]){
    const at=pickups(state,one);
    for(const date of datesFromHere(soonest(calendar,[one]))){
      at(date);
      if(performance.now()-since<20)continue;
      await pause();
      since=performance.now();
    }
  }
  return compared(before,after,service,[],old,pickups,pickupLikeness);
}
function compared(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,dates:readonly string[],old:InventoryService,times:typeof sold,alike:typeof likeness):{week:Shift[];shifts:Shift[];uniform:boolean}{
  const was=times(before,old),at=times(after,service),fits=times(nothingClosed(after),service),likes=[alike(before,old),alike(after,service)] as const,limit=datesOf(after,service.id);
  const first=[soonest(before,[old]),soonest(after,[service])].sort()[0]!,year=datesFromHere(limit&&limit!=='incomplete'&&limit.first>first?limit.first:first);
  const hits=[isHit(before,old,times),isHit(after,service,times)],hit=kept(date=>hits.some(hit=>hit(date)));
  const {usual,odd,turning}=sorted(year,kept((date):Like=>{const [a,b]=[likes[0](date),likes[1](date)];return [a[0]+'|'+b[0],a[1]+b[1]];}),hit);
  const shift=(weekly:boolean)=>(date:string):Shift=>{
    const grid=gridOn(after,service,date),off=was(date).filter(time=>!grid.includes(time));
    return {date,weekly,was:was(date),at:at(date),fits:fits(date),moved:off.length?off.filter(time=>fitting(everyFive(after),service)(date).includes(time)):[]};
  },week=new Map(usual.map(date=>[weekdayOf(date),shift(true)(date)] as const));
  const lost=(one:Shift|undefined,time:number)=>!!one&&one.was.includes(time)&&!one.at.includes(time),more=(one:Shift|undefined,time:number)=>!!one&&!one.was.includes(time)&&one.at.includes(time);
  // Around a change of the clocks nearly everything moves by an hour. Only a day that is lost altogether is worth a word.
  const lame=turning.filter(date=>was(date).length&&!at(date).length);
  const single=[...new Set([...odd,...lame,...year.filter(hit),...dates])].filter(date=>!usual.includes(date)).sort().map(shift(false)).filter(one=>{
    const known=week.get(weekdayOf(one.date));
    // Nothing is left on this one, although its weekday still has something.
    return one.was.length&&!one.at.length&&!!known?.at.length||one.was.some(time=>lost(one,time)&&!lost(known,time))||one.at.some(time=>more(one,time)&&!more(known,time));
  });
  const starting=[...week.values()].filter(({was,at})=>was.length||at.length);
  return {week:[...week.values()],shifts:[...[...week.values()].filter(({was,at})=>!same(was,at)),...single],uniform:starting.every(({was,at})=>same([was,at],[starting[0]!.was,starting[0]!.at]))};
}
/** The server's own reasons why nothing starts on this day, the different ones once. Empty as soon as something can. */
async function reasonsOn(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService,date:string,
  quantity=1,periods=service.rental?.minPeriods??1):Promise<string[]>{
  // While others would fit, a start that is too late for the hours is no reason.
  const at=fitting(calendar,service),fits=at(date),grid=fits.length?fits:gridOn(calendar,service,date),today=weekdayOf(date);
  // Some days are only open because a trip that has left before is still under way, or for the time that one needs before or
  // after it. A rental can start on every day that is open, if only it is long enough.
  const {before,after}=around(calendar,service,null),beyond=(start:number)=>start<before||start+service.durationMinutes+after>1440;
  const starting=service.rental||fits.length||!grid.length?[]:usualDays(calendar,[service]).filter(day=>at(day).length),leaves=starting.map(weekdayOf);
  if(!leaves.includes(today)&&starting.some(day=>at(day).some(beyond)))return [quoted(service.name)+' does not start on '+dayName(today)+'s, only on '+joined(dayNames(leaves).map(day=>day+'s'))+'.'];
  const few=grid.filter((_,index)=>index%Math.ceil(grid.length/8)===0);
  const {timezone}=calendar,obstacle=obstaclesOn(port,calendar,service,date,quantity,periods),reasons=new Map<string,string>();
  let skipped='';
  for(const minute of few.length?few:[720]){
    const local=date+'T'+fromMinute(minute),start=toInstant(local,timezone);
    if(!start){skipped||=clockProblem(local,timezone);continue;}
    await pause();
    const reason=obstacle(start);
    if(!reason)return [];
    // Those that only differ in the time of day are one.
    const words=reason.replace(/\d+:\d+ [AP]M/g,'');
    if(!reasons.has(words))reasons.set(words,reason);
  }
  return reasons.size?[...reasons.values()].slice(0,3):[skipped];
}
/** Whether anybody can book this service on any sort of day, with these hours and units, nothing else booked and nothing closed. */
export function fitsItsHours(calendar:OwnerCalendar,service:InventoryService):boolean{
  const at=fitting(calendar,service);
  // A longer rental can fit where the shortest does not.
  return daysAhead(calendar,[service]).some(date=>at(date).length>0)||!!service.rental&&canBeReturned(calendar,service);
}
/** Whether any trip fits between these dates, inside the opening hours and with everything around it. */
function fitsBetween(calendar:OwnerCalendar,service:InventoryService,{first,last}:Dates):boolean{
  const at=fitting(calendar,service),{before,after}=around(calendar,service,null),days=daysIn({first,last});
  // Every week is like the others, so a year is enough to look at.
  return Array.from({length:Math.min(days,366)},(_,day)=>day).some(day=>
    at(addDays(first,day)).some(start=>day*1440+start>=before&&day*1440+start+service.durationMinutes+after<=days*1440));
}
/** Everything besides the hours of the business that start times depend on. A unit that is closed for a while is like no other. */
const needs=(calendar:OwnerCalendar,service:InventoryService)=>{
  const closed=closures(calendar,service);
  return [service.durationMinutes,service.turnaroundMinutes,service.rental&&{...service.rental,depositAmount:0},[...sortsOf(calendar,service,unit=>closed.has(unit.id)?unit.id:'').keys()].sort()];
};
/** Why nothing could start on any day with these hours, or an empty list. */
async function neverStarts(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService):Promise<string[]>{
  if(fitsItsHours(calendar,service))return [];
  const days=daysAhead(calendar,[service]);
  return reasonsOn(port,{...empty(calendar),blocks:[]},service,days.find(date=>gridOn(calendar,service,date).length)??days[0]!);
}
/** Which services the row "Start times" of a card really shows, and which ones it only counts, on which day: one that stands for all of its weekday or a single date. */
interface Row {starts:Starts;services:readonly InventoryService[];others:readonly InventoryService[];weekly:boolean}
/**
 * Start times before and after on the first day that changes, if possible one
 * that the owner spoke about, for the services that change on it. Null when nothing changes, or, for something new,
 * when nothing starts at all, for example because the days are closed anyway.
 */
async function preview(port:CalendarPort,before:OwnerCalendar,after:OwnerCalendar,services:readonly InventoryService[],
  {week,special={}}:ScheduleCommand,fresh=false):Promise<Row|null>{
  const usual=usualDays(after,services,true),ahead=[...usual,...daysAhead(after,services,true)],meant=ahead.filter(date=>typeof week==='object'&&week[weekdayOf(date)]!==undefined);
  const both=services.map(service=>({service,was:sold(before,service),at:sold(after,service)}));
  const starts=async(calendar:OwnerCalendar,service:InventoryService,date:string,fits:readonly number[])=>
    (await startsOn(port,empty(calendar),service,date,{enough:fits.length})).map(({at})=>toMinute(at));
  for(const date of new Set([...Object.keys(special),...meant,...ahead])){
    const moved=both.filter(({was,at})=>fresh?at(date).length:!same(was(date),at(date))),of:Starts['of']=[],shown:InventoryService[]=[],others:InventoryService[]=[];
    for(const {service,was,at} of moved){
      if(of.length===4){others.push(service);continue;}
      const row={name:nameOnCard(after.inventory,service),was:fresh?null:await starts(before,service,date,was(date)),at:await starts(after,service,date,at(date))};
      // The server has the last word: a closure can be in the way before and after.
      if(same(row.was??[],row.at))continue;
      of.push(row);
      shown.push(service);
    }
    if(of.length)return {starts:{date,more:others.length,of},services:shown,others,weekly:usual.includes(date)};
  }
  return null;
}
/** Every start time that is lost on these days, one entry for each. */
const lossesIn=(shifts:readonly Shift[],name:string)=>shifts.flatMap(({date,weekly,was,at})=>was.filter(time=>!at.includes(time)).map(time=>[name,weekly?weekdayOf(date):date,time].join()));
/** What becomes of the start times on one of these days: some are lost, some are new, or both together make another day of it. */
interface Change {shift:Shift;lost:readonly number[];more:readonly number[]}
/** One thing a card says about start times, for as many services as it is the same for. */
interface Note {lost:boolean;tell:(who:string,one:boolean)=>string}
/** Each thing once, with the names of all services it is true for. */
function tellAll(notes:readonly (readonly [service:InventoryService,note:Note])[]):Record<'lost'|'more',string[]>{
  const told=new Map<string,Note&{services:InventoryService[]}>();
  for(const [service,note] of notes){
    const key=note.tell('',true),known=told.get(key);
    if(known)known.services.push(service);else told.set(key,{...note,services:[service]});
  }
  const say=(lost:boolean)=>[...told.values()].filter(note=>note.lost===lost).map(({services,tell})=>tell(allNamed(services),services.length===1));
  return {lost:say(true),more:say(false)};
}
/** `Mondays, Tuesdays, Mon, Jan 4, 2027 to Sun, Jan 10, 2027 and 40 more dates`. The dates are in order. */
function onDays(shifts:readonly Shift[]):string{
  const runs:string[][]=[];
  for(const {date} of shifts.filter(({weekly})=>!weekly)){
    const run=runs.at(-1);
    if(run&&dayAfter(run.at(-1)!)===date)run.push(date);else runs.push([date]);
  }
  const parts=runs.flatMap(run=>run.length<3?run.map(date=>[date]):[run]),shown=parts.length>6?parts.slice(0,5):parts,left=parts.slice(shown.length).flat().length;
  return joined([...dayNames(shifts.filter(({weekly})=>weekly).map(({date})=>weekdayOf(date))).map(day=>day+'s'),
    ...shown.map(run=>datesText({first:run[0]!,last:run.at(-1)!})),...(left?[left+' more dates']:[])]);
}
/**
 * What a card says about these days. Of a rental it is only true for the shortest length, so that is said where others are possible,
 * unless it is true for `any` length. Times are lost because of the `hours`, because start times are counted in another way from
 * now on, one `every` so many minutes, or because something is closed then. With `why` it is always that.
 */
function notesOn({rental}:InventoryService,list:readonly Change[],{hours,every,why,any}:{hours?:string|null;every?:number;why?:(one:boolean)=>string;any?:boolean}={}):Note[]{
  // The way owners read a week, and then the dates.
  const place=({shift:{date,weekly}}:Change)=>weekly?String(DAYS.indexOf(weekdayOf(date))):date,changes=[...list].sort((a,b)=>place(a).localeCompare(place(b)));
  const shortest=rental&&!any?' for '+durationLabel(rental.minPeriods*rental.periodMinutes):'',length=rental&&rental.minPeriods<rental.maxPeriods?shortest:'',start=rental?'be picked up':'start';
  const because=(one:boolean)=>(one?'it':'they')+(rental?' could not be brought back within ':' would not fit into ')+(hours??(one?'its hours':'their hours'));
  const counted=(one:boolean)=>(one?'it':'they')+(rental?' can then be picked up ':one?' then starts ':' then start ')+everyText(every??1440)+((every??1440)===1440?', at':', counted from')+' the beginning of '+(one?'its hours':'their hours');
  // A day on which nothing is left has one of them, the first.
  const reasons:readonly {cause?:'hours'|'closed'|'counted';words:(one:boolean)=>string}[]=why?[{words:why}]:[{cause:'hours',words:because},
    {cause:'closed',words:(one:boolean)=>'something '+(one?'it needs':'they need')+' is closed or in maintenance then'},{cause:'counted',words:counted}];
  const causeOf=({fits,moved}:Shift,time:number)=>moved.includes(time)?'counted':fits.includes(time)?'closed':'hours';
  const all=(map:Map<string,Shift[]>)=>joined([...map].map(([times,on])=>'on '+onDays(on)+' at '+times)),more=new Map<string,Shift[]>();
  const add=(map:Map<string,Shift[]>,times:readonly number[],shift:Shift)=>{if(times.length)map.set(startText(times),[...map.get(startText(times))??[],shift]);};
  const instead=new Map<string,Shift[]>();
  for(const {shift,lost,more:extra} of changes)if(shift.at.length){
    const times=startText(shift.at)+' instead of '+startText(shift.was);
    if(lost.length||extra.length)add(more,extra,shift);else instead.set(times,[...instead.get(times)??[],shift]);
  }
  return [
    ...reasons.flatMap(({cause,words})=>{
      const first=(shift:Shift)=>reasons.find(({cause})=>!cause||shift.was.some(time=>causeOf(shift,time)===cause))?.cause;
      const gone=changes.filter(({shift})=>!shift.at.length&&first(shift)===cause).map(({shift})=>shift),less=new Map<string,Shift[]>();
      for(const {shift,lost} of changes)if(shift.at.length)add(less,lost.filter(time=>!cause||causeOf(shift,time)===cause),shift);
      return [
        ...(gone.length?[{lost:true,tell:(who:string,one:boolean)=>who+' can then no longer '+start+' on '+onDays(gone)+shortest+', because '+words(one)+'.'}]:[]),
        ...(less.size?[{lost:true,tell:(who:string,one:boolean)=>who+' can then no longer '+start+' '+all(less)+length+', because '+words(one)+'.'}]:[]),
      ];
    }),
    ...(more.size?[{lost:false,tell:(who:string)=>who+' can then also '+start+' '+all(more)+length+'.'}]:[]),
    ...[...instead].map(([times,on])=>({lost:false,tell:(who:string,one:boolean)=>who+' then '+(rental?'can be picked up':one?'starts':'start')+' on '+onDays(on)+' at '+times+length+'.'})),
  ];
}
/** From when to when a trip needs its boat, in minutes from its start. */
function trip(calendar:OwnerCalendar,service:InventoryService):readonly [number,number]{
  const {before,after}=around(calendar,service,service.resourceId);
  return [-before,service.durationMinutes+after];
}
/**
 * Tells for these tours whether two of them, or two starts of the same one, need the same boat at the same time on any
 * day of the coming year on which both are sold. A trip that left on an earlier day and is still under way counts as well.
 */
async function overlapping(calendar:OwnerCalendar,tours:readonly InventoryService[]):Promise<(one:InventoryService,two:InventoryService)=>boolean>{
  const today=localDate(calendar.now,calendar.timezone),plans=new Map<string,{first:string;like:(date:string)=>Like;on:(date:string)=>readonly (readonly [number,number])[]}>();
  for(const tour of tours){
    await pause();
    const [from,to]=trip(calendar,tour),starts=sold(calendar,tour),like=likeness(calendar,tour),hit=isHit(calendar,tour),dates=datesOf(calendar,tour.id);
    const days=(date:string)=>datesFromHere(addDays(date,-Math.ceil(to/1440)),1+Math.ceil(to/1440));
    plans.set(tour.id,{first:dates&&dates!=='incomplete'?dates.first:today,
      // A day on which something is closed is like no other.
      like:kept((date):Like=>{const all=days(date),kinds=all.map(like);return [kinds.map(([hours])=>hours).join('/')+(all.some(hit)?date:''),kinds.map(([,clock])=>clock).join('')];}),
      /** From when to when it needs its boat on this day, in minutes from the beginning of the day. */
      on:kept(date=>days(date).flatMap((day,index,{length})=>starts(day).map(start=>start-(length-1-index)*1440).map(start=>[start+from,start+to] as const)))});
  }
  return (one,two)=>{
    if(!calendar.inventory.resources.some(unit=>unit.active&&serves(one,unit)&&serves(two,unit)))return false;
    const [a,b]=[plans.get(one.id)!,plans.get(two.id)!],seen=new Set<string>();
    return datesFromHere([today,a.first,b.first].sort().at(-1)!).some(date=>{
      const [[hours,clock],[others,turning]]=[a.like(date),b.like(date)],key=hours+'|'+others;
      // Days that are alike give the same answer. A night on which the clocks change is no reason to warn.
      if(clock||turning||seen.has(key))return false;
      seen.add(key);
      return a.on(date).some(([from,to],index)=>b.on(date).some(([begin,end],other)=>(one!==two||index<other)&&from<end&&begin<to));
    });
  };
}
/**
 * What becomes of the start times of a service that was the `old` one until now, or whose units have changed: what is lost, and
 * for a tour that leaves at fixed times what is new. Anything else that ends earlier can start later, which nobody has to be told.
 */
async function changesSince(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,old:InventoryService){
  const {week,shifts}=await shiftsSince(before,after,service,old),{rental}=service,longer=longerRentals(after,service);
  // Hours of its own were often cut to exactly its departures.
  const own=!!ownWeek(after,theService(service)),fixed=own&&isTour(service);
  /** What closed days mean for a rental is said in other words, for these weekdays. */
  const closed=(shift:Shift)=>shift.weekly&&!!rental&&!!longer?.on.includes(weekdayOf(shift.date));
  return {week,own,longer:longer&&longer.says!==longerRentals(before,old)?.says?longer.says:null,changes:shifts.flatMap((shift):Change[]=>{
    const lost=closed(shift)?[]:shift.was.filter(time=>!shift.at.includes(time)),more=fixed?shift.at.filter(time=>!shift.was.includes(time)):[];
    return lost.length||more.length?[{shift,lost,more}]:[];
  })};
}
/** What a card says about the start times of a service, by weekday and date, from which day on that matters, and whether it can be booked at all. */
export type StartsTold={from:string;fits:boolean;days:Told};
/** The same for a card that changes this service, or units that it uses. */
export async function startsTold(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,old:InventoryService):Promise<StartsTold>{
  const from=soonest(after,[service]);
  if(unbookable(after,service).length||!fitsItsHours(after,service))return {from,fits:false,days:{}};
  // What nobody could book until now has no start times to lose.
  if(unbookable(before,old).length)return {from,fits:true,days:{}};
  const {longer,changes}=await changesSince(before,after,service,old);
  return {from,fits:true,days:{...(longer?{longer:markOf(longer)}:{}),...Object.fromEntries(changes.map(({shift:{date,weekly,at},lost,more})=>
    // Where nothing is left the card has no times, only the date.
    [weekly?weekdayOf(date):date,markOf(at.length||weekly&&!service.rental?JSON.stringify([lost,more]):'none')]))}};
}
/** Whether all of that is still so. A date that is over by now does not matter, and neither does what could be said besides. */
export const stillSo=(then:StartsTold,{from,fits,days}:StartsTold)=>then.fits===fits&&Object.entries(then.days).every(([day,mark])=>days[day]===mark||/^\d/.test(day)&&day<from);
/** The services for which a change of this unit makes a difference. */
function usersOf(before:OwnerCalendar,after:OwnerCalendar,unitId:string):InventoryService[]{
  const uses=(calendar:OwnerCalendar,service:InventoryService)=>calendar.inventory.resources.some(unit=>unit.id===unitId&&serves(service,unit));
  return before.inventory.services.filter(service=>(uses(before,service)||uses(after,service))&&!unbookable(before,service).length&&
    (!same(needs(before,service),needs(after,service))||unbookable(after,service).length>0));
}
/** What the card of a changed unit says about the services that use it, by the name of the service. Those with nothing to say are left out. */
export async function unitTold(before:OwnerCalendar,after:OwnerCalendar,unitId:string):Promise<Record<string,StartsTold>>{
  const told:Record<string,StartsTold>={};
  for(const service of usersOf(before,after,unitId)){
    await pause();
    const now=await startsTold(before,after,service,service);
    if(!now.fits||Object.keys(now.days).length)told[nameOnCard(before.inventory,service)]=now;
  }
  return told;
}
/** Every start time that is lost when this service becomes that one, or when this unit changes. */
export async function startsLost(before:OwnerCalendar,after:OwnerCalendar,changed:{service?:string;unit?:string}):Promise<string[]>{
  const {inventory}=before,losses:string[]=[];
  for(const old of changed.unit?usersOf(before,after,changed.unit):inventory.services.filter(({id})=>id===changed.service)){
    const service=after.inventory.services.find(({id})=>id===old.id)!;
    if(unbookable(before,old).length||!service.active)continue;
    await pause();
    losses.push(...unbookable(after,service).length?[nameOnCard(inventory,old)]:lossesIn((await shiftsSince(before,after,service,old)).shifts,nameOnCard(inventory,old)));
  }
  return losses;
}
const SAYS_NOTHING:StartsTold={from:'',fits:true,days:{}};
/** Whether the card still says all of it. A service that can no longer be booked at all by now has to be on it. */
export const unitStillSo=(then:Record<string,StartsTold>,now:Record<string,StartsTold>)=>[...new Set([...Object.keys(then),...Object.keys(now)])]
  .every(name=>stillSo(then[name]??SAYS_NOTHING,now[name]??SAYS_NOTHING));
/**
 * What a change of services or units does to start times: some no longer fit into the hours, nobody can book a service any
 * more, a shorter trip could leave at other times as well, or trips can then need one boat at the same time. The hours stay
 * as they are, so only the card of that change can say it.
 */
export async function timesAfter(context:ToolContext,changes:readonly StepDraft[]):Promise<{warnings:string[];next:string[]}>{
  if(!context.planned.has('calendar'))return {warnings:[],next:[]};
  const before=apart(await context.planned.calendar()),after=apart(await context.after(changes).calendar());
  // What nobody could book until now has no start times to lose.
  const wasOf=(service:InventoryService)=>before.inventory.services.find(item=>item.id===service.id&&!unbookable(before,item).length);
  const timed=after.inventory.services.filter(service=>!unbookable(after,service).length&&before.inventory.services.some(item=>item.id===service.id));
  const changed=timed.flatMap(service=>{
    const old=wasOf(service);
    return old&&same(needs(before,old),needs(after,service))?[]:[{service,old}];
  });
  const isShared=(service:InventoryService)=>service.mode==='SCHEDULED_CAPACITY',tours=changed.some(({service})=>isShared(service))?timed.filter(isShared):[];
  const then=await overlapping(after,tours),already=await overlapping(before,tours.flatMap(tour=>wasOf(tour)??[]));
  const gone:string[]=[],next:string[]=[],crossing=new Set<InventoryService>();
  for(const {service,old} of changed){
    await pause();
    const name=quoted(service.name),{rental}=service,say=(notes:readonly Note[])=>notes.forEach(note=>gone.push(note.tell(name,true)));
    const units=usable(after,service).filter(unit=>ownWeek(after,theUnit(unit))),free=unbound(after,units.map(theUnit)),might=fitting(free,service);
    const {week,own,longer,changes}=old?await changesSince(before,after,service,old):{week:[],own:false,longer:null,changes:[]},starts=week.flatMap(({date,was,at})=>was.map(minute=>({date,minute,day:weekdayOf(date),lost:!at.includes(minute)})));
    const times=(list:typeof starts)=>[...new Set(list.map(({minute})=>minute))].sort((a,b)=>a-b);
    const groups=new Map<string,number[]>();
    for(const minute of rental?[]:times(starts.filter(start=>start.lost))){
      const all=starts.filter(start=>start.minute===minute),on=all.filter(start=>start.lost);
      // On other days it can still fit.
      const days=on.length===all.length?'':' on '+joined(dayNames(on.map(({day})=>day)).map(day=>day+'s'));
      groups.set(days,[...groups.get(days)??[],minute]);
    }
    // What is lost on every day comes first, or it would seem to belong to the days behind it.
    const lost=[...groups].sort(([a],[b])=>Number(!!a)-Number(!!b)).map(([days,at])=>'at '+(at.length<7?clocks(at):startText(at))+days);
    const more=changes.some(({shift,more})=>shift.weekly&&more.length);
    if(!fitsItsHours(after,service)){
      if(!old||fitsItsHours(before,old))gone.push(name+' then '+(old?'no longer fits':'does not fit')+' into '+
        (units.length&&fitsItsHours(free,service)?'the hours of '+unitsNamed(after,units):'its hours')+', so nobody can book it.');
    }else{
      if(lost.length)gone.push(name+' can then no longer start '+joined(lost)+', because '+(units.length&&starts.every(start=>!start.lost||might(start.date).includes(start.minute))
          ?keepHours(unitsNamed(after,units),units.length):'it would not fit into its hours')+'.');
      if(longer)gone.push(name+longer);
      // What is lost every week has been said, but not for a rental. The rest are single dates, and what is new.
      say(notesOn(service,changes.flatMap(({shift,lost,more}):Change[]=>!shift.weekly||rental?[{shift,lost,more}]:more.length?[{shift,lost:[],more}]:[]),{any:true}));
    }
    const met=tours.includes(service)?tours.filter(other=>then(service,other)&&!(old&&wasOf(other)&&already(old,wasOf(other)!))):[];
    for(const tour of met.length?[service,...met]:[])crossing.add(tour);
    // What follows the hours of the business only ends earlier.
    if(met.length||more||lost.length&&own)next.push('Ask the owner when '+name+' should start from now on, and set those '+
      'times with departures in propose_hours.'+(starts.length?' Until now it could start at '+JSON.stringify(times(starts).slice(0,48).map(fromMinute))+'.':''));
  }
  return {next:next.slice(0,5),warnings:[...gone,
    ...(crossing.size?['Trips of '+named([...crossing])+' then overlap, for the same boat or guide. While seats are free, guests can still book them.']:[])]};
}
/**
 * The calendar with every booking that can matter for these days. What is read
 * only has the bookings of the days asked for, but a rental needs its unit until
 * the return, and cleaning after a booking can last until the next day. Six weeks
 * have to be enough for a list. One exact time is checked by the server itself.
 */
async function calendarUntil(view:BusinessView,service:InventoryService,date:string,days:number,periods:number):
  Promise<{calendar:OwnerCalendar;complete:boolean}>{
  const {after}=around(await view.calendar(),service,null),length=service.rental?service.rental.periodMinutes*periods:service.durationMinutes;
  const until=addDays(date,days+Math.ceil((length+after)/1440)),events=new Map<string,CalendarEvent>();
  let start=addDays(date,-Math.ceil(after/1440)),calendar=await view.calendar(start,7);
  for(let reads=1;;reads++){
    calendar.events.forEach(event=>events.set(event.id,event));
    start=addDays(start,7);
    if(start>=until||reads===6)return {calendar:{...calendar,events:[...events.values()]},complete:start>=until};
    calendar=await view.calendar(start,7);
  }
}

// ---- Understanding what the owner wants -------------------------------------

const ONE_WINDOW='Booking Lumin has one opening window per day. A second one or a daily break is not possible, and a closure cannot repeat. '+
  'Possible instead: a closure on single dates with propose_closure, or one service for the morning and one for the afternoon.';
function hoursFrom(text:string,day:string):Hours{
  const times=text.match(/\d{1,2}:\d{2}/g)??[];
  if(times.length>2)throw new CannotPropose(day+': '+ONE_WINDOW);
  const [from='',to='']=times.map(time=>time.padStart(5,'0'));
  if(!/^\s*\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}\s*$/.test(text)||!LOCAL_TIME.test(from)||!CLOSING_TIME.test(to))
    throw new CannotPropose(day+': write the hours like 09:00-17:00. 24:00 is the end of the day.');
  const hours={startMinute:toMinute(from),endMinute:toMinute(to)||1440};
  if(hours.startMinute>=hours.endMinute)
    throw new CannotPropose(day+': the hours have to end on the same day, at the latest at 24:00. What lies after midnight belongs to the next day, '+
      'which can then have no other hours. For trips use departures, which also fill the next day.');
  return hours;
}
/** `2 hours`, `1 day and 12 hours`, `none`. */
function minutesFrom(text:string):number{
  const part=/(\d+)\s*(minute|min|hour|day|week)s?/gi,size={minute:1,min:1,hour:60,day:1440,week:10080},found=[...text.matchAll(part)];
  if(/^\s*(none|0)\s*$/i.test(text))return 0;
  if(!found.length||/[^\s,.]/.test(text.replace(part,'').replace(/\band\b/gi,'')))
    throw new CannotPropose('Write the notice like "90 minutes", "2 hours" or "3 days".');
  return found.reduce((sum,[,amount,unit])=>sum+Number(amount)*size[unit!.toLowerCase() as keyof typeof size],0);
}
/**
 * One opening window and one distance between starts that offer exactly these
 * times. The window begins only as much earlier as the preparation needs, so
 * that nothing else fits into it. For a trip that is away at midnight it ends
 * after 24:00, on one of the next days. `every` is the distance that other days rely on.
 */
function timetable(times:readonly number[],visit:{before:number;length:number;after:number},every:number|null):{hours:Hours;every:number}{
  const first=times[0]!,last=times.at(-1)!,gaps=new Set(times.slice(1).map((time,index)=>time-times[index]!)),{before,length,after}=visit;
  if(gaps.size>1){
    const even=Math.round((last-first)/(times.length-1)/5)*5;
    throw new CannotPropose('Booking Lumin has one opening window per day and one fixed distance between start times, so '+clocks(times)+
      ' cannot be offered without other times in between. The closest is '+clocks(times.map((_,index)=>first+index*even))+
      '. Ask the owner which they want, or make a second service for the times that do not fit.');
  }
  // A single departure does not depend on the distance, so any that leaves room for the preparation will do.
  const step=[...gaps][0]??(every&&first>=every*Math.ceil(before/every)?every:before?Math.max(before,5):1440);
  if(step<5)throw new CannotPropose('Start times have to be at least 5 minutes apart.');
  const hours={startMinute:first-step*Math.ceil(before/step),endMinute:last+length+after};
  if(hours.startMinute<0)throw new CannotPropose(first<before?'The time before the trip would have to begin on the day before, which is not possible. '+
    'Choose a later departure, or put that time into cleanup_minutes.':'Departures this far apart cannot have time before the trip, because '+
    'start times are counted from opening. Put that time into cleanup_minutes, or make a second service for one of the departures.');
  return {hours,every:step};
}
/** The part of a window on each day it touches, from the weekday on which it begins. One that ends at midnight does not touch the next day. */
const partsOf=({startMinute,endMinute}:Hours,first:Weekday)=>Array.from({length:Math.ceil(endMinute/1440)},(_,day)=>
  [WEEKDAYS[(WEEKDAYS.indexOf(first)+day)%7]!,{startMinute:day?0:startMinute,endMinute:Math.min(1440,endMinute-day*1440)}] as const);
/** How many bookings or guests the units of a service can take at once, or null when it needs none. One that is switched off does not count, unless all are. */
function unitLimit(calendar:OwnerCalendar,service:InventoryService):number|null{
  const units=calendar.inventory.resources.filter(unit=>serves(service,unit)),on=units.filter(unit=>unit.active);
  const room=(on.length?on:units).reduce((sum,unit)=>sum+unit.capacity,0);
  return service.mode==='SCHEDULED_CAPACITY'?Math.min(room,service.capacity):service.resourceId||service.categoryId?room:null;
}
/**
 * Starting values for a service without a schedule: what all other services have
 * in common, then the saved defaults of the business. Rentals are apart from the
 * rest, and the distance between the starts of a tour is its own timetable. How
 * many at once is taken from those that use the same units, as far as they reach.
 */
function startingRules(calendar:OwnerCalendar,service:InventoryService):Policy{
  const usual={leadTimeMinutes:120,horizonDays:60,slotIntervalMinutes:service.mode==='TIME_SLOT_SERVICE'||service.mode==='CONFIGURABLE_PACKAGE'?30:60,
    ...calendar.defaults,prepMinutes:0,cleanupMinutes:0,travelMinutes:0};
  const others=calendar.inventory.services.flatMap(item=>{
    const policy=item.active&&!item.rental===!service.rental&&scheduleOf(calendar,theService(item))?.policy;
    return policy?[{policy,alike:item.resourceId===service.resourceId&&item.categoryId===service.categoryId}]:[];
  });
  const common=(key:keyof Policy,among=others)=>among.length&&among.every(({policy})=>policy[key]===among[0]!.policy[key])?among[0]!.policy[key]:undefined;
  // Once a day is the timetable of a single departure, and no distance for others.
  const among=(key:keyof typeof usual)=>key==='slotIntervalMinutes'?others.filter(({policy})=>policy.slotIntervalMinutes<1440):others;
  const shared=(Object.keys(usual) as (keyof typeof usual)[]).filter(key=>common(key,among(key))!==undefined&&
    !(key==='slotIntervalMinutes'&&service.mode==='SCHEDULED_CAPACITY'));
  const room=unitLimit(calendar,service),atOnce=(service.mode==='SCHEDULED_CAPACITY'?undefined:common('capacity',others.filter(({alike})=>alike)))??room??1;
  return {...usual,...Object.fromEntries(shared.map(key=>[key,common(key,among(key))])),capacity:Math.max(1,Math.min(atOnce,room??atOnce))};
}

function chosen<T extends {id:string;name:string}>(list:readonly T[],ids:readonly string[],what:string):T[]{
  return [...new Set(ids)].map(wanted=>list.find(item=>item.id===wanted)??(()=>{
    throw new CannotPropose('There is no '+what+' with the id '+wanted+'. '+
      (list.length?'There is '+named(list)+'. Look up the ids with get_catalog.':'There is none yet.'));
  })());
}
function servicesFrom(calendar:OwnerCalendar,ids:readonly string[]):InventoryService[]{
  const {services}=calendar.inventory,active=services.filter(service=>service.active&&service.mode!=='RESERVATION_GROUP');
  if(!ids.includes('all'))return chosen(services,ids,'service');
  if(!active.length)throw new CannotPropose('There is no active service yet. Propose the services first.');
  return active;
}
/** Also says whose bookings they are, so that nobody has to look them up. The cards for hours and closures never have the names of customers. */
async function refuseClash(context:ToolContext,problem:string|null){
  if(!problem)return;
  const {bookings}=await context.planned.operations();
  throw new CannotPropose(bookings.reduce((text,{reference,customer})=>text.includes(reference+' (')
    ?text.replace(reference+' (',()=>reference+' of '+(context.guest(customer.name,80)??'a customer')+' ('):text,problem)
    .replace(MOVE_FIRST,MOVE_FIRST+' Do that with propose_booking_action. A move or cancellation that already waits for approval counts.'));
}
/** The first service, unit, schedule or closure fixes the time zone. Each one that waits can become the first, so all of them say so. */
async function firstEntry(context:ToolContext):Promise<{zone?:string}>{
  return (await context.business.settings()).timezoneLocked?{}:{zone:(await context.planned.settings()).timezone};
}

type DayWords=Partial<Record<Weekday,string>>;
interface Wish {
  target:Target;days?:DayWords;dates?:Record<string,string>;rules?:Partial<Policy>;
  departures?:{times:readonly number[];on:readonly Weekday[]|null};
}
const isWord=(text:string|undefined,word:string)=>text?.trim().toLowerCase()===word;

/** The week with the named days changed. The others stay, also when they come from the business, unless there is nothing to keep. */
function weekWith(planned:OwnerCalendar,target:Target,days:DayWords,nothing:boolean):Week{
  const shop=weekOf(scheduleOf(planned,BUSINESS)),next:Week={...nothing?weekOf(undefined):ownWeek(planned,target)??shop};
  for(const [day,text] of Object.entries(days) as [Weekday,string][]){
    if(target.scope==='business'&&isWord(text,'business hours'))
      throw new CannotPropose(dayName(day)+': the business has no other hours to follow. Give its hours or "closed".');
    const open=shop[day],own=next[day]=isWord(text,'closed')?null:isWord(text,'business hours')?open:hoursFrom(text,dayName(day));
    // Hours outside those of the business would silently do nothing.
    if(target.scope!=='business'&&own&&!(open&&open.startMinute<own.endMinute&&open.endMinute>own.startMinute))
      throw new CannotPropose('On '+dayName(day)+' the business itself is '+(open?'only open '+said(open):'closed')+', so '+
        nameOf(planned,target)+' could not be booked then. Change the business hours first with for: business. '+
        'Services without a week of their own then open at that time as well.');
  }
  if(target.scope==='business'&&Object.keys(days).length&&!Object.values(next).some(Boolean)&&!scheduleOf(planned,BUSINESS)?.windows.length)
    throw new CannotPropose('The business has no opening hours yet, so this alone would close it on every day. Ask the owner when it is open, and '+
      'give those days as well.');
  return next;
}
/**
 * Puts the departures into the week, and says on which days they leave and which ones the trips need. `under` are the days
 * on which a trip is still under way, each with the day on which it left.
 */
function weekWithDepartures(planned:OwnerCalendar,service:InventoryService,next:Week,days:DayWords,policy:Policy,
  {times,on}:NonNullable<Wish['departures']>):{leaving:readonly Weekday[];taken:readonly Weekday[];under:ReadonlyMap<Weekday,Weekday>;every:number}{
  const shop=weekOf(scheduleOf(planned,BUSINESS)),{before,after}=around(planned,service,null,policy),name=quoted(service.name);
  const plan=timetable(times,{before,length:service.durationMinutes,after},scheduleOf(planned,theService(service))?policy.slotIntervalMinutes:null);
  const given=(day:Weekday)=>days[day]!==undefined&&!isWord(days[day],'business hours');
  const leaving=on??DAYS.filter(day=>next[day]&&shop[day]),mixed=leaving.find(given),taken=new Map<Weekday,Hours>(),under=new Map<Weekday,Weekday>();
  if(mixed)throw new CannotPropose('Give '+dayName(mixed)+' either hours in days or departures, not both.');
  if(!leaving.length)throw new CannotPropose(name+' is not open on any day. Name the days in departure_days.');
  for(const day of leaving)for(const [index,[then,hours]] of partsOf(plan.hours,day).entries()){
    if(index&&leaving.includes(then))throw new CannotPropose('A trip of '+name+' that leaves on '+dayName(day)+' is not over before '+
      (then===day?'the next ':'')+dayName(then)+', when another one leaves. A day has only one opening window, so both cannot be offered. '+
      (then===day?'Ask the owner when it really ends, and set a duration that is over on the day before.'
        :'Name days that are further apart in departure_days, or make a second service with the same unit for the others.'));
    // "closed" says that nothing starts there any more. The trip still needs its hours.
    if(index&&given(then)&&!isWord(days[then],'closed'))throw new CannotPropose('A trip of '+name+' that leaves on '+dayName(day)+' is still under way on '+dayName(then)+
      '. Leave '+dayName(then)+' out of days. It gets the hours the trip needs.');
    taken.set(then,hours);
    if(index)under.set(then,day);
  }
  const units=planned.inventory.resources.filter(unit=>unit.active&&serves(service,unit)).map(unit=>ownWeek(planned,theUnit(unit)));
  for(const day of leaving){
    const parts=partsOf({startMinute:times[0]!-before,endMinute:plan.hours.endMinute},day);
    const tight=(week:Week)=>parts.find(([then,need])=>{
      const hours=week[then];
      return !hours||hours.startMinute>need.startMinute||hours.endMinute<need.endMinute;
    })?.[0];
    const shut=tight(shop);
    if(shut||units.length&&units.every(week=>week&&tight(week)))throw new CannotPropose('These departures need '+
      (parts.length>1?weekText(Object.fromEntries(parts)):said(parts[0]![1]))+(before+after?', with the time around them':'')+'. '+
      (parts.length>1?'The whole trip has to lie within the opening hours, nights too. ':'')+'On '+dayName(shut??day)+' '+
      (shut?'the business is '+(shop[shut]?'only open '+said(shop[shut]):'closed')+'.':'no unit of '+name+' is available that long.')+
      ' Change those hours, choose other times, or name the days in departure_days.'+(shut&&parts.length>1?alongWith(planned,followers(planned,[service.id])):''));
  }
  for(const [day,hours] of taken)next[day]=hours;
  return {leaving,taken:[...taken.keys()],under,every:plan.every};
}
/** What is open whenever the business is, besides these. */
const followers=(calendar:OwnerCalendar,but:readonly (string|null)[])=>calendar.inventory.services.filter(service=>service.active&&!but.includes(service.id)&&
  !!scheduleOf(calendar,theService(service))&&!ownWeek(calendar,theService(service)));
/** Whether something can be done, or what the tool would answer instead. Nothing else is ever hidden. */
function possible<T>(work:()=>T):T|null{
  try{return work();}
  catch(error){if(error instanceof CannotPropose)return null;throw error;}
}
/**
 * A business that opens for a trip opens for everything else as well. `calendar` has the hours of the business before that, `after`
 * those of the card, and `but` are the dates that the owner gives the business in the same breath.
 */
function alongWith(calendar:OwnerCalendar,services:readonly InventoryService[],after=calendar,but:readonly string[]=[]):string{
  const shop=scheduleOf(calendar,BUSINESS),usual=weekOf(shop),then=weekOf(scheduleOf(after,BUSINESS)),today=localDate(calendar.now,calendar.timezone),one=services.length===1;
  // On a day on which the business is closed from now on nobody can keep hours of their own.
  const days=DAYS.map(day=>[day,plain(then[day]&&usual[day])] as const),week=JSON.stringify(Object.fromEntries(days)),alike=new Map<string,string[]>();
  if(!services.length||days.every(([,hours])=>hours==='closed'))return '';
  for(const service of services){
    // A date on which it has special hours of its own stays as it is, and one that is closed can have none.
    const target=theService(service),own=scheduleOf(calendar,target),dates=Object.fromEntries((shop?.special??[]).filter(({date})=>date>=today&&!but.includes(date)&&!specialOn(own,date))
      .map(item=>[item.date,plain(item)] as const).filter(([date,hours])=>possible(()=>datesFrom(calendar,target,{[date]:hours}))));
    // Hours of its own would otherwise give it the usual distance between start times.
    const key=(Object.keys(dates).length?', special_dates '+JSON.stringify(dates):'')+(own?.policy?.slotIntervalMinutes===1440?', start_every_minutes 1440':'');
    alike.set(key,[...alike.get(key)??[],service.id]);
  }
  const calls=[...alike].flatMap(([dates,ids])=>Array.from({length:Math.ceil(ids.length/20)},(_,index)=>
    'for: services, service_ids '+JSON.stringify(ids.slice(index*20,index*20+20))+', days '+week+dates+'.'));
  return ' '+named(services)+(one?' follows':' follow')+' the business hours and '+(one?'opens':'open')+' with them, at night as well. If the owner does not want that, propose '+
    (one?'its present hours as its':'their present hours as their')+' own right after: '+calls.join(' And ');
}
/** Every other day stays as it is, which is easy to overlook when the owner meant only these. */
function alsoOn(calendar:OwnerCalendar,service:InventoryService,{times,on}:NonNullable<Wish['departures']>):string|null{
  const week=on&&ownWeek(calendar,theService(service));
  if(!week)return null;
  const at=fitting(calendar,service),also=usualDays(calendar,[service]).filter(date=>at(date).length).map(weekdayOf).filter(day=>!on.includes(day));
  const needed=on.flatMap(day=>partsOf({startMinute:0,endMinute:times.at(-1)!+service.durationMinutes+around(calendar,service,null).after},day).map(([then])=>then));
  return also.length?quoted(service.name)+' still starts on '+joined(dayNames(also))+' as well. If the owner wants only the days named in departure_days, give days '+
    JSON.stringify(Object.fromEntries(DAYS.filter(day=>week[day]&&!needed.includes(day)).map(day=>[day,'closed'])))+' too.':null;
}
interface Night {date:string;lost:number[];more:number[];later:boolean;/** Whether nothing starts on that day. */none:boolean;
  /** Whether the hours of `right` give it its usual start times. */
  fixed:boolean}
/**
 * The nights of the next year on which the clocks change, where a trip is under way then. Its hours end when it usually
 * ends, and that night it ends an hour later or earlier on the clock. So it cannot be booked, or also at times and on days
 * nobody named. `right` are the special hours that help. Not for nights that are closed anyway, or outside the package dates.
 */
function clockNights(calendar:OwnerCalendar,service:InventoryService):{nights:Night[];right:Record<string,Hours>}[]{
  const {timezone:zone}=calendar,target=theService(service),at=fitting(calendar,service),hit=isHit(calendar,service),today=localDate(calendar.now,zone),own=scheduleOf(calendar,target);
  const {after}=around(calendar,service,null),length=service.durationMinutes+after,usual=new Map(usualDays(calendar,[service]).map(day=>[weekdayOf(day),at(day)]));
  const due=(date:string)=>usual.get(weekdayOf(date))??[],days=Math.max(0,...[...usual.values()].map(starts=>starts.length?Math.floor((starts.at(-1)!+length-1)/1440):0));
  const special=calendar.schedules.filter(item=>matters(calendar,item,target)).flatMap(item=>item.special.map(({date})=>date));
  const turns=Array.from({length:365},(_,index)=>addDays(today,index)).filter(day=>offsetOn(addDays(day,-1),zone)!==offsetOn(day,zone));
  return turns.flatMap(turn=>{
    // Special hours have reasons of their own, and can be what puts it right already.
    const near=Array.from({length:days+4},(_,index)=>addDays(turn,index-days-2)).filter(date=>date>today&&!hit(date)&&!special.some(day=>day>=date&&day<=addDays(date,days+1)));
    const nights=near.flatMap(date=>{
      const now=at(date),lost=due(date).filter(time=>!now.includes(time)),more=now.filter(time=>!due(date).includes(time));
      return lost.length||more.length?[{date,lost,more,none:!now.length,later:offsetOn(turn,zone)>offsetOn(addDays(turn,-1),zone)}]:[];
    });
    if(!nights.length)return [];
    /** What the last trip of a day needs that night, where that is something else than on other days. */
    const needs=(date:string)=>{
      const begin=toInstant(momentOf(date,due(date).at(-1)!),zone),end=begin&&toLocal(Date.parse(begin)+length*MINUTE,zone),hours:Record<string,Hours>={};
      for(const [index,[day,part]] of end?partsOf({startMinute:openOn(own,weekdayOf(date))?.startMinute??0,endMinute:between(date,end.slice(0,10))*1440+toMinute(end.slice(11))},weekdayOf(date)).entries():[])
        if(!same(part,openOn(own,day)))hours[addDays(date,index)]=part;
      return hours;
    };
    const asUsual=(hours:Record<string,Hours>)=>{const then=fitting(withSchedule(calendar,{...target,special:hours}),service);return near.filter(date=>same(then(date),due(date)));};
    let right:Record<string,Hours>={},fine=asUsual(right);
    for(const date of near.filter(date=>due(date).length)){
      const tried={...right,...needs(date)},then=asUsual(tried);
      if(then.length>fine.length&&fine.every(day=>then.includes(day)))[right,fine]=[tried,then];
    }
    return [{nights:nights.map(night=>({...night,fixed:fine.includes(night.date)})),right}];
  });
}
/** What the card says about one of them, for as many services as it is the same for. Where other hours would not help, the server says why. */
function nightWords(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService,{date,lost,more,later,none,fixed}:Night):((who:string,one:boolean)=>string)[]{
  const clock=(one:boolean)=>'The clocks go '+(later?'forward':'back')+' while '+(one?'it is':'they are')+' under way',locals=lost.map(minute=>momentOf(date,minute));
  // A time that does not exist on that day has a reason of its own, which is none for the others.
  const start=locals.map(local=>toInstant(local,calendar.timezone)).find(Boolean),many=(times:readonly number[])=>times.length>6?startText(times)+',':clocks(times);
  const reason=!lost.length||fixed?null:start?obstaclesOn(port,empty({...calendar,blocks:[]}),service,date,1,1)(start):clockProblem(locals[0]!,calendar.timezone);
  return [...(lost.length?[(who:string,one:boolean)=>who+' cannot be booked'+(none&&lost.length>6?'':' for '+many(lost))+' on '+dateLabel(date)+'. '+(reason??clock(one)+(fixed?', so '+(one?'it':'they')+' would end '+
      (later?'after ':'outside ')+(one?'its':'their')+' hours.':'.'))]:[]),
    ...(more.length?[(who:string,one:boolean)=>who+' can also be booked for '+many(more)+' on '+dateLabel(date)+'. '+clock(one)+'.']:[])];
}
/**
 * The coming dates on which special hours keep a departure from leaving that this card is about. It names only the weekday,
 * and what left on that date until now is said as lost.
 */
function specialWords(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,on:readonly Weekday[]|null):((who:string,one:boolean)=>string)[]{
  const at=fitting(after,service),was=fitting(before,service),usual=usualDays(after,[service]),dates=new Map<string,string[]>(),hit=isHit(after,service);
  const [due,old]=([[usual,at],[usualDays(before,[service]),was]] as const).map(([days,starts])=>new Map(days.map(date=>[weekdayOf(date),starts(date)]))) as [Map<Weekday,number[]>,Map<Weekday,number[]>];
  for(const date of daysAhead(after,[service]).filter(date=>!usual.includes(date)&&!hit(date)&&(!on||on.includes(weekdayOf(date))))){
    const now=at(date),times=due.get(weekdayOf(date))??[],how=now.length?' at '+startText(now)+' instead of '+startText(times):'';
    if((now.length||!was(date).length)&&times.some(time=>!now.includes(time)&&!old.get(weekdayOf(date))?.includes(time)))dates.set(how,[...dates.get(how)??[],dateLabel(date)]);
  }
  return [...dates].map(([how,list])=>(who,one)=>who+(how?one?' starts':' start':one?' does not start':' do not start')+how+' on '+
    joined(list.length>6?[...list.slice(0,5),list.length-5+' more dates']:list)+', because of special hours.');
}
function weekChange(planned:OwnerCalendar,target:Target,next:Week,changed:readonly Weekday[],days:DayWords,departures:boolean):ScheduleCommand['week']{
  const own=ownWeek(planned,target),shop=weekOf(scheduleOf(planned,BUSINESS));
  if(!changed.length)return undefined;
  // Departures stay when the business opens longer later, so they are never the hours of the business.
  if(target.scope!=='business'&&!departures&&same(next,shop)&&(!own||changed.every(day=>isWord(days[day],'business hours'))))return own?'business hours':undefined;
  // Without a week of its own so far every day is written down, or the ones nobody named would close.
  if(!own||!scheduleOf(planned,target))return next;
  const different=changed.filter(day=>!same(next[day],own[day]));
  return different.length?Object.fromEntries(different.map(day=>[day,next[day]])):undefined;
}
function datesFrom(planned:OwnerCalendar,target:Target,dates:Record<string,string>):Days{
  const {now,timezone,blocks}=planned,today=localDate(now,timezone),result:Days={},saved=scheduleOf(planned,target);
  for(const [date,text] of Object.entries(dates)){
    if(!CalendarDate.safeParse(date).success)throw new CannotPropose('"'+date+'" is not a date. Write it as YYYY-MM-DD, e.g. 2026-12-31.');
    if(isWord(text,'closed'))throw new CannotPropose('Special hours cannot close '+dateLabel(date)+'. Use propose_closure for that.');
    if(isWord(text,'remove')){
      const others=saved?.special.filter(item=>item.date>=today).map(item=>item.date)??[];
      if(!specialOn(saved,date))throw new CannotPropose('There are no special hours on '+dateLabel(date)+' for '+nameOf(planned,target)+'. '+
        (others.length?'There are some on '+joined(others)+'.':'There are none at all.'));
      result[date]=null;
      continue;
    }
    const hours=hoursFrom(text,dateLabel(date)),open=target.scope==='business'?hours:hoursOn(scheduleOf(planned,BUSINESS),date);
    if(date<today)throw new CannotPropose(dateLabel(date)+' is over.');
    const [opens,closes]=[hours.startMinute,hours.endMinute].map(minute=>{
      const local=minute===1440?addDays(date,1)+'T00:00':date+'T'+fromMinute(minute),instant=toInstant(local,timezone);
      if(!instant)throw new CannotPropose(clockProblem(local,timezone));
      return instant;
    }) as [string,string];
    const closed=blocks.find(block=>block.start<=opens&&block.end>=closes&&
      (block.scope==='business'||block.scope===target.scope&&block.targetId===target.targetId));
    if(closed&&isTourDateClosure(closed))throw new CannotPropose(packageDatesHelp);
    if(closed)throw new CannotPropose(dateLabel(date)+' is closed because of '+quoted(closed.label)+', so special hours would do nothing. '+
      'Remove that closure first with propose_reopening.');
    if(!open||open.startMinute>=hours.endMinute||open.endMinute<=hours.startMinute)
      throw new CannotPropose('On '+dateLabel(date)+' the business itself is '+(open?'only open '+said(open):'closed')+', so '+
        nameOf(planned,target)+' could not be booked then. Give the business special hours on that date first.');
    if(!same(specialOn(saved,date),hours))result[date]=hours;
  }
  return result;
}
/** Hours of other days that touch these departures would offer more than the times the owner named. */
function refuseOtherStarts(planned:OwnerCalendar,command:ScheduleCommand,service:InventoryService,leaving:readonly Weekday[],times:readonly number[]){
  const then=withSchedule(planned,command),weekly={...then,schedules:then.schedules.map(item=>({...item,special:[]}))},at=fitting(weekly,service);
  const more=usualDays(weekly,[]).find(date=>leaving.includes(weekdayOf(date))&&!same(at(date),times));
  if(more)throw new CannotPropose('Together with the hours of the days around it, '+dayName(weekdayOf(more))+' would start at '+startText(at(more))+
    ' instead of '+startText(times)+'. Close the day before or after it, choose other times, or make a second service.');
}
/**
 * All days share the rules and one distance between start times, so a new
 * timetable for some days can change the others. And a trip that is still under
 * way on a day leaves no room for the departures there. `meant` are the days and
 * dates the owner spoke about.
 */
function refuseSideEffects(planned:OwnerCalendar,command:ScheduleCommand,service:InventoryService,meant:readonly string[],under:ReadonlyMap<Weekday,Weekday>){
  const today=localDate(planned.now,planned.timezone),then=withSchedule(planned,command);
  const special=(scheduleOf(planned,command)?.special??[]).map(item=>item.date).filter(date=>date>=today);
  const week=usualDays(then,[service]).filter(date=>!meant.includes(weekdayOf(date)));
  const was=fitting(planned,service),at=fitting(then,service),changed=[...week,...special].filter(date=>!meant.includes(date)&&!same(was(date),at(date))),[moved]=changed;
  if(!moved)return;
  const passed=changed.filter(date=>week.includes(date)&&under.has(weekdayOf(date))&&!at(date).length),[first]=passed;
  if(first)throw new CannotPropose('A trip of '+quoted(service.name)+' that leaves on '+dayName(under.get(weekdayOf(first))!)+' is still under way on '+joined(dayNames(passed.map(weekdayOf)))+
    ', so nothing could start there any more. Until now '+startText(was(first))+'. If the owner wants that, call this again with days '+
    JSON.stringify(Object.fromEntries(passed.map(date=>[weekdayOf(date),'closed'])))+' as well. Otherwise choose other days, or make a second service with the same unit.');
  throw new CannotPropose('All days of a service share its rules and one distance between start times. '+
    (special.includes(moved)?dateLabel(moved):dayName(weekdayOf(moved)))+' would then start at '+startText(at(moved))+' instead of '+
    startText(was(moved))+'. Close that day, give it departures as well, or make a second service.');
}
/** The command for one schedule, or null when nothing about it changes. Days, dates and rules that nobody named stay. */
function commandFor(planned:OwnerCalendar,{target,days={},dates={},rules={},departures}:Wish):ScheduleCommand|null{
  const service=serviceIn(planned,target),saved=scheduleOf(planned,target)?.policy;
  // A new tour that leaves on Saturdays only runs on Saturdays.
  const next=weekWith(planned,target,days,!saved&&!!departures?.on),policy=service&&{...startingRules(planned,service),...saved,...rules};
  const timed=policy&&departures?weekWithDepartures(planned,service!,next,days,policy,departures):null;
  const changed=[...new Set([...Object.keys(days) as Weekday[],...timed?.taken??[]])],week=weekChange(planned,target,next,changed,days,!!timed);
  // What left once a day has no distance between its starts that could be used for whole days.
  const once=saved?.slotIntervalMinutes===1440&&Object.values(days).some(text=>!isWord(text,'closed'));
  const special=datesFrom(planned,target,dates),given:Partial<Policy>=timed?{...rules,slotIntervalMinutes:timed.every}
    :once?{slotIntervalMinutes:startingRules(planned,service!).slotIntervalMinutes,...rules}:rules;
  // A new schedule needs every rule, and the owner sees all of them. A rental is limited by its units alone.
  const ruled:Partial<Policy>=!service?{}:saved?Object.fromEntries(Object.entries(given).filter(([key,value])=>saved[key as keyof Policy]!==value))
    :{...policy,...given};
  if(service?.rental)delete ruled.capacity;
  if(week===undefined&&![special,ruled].some(part=>Object.keys(part).length))return null;
  const command:ScheduleCommand={...target,...(week===undefined?{}:{week}),...(Object.keys(special).length?{special}:{}),
    ...(Object.keys(ruled).length?{rules:ruled}:{})};
  if(timed)refuseOtherStarts(planned,command,service!,timed.leaving,departures!.times);
  if(timed)refuseSideEffects(planned,command,service!,[...Object.keys(days),...Object.keys(dates),...timed.leaving],timed.under);
  return command;
}

/**
 * What a call that changes the `rules` of a service needs as well to keep every start time it has now: the same departures on every
 * day, or for each day the hours they need. Tried out, because the hours of the business can be too short. Null when nothing helps.
 */
function keepingAll(planned:OwnerCalendar,open:OwnerCalendar,service:InventoryService,rules:Partial<Policy>):string|null{
  const target=theService(service),was=fitting(planned,service),week=usualDays(planned,[service]).map(date=>({date,day:weekdayOf(date),times:was(date)})),leaving=week.filter(({times})=>times.length);
  const keeps=(wish:Omit<Wish,'target'>)=>possible(()=>{
    const command=commandFor(open,{target,rules,...wish}),at=fitting(command?withSchedule(open,command):open,service);
    return week.every(({date,times})=>same(at(date),times));
  });
  if(!leaving.length)return null;
  if(leaving.every(({times})=>same(times,leaving[0]!.times))){
    const times=leaving[0]!.times,said='departures '+JSON.stringify(times.map(fromMinute)),on=leaving.map(({day})=>day);
    if(keeps({departures:{times,on:null}}))return said;
    if(keeps({departures:{times,on}}))return said+' and departure_days '+JSON.stringify(DAYS.filter(day=>on.includes(day)));
  }
  const policy={...scheduleOf(planned,target)!.policy!,...rules},{before,after}=around(planned,service,null,policy);
  const days=possible(()=>Object.fromEntries(DAYS.flatMap(day=>leaving.filter(one=>one.day===day)).map(({day,times})=>[day,plain(timetable(times,{before,length:service.durationMinutes,after},policy.slotIntervalMinutes).hours)])));
  return days&&keeps({days})?'days '+JSON.stringify(days):null;
}

// ---- Hours and rules ---------------------------------------------------------

const HoursInput=z.strictObject({
  for:z.enum(['business','services','units']).describe('Whose opening hours days and special_dates change. When services only get booking rules, take business and leave out days.'),
  service_ids:z.array(z.string()).min(1).max(50).optional()
    .describe('Services from get_catalog, or ["all"] for every active one, also those that wait for approval. With for: business they get the booking rules and '+
      'departures and keep following the business hours.'),
  unit_ids:z.array(z.string()).min(1).max(20).optional().describe('The units (car, boat, crew, bay) that get their own hours, with for: units.'),
  days:z.partialRecord(z.enum(WEEKDAYS),z.string()).optional()
    .describe('Only the weekdays that change, e.g. {"saturday":"10:00-14:00","sunday":"closed"}. The others stay. For a service or unit also "business hours". '+
      'One window per day, ending at 24:00 at the latest. It counts from the approval on, never from a later date.'),
  special_dates:z.record(z.string(),z.string()).optional()
    .describe('Single dates on which it really opens at other times, e.g. {"2026-12-31":"09:00-13:00"}. "remove" takes one away.'),
  departures:z.array(z.string()).min(1).max(48).optional()
    .describe('For tours and other services with fixed start times: exactly these, evenly spaced, e.g. ["10:00","14:00"]. They become its own '+
      'hours on these days. If the owner names no opening hours, open the business from the first one to the last return. While a trip over several '+
      'days is under way the business has to be open day and night.'),
  departure_days:z.array(z.enum(WEEKDAYS)).min(1).max(7).optional()
    .describe('The weekdays on which it leaves, also for a trip over several days. Leave out for every day the service is open.'),
  notice:z.string().optional().describe('How long before the start a booking has to be made, e.g. "2 hours", "3 days" or "none".'),
  book_ahead_days:whole(1,365).optional().describe('How many days ahead customers can book.'),
  start_every_minutes:whole(5,1440).optional().describe('Minutes between start times, counted from opening. Not together with departures.'),
  at_the_same_time:whole(1,100000).optional()
    .describe('How many bookings of this service can run at once, or how many places a departure of a shared tour has. Left out for a new one: the '+
      'number that services with the same units share, or else what its units and guest limit allow. The smaller limit counts, so raise this when a '+
      'crew or bay is added. Not for rentals.'),
  prep_minutes:whole(0,10080).optional().describe('Minutes kept free before every booking, also before the first of the day.'),
  cleanup_minutes:whole(0,10080).optional().describe('Minutes kept free after every booking, also before closing. The drive to the next job belongs here, so the '+
    'first one can start at opening time. turnaround_minutes in the catalog adds to this.'),
  travel_minutes:whole(0,10080).optional().describe('Minutes kept free before and after every booking, so twice between two.'),
});
type HoursInput=z.output<typeof HoursInput>;
function rulesFrom(input:HoursInput):Partial<Policy>{
  const rules={leadTimeMinutes:input.notice===undefined?undefined:minutesFrom(input.notice),horizonDays:input.book_ahead_days,
    slotIntervalMinutes:input.start_every_minutes,capacity:input.at_the_same_time,
    prepMinutes:input.prep_minutes,cleanupMinutes:input.cleanup_minutes,travelMinutes:input.travel_minutes};
  return Object.fromEntries(Object.entries(rules).filter(([,value])=>value!==undefined));
}
/** Whether somebody goes to the customer for this. */
const isVisit=({inventory:{businessType:type}}:OwnerCalendar,{detailing}:InventoryService)=>
  type==='HOUSEKEEPING'||type==='JUNK_REMOVAL'||!!detailing&&detailing.serviceMode!=='Shop';
/** Which field is missing or does not go with the others, or null. */
function combination(input:HoursInput,ruled:boolean):string|null{
  const timed=[input.days,input.special_dates].some(given=>given&&Object.keys(given).length);
  if(input.departure_days&&!input.departures)return 'departure_days only goes with departures.';
  if(input.departures&&input.start_every_minutes)return 'The departures already set the distance between start times. Leave out start_every_minutes.';
  if(input.for==='units')return !input.unit_ids?'Say which units: give unit_ids.'
    :input.service_ids||ruled||input.departures?'Units only have hours. Booking rules and departures belong to services.'
    :timed?null:'Say what changes: days or special_dates.';
  if(input.unit_ids)return 'unit_ids only goes with for: units.';
  if(input.for==='services')return input.service_ids?null:'Say which services: give service_ids, or ["all"].';
  if((ruled||input.departures)&&!input.service_ids)return 'Booking rules and departures belong to services. Add service_ids, or ["all"].';
  return timed||input.service_ids?null:'Say what changes: days or special_dates.';
}
/** What does not go with this sort of service, or would do nothing. */
function misfit(calendar:OwnerCalendar,service:InventoryService,rules:Partial<Policy>,departures:boolean):string|null{
  const name=quoted(service.name),limit=unitLimit(calendar,service);
  if(service.rental&&rules.capacity)
    return name+' is a rental. How many can be out at once depends on its units, so leave out at_the_same_time for it.';
  if(service.rental&&departures)
    return name+' is a rental. Give the hours for pickup and return and start_every_minutes instead of departures.';
  return targetProblem(calendar,theService(service))??(limit&&(rules.capacity??0)>limit?name+' can take at most '+limit+' at the same time because of '+
    (service.mode==='SCHEDULED_CAPACITY'&&limit===service.capacity?'its guest limit, so more would do nothing. Raise that first with propose_service_changes.'
      :'the units it uses, so more would do nothing. '+(service.categoryId?'Add another one with propose_new_units'
        :'Raise the number of that unit with propose_unit_changes')+' first.'):null);
}
/** `Opening hours: Saturday 10:00 AM - 2:00 PM`, `Booking rules of "Deep clean"`. */
function titleFor(commands:readonly ScheduleCommand[],whom:string|null):string{
  const {week,special={}}=commands[0]!,dates=Object.keys(special).sort(),of=whom?' of '+whom:'';
  const alike=commands.every(command=>same([command.week,command.special],[week,commands[0]!.special]));
  if(week==='business hours'&&alike)return whom+(commands.length>1?' follow':' follows')+' the business hours again';
  if(week)return (whom?'Hours'+of:'Opening hours')+(alike&&week!=='business hours'?': '+weekText(week):'');
  return dates.length?(dates.some(date=>special[date])?'Special hours'+of+' on ':'Usual hours'+of+' again on ')+joined(dates.map(dateLabel))
    :'Booking rules'+of;
}
interface Offer {
  service:InventoryService;
  /** Why it cannot be booked at all, whatever the hours are. */
  never:string[];
  /** Why no start time fits into the hours. */
  none:string[];
  /** Start times on the first day that changes, if it has a step of its own. */
  was:readonly number[];at:readonly number[];
}
/**
 * The days on which the new hours add no start times for this service, only because it or its units keep hours of their
 * own, and which of them do.
 */
function heldUp(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,commands:readonly ScheduleCommand[]):{on:string[];who:Target[]}{
  const keeps=(target:Target)=>{
    const own=scheduleOf(after,target);
    return !!own&&own.windows.length+own.special.length>0&&!commands.some(({targetId,week,special})=>targetId===target.targetId&&(week||special));
  };
  const groups=[[theService(service)],usable(after,service).map(theUnit)].map(targets=>targets.filter(keeps)),all=groups.flat();
  if(!all.length)return {on:[],who:[]};
  // New rules can add some as well, so both sides have the same ones.
  const old={...before,schedules:before.schedules.map(item=>({...item,policy:scheduleOf(after,item)?.policy??item.policy}))};
  /** Whether the hours add start times on a day while only these keep their own. */
  const adds=(kept:readonly Target[])=>{
    const [was,at]=[old,after].map(calendar=>fitting(unbound(calendar,all.filter(target=>!kept.includes(target))),service));
    return (date:string)=>at!(date).some(minute=>!was!(date).includes(minute));
  };
  const free=adds([]),now=adds(all),vain=(date:string)=>free(date)&&!now(date);
  const usual=usualDays(after,[service]).filter(vain),single=commands.flatMap(({special={}})=>Object.keys(special)).sort().filter(vain);
  const alone=groups.filter(group=>{
    const adding=adds(group);
    return group.length&&[...usual,...single].some(date=>!adding(date));
  });
  return {on:[...dayNames(usual.map(weekdayOf)),...single.map(dateLabel)],who:(alone.length?alone:groups).flat()};
}
/**
 * What closed days mean for the shortest rental of something that is rented by the day: picked up on some weekdays, `on`, it
 * would have to come back on one of them, so there only a longer rental is possible, if any. Null when it makes no difference.
 */
function longerRentals(calendar:OwnerCalendar,service:InventoryService):{says:string;on:readonly Weekday[]}|null{
  const {rental}=service,closed:Weekday[]=[],least=new Map<string,Weekday[]>(),lengths:Fits[]=[];
  if(!rental||rental.periodMinutes%1440)return null;
  const weekly={...calendar,schedules:calendar.schedules.map(item=>({...item,special:[]}))},{minPeriods,maxPeriods,periodMinutes}=rental;
  for(const date of usualDays(weekly,[]).sort((a,b)=>DAYS.indexOf(weekdayOf(a))-DAYS.indexOf(weekdayOf(b)))){
    // Every week is the same, so after seven more periods nothing new can come.
    const more=gridOn(weekly,service,date).length?Array.from({length:8},(_,index)=>index)
      .find(index=>(lengths[index]??=fitting(weekly,service,minPeriods+index))(date).length):undefined;
    const back=Array.from({length:more??0},(_,index)=>addDays(date,(minPeriods+index)*periodMinutes/1440));
    // Without a closed day it is about the time of day, which the pickup times show.
    if(!back.length||back.some(day=>[BUSINESS,theService(service)].every(target=>hoursOn(scheduleOf(weekly,target),day)!==null)))continue;
    closed.push(...back.map(weekdayOf));
    const length=minPeriods+back.length,says=length>maxPeriods?'':' for less than '+durationLabel(length*periodMinutes);
    least.set(says,[...least.get(says)??[],weekdayOf(date)]);
  }
  return least.size?{on:[...least.values()].flat(),says:' cannot be picked up '+joined([...least].map(([says,on])=>'on '+joined(dayNames(on))+says))+
    ', because '+joined(dayNames(closed))+(dayNames(closed).length===1?' is':' are')+' closed.'}:null;
}
/**
 * The calendar of before in which only this day has its new hours. What the day then still does differently comes from the days
 * around it or from new rules, and its own hours on a card do not show that.
 */
function onlyThatDay(before:OwnerCalendar,after:OwnerCalendar,service:InventoryService,date:string,weekly:boolean):OwnerCalendar{
  const {rental}=service,lasts=(rental?rental.periodMinutes*rental.minPeriods:service.durationMinutes)+around(after,service,null).after,shop=scheduleOf(after,BUSINESS);
  // What takes longer than a week meets the same day again.
  const dates=Array.from({length:weekly?1+Math.floor(lasts/10080):1},(_,week)=>addDays(date,7*week));
  return [BUSINESS,theService(service),...usable(after,service).map(theUnit)].reduce((calendar,target)=>{
    const now=scheduleOf(after,target),own=hoursOn(now,date),hours=own===undefined?hoursOn(shop,date):own;
    if(!now&&!scheduleOf(before,target))return calendar;
    return withSchedule(calendar,{...target,...(hours?{special:Object.fromEntries(dates.map(day=>[day,hours]))}
      :{week:{...(ownWeek(before,target)??weekOf(scheduleOf(before,BUSINESS))),[weekdayOf(date)]:null}})});
  },before);
}
/**
 * What the rows of a card do not show about the start times of a service, for every day of the coming year. The hours on it say
 * what becomes of the days they are about, and the row "Start times" has one day. Everything else has to be said: a trip that is
 * still under way at the time that is closed now is lost on another day, one that is open and that nobody spoke about, and new
 * rules take times away on days that the row does not have. The title names departures and their days.
 */
function unshown(planned:OwnerCalendar,after:OwnerCalendar,service:InventoryService,commands:readonly ScheduleCommand[],row:Pick<Row,'starts'|'weekly'>|undefined,departures:Wish['departures']):{changes:Change[];
  /** Days of the card on which the service only does what their hours say. */
  evident:Shift[];
  /** Days that the card closes. */
  shut:Shift[]}{
  const about=commands.filter(command=>matters(after,command,theService(service))),longer=longerRentals(after,service)?.on??[],{shifts,uniform}=shiftsOf(planned,after,service,commands.flatMap(({special={}})=>Object.keys(special)));
  // The row only stands for its weekday when this service does the same on the other ones. A closure on that day can make a difference.
  const shown=row&&shifts.find(({date,weekly,was,at},_,all)=>row.starts.date===date||weekly&&row.weekly&&weekdayOf(row.starts.date)===weekdayOf(date)&&
    !all.some(other=>other.date===row.starts.date)&&same([was,at],[planned,after].map(calendar=>sold(calendar,service)(row.starts.date))));
  const leaves=commands.some(({targetId})=>targetId===service.id)?departures:undefined,changes:Change[]=[],shut:Shift[]=[],evident:Shift[]=[];
  for(const shift of shifts){
    if(shift===shown)continue;
    const {date,weekly,was,at}=shift,day=weekdayOf(date),named=leaves&&(!leaves.on||leaves.on.includes(day))?leaves.times:null;
    // Whether the card has the hours of this day. Special ones do not change with those of the week.
    const spoken=about.filter(command=>command.special?.[date]!==undefined||(command.week==='business hours'||command.week?.[day]!==undefined)&&!specialOn(scheduleOf(after,command),date));
    if(!at.length){
      // The card already says that this day is closed, and what closed days of the business mean for a rental by the day.
      if(spoken.some(command=>hoursOn(scheduleOf(after,command),date)===null))shut.push(shift);
      else if(!weekly||!longer.includes(day))changes.push({shift,lost:was,more:[]});
      continue;
    }
    // The row has one of the days that the card is about, and this one does the same. Or new rules do the same to every day.
    if(shown&&(spoken.length?same([was,at],[shown.was,shown.at]):weekly&&shown.weekly&&uniform))continue;
    const here=spoken.length?sold(onlyThatDay(planned,after,service,date,weekly),service)(date):was;
    const lost=was.filter(time=>here.includes(time)&&!at.includes(time)&&(!named||named.includes(time))),more=at.filter(time=>!here.includes(time)&&!was.includes(time)&&!named?.includes(time));
    if(lost.length||more.length||!named&&!same(here,at))changes.push({shift,lost,more});
    else if(spoken.length&&!named)evident.push(shift);
  }
  return {changes,evident,shut};
}
/** The sentences for that, about all of these services. Each command gets the services and dates that they are about. */
async function startNotes(planned:OwnerCalendar,after:OwnerCalendar,services:readonly InventoryService[],commands:readonly ScheduleCommand[],rows:readonly Row[],departures:Wish['departures']):Promise<{warnings:string[];consequences:string[]}>{
  const hours=commands.some(({week,special})=>week||special)?'these hours':null,told:[InventoryService,Note][]=[],about=new Map<string,InventoryService[]>();
  for(const service of services){
    await pause();
    const row=rows.find(({services})=>services.includes(service)),{changes,evident,shut}=unshown(planned,after,service,commands,row,departures);
    // Without a row nobody else says that this one changes at all, and the card of a unit does not show who needs it.
    const all=row?changes:[...changes,...evident.map((shift):Change=>({shift,lost:[],more:[]}))],every=scheduleOf(after,theService(service))?.policy?.slotIntervalMinutes;
    const notes=notesOn(service,all,{hours,every}),only=!row&&!all.length&&commands[0]!.scope==='resource'?shut:[];
    if(only.length)notes.push({lost:true,tell:who=>who+' can then no longer '+(service.rental?'be picked up':'start')+' on '+onDays(only)+'.'});
    told.push(...notes.map((note):[InventoryService,Note]=>[service,note]));
    const dates=[...all.map(({shift})=>shift),...only].map(({date})=>date).sort().slice(0,400).join();
    if(dates)about.set(dates,[...about.get(dates)??[],service]);
  }
  for(const command of commands){
    const mine=[...about].flatMap(([dates,services])=>{
      const names=services.filter(service=>matters(after,command,theService(service))).map(service=>nameOnCard(after.inventory,service));
      return names.length?[{names,dates:dates.split(',')}]:[];
    });
    if(mine.length)command.about=mine;
  }
  const {lost,more}=tellAll(told);
  return {warnings:lost,consequences:more};
}
/** What customers can book afterwards, for every service this touches or that was `asked` about. Puts the start times on the card. */
async function offersAfter(port:CalendarPort,planned:OwnerCalendar,after:OwnerCalendar,commands:readonly ScheduleCommand[],
  units:readonly InventoryResource[],asked:readonly InventoryService[]):Promise<{offers:Offer[];rows:Row[]}>{
  const mine=(service:InventoryService)=>commands.find(command=>command.targetId===service.id),shared=commands[0]!.scope==='business',offers:Offer[]=[],rows:Row[]=[];
  for(const service of after.inventory.services){
    const command=mine(service);
    if(!command&&!(service.active&&scheduleOf(after,theService(service))&&(shared||asked.some(({id})=>id===service.id)||units.some(unit=>serves(service,unit)))))continue;
    await pause();
    const never=unbookable(after,service),none=never.length?[]:await neverStarts(port,after,service);
    const row=command&&!never.length&&!none.length?await preview(port,planned,after,[service],command,!scheduleOf(planned,theService(service))):null;
    if(row){command!.starts={...row.starts,of:row.starts.of.map(item=>({...item,name:null}))};rows.push(row);}
    offers.push({service,never,none,was:row?.starts.of[0]!.was??[],at:row?.starts.of[0]!.at??[]});
  }
  // The first step shows what the new hours of the business or the units do to every service without a step of its own.
  const open=offers.filter(({service,never,none})=>!mine(service)&&!never.length&&!none.length).map(({service})=>service);
  const row=commands[0]!.scope==='service'?null:await preview(port,planned,after,open,commands[0]!);
  if(row){commands[0]!.starts=row.starts;rows.push(row);}
  await pause();
  return {offers,rows};
}

const rivalry=(tours:readonly InventoryService[])=>named(tours)+' use the same boat or guide, and some of their trips overlap. While seats are free, guests can still book them. '+
  'Set departures that never overlap.';

const proposeHours=defineTool({
  name:'propose_hours',area:'schedule',access:'propose',available:port=>!!port.calendar&&!!port.settings,
  description:'Proposes weekly opening hours, special hours on single dates, and the booking rules of services: notice, how far ahead, start times, '+
    'how many at once, time before and after. A service can only be booked once it has booking rules, and for a new business one call does it all: '+
    'for "business" with days, service_ids ["all"], and departures if there are any. To change only the opening hours, give days alone. '+
    'Leave out rules the owner did not mention: a new service takes those that all others share, and the first one usually gets 2 hours notice, '+
    '60 days ahead, a start every 30 minutes (rentals and tours every hour) and no time around it. '+
    'Only for jobs at the customer give cleanup_minutes at once: 30 for the drive to the next one, and ask in the same message whether that fits. '+
    'A service follows the business hours unless it gets its own, and only the time in which business, service and unit are all open counts. '+
    'Days off, holidays and maintenance belong in propose_closure, because after a change of hours a form on a website does not load until the owner '+
    'has replaced its code. '+
    'For rentals these are the hours for pickup and return, so a rental can run over a closed day.',
  input:HoursInput,
  label:()=>'Drafting opening hours',
  async run(input,context){
    const planned=apart(await context.planned.calendar()),rules=rulesFrom(input),wrong=combination(input,Object.keys(rules).length>0);
    if(wrong)throw new CannotPropose(wrong);
    const services=input.service_ids?servicesFrom(planned,input.service_ids):[];
    const units=input.unit_ids?chosen(planned.inventory.resources,input.unit_ids,'unit').map(unit=>told(planned,unit)):[];
    const problem=services.map(service=>misfit(planned,service,rules,!!input.departures)).find(Boolean);
    if(problem)throw new CannotPropose(problem);
    const strange=input.departures?.find(time=>!LOCAL_TIME.test(time));
    if(strange)throw new CannotPropose('Write departures like 09:30, not "'+strange+'".');
    const times=[...new Set((input.departures??[]).map(toMinute))].sort((a,b)=>a-b),departures=times.length?{times,on:input.departure_days??null}:undefined;
    const hours={days:input.days??{},dates:input.special_dates??{}},shop=input.for==='business',first=shop?commandFor(planned,{target:BUSINESS,...hours}):null;
    // The services of the same call already follow the new hours.
    const open=first?withSchedule(planned,first):planned;
    if(!scheduleOf(open,BUSINESS)&&(departures||!shop&&Object.keys({...hours.days,...hours.dates}).length))
      throw new CannotPropose('The business has no opening hours yet. Give them in days with for: business. '+
        'Services and units follow them, and only need their own hours where they differ.');

    // A published form goes back online in the same proposal, which takes up to two more steps.
    const online=async(service:InventoryService)=>{
      const form=context.port.journey&&context.port.snapshot?await context.planned.form(service.id):null;
      return form?.versionId?form.site?2:1:0;
    };
    const commands:ScheduleCommand[]=[],left:InventoryService[]=[];
    let used=0;
    if(first){
      commands.push(first);
      used=1;
      for(const service of planned.inventory.services)used+=await online(service);
    }
    for(const service of services){
      const command=commandFor(open,{target:theService(service),rules,...(shop?{}:hours),...(departures?{departures}:{})});
      if(!command)continue;
      used+=1+(first?0:await online(service));
      if(commands.length&&used>20)left.push(service);else commands.push(command);
    }
    commands.push(...units.flatMap(unit=>commandFor(planned,{target:theUnit(unit),...hours})??[]));
    const others=(calendar:OwnerCalendar)=>departures?services.flatMap(service=>alsoOn(calendar,service,departures)??[]).slice(0,5):[];
    if(!commands.length)throw new CannotPropose(['Nothing would change. It already is like this, or a proposal that waits makes it so.',
      ...others(open),'If something still cannot be booked then, look for hours of its units in get_schedule.'].join(' '));
    Object.assign(commands[0]!,await firstEntry(context));
    for(const command of commands){
      await pause();
      await refuseClash(context,await hoursClash(context.planned,planned,command));
    }

    const draft=():StepDraft[]=>commands.map(command=>({kind:'calendar.schedule',command:command as unknown as Json}));
    const after=apart(await context.after(draft()).calendar()),{offers,rows}=await offersAfter(context.port.calendar!,planned,after,commands,units,services),notes=await startNotes(planned,after,offers.flatMap(({service,never,none})=>never.length||none.length||!scheduleOf(planned,theService(service))?[]:service),commands,rows,departures);
    const steps=draft(),back=await backOnline(context,steps);
    const active=after.inventory.services.filter(service=>service.active&&service.mode!=='RESERVATION_GROUP');
    const timed=commands.some(command=>command.week||command.special);
    const mine=(item:{id:string})=>commands.find(command=>command.targetId===item.id);
    const fresh=services.filter(service=>service.active&&mine(service)&&!scheduleOf(planned,theService(service)));
    const bare=first||fresh.length?active.filter(service=>!scheduleOf(after,theService(service))&&!left.includes(service)):[];
    const separate=[...services,...units].filter(item=>typeof mine(item)?.week==='object'&&!ownWeek(planned,mine(item)!));
    // Forms that wait to be published, also those that were written on top of the card this one corrects.
    const made=createdObjects(context.proposals),forms=context.proposals.flatMap(proposal=>proposal.status==='waiting'?proposal.steps:[])
      .filter(({kind})=>kind==='journey.publish').map(({command})=>(command as {serviceId:string}).serviceId).map(form=>made.get(form)??form);
    const barred=await neverOnWebsite(context.planned);
    // What holds for several services is said once, with all of their names.
    const held=new Map<string,ReturnType<typeof heldUp>&{services:InventoryService[]}>(),longer=new Map<string,InventoryService[]>();
    const group=<T>(map:Map<string,T>,key:string,made:()=>T)=>map.get(key)??map.set(key,made()).get(key)!;
    for(const {service,never,none} of offers)if(!never.length&&!none.length){
      await pause();
      const {on,who}=timed?heldUp(planned,after,service,commands):{on:[],who:[]},rent=longerRentals(after,service)?.says;
      const alike=JSON.stringify([!service.rental,on,who.map(({scope,targetId})=>scope==='service'||targetId)]);
      if(on.length)group(held,alike,()=>({on,who,services:[]})).services.push(service);
      if(rent&&(fresh.includes(service)||rent!==longerRentals(planned,service)?.says))group(longer,rent,()=>[]).push(service);
    }
    // The very first rules have no time around a job. Later services take over what the others have.
    const rushed=planned.schedules.some(({scope})=>scope==='service')||[rules.prepMinutes,rules.cleanupMinutes,rules.travelMinutes].some(given=>given!==undefined)?[]
      :fresh.filter(service=>isVisit(after,service)&&Object.values(around(after,service,null)).every(minutes=>!minutes));
    // The hours of a tour are often cut to exactly its departures, so more time around them can push one out. Another distance between them is what the owner wants.
    const lost=departures||rules.slotIntervalMinutes?[]:offers.filter(({service,never})=>!never.length&&mine(service)?.rules&&ownWeek(after,theService(service))&&
      shiftsOf(planned,after,service).shifts.some(({was,at})=>was.some(time=>!at.includes(time))));
    // Guests who share a boat are only counted, so the server sells free seats while the boat is still out, for the same tour or another one.
    const tours=active.filter(service=>service.mode==='SCHEDULED_CAPACITY'&&!unbookable(after,service).length);
    const then=await overlapping(after,tours),before=await overlapping(planned,tours),crossing:InventoryService[]=[],rivals:InventoryService[][]=[];
    for(const {service,at} of offers)if(tours.includes(service)){
      // When its own start times stay the same, only what is new is worth a warning.
      const meets=(other:InventoryService)=>then(service,other)&&(at.length>0||!before(service,other));
      const list=[service,...tours.filter(other=>other!==service&&meets(other))];
      if(meets(service))crossing.push(service);
      if(list.length>1&&!rivals.some(known=>list.every(item=>known.includes(item))))rivals.push(list);
    }
    const count=services.filter(mine);
    const whom=count.length>3?count.length+' services':named(count.length?count:units);
    const trips=whom+(departures?.on?' on '+joined(DAYS.filter(day=>departures.on!.includes(day)).map(dayName)):'')+': '+clocks(times);
    const nights=new Map<string,{services:InventoryService[];tell:(who:string,one:boolean)=>string}>(),right=new Map<string,InventoryService[]>();
    for(const service of departures?services.filter(service=>mine(service)&&!unbookable(after,service).length):[]){
      await pause();
      const turns=clockNights(after,service),dates=Object.fromEntries(turns.flatMap(({right})=>Object.entries(right).map(([day,hours])=>[day,plain(hours)])));
      for(const tell of [...specialWords(planned,after,service,departures!.on),...turns.flatMap(({nights})=>nights).flatMap(night=>nightWords(context.port.calendar!,after,service,night))])
        group(nights,tell('',true),()=>({services:[],tell})).services.push(service);
      if(Object.keys(dates).length)group(right,JSON.stringify(dates),()=>[]).push(service);
    }
    // A business that opens for a trip opens for whatever follows it as well.
    const along=!first?.week||!departures||!scheduleOf(planned,BUSINESS)?[]:followers(after,commands.map(({targetId})=>targetId)).filter(service=>{
      const was=fitting(planned,service),at=fitting(after,service);
      return usualDays(after,[service]).some(date=>at(date).some(minute=>!was(date).includes(minute)));
    });
    const next=[
      ...others(after),
      ...[alongWith(planned,along,after,Object.keys(first?.special??{})).trim()].filter(Boolean),
      ...[...right].flatMap(([dates,list])=>Array.from({length:Math.ceil(list.length/20)},(_,index)=>list.slice(index*20,index*20+20)).map(part=>'To put that right, propose special_dates '+dates+
        ' for '+(list.length===1?quoted(list[0]!.name):JSON.stringify(part.map(service=>service.id)))+' with for: services.')),
      ...lost.map(({service})=>{
        const keep=keepingAll(planned,open,service,rules);
        return quoted(service.name)+' loses start times with this. '+(keep?'To keep them all, replace this proposal by one that also has '+keep+'.':'Ask the owner whether that is fine.');
      }),
      ...(crossing.length&&!departures?['Ask the owner when '+named(crossing)+(crossing.length===1?' leaves':' leave')+', and set those times with departures.']:[]),
      ...(rushed.length?['Ask the owner how long the drive between two customers takes. It belongs in cleanup_minutes.']:[]),
      ...(left.length?['There was no room for '+left.length+' more services. Call this again for them: '+JSON.stringify(left.map(service=>service.id))+'.']:[]),
      ...(bare.length?['These services have no booking rules yet: '+JSON.stringify(bare.slice(0,20).map(service=>service.id))+
        '. Call this with for: services to make them bookable.']:[]),
      ...(fresh.some(service=>!barred(service)&&!forms.includes(service.id))?['The booking form comes next: propose_booking_form.']:[]),
    ];
    return {kind:'proposal',draft:{
      area:'schedule',risk:'medium',steps:[...steps,...back.steps],
      title:first?titleFor([first],null)+(!count.length?'':departures?', and departures of '+trips:', and booking rules of '+whom)
        :departures?'Departures of '+trips:titleFor(commands,whom),
      consequences:[
        (timed?'New bookings then have to fit into these hours.':'This counts for new bookings.')+' Bookings you already have stay as they are.',
        ...(timed&&offers.some(({service})=>service.rental)?['For rentals of any length these are the hours for pickup and return, so each has to be back by closing time. '+
          'On a closed day nothing is picked up or returned, but a rental can run over it.']:[]),
        ...[...longer].map(([says,list])=>allNamed(list)+says),
        ...[...held.values()].map(({services:list,on,who})=>{
          const units=who.flatMap(target=>unitIn(after,target)??[]),itself=who.length-units.length;
          return 'The new hours add no '+(list[0]!.rental?'pickup':'start')+' times for '+allNamed(list)+' on '+joined(on)+', because '+
            keepHours(joined([...(itself?[list.length===1?'it':'they']:[]),...(units.length?[unitsNamed(after,units)]:[])]),units.length+itself*list.length)+'.';
        }),
        ...(rushed.length?['No time is kept free between two jobs, for example for the drive from one customer to the next.']:[]),
        ...notes.consequences,
        ...[...nights.values()].map(({services:list,tell})=>tell(allNamed(list),list.length===1)),
        ...(separate.length?[named(separate)+(separate.length===1?' then has its':' then have their')+
          ' own hours, which no longer change with those of the business.']:[]),
        ...new Set(fresh.map(service=>barred(service)??'Customers cannot book a service before its booking form is published.')),
        ...offers.filter(({service,never})=>mine(service)&&never.length)
          .map(({service,never})=>quoted(service.name)+' still cannot be booked. '+never.join(' ')),
        ...(first&&bare.length?[named(bare)+(bare.length===1?' has':' have')+' no booking rules yet, so nobody can book '+
          (bare.length===1?'it.':'them.')]:[]),
        ...back.consequences,
      ],
      warnings:[
        ...offers.filter(({none})=>none.length).map(({service,none})=>'With these hours '+quoted(service.name)+' cannot be booked at all. '+none.join(' ')),
        ...notes.warnings,
        ...(crossing.length?[crossing.map(service=>{
          const [from,to]=trip(after,service);
          return quoted(service.name)+' can start '+everyText(scheduleOf(after,theService(service))!.policy!.slotIntervalMinutes)+', but takes '+
            durationLabel(to-from)+(to-from>service.durationMinutes?' with the time around it. ':'. ');
        }).join('')+'While seats are free, guests can book start times that overlap, for the same boat or guide.'+
          (departures?'':' If '+(crossing.length===1?'it leaves':'they leave')+' at fixed times, those have to be set as departures.')]:[]),
        ...rivals.map(rivalry),
        ...back.warnings,
      ],
    },...(next.length?{next:next.join(' ')}:{})};
  },
});

// ---- Closures ----------------------------------------------------------------

const when=z.string().describe('A date like 2026-12-24 for whole days, or a moment like 2026-12-24T14:00.');
const ClosureInput=z.strictObject({
  what:z.enum(['business','services','units']).describe('The whole business, some services, or single units such as a car, boat, crew or bay.'),
  service_ids:z.array(z.string()).min(1).max(20).optional().describe('The services to close, from get_catalog. With what: services.'),
  unit_ids:z.array(z.string()).min(1).max(20).optional().describe('The units to take out, from get_catalog. With what: units.'),
  from:when.describe('The first day, e.g. 2026-12-24, or the exact start, e.g. 2026-12-24T14:00.'),
  to:when.optional().describe('The last day that is still closed, or the exact moment it opens again. Leave out for a single day.'),
  more_periods:z.array(z.strictObject({from:when,to:when.optional()})).max(19).optional()
    .describe('Further closures of the same kind in one proposal, e.g. New Year after Christmas.'),
  kind:z.enum(['closure','maintenance','unavailable']).optional()
    .describe('For units: maintenance for repairs, unavailable for any other reason. The business and services always have a closure.'),
  label:z.string().max(140).optional().describe('A short reason the owner sees in the calendar, e.g. Christmas. Customers do not see it.'),
  vehicles_may_stay_out:z.boolean().optional()
    .describe('Only for closing a business with rentals or a rental service: whether what is rented may stay out on these days. Ask the owner.'),
});
const proposeClosure=defineTool({
  name:'propose_closure',area:'schedule',access:'propose',available:port=>!!port.calendar&&!!port.settings,
  description:'Proposes to close the business or services for certain dates or hours, or to take units out for maintenance. '+
    'Use it for holidays, days off, private events and repairs, never propose_hours, because a closure leaves the booking forms online. '+
    'It cannot repeat: a day that is closed every week belongs in propose_hours, and every other date is named here. '+
    'It is refused while there are bookings in that time, which have to be moved or cancelled first. Doing so in a proposal that waits is enough. '+
    'It blocks every rental that includes one of these days, even one that only passes through them. When you close the business or a rental '+
    'service, ask the owner first whether what is rented may stay out.',
  input:ClosureInput,
  label:()=>'Drafting a closure',
  async run(input,context){
    const {what}=input,calendar=apart(await context.planned.calendar()),zone=calendar.timezone,{services,resources}=calendar.inventory;
    if(what==='services'&&!input.service_ids)throw new CannotPropose('Say which services: give service_ids.');
    if(what==='units'&&!input.unit_ids)throw new CannotPropose('Say which units: give unit_ids.');
    if(what!=='services'&&input.service_ids||what!=='units'&&input.unit_ids)
      throw new CannotPropose('Give service_ids only with what: services, and unit_ids only with what: units.');
    const kind=input.kind??(what==='units'?'unavailable':'closure');
    if((what==='units')===(kind==='closure'))throw new CannotPropose(what==='units'?'For units choose maintenance or unavailable.'
      :'The business and its services can only be closed. For a repair name the unit with what: units.');
    const closed=what==='services'?chosen(services,input.service_ids!,'service'):[];
    const units=what==='units'?chosen(resources,input.unit_ids!,'unit').map(unit=>told(calendar,unit)):[];
    const rentals=(what==='business'?services.filter(service=>service.active):closed).filter(service=>service.rental);
    if(rentals.length&&input.vehicles_may_stay_out===undefined)
      throw new CannotPropose('Ask the owner first: may vehicles or items that are rented stay out on these days? A closure blocks every rental that '+
        'includes one of them, also one that only passes through. Then call this again with vehicles_may_stay_out.');
    if(rentals.length&&input.vehicles_may_stay_out)
      throw new CannotPropose('This is not possible. Booking Lumin cannot close only the counter for a date: a closure always blocks whole rentals, '+
        'and special hours cannot close a day. Tell the owner so, and propose nothing. A day without pickup and return is only possible for every week, '+
        'with propose_hours. Never suggest cancelling rentals for this.');

    const moment=(text:string,end:boolean)=>{
      const date=text.slice(0,10);
      if(text!==date&&!LOCAL_DATE_TIME.test(text)||!CalendarDate.safeParse(date).success)
        throw new CannotPropose('"'+text+'" is not a date. Write 2026-12-24, or 2026-12-24T14:00 with a time.');
      return text===date?dayStart(end?addDays(date,1):date,zone):text;
    };
    const periods=[{from:input.from,to:input.to},...input.more_periods??[]].map(({from,to})=>{
      const start=moment(from,false);
      if(!to&&from.length>10)throw new CannotPropose('Say until when it is closed: give to.');
      return {from:start,to:moment(to??from,true)};
    });
    const targets=what==='business'?[BUSINESS]:[...closed.map(theService),...units.map(theUnit)],count=targets.length*periods.length;
    if(count>20)throw new CannotPropose('One proposal can hold 20 closures, and this would be '+count+'. Split it.');
    const label=input.label?.trim()||BLOCKED[kind],commands:BlockCommand[]=targets.flatMap(target=>periods.map(period=>({...target,kind,...period,label})));
    Object.assign(commands[0]!,await firstEntry(context));
    const longer=new Set<CalendarBlock>();
    for(const command of commands){
      await pause();
      await refuseClash(context,await closureClash(context.planned,calendar,command));
      const {start,end}=toBlock(command,zone)??{start:'',end:''};
      for(const item of calendar.blocks)if(item.start<=start&&item.end>=end&&(item.scope==='business'||item.scope===command.scope&&
        item.targetId===command.targetId))longer.add(item);
    }

    const texts=periods.map(({from,to})=>periodText(from,to,zone)),starts=periods.map(({from})=>from.slice(0,10)).sort(),items=[...closed,...units];
    const whom=what==='business'?'the business':items.length>3?items.length+' '+what:named(items);
    const steps=commands.map((command):StepDraft=>({kind:'calendar.block',command:command as unknown as Json})),stuck:InventoryService[]=[],fewer:[InventoryService,Note][]=[];
    const then=units.length?await context.after(steps).calendar():calendar;
    for(const service of services.filter(service=>service.active&&units.some(unit=>serves(service,unit)))){
      await pause();
      const lead=scheduleOf(calendar,theService(service))?.policy?.leadTimeMinutes??0,gap=gapOf(calendar,then,service,units,periods,toLocal(Date.parse(calendar.now)+lead*MINUTE,zone));
      // Rentals that only pass through are on the card already.
      if(gap&&!gap.others.length&&(gap.whole||service.rental))stuck.push(service);
      else if(gap)fewer.push(...gapNotes(calendar,service,gap).map((note):[InventoryService,Note]=>[service,note]));
    }
    // The capacity of a boat is its seats. That of a crew or bay says how many jobs it does.
    const several=units.filter(unit=>unit.capacity>1&&services.some(service=>service.mode!=='SCHEDULED_CAPACITY'&&serves(service,unit)));
    const rented=units.some(unit=>services.some(service=>service.active&&service.rental&&serves(service,unit)));
    const firstEnd=periods.flatMap(({to})=>toInstant(to,zone)??[]).sort()[0];
    return {kind:'proposal',draft:{
      area:'schedule',risk:what==='units'?'low':'medium',steps,
      title:(kind==='closure'?'Close '+whom:kind==='maintenance'?'Maintenance for '+whom:'Block '+whom)+': '+
        (texts.length>2?(input.label?.trim()?quoted(label)+', ':'')+texts.length+' periods from '+dateLabel(starts[0]!)+' to '+dateLabel(starts.at(-1)!):texts.join('; ')),
      consequences:[
        rentals.length?'No rental that includes any of these days can be booked, not even one that only passes through them.'
          :what==='units'?'Nothing new is booked on '+whom+' in this time'+(rented?', not even a rental that only passes through it':'')+'.'
          :'Nobody can book anything that falls into this time, not even partly.',
        ...(longer.size?['This time is closed already because of '+entries(calendar,[...longer])+'. With this it stays closed when that is removed.']:[]),
        ...(several.length?[named(several)+' can do several jobs at the same time. This blocks all of that work, not only one job.']:[]),
        ...(stuck.length?[allNamed(stuck)+' cannot be booked then, because '+(stuck.length===1?'it has':'they have')+' no other unit.']:[]),
        ...tellAll(fewer).lost,
        'It takes no booking form offline, and bookings outside this time stay as they are.',
      ],
      ...(firstEnd?{expiresAt:firstEnd}:{}),
    }};
  },
});

const proposeReopening=defineTool({
  name:'propose_reopening',area:'schedule',access:'propose',available:port=>!!port.calendar,
  description:'Proposes to remove a closure or maintenance, so that the time can be booked again. It takes the ids from get_schedule and always removes '+
    'the whole entry. To open only some of its days, first propose a closure for the days that stay closed, then remove this one. '+
    'A weekly closed day is changed with propose_hours.',
  input:z.strictObject({closure_ids:z.array(id).min(1).max(20).describe('Ids of closures or maintenance from get_schedule.')}),
  label:()=>'Drafting a reopening',
  async run(input,context){
    const real=await context.business.calendar(),planned=await context.planned.calendar(),ids=[...new Set(input.closure_ids)];
    const blocks=ids.map(wanted=>[...real.blocks,...planned.blocks].find(block=>block.id===wanted)??(()=>{
      throw new CannotPropose('There is no closure or maintenance with the id '+wanted+'. Look it up with get_schedule.');
    })());
    if(blocks.some(isTourDateClosure))throw new CannotPropose(packageDatesHelp);
    const others=alsoClosed(planned,blocks).filter(other=>!ids.includes(other.id));
    return {kind:'proposal',draft:{
      area:'schedule',risk:'medium',steps:ids.map(blockId=>({kind:'calendar.unblock',command:{blockId}})),
      title:'Open again: '+(blocks.length>2?blocks.length+' closures':blocks.map(block=>quoted(block.label)+', '+blockText(block,real.timezone)).join('; ')),
      consequences:['This time can be booked again, inside the opening hours'+
        (others.length?', except for what stays closed because of '+entries(planned,others):'')+'.'],
    }};
  },
});

const proposePackageDates=defineTool({
  name:'propose_package_dates',area:'schedule',access:'propose',available:port=>!!port.calendar&&!!port.settings,
  description:'Proposes the only dates for which a shared or private tour can be booked, such as a summer package from June to August, or takes that limit away. '+
    'The whole trip has to fit between them. The price stays the same: for another price in these dates use seasonal_price of propose_booking_form, or a second tour. '+
    'For single days off use propose_closure.',
  input:z.strictObject({
    service_id:id.describe('The tour.'),
    dates:z.strictObject({first_day:CalendarDate.describe('The first day it can start.'),last_day:CalendarDate.describe('The last day it can end.')}).nullable()
      .describe('null: every date can be booked again.'),
  }),
  label:()=>'Drafting package dates',
  async run({service_id,dates},context){
    const calendar=await context.planned.calendar(),service=chosen(calendar.inventory.services,[service_id],'service')[0]!,name=nameOf(calendar,theService(service));
    const command:DatesCommand={serviceId:service.id,dates:dates&&{first:dates.first_day,last:dates.last_day}},now=datesOf(calendar,service.id),policy=scheduleOf(calendar,theService(service))?.policy;
    if(isTour(service)&&!policy)throw new CannotPropose(name+' has no hours and booking rules yet. Propose them with propose_hours first, then the dates.');
    if(same(now,command.dates))throw new CannotPropose(name+' can already be booked for '+(command.dates?datesText(command.dates)+' only.':'every date.'));
    await refuseClash(context,await datesClash(context.planned,calendar,command));
    const today=localDate(calendar.now,calendar.timezone),first=command.dates?.first,opens=first&&policy?addDays(first,-policy.horizonDays):today;
    const {before,after}=around(calendar,service,null),spare=before+after,room=command.dates?daysIn(command.dates)*1440:Infinity;
    if(service.durationMinutes<=room&&service.durationMinutes+spare>room)
      throw new CannotPropose(name+' takes '+durationLabel(service.durationMinutes)+', and '+durationLabel(spare)+' before and after it have to stay free. Together that is longer than these dates.');
    const steps:StepDraft[]=[{kind:'calendar.dates',command:command as unknown as Json}],then=await context.after(steps).calendar();
    // Outside its dates it was in nobody's way, and now it can be.
    const tours=calendar.inventory.services.filter(item=>item.active&&item.mode==='SCHEDULED_CAPACITY'&&!unbookable(calendar,item).length),shared=tours.includes(service);
    const [met,meets]=shared?[await overlapping(calendar,tours),await overlapping(then,tours)]:[],rivals=tours.filter(other=>other!==service&&meets?.(service,other)&&!met!(service,other));
    return {kind:'proposal',draft:{
      area:'schedule',risk:'medium',steps,
      title:command.dates?'Sell '+name+' only for '+datesText(command.dates):'Sell '+name+' on every date again',
      consequences:[
        command.dates?'Outside these dates nobody can book it, and the whole trip'+(spare?', with the time that is kept free around it,':'')+' has to fit between them.'
          :'It can be booked on every date again, inside its opening hours.',
        ...(opens>today?['With its present rules it can be booked '+policy!.horizonDays+' days ahead, so nobody can book the first day before '+dateLabel(opens)+'.']:[]),
        'Its price and its booking form stay as they are.',
      ],
      warnings:[
        ...(command.dates&&command.dates.first<=command.dates.last&&!fitsBetween(calendar,service,command.dates)?['With its opening hours as they are, no trip fits between these dates, so nobody could book it.']:[]),
        ...(rivals.length?[rivalry([service,...rivals])]:[]),
      ],
    }};
  },
});

// ---- Looking things up --------------------------------------------------------

const EVENTS:Partial<Record<CalendarEvent['kind'],string>>={confirmed:'booked',completed:'done',pending:'waiting for payment',
  held:'checkout in progress',assignment:'reserved',job:'crew reserved'};
/** Whether the hours or a closure of one thing matter for a service or unit. A service cannot do without its units. */
const matters=(calendar:OwnerCalendar,one:Target,target:Target|null)=>!target||one.scope==='business'||one.targetId===target.targetId||
  one.scope==='resource'&&target.scope==='service'&&serves(serviceIn(calendar,target)!,unitIn(calendar,one)!);
/** What happens on these days. A booking with a unit is two events, so they are put together. Without the names of customers. */
function agenda(calendar:OwnerCalendar,target:Target|null):object[]{
  const {timezone,inventory,date,days}=calendar,midnight=(day:string)=>toInstant(dayStart(day,timezone),timezone)!;
  const together=new Map<string,CalendarEvent[]>();
  for(const event of calendar.events)if(EVENTS[event.kind]){
    const key=event.bookingId??event.id;
    together.set(key,[...together.get(key)??[],event]);
  }
  const jobs=[...together.values()].flatMap(events=>{
    const booked=events.find(event=>event.kind!=='assignment'),main=booked??events[0]!,unitId=events.find(event=>event.resourceId)?.resourceId??null;
    if(target&&(target.scope==='service'?main.serviceId!==target.targetId:unitId!==target.targetId))return [];
    const service=inventory.services.find(item=>item.id===main.serviceId),unit=inventory.resources.find(item=>item.id===unitId);
    const late=events.find(event=>event.id.startsWith('overdue:'));
    // Nobody knows when it comes back. What the server adds begins when the unit would have been ready again, and ends with the days that were asked for.
    const due=late&&(booked?Date.parse(booked.end):Date.parse(late.start)-(service?around(calendar,service,unitId).after:0)*MINUTE);
    return [{start:main.start,row:{...(due?{due_back:toLocal(due,timezone),what:'return is overdue'}
      :{from:toLocal(main.start,timezone),to:toLocal(main.end,timezone),what:EVENTS[main.kind]}),
      ...(service?{service:service.name}:{}),...(unit?{unit:told(calendar,unit).name}:{}),...(main.quantity>1?{guests:main.quantity}:{}),
      // A checkout is no booking yet, so get_booking does not know it.
      ...(main.bookingId&&!['held','pending'].includes(main.kind)?{booking_id:main.bookingId}:{})}}];
  });
  const closed=calendar.blocks.filter(block=>block.start<midnight(addDays(date,days))&&block.end>midnight(date)&&matters(calendar,block,target))
    .map(block=>({start:block.start,row:closureRow(calendar,block)}));
  return [...jobs,...closed].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)).map(({row})=>row);
}
function closureRow(calendar:OwnerCalendar,block:CalendarBlock){
  if(isTourDateClosure(block))return {what:'package date limit',for:serviceIn(calendar,block)?.name??'service',
    package_dates:packageDates(calendar,block.targetId!)};
  const unit=unitIn(calendar,block);
  return {id:block.id,what:block.kind,for:unit?told(calendar,unit).name:serviceIn(calendar,block)?.name??'whole business',
    from:toLocal(block.start,calendar.timezone),to:toLocal(block.end,calendar.timezone),label:block.label};
}
const hoursRow=(calendar:OwnerCalendar,target:Target)=>{
  const own=ownWeek(calendar,target),today=localDate(calendar.now,calendar.timezone);
  const special=(scheduleOf(calendar,target)?.special??[]).filter(item=>item.date>=today);
  return {hours:own?Object.fromEntries(DAYS.map(day=>[day,plain(own[day])])):'business hours',
    ...(special.length?{special_dates:Object.fromEntries(special.map(item=>[item.date,plain(item)]))}:{})};
};
/** In the words `propose_hours` takes. */
const rulesRow=(service:InventoryService,policy:Policy)=>({notice:durationLabel(policy.leadTimeMinutes),book_ahead_days:policy.horizonDays,
  start_every_minutes:policy.slotIntervalMinutes,...(service.rental?{}:{at_the_same_time:policy.capacity}),
  prep_minutes:policy.prepMinutes,cleanup_minutes:policy.cleanupMinutes,travel_minutes:policy.travelMinutes});

const getSchedule=defineTool({
  name:'get_schedule',area:'schedule',access:'read',available:port=>!!port.calendar,
  description:'Returns opening hours, the own hours and booking rules of services and units, special dates, and upcoming closures and maintenance with '+
    'their ids. With a date it returns what is on the calendar on that day or week instead: bookings, checkouts in progress and closures, '+
    'without the names of customers, which list_bookings has. Only the time in which business, service and unit are all open can be booked. '+
    'For free times use check_availability.',
  input:z.strictObject({
    service_id:z.string().optional().describe('Only this service. Leave out for everything.'),
    unit_id:z.string().optional().describe('Only this unit. Leave out for everything.'),
    date:z.string().optional().describe('YYYY-MM-DD: show the calendar from this day on instead of the hours.'),
    days:z.literal([1,7]).optional().describe('With date: one day (the default) or seven.'),
    cursor:CURSOR,
  }),
  label:input=>input.date?'Looking at the calendar':'Looking at the opening hours',
  async run(input,context){
    if(input.service_id&&input.unit_id)throw new CannotPropose('Ask for a service or a unit, not both.');
    if(input.days&&!input.date)throw new CannotPropose('days only goes with date.');
    if(input.date&&!CalendarDate.safeParse(input.date).success)throw new CannotPropose('"'+input.date+'" is not a date. Write it as YYYY-MM-DD.');
    const calendar=await context.business.calendar(input.date??null,input.days??1),{services,resources}=calendar.inventory;
    const service=input.service_id?chosen(services,[input.service_id],'service')[0]!:null;
    const unit=input.unit_id?chosen(resources,[input.unit_id],'unit')[0]!:null,target=service?theService(service):unit?theUnit(unit):null;
    if(input.date){
      const {rows,...page}=pageOf(agenda(calendar,target),{cursor:input.cursor,size:100});
      const dates=Array.from({length:calendar.days},(_,index)=>addDays(calendar.date,index));
      return {kind:'result',data:{time_zone:calendar.timezone,
        business_hours:Object.fromEntries(dates.map(date=>[date,plain(hoursOn(scheduleOf(calendar,BUSINESS),date))])),
        calendar:rows,...page,...waitingFor(context,'calendar.','bookings.action')}};
    }
    const list=pageOf((service?[service]:services.filter(item=>item.mode!=='RESERVATION_GROUP')).map(item=>{
      const policy=scheduleOf(calendar,theService(item))?.policy,problems=unbookable(calendar,item);
      const dates=packageDates(calendar,item.id);
      return {id:item.id,name:item.name,...(dates?{package_dates:dates}:{}),...(policy?{...hoursRow(calendar,theService(item)),rules:rulesRow(item,policy)}:{}),
        ...(problems.length?{cannot_be_booked:problems.join(' ')}:{})};
    }),{cursor:input.cursor,characters:11000});
    const unitRow=(item:InventoryResource)=>({id:item.id,name:told(calendar,item).name,...hoursRow(calendar,theUnit(item))});
    const own=pageOf(resources.filter(item=>scheduleOf(calendar,theUnit(item))&&(!service||serves(service,item))).map(unitRow),{size:20,characters:4000});
    const closures=pageOf(calendar.blocks.filter(block=>!isTourDateClosure(block)&&Date.parse(block.end)>Date.parse(calendar.now)&&matters(calendar,block,target))
      .sort((a,b)=>a.start.localeCompare(b.start)).map(block=>closureRow(calendar,block)),{size:40,characters:4000});
    return {kind:'result',data:{time_zone:calendar.timezone,
      business:scheduleOf(calendar,BUSINESS)?hoursRow(calendar,BUSINESS):'No opening hours yet, so nothing can be booked.',
      ...(unit?{unit:unitRow(unit)}:{services:list.rows,...(list.next?{shown:list.shown,total:list.total,next:list.next}:{}),
        ...(own.total?{units_with_own_hours:own.rows}:{}),...(own.next?{more_units:(own.total-own.shown)+' more with own hours. Ask with unit_id.'}:{})}),
      closures:closures.rows,...(closures.next?{more_closures:(closures.total-closures.shown)+' later ones. Ask with a date.'}:{}),
      ...waitingFor(context,'calendar.')}};
  },
});

const checkAvailability=defineTool({
  name:'check_availability',area:'schedule',access:'read',available:port=>!!port.calendar,
  description:'Says when a service can be booked: the start times customers get on up to seven days, with the places that are left, '+
    'or whether one exact time is free and, if not, the reason. It also says when a service cannot be booked at all and why. '+
    'Use it for "is Friday at 10 free?" and "why can nobody book?". It reserves nothing. '+
    'To find another time for an existing booking use find_new_times.',
  input:z.strictObject({
    service_id:z.string().describe('The service, from get_catalog.'),
    date:z.string().describe('The first day, YYYY-MM-DD.'),
    days:whole(1,7).optional().describe('How many days from there, 1 by default. Leave out together with time.'),
    time:z.string().optional().describe('HH:MM to ask about exactly this start time.'),
    guests:whole(1,100000).optional().describe('For tours: how many guests, 1 by default.'),
    periods:whole(1,10000).optional()
      .describe('For rentals: how many rental periods, e.g. 3 for three days when the price is per day. The shortest rental by default.'),
  }),
  label:()=>'Checking free times',
  async run(input,context){
    const port=context.port.calendar!,today=await context.business.calendar(),zone=today.timezone,{services,resources}=today.inventory;
    if(!services.some(item=>item.id===input.service_id)&&serviceIn(await context.planned.calendar(),{scope:'service',targetId:input.service_id}))
      throw new CannotPropose('This service only waits for approval, so it has no free times yet.');
    const service=chosen(services,[input.service_id],'service')[0]!,name=quoted(service.name),{rental,mode}=service;
    if(!CalendarDate.safeParse(input.date).success)throw new CannotPropose('"'+input.date+'" is not a date. Write it as YYYY-MM-DD.');
    if(input.time&&!LOCAL_TIME.test(input.time))throw new CannotPropose('Write the time like 09:30.');
    if(input.time&&(input.days??1)>1)throw new CannotPropose('Ask for one exact time or for several days, not both.');
    if(input.date<localDate(today.now,zone))throw new CannotPropose(dateLabel(input.date)+' is over.');
    const seats=mode==='SCHEDULED_CAPACITY',tour=seats||mode==='EXCLUSIVE_RESOURCE_SLOT',quantity=input.guests??1,periods=input.periods??rental?.minPeriods??1;
    if(quantity>1&&!tour)throw new CannotPropose(name+' is not booked by the number of guests. Leave out guests.');
    if(quantity>service.capacity)throw new CannotPropose(name+' takes at most '+service.capacity+' guests in one booking.');
    if(periods>1&&!rental)throw new CannotPropose(name+' is not a rental. Leave out periods.');
    if(rental&&(periods<rental.minPeriods||periods>rental.maxPeriods))
      throw new CannotPropose(name+' can be rented for '+durationLabel(rental.minPeriods*rental.periodMinutes)+' to '+
        durationLabel(rental.maxPeriods*rental.periodMinutes)+', which is '+rental.minPeriods+' to '+rental.maxPeriods+' periods.');
    const waiting=waitingFor(context,'calendar.','inventory.','bookings.action'),obstacles=unbookable(today,service);
    const about={service:service.name,time_zone:zone,...(rental?{rented_for:durationLabel(rental.periodMinutes*periods)}:tour?{guests:quantity}:{})};
    if(obstacles.length)return {kind:'result',data:{...about,cannot_be_booked:obstacles.join(' '),...waiting}};
    const days=input.time?1:input.days??1,{calendar,complete}=await calendarUntil(context.business,service,input.date,days,periods);
    // The times are right, but nobody can choose one while the form is offline, or before the website has the code of the present one.
    const form=context.port.snapshot?await context.business.form(service.id):undefined,online=form===undefined||form?.versionId&&form.current;
    const never=(await neverOnWebsite(context.business))(service),loads=!form||!context.port.website||form.site?.current&&form.site.lastLoadedAt;
    const notes=[...(never?[never]:!online?['Its booking form is not online, so customers cannot book these times yet.']
      :form&&await onlyRequests(context.business,service.id)?['Its booking form only takes quote requests, so customers cannot book these times there.']
      :loads?[]:['Its booking form has not loaded on a website since it was last published, so customers may not see these times yet. '+
        'get_website says what is missing.']),
      ...(complete||input.time?[]:['For a rental this long only the next six weeks of bookings were looked at. Ask again with a time to be sure.'])];
    const rest={...(notes.length?{note:notes.join(' ')}:{}),...waiting};
    const left=(options:readonly {remaining:number}[])=>
      seats?{places_left:Math.max(...options.map(option=>option.remaining))}:rental?{units_free:options.length}:{};
    const counted=seats||!!rental,fits=fitting(calendar,service);
    const starts=async(date:string)=>(await startsOn(port,calendar,service,date,{quantity,periods,...(counted?{}:{enough:fits(date).length})}))
      .map(({at,options})=>counted?{at,...left(options)}:at);
    if(input.time){
      const local=input.date+'T'+input.time,start=toInstant(local,zone);
      if(!start)throw new CannotPropose(clockProblem(local,zone));
      const checked=await port.check({serviceId:service.id,start,quantity,periods,resourceId:null});
      const options=endsOnDate(service,input.date,periods,start,zone)?checked.options:[];
      const units=resources.filter(unit=>options.some(option=>option.resourceId===unit.id)).map(unit=>told(today,unit).name);
      return {kind:'result',data:{...about,start:local,end:toLocal(checked.end,zone),free:options.length>0,...(options.length
        ?{...left(options),...(units.length?{units:units.slice(0,20)}:{})}
        :{why:obstaclesOn(port,calendar,service,input.date,quantity,periods)(start)??'The server says it is not free, without a reason.',
          other_starts_that_day:(await starts(input.date)).slice(0,40)}),...rest}};
    }
    const list:object[]=[];
    for(const date of Array.from({length:days},(_,index)=>addDays(input.date,index))){
      const found=await starts(date);
      list.push({date,day:dayName(weekdayOf(date)),starts:found,...(found.length?{}:{why:await reasonsOn(port,calendar,service,date,quantity,periods)})});
    }
    return {kind:'result',data:{...about,days:list,...rest}};
  },
});

export const schedule:AreaModule={
  kinds:[saveSchedule,addBlock,removeBlock,setDates],
  tools:[getSchedule,checkAvailability,proposeHours,proposeClosure,proposeReopening,proposePackageDates],
};
