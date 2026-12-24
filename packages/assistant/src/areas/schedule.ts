import {z} from 'zod';
import {
  BusinessTimezone,CalendarBlock,CalendarDate,CalendarSchedule,
  type CalendarEvent,type InventoryResource,type InventoryService,type OperationBooking,type OwnerCalendar,
} from '@lumin/contracts';
import {describeChanges,same,touched,type Description} from '../changes';
import {namedBookings} from '../impact';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf,waitingFor} from '../results';
import type {BusinessView} from '../state';
import {
  addDays,CLOSING_TIME,dateLabel,durationLabel,fromMinute,instantLabel,LOCAL_DATE_TIME,LOCAL_TIME,localDate,timeLabel,toInstant,toLocal,
  toMinute,WEEKDAYS,type Weekday,
} from '../time';
import {CannotPropose,defineTool,type Json,type ReadPort,type StepDraft,type ToolContext} from '../types';
import {backOnline} from './forms-core';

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
const quoted=(name:string)=>'"'+name+'"';
const joined=(words:readonly string[])=>words.length<2?words.join(''):words.slice(0,-1).join(', ')+' and '+words.at(-1);
const named=(items:readonly {name:string}[])=>
  joined([...items.slice(0,5).map(item=>quoted(item.name)),...(items.length>5?[(items.length-5)+' more']:[])]);

// ---- Reading a schedule -----------------------------------------------------

const spanOf=({startMinute,endMinute}:Hours):Hours=>({startMinute,endMinute});
const weekdayOf=(date:string)=>WEEKDAYS[new Date(date+'T00:00:00Z').getUTCDay()]!;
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
/** The hours of one schedule on one date. Undefined: whenever the business is open. */
const hoursOn=(schedule:CalendarSchedule|undefined,date:string):Hours|null|undefined=>
  specialOn(schedule,date)??(schedule?.scope==='business'||schedule?.windows.length?openOn(schedule,weekdayOf(date)):undefined);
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
/** `every 30 minutes`, `every hour`. */
const everyText=(minutes:number)=>'every '+durationLabel(minutes).replace(/^1 (\w+)$/,'$1');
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
  return parts.join(', ')+', '+everyText(every);
}
const serviceIn=(calendar:OwnerCalendar,{scope,targetId}:Target)=>
  scope==='service'?calendar.inventory.services.find(item=>item.id===targetId):undefined;
const unitIn=(calendar:OwnerCalendar,{scope,targetId}:Target)=>
  scope==='resource'?calendar.inventory.resources.find(item=>item.id===targetId):undefined;
function nameOf(calendar:OwnerCalendar,target:Target):string{
  if(target.scope==='business')return 'the whole business';
  const item=serviceIn(calendar,target)??unitIn(calendar,target);
  if(!item)throw Object.assign(new Error('NOT_AVAILABLE'),{code:'NOT_AVAILABLE'});
  return quoted(item.name);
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
}
/**
 * Every booking that is not over, as `lumin.calendar_commitments` sees it. A
 * checkout that is running right now is only found when the change is approved.
 */
async function visitsOf(view:BusinessView,calendar:OwnerCalendar,target:Target):Promise<Visit[]>{
  if(!view.has('operations'))return [];
  const {bookings,now}=await view.operations(),instant=Date.parse(now),unit=unitIn(calendar,target);
  const concerns=(booking:OperationBooking,service:InventoryService)=>target.scope==='business'||(target.scope==='service'
    ?service.id===target.targetId:booking.resourceId?booking.resourceId===target.targetId:!!unit&&serves(service,unit));
  return bookings.flatMap(booking=>{
    const service=calendar.inventory.services.find(item=>item.id===booking.serviceId);
    if(!service||!concerns(booking,service))return [];
    const {before,after}=around(calendar,service,booking.resourceId),start=Date.parse(booking.start),end=Date.parse(booking.end);
    const rental=!!service.rental,late=rental&&(booking.phase==='IN_USE'||booking.phase==='CHECKED_IN')&&end<=instant;
    const to=booking.state==='confirmed'?late?Infinity:end+after*MINUTE
      :booking.state==='completed'&&booking.turnaroundUntil?Date.parse(booking.turnaroundUntil):0;
    const movable=booking.state==='confirmed'&&booking.phase==='UPCOMING'&&start>instant;
    return to>instant?[{booking,rental,from:start-before*MINUTE,to,movable}]:[];
  }).sort((a,b)=>a.from-b.from);
}
const MOVE_FIRST='to be moved or cancelled first.';
/** Names the bookings and says what has to happen. Only a visit that has not begun can still be moved or cancelled. */
function inTheWay(visits:readonly Visit[],zone:string,what:string):string|null{
  const names=(list:readonly Visit[])=>namedBookings(list.map(visit=>visit.booking),zone);
  const later=visits.filter(visit=>visit.movable),begun=visits.filter(visit=>!visit.movable),until=Math.max(...begun.map(visit=>visit.to));
  return [
    ...(later.length?[what+' '+names(later)+'. '+(later.length===1?'It has ':'They have ')+MOVE_FIRST]:[]),
    ...(begun.length?[names(begun)+(begun.length===1?' is':' are')+' not over yet'+(until===Infinity
      ?', because the return has not been recorded. That has to happen first.'
      :', with the time to get ready for the next one. This is possible from '+instantLabel(until,zone)+' on.')]:[]),
  ].join(' ')||null;
}
/** Whether one schedule is open for a whole visit. Of a rental only pickup and return count. Mirrors `lumin.calendar_hours_cover`. */
function covers(schedule:CalendarSchedule,first:string,last:string,rental:boolean):boolean{
  const start=first.slice(0,10),midnight=!rental&&last.endsWith('T00:00'),end=midnight?addDays(last.slice(0,10),-1):last.slice(0,10);
  const from=toMinute(first.slice(11)),to=midnight?1440:toMinute(last.slice(11));
  for(let date=start;date<=end;date=rental&&date<end?end:addDays(date,1)){
    const hours=hoursOn(schedule,date);
    if(hours===undefined)continue;
    if(!hours)return false;
    if(rental?date===start&&(from<hours.startMinute||from>=hours.endMinute)||date===end&&(to<hours.startMinute||to>hours.endMinute)
      :(date===start?from:0)<hours.startMinute||(date===end?to:1440)>hours.endMinute)return false;
  }
  return true;
}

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
});
type ScheduleCommand=z.output<typeof ScheduleCommand>;
type Starts=NonNullable<ScheduleCommand['starts']>;
type Days={[day:string]:Hours|null};

/** The whole schedule as it has to be saved. Rentals are limited by their units, so their number of places has no meaning. */
function merged(calendar:OwnerCalendar,{scope,targetId,week,special={},rules}:ScheduleCommand):CalendarSchedule{
  const saved=scheduleOf(calendar,{scope,targetId}),days=week==='business hours'?weekOf(undefined):{...weekOf(saved),...week};
  const dates=new Map(saved?.special.map(item=>[item.date,spanOf(item)] as const));
  for(const [date,hours] of Object.entries(special))if(hours)dates.set(date,hours);else dates.delete(date);
  return {scope,targetId,
    windows:WEEKDAYS.flatMap((day,weekday)=>days[day]?[{weekday,...days[day]}]:[]),
    special:[...dates].sort(([a],[b])=>a.localeCompare(b)).map(([date,hours])=>({date,...hours})),
    policy:scope==='service'?{capacity:1,...saved?.policy,...rules} as Policy:null};
}
function withSchedule(calendar:OwnerCalendar,command:ScheduleCommand):OwnerCalendar{
  const next=CalendarSchedule.safeParse(merged(calendar,command)),old=scheduleOf(calendar,command);
  return next.success?{...calendar,schedules:[...calendar.schedules.filter(item=>item!==old),next.data]}:calendar;
}
function ruleRows(service:InventoryService|undefined,rules:Partial<Policy>):Description{
  const time=(minutes:number|undefined)=>minutes===undefined?null:durationLabel(minutes);
  return ([
    ['Notice before a booking',time(rules.leadTimeMinutes)],
    ['Can be booked ahead',rules.horizonDays===undefined?null:rules.horizonDays+(rules.horizonDays===1?' day':' days')],
    [service?.rental?'Pickup times':'Start times',rules.slotIntervalMinutes===undefined?null:everyText(rules.slotIntervalMinutes)],
    [service?.mode==='SCHEDULED_CAPACITY'?'Places at the same time':'Bookings at the same time',
      rules.capacity===undefined?null:String(rules.capacity)],
    ['Preparation before',time(rules.prepMinutes)],['Cleanup after',time(rules.cleanupMinutes)],
    ['Travel before and after',time(rules.travelMinutes)],
  ] as const).filter(([,value])=>value!==null);
}
const titleOf=(calendar:OwnerCalendar,target:Target)=>target.scope==='business'?'Opening hours'
  :(target.scope==='service'?'Hours and booking rules of ':'Hours of ')+nameOf(calendar,target);

/** Why bookings do not allow these hours or rules, or null. */
async function hoursClash(view:BusinessView,command:ScheduleCommand):Promise<string|null>{
  const calendar=await view.calendar(),visits=await visitsOf(view,calendar,command);
  if(!visits.length)return null;
  const next=merged(calendar,command),old=scheduleOf(calendar,command)?.policy,zone=calendar.timezone,at=(time:string|number)=>toLocal(time,zone);
  const has=()=>{
    const last=Math.max(...visits.map(visit=>visit.to));
    return ' while it has bookings: '+namedBookings(visits.map(visit=>visit.booking),zone)+'. '+(last===Infinity
      ?'One of them should be back and its return has not been recorded.':'The last one is over on '+instantLabel(last,zone)+'.');
  };
  if(next.policy&&(['prepMinutes','cleanupMinutes','travelMinutes'] as const).some(key=>next.policy![key]!==(old?.[key]??0)))
    return 'The times for preparation, cleanup and travel of '+nameOf(calendar,command)+' cannot change'+has();
  if(next.policy&&next.policy.capacity<(old?.capacity??1))
    return nameOf(calendar,command)+' cannot take fewer bookings or guests at the same time'+has();
  const outside=visits.filter(({booking,rental,from,to})=>!covers(next,at(rental?booking.start:from),at(rental?booking.end:to),rental));
  return inTheWay(outside,zone,'These bookings would be outside the new hours:');
}
type ScheduleFacts={saved:boolean;week:Days|'business hours'|null;business:Days|null;special:Days;rules:Json;zone:string|null};
const saveSchedule=defineKind<ScheduleCommand,ScheduleFacts>({
  kind:'calendar.schedule',area:'schedule',object:'schedule',command:ScheduleCommand,
  writes:command=>['hours:'+command.scope+':'+(command.targetId??'business')],touches:()=>['hours'],
  // The card of a service or unit compares its week with the hours of the business.
  reads:command=>['bookings',...(command.scope!=='business'&&command.week?['hours:business:business']:[]),...(command.zone?['business']:[])],
  async facts(view,command){
    const calendar=await view.calendar(),{week,special={},rules={}}=command,saved=scheduleOf(calendar,command),own=ownWeek(calendar,command);
    const days=!week?[]:week==='business hours'?WEEKDAYS:Object.keys(week) as Weekday[];
    const pick=(from:Week)=>Object.fromEntries(days.map(day=>[day,from[day]]));
    return {
      saved:!!saved,week:week?own?pick(own):'business hours':null,
      business:week&&(!own||week==='business hours')?pick(weekOf(scheduleOf(calendar,BUSINESS))):null,
      special:Object.fromEntries(Object.keys(special).map(date=>[date,specialOn(saved,date)])),
      rules:saved?.policy?touched(saved.policy,rules):null,zone:command.zone?calendar.timezone:null,
    };
  },
  async show(command,facts,view){
    const calendar=await view.calendar(),{week,special={},rules={},starts}=command,service=serviceIn(calendar,command);
    const days=week==='business hours'?DAYS:DAYS.filter(day=>week&&day in week),dates=Object.keys(special).sort();
    const follows=(day:Weekday)=>'business hours ('+said(facts.business?.[day])+')';
    // A unit without a schedule is open whenever the business is. A service without one cannot be booked at all.
    const known=facts.saved||command.scope==='resource';
    const dateRows=(from:Days):Description=>dates.map(date=>['Special hours on '+dateLabel(date),from[date]?said(from[date]):null]);
    const pickup=(service?[service]:calendar.inventory.services.filter(item=>item.active)).every(item=>item.rental);
    const startRow=(which:'was'|'at'):Description=>!starts||starts.of.every(item=>item[which]===null)?[]:[[
      (pickup?'Pickup times on ':'Start times on ')+dateLabel(starts.date),
      starts.of.map(item=>(item.name===null?'':quoted(item.name)+' ')+startText(item[which]??[])).join('; ')+
        (starts.more?'; and '+starts.more+' more services':'')]];
    return {target:{id:command.targetId,name:titleOf(calendar,command)},changes:describeChanges([
      ...(known?days.map(day=>[dayName(day),facts.week==='business hours'?follows(day):said(facts.week?.[day])] as const):[]),
      ...dateRows(facts.special),...ruleRows(service,facts.rules as Partial<Policy>??{}),...startRow('was'),
    ],[
      ...(known||week||command.scope==='business'?[]:[['Opening hours','the same as the business'] as const]),
      ...days.map(day=>[dayName(day),week==='business hours'?follows(day):said(week![day])] as const),
      ...dateRows(special),...ruleRows(service,rules),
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
    return hoursClash(view,command);
  },
  project:{calendar:withSchedule,settings:value=>({...value,timezoneLocked:true})},
  contended:({scope,targetId})=>({serviceId:scope==='service'?targetId:null,resourceId:scope==='resource'?targetId:null}),
  async apply({port,view,command,key}){
    const calendar=await view.calendar();
    const saved=await port.calendar!.write({action:'schedule',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,
      timezone:calendar.timezone,idempotencyKey:key,schedule:merged(calendar,command)});
    const now=scheduleOf(saved,command)!,own=ownWeek(saved,command),{special={},rules}=command;
    const changed=rules?ruleRows(serviceIn(saved,command),touched(now.policy!,rules) as Partial<Policy>):[];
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
async function closureClash(view:BusinessView,command:BlockCommand):Promise<string|null>{
  const calendar=await view.calendar(),block=toBlock(command,calendar.timezone);
  if(!block)return null;
  const during=(await visitsOf(view,calendar,command)).filter(visit=>visit.from<Date.parse(block.end)&&visit.to>Date.parse(block.start));
  return inTheWay(during,calendar.timezone,'There are bookings in this time:');
}
const addBlock=defineKind<BlockCommand,{zone:string}>({
  kind:'calendar.block',area:'schedule',object:'block',command:BlockCommand,
  creates:()=>true,touches:()=>['closures'],reads:command=>['bookings',...(command.zone?['business']:[])],
  // The times on the card are meant in this time zone.
  facts:async view=>({zone:(await view.calendar()).timezone}),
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
    const twin=calendar.blocks.find(item=>item.scope===block.scope&&item.targetId===block.targetId&&item.start<=block.start&&item.end>=block.end);
    if(twin)return 'There already is an entry for '+nameOf(calendar,command)+' in this time: '+quoted(twin.label)+', '+blockText(twin,zone)+'.';
    return closureClash(view,command);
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

const UnblockCommand=z.strictObject({blockId:id});
const removeBlock=defineKind<z.output<typeof UnblockCommand>,Json>({
  kind:'calendar.unblock',area:'schedule',object:'block',command:UnblockCommand,
  writes:command=>['block:'+command.blockId],touches:()=>['closures'],
  async facts(view,command){
    const block=(await view.calendar()).blocks.find(item=>item.id===command.blockId);
    if(!block)return null;
    const {id:_,...rest}=block;
    return rest;
  },
  async show(command,facts,view){
    const calendar=await view.calendar(),block=facts as unknown as Block;
    return {target:{id:command.blockId,name:quoted(block.label)+' for '+nameOf(calendar,block)},
      changes:describeChanges(blockRows(block.kind,blockText(block,calendar.timezone),block.label),null)};
  },
  refusal:async(view,command)=>(await view.calendar()).blocks.some(block=>block.id===command.blockId)?null
    :'This closure or maintenance does not exist any more, or a proposal that waits already removes it.',
  project:{calendar:(value,command)=>({...value,blocks:value.blocks.filter(block=>block.id!==command.blockId)})},
  async apply({port,view,command,key}){
    const calendar=await view.calendar(),block=calendar.blocks.find(item=>item.id===command.blockId)!;
    await port.calendar!.write({action:'remove',revision:calendar.revision,inventoryRevision:calendar.inventory.revision,
      timezone:calendar.timezone,idempotencyKey:key,blockId:block.id});
    return {object:null,lines:['Removed '+quoted(block.label)+' for '+nameOf(calendar,block)+': '+blockText(block,calendar.timezone)+'.']};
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
    ...(!linked||ready&&on?[]:[units.length?'Everything it needs is switched off or out of service: '+named(units)+'.':'It has no unit that could be booked.']),
  ];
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
/**
 * Those of them that fit into all hours. The server has the last word, but it is
 * far too slow to be asked about every day just to find the one worth showing.
 */
function fitting(calendar:OwnerCalendar,service:InventoryService,date:string):number[]{
  const {rental}=service,length=rental?rental.periodMinutes*rental.minPeriods:service.durationMinutes;
  const units=calendar.inventory.resources.filter(unit=>unit.active&&serves(service,unit)),shared=[BUSINESS,theService(service)];
  const ways=(units.length?units:[null]).map(unit=>({...around(calendar,service,unit?.id??null),
    schedules:(unit?[...shared,theUnit(unit)]:shared).flatMap(target=>scheduleOf(calendar,target)??[])}));
  const at=(minute:number)=>addDays(date,Math.floor(minute/1440))+'T'+fromMinute((minute%1440+1440)%1440);
  return gridOn(calendar,service,date).filter(start=>ways.some(({before,after,schedules})=>schedules.every(schedule=>
    covers(schedule,at(rental?start:start-before),at(start+length+(rental?0:after)),!!rental))));
}
/**
 * One day of every sort in the next two months: the next Monday, Tuesday and so
 * on without a closure of the business, and every date with special hours. Not so
 * soon that the notice would be too short.
 */
function daysAhead(calendar:OwnerCalendar,services:readonly InventoryService[]):string[]{
  const {timezone,schedules,blocks,now}=calendar,seen=new Set<string>(),special=new Set(schedules.flatMap(item=>item.special.map(({date})=>date)));
  const notice=Math.max(0,...services.map(service=>scheduleOf(calendar,theService(service))?.policy?.leadTimeMinutes??0));
  const first=addDays(localDate(Date.parse(now)+notice*MINUTE,timezone),1);
  const closed=blocks.filter(block=>block.scope==='business').map(block=>[toLocal(block.start,timezone),toLocal(block.end,timezone)] as const);
  return Array.from({length:61},(_,index)=>addDays(first,index)).filter(date=>{
    if(closed.some(([from,to])=>from<=date+'T12:00'&&to>date+'T12:00'))return false;
    if(special.has(date))return true;
    const known=seen.has(weekdayOf(date));
    seen.add(weekdayOf(date));
    return !known;
  });
}
/** The server's own reasons why nothing starts on this day, the different ones once. Empty as soon as something can. */
function reasonsOn(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService,date:string,
  quantity=1,periods=service.rental?.minPeriods??1):string[]{
  const grid=gridOn(calendar,service,date),few=grid.filter((_,index)=>index%Math.ceil(grid.length/8)===0);
  const found=(few.length?few:[720]).flatMap(minute=>{
    const start=toInstant(date+'T'+fromMinute(minute),calendar.timezone);
    return start?[port.obstacle(calendar,{serviceId:service.id,start,quantity,periods,resourceId:null})]:[];
  });
  return found.includes(null)?[]:[...new Set(found as string[])].slice(0,3);
}
/** Why nothing could start on any day with these hours, or an empty list. */
function neverStarts(port:CalendarPort,calendar:OwnerCalendar,service:InventoryService):string[]{
  const days=daysAhead(calendar,[service]);
  if(days.some(date=>fitting(calendar,service,date).length))return [];
  const day=days.find(date=>gridOn(calendar,service,date).length)??days[0]??localDate(calendar.now,calendar.timezone);
  return reasonsOn(port,empty(calendar),service,day);
}
/**
 * Start times on the first day that changes, before and after. Null when nothing
 * changes, or, for something new, when nothing starts at all.
 */
function preview(port:CalendarPort,before:OwnerCalendar,after:OwnerCalendar,services:readonly InventoryService[],
  dates:readonly string[],fresh=false):Starts|null{
  const day=[...dates,...daysAhead(after,services)].find(date=>services.some(service=>fresh?fitting(after,service,date).length>0
    :!same(fitting(before,service,date),fitting(after,service,date))));
  if(!day)return null;
  const starts=(calendar:OwnerCalendar,service:InventoryService)=>port.departures(empty(calendar),{serviceId:service.id,date:day,quantity:1,
    periods:service.rental?.minPeriods??1}).map(proof=>toMinute(toLocal(proof.start,calendar.timezone).slice(11)));
  return {date:day,more:0,of:services.map(service=>({name:service.name,was:fresh?null:starts(before,service),at:starts(after,service)}))};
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
    throw new CannotPropose(day+': the hours have to end on the same day, at the latest at 24:00. Hours that run past midnight are not possible.');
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
 * that nothing else fits into it.
 */
function timetable(times:readonly number[],visit:{before:number;length:number;after:number},every:number):{hours:Hours;every:number}{
  const first=times[0]!,last=times.at(-1)!,gaps=new Set(times.slice(1).map((time,index)=>time-times[index]!)),{before,length,after}=visit;
  if(gaps.size>1){
    const even=Math.round((last-first)/(times.length-1)/5)*5;
    throw new CannotPropose('Booking Lumin has one opening window per day and one fixed distance between start times, so '+clocks(times)+
      ' cannot be offered without other times in between. The closest is '+clocks(times.map((_,index)=>first+index*even))+
      '. Ask the owner which they want, or make a second service for the times that do not fit.');
  }
  // A single departure does not depend on the distance, so any that leaves room for the preparation will do.
  const step=[...gaps][0]??(first<every*Math.ceil(before/every)?Math.max(before,5):every);
  if(step<5)throw new CannotPropose('Start times have to be at least 5 minutes apart.');
  const hours={startMinute:first-step*Math.ceil(before/step),endMinute:last+length+after};
  if(hours.startMinute<0||hours.endMinute>1440)throw new CannotPropose('These departures do not fit into one day together with '+
    durationLabel(length)+' for the trip'+(before+after?' and the time around it':'')+'. Trips that run past midnight cannot be offered this way.');
  return {hours,every:step};
}
/** How many bookings the units of a service can take at once, or null when it needs none. */
function unitLimit(calendar:OwnerCalendar,service:InventoryService):number|null{
  if(service.mode==='SCHEDULED_CAPACITY')return service.capacity;
  const units=calendar.inventory.resources.filter(unit=>unit.active&&serves(service,unit));
  return service.resourceId||service.categoryId?units.reduce((sum,unit)=>sum+unit.capacity,0):null;
}
/** Starting values for a service without a schedule. The saved defaults of the business come first. */
const startingRules=(calendar:OwnerCalendar,service:InventoryService):Policy=>({
  ...calendar.defaults??{leadTimeMinutes:120,horizonDays:60,
    slotIntervalMinutes:service.mode==='TIME_SLOT_SERVICE'||service.mode==='CONFIGURABLE_PACKAGE'?30:60},
  capacity:Math.max(1,unitLimit(calendar,service)??1),prepMinutes:0,cleanupMinutes:0,travelMinutes:0,
});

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
function refuseClash(problem:string|null){
  if(problem)throw new CannotPropose(problem+(problem.includes(MOVE_FIRST)
    ?' Do that with propose_booking_action. A move or cancellation that already waits for approval counts.':''));
}
/** The first service, unit, schedule or closure fixes the time zone. Whatever creates a service or unit says so itself. */
async function firstEntry(context:ToolContext):Promise<{zone?:string}>{
  const {inventory,schedules,blocks,timezone}=await context.business.calendar();
  const fixed=[inventory.services,inventory.resources,schedules,blocks].some(list=>list.length)||
    context.waiting.some(proposal=>proposal.steps.some(step=>step.kind.startsWith('inventory.')))||
    context.business.has('settings')&&(await context.business.settings()).timezoneLocked;
  return fixed?{}:{zone:timezone};
}

type Named=Partial<Record<Weekday,string>>;
interface Wish {
  target:Target;days?:Named;dates?:Record<string,string>;rules?:Partial<Policy>;
  departures?:{times:readonly number[];on:readonly Weekday[]|null};
}
const isWord=(text:string|undefined,word:string)=>text?.trim().toLowerCase()===word;

/** The week with the named days changed. The others stay, also when they come from the business, unless there is nothing to keep. */
function weekWith(planned:OwnerCalendar,target:Target,days:Named,nothing:boolean):Week{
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
  return next;
}
/** Puts the departures into the week and says on which days they run. */
function weekWithDepartures(planned:OwnerCalendar,service:InventoryService,next:Week,days:Named,policy:Policy,
  {times,on}:NonNullable<Wish['departures']>):{running:readonly Weekday[];every:number}{
  const shop=weekOf(scheduleOf(planned,BUSINESS)),{before,after}=around(planned,service,null,policy);
  const plan=timetable(times,{before,length:service.durationMinutes,after},policy.slotIntervalMinutes);
  const running=on??DAYS.filter(day=>next[day]&&shop[day]),mixed=running.find(day=>days[day]!==undefined&&!isWord(days[day],'business hours'));
  if(mixed)throw new CannotPropose('Give '+dayName(mixed)+' either hours in days or departures, not both.');
  if(!running.length)throw new CannotPropose(quoted(service.name)+' is not open on any day. Name the days in departure_days.');
  const need={startMinute:times[0]!-before,endMinute:plan.hours.endMinute};
  const fits=(hours:Hours|null)=>!!hours&&hours.startMinute<=need.startMinute&&hours.endMinute>=need.endMinute;
  const units=planned.inventory.resources.filter(unit=>unit.active&&serves(service,unit)).map(unit=>ownWeek(planned,theUnit(unit)));
  const tight=running.find(day=>!fits(shop[day])||units.length&&!units.some(week=>!week||fits(week[day])));
  if(tight)throw new CannotPropose('These departures need '+said(need)+(before+after?', with the time around them':'')+'. On '+dayName(tight)+' '+
    (fits(shop[tight])?'no unit of '+quoted(service.name)+' is available that long.'
      :'the business is '+(shop[tight]?'only open '+said(shop[tight]):'closed')+'.')+' Change those hours first, or choose other times.');
  for(const day of running)next[day]=plan.hours;
  return {running,every:plan.every};
}
function weekChange(planned:OwnerCalendar,target:Target,next:Week,changed:readonly Weekday[],days:Named):ScheduleCommand['week']{
  const own=ownWeek(planned,target),shop=weekOf(scheduleOf(planned,BUSINESS));
  if(!changed.length)return undefined;
  if(target.scope!=='business'&&same(next,shop)&&(!own||changed.every(day=>isWord(days[day],'business hours'))))return own?'business hours':undefined;
  // Without a week of its own so far every day is written down, or the ones nobody named would close.
  if(!own||!scheduleOf(planned,target))return next;
  const different=changed.filter(day=>!same(next[day],own[day]));
  return different.length?Object.fromEntries(different.map(day=>[day,next[day]])):undefined;
}
function datesFrom(planned:OwnerCalendar,target:Target,dates:Record<string,string>):Days{
  const {now,timezone}=planned,today=localDate(now,timezone),result:Days={},saved=scheduleOf(planned,target);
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
    for(const minute of [hours.startMinute,hours.endMinute]){
      const local=minute===1440?addDays(date,1)+'T00:00':date+'T'+fromMinute(minute);
      if(!toInstant(local,timezone))throw new CannotPropose(clockProblem(local,timezone));
    }
    if(!open||open.startMinute>=hours.endMinute||open.endMinute<=hours.startMinute)
      throw new CannotPropose('On '+dateLabel(date)+' the business itself is '+(open?'only open '+said(open):'closed')+', so '+
        nameOf(planned,target)+' could not be booked then. Give the business special hours on that date first.');
    if(!same(specialOn(saved,date),hours))result[date]=hours;
  }
  return result;
}
/**
 * All days share the rules and one distance between start times, so a new
 * timetable for some days can change the others. `meant` are the days and dates
 * the owner spoke about.
 */
function refuseSideEffects(planned:OwnerCalendar,command:ScheduleCommand,service:InventoryService,meant:readonly string[]){
  const today=localDate(planned.now,planned.timezone),then=withSchedule(planned,command);
  const special=scheduleOf(planned,command)!.special.map(item=>item.date).filter(date=>date>=today);
  const week=Array.from({length:7},(_,index)=>addDays(today,index)).filter(date=>!meant.includes(weekdayOf(date)));
  const moved=[...week,...special].find(date=>!meant.includes(date)&&!same(fitting(planned,service,date),fitting(then,service,date)));
  if(moved)throw new CannotPropose('All days of a service share its rules and one distance between start times. '+
    (special.includes(moved)?dateLabel(moved):dayName(weekdayOf(moved)))+' would then start at '+startText(fitting(then,service,moved))+' instead of '+
    startText(fitting(planned,service,moved))+'. Close that day, give it departures as well, or make a second service.');
}
/** The command for one schedule, or null when nothing about it changes. Days, dates and rules that nobody named stay. */
function commandFor(planned:OwnerCalendar,{target,days={},dates={},rules={},departures}:Wish):ScheduleCommand|null{
  const service=serviceIn(planned,target),saved=scheduleOf(planned,target)?.policy;
  // A new tour that leaves on Saturdays only runs on Saturdays.
  const next=weekWith(planned,target,days,!saved&&!!departures?.on),policy=service&&{...startingRules(planned,service),...saved,...rules};
  const timed=policy&&departures?weekWithDepartures(planned,service!,next,days,policy,departures):null;
  const changed=[...new Set([...Object.keys(days) as Weekday[],...timed?.running??[]])],week=weekChange(planned,target,next,changed,days);
  const special=datesFrom(planned,target,dates),given:Partial<Policy>=timed?{...rules,slotIntervalMinutes:timed.every}:rules;
  // A new schedule needs every rule, and the owner sees all of them. A rental is limited by its units alone.
  const ruled:Partial<Policy>=!service?{}:saved?Object.fromEntries(Object.entries(given).filter(([key,value])=>saved[key as keyof Policy]!==value))
    :{...policy,...given};
  if(service?.rental)delete ruled.capacity;
  if(week===undefined&&![special,ruled].some(part=>Object.keys(part).length))return null;
  const command:ScheduleCommand={...target,...(week===undefined?{}:{week}),...(Object.keys(special).length?{special}:{}),
    ...(Object.keys(ruled).length?{rules:ruled}:{})};
  if(timed&&saved)refuseSideEffects(planned,command,service!,[...Object.keys(days),...Object.keys(dates),...timed.running]);
  return command;
}

// ---- Hours and rules ---------------------------------------------------------

const dayInput=z.string().optional().describe('"09:00-17:00", "closed", or for a service or unit "business hours".');
const HoursInput=z.strictObject({
  for:z.enum(['business','services','units']).describe('Whose opening hours days and special_dates change.'),
  service_ids:z.array(z.string()).min(1).max(50).optional()
    .describe('The services this is about, from get_catalog, or ["all"] for every active one. With for: business they get the booking rules and '+
      'keep following the business hours, which makes new services bookable in the same proposal.'),
  unit_ids:z.array(z.string()).min(1).max(20).optional().describe('The units (car, boat, crew, bay) that get their own hours, with for: units.'),
  days:z.strictObject({monday:dayInput,tuesday:dayInput,wednesday:dayInput,thursday:dayInput,friday:dayInput,saturday:dayInput,sunday:dayInput}).optional()
    .describe('Only the weekdays that change, e.g. {"saturday":"10:00-14:00","sunday":"closed"}. The others stay. '+
      'One window per day, ending at 24:00 at the latest.'),
  special_dates:z.record(z.string(),z.string()).optional()
    .describe('Single dates on which it really opens at other times, e.g. {"2026-12-31":"09:00-13:00"}. "remove" takes one away. '+
      'Closed dates belong in propose_closure.'),
  departures:z.array(z.string()).min(1).max(48).optional()
    .describe('For tours and other services with fixed start times: exactly these, e.g. ["10:00","14:00"]. They have to be evenly spaced. '+
      'Replaces the hours of the days they run on.'),
  departure_days:z.array(z.enum(WEEKDAYS)).min(1).max(7).optional()
    .describe('The weekdays on which the departures run. Leave out for every day the service is open.'),
  notice:z.string().optional().describe('How long before the start a booking has to be made, e.g. "2 hours", "3 days" or "none".'),
  book_ahead_days:whole(1,365).optional().describe('How many days ahead customers can book.'),
  start_every_minutes:whole(5,1440).optional()
    .describe('Distance between start times in minutes, counted from opening, e.g. 30. Not together with departures.'),
  at_the_same_time:whole(1,100000).optional()
    .describe('How many bookings of this service can run at once, or for a tour sold by the seat how many places a departure has. '+
      'What the linked crew, bays or boat can take is a second limit, and the smaller one counts: raise this when crews or bays are added. '+
      'Not for rentals, where the number of units decides.'),
  prep_minutes:whole(0,10080).optional().describe('Minutes kept free before every booking to prepare.'),
  cleanup_minutes:whole(0,10080).optional().describe('Minutes kept free after every booking to clean up.'),
  travel_minutes:whole(0,10080).optional().describe('Minutes kept free for travel both before and after every booking.'),
});
type HoursInput=z.output<typeof HoursInput>;
function rulesFrom(input:HoursInput):Partial<Policy>{
  const rules={leadTimeMinutes:input.notice===undefined?undefined:minutesFrom(input.notice),horizonDays:input.book_ahead_days,
    slotIntervalMinutes:input.start_every_minutes,capacity:input.at_the_same_time,
    prepMinutes:input.prep_minutes,cleanupMinutes:input.cleanup_minutes,travelMinutes:input.travel_minutes};
  return Object.fromEntries(Object.entries(rules).filter(([,value])=>value!==undefined));
}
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
  if(input.departures)return 'Departures belong to services. Use for: services.';
  if(ruled&&!input.service_ids)return 'Booking rules belong to services. Add service_ids, or ["all"].';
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
    (service.mode==='SCHEDULED_CAPACITY'?'its guest limit, so more would do nothing. Raise that first with propose_service_changes.'
      :'the units it uses, so more would do nothing. Add units first with propose_new_units.'):null);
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
}
/** What customers can book afterwards, for every service this touches. Puts the start times on the card. */
function offersAfter(port:CalendarPort,planned:OwnerCalendar,after:OwnerCalendar,commands:readonly ScheduleCommand[],units:readonly InventoryResource[],
  dates:readonly string[]):{offers:Offer[];lost:{service:InventoryService;was:number[]}[]}{
  const mine=(service:InventoryService)=>commands.find(command=>command.targetId===service.id),shared=commands[0]!.scope==='business';
  const offers=after.inventory.services.filter(service=>mine(service)||
    service.active&&scheduleOf(after,theService(service))&&(shared||units.some(unit=>serves(service,unit)))).map(service=>{
    const never=unbookable(after,service);
    return {service,never,none:never.length?[]:neverStarts(port,after,service)};
  });
  const open=offers.filter(({never,none})=>!never.length&&!none.length).map(({service})=>service),lost:{service:InventoryService;was:number[]}[]=[];
  for(const service of open){
    const command=mine(service),fresh=!scheduleOf(planned,theService(service));
    const starts=command&&preview(port,planned,after,[service],Object.keys(command.special??{}),fresh);
    if(!starts)continue;
    const {was,at}=starts.of[0]!;
    command.starts={...starts,of:[{name:null,was,at}]};
    if(command.rules&&was?.some(time=>!at.includes(time))&&ownWeek(after,command))lost.push({service,was});
  }
  // Without a step for a service, the first step shows what the new hours of the business or the units do.
  const starts=commands.some(({scope})=>scope==='service')?null:preview(port,planned,after,open.slice(0,4),dates);
  if(starts)commands[0]!.starts={...starts,more:Math.max(0,open.length-4)};
  return {offers,lost};
}

const proposeHours=defineTool({
  name:'propose_hours',area:'schedule',access:'propose',available:port=>!!port.calendar,
  description:'Proposes weekly opening hours, special hours on single dates, and the booking rules of services: notice, how far ahead, start times, '+
    'how many at once, time before and after. A service can only be booked once it has booking rules. '+
    'For a new business one call does it all: for "business" with days, and service_ids ["all"]. '+
    'A service follows the business hours unless it gets its own, and only the time in which business, service and unit are all open counts. '+
    'Days off, holidays and maintenance never belong here but in propose_closure: a change of hours takes published booking forms offline for a moment, '+
    'a closure does not. For rentals these are the hours for pickup and return, so a rental can run over a closed day.',
  input:HoursInput,
  label:()=>'Drafting opening hours',
  async run(input,context){
    const planned=await context.planned.calendar();
    const rules=rulesFrom(input),wrong=combination(input,Object.keys(rules).length>0);
    if(wrong)throw new CannotPropose(wrong);
    const services=input.service_ids?servicesFrom(planned,input.service_ids):[];
    const units=input.unit_ids?chosen(planned.inventory.resources,input.unit_ids,'unit'):[];
    const problem=services.map(service=>misfit(planned,service,rules,!!input.departures)).find(Boolean);
    if(problem)throw new CannotPropose(problem);
    const strange=input.departures?.find(time=>!LOCAL_TIME.test(time));
    if(strange)throw new CannotPropose('Write departures like 09:30, not "'+strange+'".');
    const times=[...new Set((input.departures??[]).map(toMinute))].sort((a,b)=>a-b),departures=times.length?{times,on:input.departure_days??null}:undefined;
    const hours={days:input.days??{},dates:input.special_dates??{}},shop=input.for==='business';
    if(!shop&&!scheduleOf(planned,BUSINESS)&&(departures||Object.keys({...hours.days,...hours.dates}).length))
      throw new CannotPropose('The business has no opening hours yet. Set them first with for: business. '+
        'Services and units follow them, and only need their own hours where they differ.');

    // A published form goes back online in the same proposal, which takes up to two more steps.
    const online=async(service:InventoryService)=>{
      const form=context.port.journey&&context.port.snapshot?await context.planned.form(service.id):null;
      return form?.versionId?form.site?2:1:0;
    };
    const commands:ScheduleCommand[]=[],left:InventoryService[]=[],first=shop?commandFor(planned,{target:BUSINESS,...hours}):null;
    let used=0;
    if(first){
      commands.push(first);
      used=1;
      for(const service of planned.inventory.services)used+=await online(service);
    }
    for(const service of services){
      const command=commandFor(planned,{target:theService(service),rules,...(shop?{}:hours),...(departures?{departures}:{})});
      if(!command)continue;
      used+=1+(first?0:await online(service));
      if(commands.length&&used>20)left.push(service);else commands.push(command);
    }
    commands.push(...units.flatMap(unit=>commandFor(planned,{target:theUnit(unit),...hours})??[]));
    if(!commands.length)throw new CannotPropose('Nothing would change. It already is like this, or a proposal that waits makes it so.');
    Object.assign(commands[0]!,await firstEntry(context));
    for(const command of commands)refuseClash(await hoursClash(context.planned,command));

    const draft=():StepDraft[]=>commands.map(command=>({kind:'calendar.schedule',command:command as unknown as Json}));
    const after=await context.after(draft()).calendar(),{offers,lost}=offersAfter(context.port.calendar!,planned,after,commands,units,Object.keys(hours.dates));
    const steps=draft(),back=await backOnline(context,steps);
    const active=after.inventory.services.filter(service=>service.active&&service.mode!=='RESERVATION_GROUP');
    const mine=(item:{id:string})=>commands.find(command=>command.targetId===item.id);
    const fresh=services.filter(service=>service.active&&mine(service)&&!scheduleOf(planned,theService(service)));
    const bare=first||fresh.length?active.filter(service=>!scheduleOf(after,theService(service))&&!left.includes(service)):[];
    const separate=[...services,...units].filter(item=>typeof mine(item)?.week==='object'&&!ownWeek(planned,mine(item)!));
    // A service with a week of its own does not open just because the business does.
    const wider=[
      ...DAYS.filter(day=>typeof first?.week==='object'&&first.week[day])
        .map(day=>({says:dayName(day),shut:(target:Target)=>ownWeek(after,target)?.[day]===null})),
      ...Object.keys(first?.special??{}).filter(date=>first!.special![date])
        .map(date=>({says:dateLabel(date),shut:(target:Target)=>hoursOn(scheduleOf(after,target),date)===null}))];
    const stays=active.map(service=>({service,on:wider.filter(({shut})=>shut(theService(service))).map(({says})=>says)})).filter(({on})=>on.length);
    const timed=commands.some(command=>command.week||command.special),count=services.filter(mine);
    const whom=count.length>3?count.length+' services':named(count.length?count:units);
    const next=[
      // The hours of a tour are often cut to exactly its departures, so more time around them can push one out.
      ...(departures?[]:lost).map(({service,was})=>quoted(service.name)+' loses start times with this. To keep them all, replace this proposal by one that '+
        'also has departures '+JSON.stringify(was.slice(0,48).map(fromMinute))+'.'),
      ...(left.length?['There was no room for '+left.length+' more services. Call this again for them: '+JSON.stringify(left.map(service=>service.id))+'.']:[]),
      ...(bare.length?['These services have no booking rules yet: '+JSON.stringify(bare.slice(0,20).map(service=>service.id))+
        '. Call this with for: services to make them bookable.']:[]),
      ...(fresh.length?['The booking form comes next: propose_booking_form.']:[]),
    ];
    return {kind:'proposal',draft:{
      area:'schedule',risk:'medium',steps:[...steps,...back.steps],
      title:departures?'Departures of '+whom+': '+clocks(times)
        :first?titleFor([first],null)+(count.length?', and booking rules of '+whom:''):titleFor(commands,whom),
      consequences:[
        (timed?'Customers can then only book inside these hours.':'This counts for new bookings.')+' Bookings you already have stay as they are.',
        ...(timed&&offers.some(({service})=>service.rental)?['For rentals these are the hours for pickup and return. '+
          'On a closed day nothing is picked up or returned, but a rental can run over it.']:[]),
        ...stays.map(({service,on})=>quoted(service.name)+' has its own hours and stays closed on '+joined(on)+'.'),
        ...(separate.length?[named(separate)+(separate.length===1?' then has its':' then have their')+
          ' own hours, which no longer change with those of the business.']:[]),
        ...(fresh.length?[named(fresh)+' can be booked as soon as the booking form is published.']:[]),
        ...offers.filter(({service,never})=>mine(service)&&never.length)
          .map(({service,never})=>quoted(service.name)+' still cannot be booked. '+never.join(' ')),
        ...(first&&bare.length?[named(bare)+(bare.length===1?' has':' have')+' no booking rules yet, so nobody can book '+
          (bare.length===1?'it.':'them.')]:[]),
        ...back.consequences,
      ],
      warnings:[
        ...offers.filter(({none})=>none.length).map(({service,none})=>'With these hours '+quoted(service.name)+' cannot be booked at all. '+none.join(' ')),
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
    .describe('Only for closing a business with rentals or a rental service: whether rented vehicles or items may stay out on these days. Ask the owner.'),
});
const proposeClosure=defineTool({
  name:'propose_closure',area:'schedule',access:'propose',available:port=>!!port.calendar,
  description:'Proposes to close the business or services for certain dates or hours, or to take units out for maintenance. '+
    'Use it for holidays, days off, private events and repairs, never propose_hours, because a closure leaves the booking forms online. '+
    'It cannot repeat: a day that is closed every week belongs in propose_hours, and every other date is named here. '+
    'It is refused while there are bookings in that time, which have to be moved or cancelled first. '+
    'With rentals it blocks every rental that includes one of these days, even one that only passes through them, '+
    'so ask the owner first whether rented vehicles may stay out.',
  input:ClosureInput,
  label:()=>'Drafting a closure',
  async run(input,context){
    const {what}=input,calendar=await context.planned.calendar(),zone=calendar.timezone,{services,resources}=calendar.inventory;
    if(what==='services'&&!input.service_ids)throw new CannotPropose('Say which services: give service_ids.');
    if(what==='units'&&!input.unit_ids)throw new CannotPropose('Say which units: give unit_ids.');
    if(what!=='services'&&input.service_ids||what!=='units'&&input.unit_ids)
      throw new CannotPropose('Give service_ids only with what: services, and unit_ids only with what: units.');
    const kind=input.kind??(what==='units'?'unavailable':'closure');
    if((what==='units')===(kind==='closure'))throw new CannotPropose(what==='units'?'For units choose maintenance or unavailable.'
      :'The business and its services can only be closed. For a repair name the unit with what: units.');
    const closed=what==='services'?chosen(services,input.service_ids!,'service'):[],units=what==='units'?chosen(resources,input.unit_ids!,'unit'):[];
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
      if(!to&&from.length>10)throw new CannotPropose('Say until when it is closed: give to.');
      return {from:moment(from,false),to:moment(to??from,true)};
    });
    const targets=what==='business'?[BUSINESS]:[...closed.map(theService),...units.map(theUnit)],count=targets.length*periods.length;
    if(count>20)throw new CannotPropose('One proposal can hold 20 closures, and this would be '+count+'. Split it.');
    const label=input.label?.trim()||BLOCKED[kind],commands:BlockCommand[]=targets.flatMap(target=>periods.map(period=>({...target,kind,...period,label})));
    Object.assign(commands[0]!,await firstEntry(context));
    for(const command of commands)refuseClash(await closureClash(context.planned,command));

    const texts=periods.map(({from,to})=>periodText(from,to,zone)),items=[...closed,...units];
    const whom=what==='business'?'the business':items.length>3?items.length+' '+what:named(items);
    const alone=services.filter(service=>service.active&&units.some(unit=>service.resourceId===unit.id));
    const firstEnd=periods.flatMap(({to})=>toInstant(to,zone)??[]).sort()[0];
    return {kind:'proposal',draft:{
      area:'schedule',risk:what==='units'?'low':'medium',steps:commands.map(command=>({kind:'calendar.block',command:command as unknown as Json})),
      title:(kind==='closure'?'Close '+whom:kind==='maintenance'?'Maintenance for '+whom:'Block '+whom)+': '+
        (texts.length>2?texts.length+' periods':texts.join('; ')),
      consequences:[
        rentals.length?'No rental that includes any of these days can be booked, not even one that only passes through them.'
          :what==='units'?'Nothing new is booked on '+whom+' in this time.':'Nobody can book anything that falls into this time, not even partly.',
        ...(alone.length?[named(alone)+' cannot be booked then, because '+(alone.length===1?'it needs':'they need')+' exactly this unit.']:[]),
        'Your booking forms stay online, and bookings outside this time stay as they are.',
      ],
      ...(firstEnd?{expiresAt:firstEnd}:{}),
    }};
  },
});

const proposeReopening=defineTool({
  name:'propose_reopening',area:'schedule',access:'propose',available:port=>!!port.calendar,
  description:'Proposes to remove a closure or maintenance, so that the time can be booked again. It takes the ids from get_schedule and always removes '+
    'the whole entry. To open only some of its days, remove it and propose a closure for the days that stay closed. '+
    'A weekly closed day is changed with propose_hours.',
  input:z.strictObject({closure_ids:z.array(id).min(1).max(20).describe('Ids of closures or maintenance from get_schedule.')}),
  label:()=>'Drafting a reopening',
  async run(input,context){
    const real=await context.business.calendar(),planned=await context.planned.calendar(),zone=real.timezone,ids=[...new Set(input.closure_ids)];
    const blocks=ids.map(wanted=>[...real.blocks,...planned.blocks].find(block=>block.id===wanted)??(()=>{
      throw new CannotPropose('There is no closure or maintenance with the id '+wanted+'. Look it up with get_schedule.');
    })());
    // Another closure can cover the same time.
    const others=planned.blocks.filter(other=>!ids.includes(other.id)&&blocks.some(block=>other.start<block.end&&other.end>block.start&&
      (other.scope==='business'||other.scope===block.scope&&other.targetId===block.targetId)));
    return {kind:'proposal',draft:{
      area:'schedule',risk:'medium',steps:ids.map(blockId=>({kind:'calendar.unblock',command:{blockId}})),
      title:'Open again: '+(blocks.length>2?blocks.length+' closures':blocks.map(block=>quoted(block.label)+', '+blockText(block,zone)).join('; ')),
      consequences:['Customers can book this time again, inside the opening hours.',...(others.length?['Part of it stays closed because of '+
        others.slice(0,3).map(other=>quoted(other.label)+' ('+blockText(other,zone)+')').join(', ')+'.']:[])],
    }};
  },
});

// ---- Looking things up --------------------------------------------------------

const EVENTS:Partial<Record<CalendarEvent['kind'],string>>={confirmed:'booked',completed:'done',pending:'waiting for payment',
  held:'checkout in progress',assignment:'reserved',job:'crew reserved'};
/** What happens on these days. A booking with a unit is two events, so they are put together. Without the names of customers. */
function agenda(calendar:OwnerCalendar,target:Target|null):object[]{
  const {timezone,inventory,date,days}=calendar,midnight=(day:string)=>toInstant(dayStart(day,timezone),timezone)!;
  const name=(list:readonly {id:string;name:string}[],wanted:string|null)=>list.find(item=>item.id===wanted)?.name;
  const together=new Map<string,CalendarEvent[]>();
  for(const event of calendar.events)if(EVENTS[event.kind]){
    const key=event.bookingId??event.id;
    together.set(key,[...together.get(key)??[],event]);
  }
  const jobs=[...together.values()].flatMap(events=>{
    const main=events.find(event=>event.kind!=='assignment')??events[0]!,unitId=events.find(event=>event.resourceId)?.resourceId??null;
    if(target&&(target.scope==='service'?main.serviceId!==target.targetId:unitId!==target.targetId))return [];
    const service=name(inventory.services,main.serviceId),unit=name(inventory.resources,unitId);
    return [{start:main.start,row:{from:toLocal(main.start,timezone),to:toLocal(main.end,timezone),
      what:events.some(event=>event.id.startsWith('overdue:'))?'return is overdue':EVENTS[main.kind],
      ...(service?{service}:{}),...(unit?{unit}:{}),...(main.quantity>1?{guests:main.quantity}:{}),
      // A checkout is no booking yet, so get_booking does not know it.
      ...(main.bookingId&&!['held','pending'].includes(main.kind)?{booking_id:main.bookingId}:{})}}];
  });
  const closed=calendar.blocks.filter(block=>block.start<midnight(addDays(date,days))&&block.end>midnight(date)&&
    (!target||block.scope==='business'||block.targetId===target.targetId)).map(block=>({start:block.start,row:closureRow(calendar,block)}));
  return [...jobs,...closed].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)).map(({row})=>row);
}
const closureRow=(calendar:OwnerCalendar,block:CalendarBlock)=>({id:block.id,what:block.kind,
  for:serviceIn(calendar,block)?.name??unitIn(calendar,block)?.name??'whole business',
  from:toLocal(block.start,calendar.timezone),to:toLocal(block.end,calendar.timezone),label:block.label});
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
      return {id:item.id,name:item.name,...(policy?{...hoursRow(calendar,theService(item)),rules:rulesRow(item,policy)}:{}),
        ...(problems.length?{cannot_be_booked:problems.join(' ')}:{})};
    }),{cursor:input.cursor,characters:11000});
    const unitRow=(item:InventoryResource)=>({id:item.id,name:item.name,...hoursRow(calendar,theUnit(item))});
    const special=resources.filter(item=>scheduleOf(calendar,theUnit(item))&&(!service||serves(service,item))).slice(0,20);
    const closures=pageOf(calendar.blocks.filter(block=>Date.parse(block.end)>Date.parse(calendar.now)&&
      (!target||block.scope==='business'||block.targetId===target.targetId||
        !!service&&resources.some(item=>item.id===block.targetId&&serves(service,item))))
      .sort((a,b)=>a.start.localeCompare(b.start)).map(block=>closureRow(calendar,block)),{size:40,characters:4000});
    return {kind:'result',data:{time_zone:calendar.timezone,
      business:scheduleOf(calendar,BUSINESS)?hoursRow(calendar,BUSINESS):'No opening hours yet, so nothing can be booked.',
      ...(unit?{unit:unitRow(unit)}:{services:list.rows,...(list.next?{shown:list.shown,total:list.total,next:list.next}:{}),
        ...(special.length?{units_with_own_hours:special.map(unitRow)}:{})}),
      closures:closures.rows,...(closures.next?{more_closures:closures.total-closures.shown}:{}),...waitingFor(context,'calendar.')}};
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
    const waiting=waitingFor(context,'calendar.','inventory.','bookings.action'),never=unbookable(today,service);
    const about={service:service.name,time_zone:zone,...(rental?{rented_for:durationLabel(rental.periodMinutes*periods)}:tour?{guests:quantity}:{})};
    if(never.length)return {kind:'result',data:{...about,cannot_be_booked:never.join(' '),...waiting}};
    const days=input.time?1:input.days??1,{calendar,complete}=await calendarUntil(context.business,service,input.date,days,periods);
    // The times are right, but nobody can choose one while the form is offline.
    const form=context.port.snapshot?await context.business.form(service.id):undefined,online=form===undefined||form?.versionId&&form.current;
    const notes=[...(online?[]:['Its booking form is not online, so customers cannot book these times yet.']),
      ...(complete?[]:['For a rental this long only the next six weeks of bookings were looked at. Ask again with a time to be sure.'])];
    const rest={...(notes.length?{note:notes.join(' ')}:{}),...waiting};
    const left=(options:readonly {remaining:number}[])=>
      seats?{places_left:Math.max(...options.map(option=>option.remaining))}:rental?{units_free:options.length}:{};
    const starts=(date:string)=>port.departures(calendar,{serviceId:service.id,date,quantity,periods}).map(({start,options})=>{
      const at=toLocal(start,zone).slice(11);
      return seats||rental?{at,...left(options)}:at;
    });
    if(input.time){
      const local=input.date+'T'+input.time,start=toInstant(local,zone);
      if(!start)throw new CannotPropose(clockProblem(local,zone));
      const query={serviceId:service.id,start,quantity,periods,resourceId:null},{end,options}=await port.check(query);
      const units=options.flatMap(option=>resources.find(item=>item.id===option.resourceId)?.name??[]);
      return {kind:'result',data:{...about,start:local,end:toLocal(end,zone),free:options.length>0,...(options.length
        ?{...left(options),...(units.length?{units:units.slice(0,20)}:{})}
        :{why:port.obstacle(calendar,query)??'The server says it is not free, without a reason.',
          other_starts_that_day:starts(input.date).slice(0,40)}),...rest}};
    }
    return {kind:'result',data:{...about,days:Array.from({length:days},(_,index)=>addDays(input.date,index)).map(date=>{
      const list=starts(date);
      return {date,day:dayName(weekdayOf(date)),starts:list,...(list.length?{}:{why:reasonsOn(port,calendar,service,date,quantity,periods)})};
    }),...rest}};
  },
});

export const schedule:AreaModule={
  kinds:[saveSchedule,addBlock,removeBlock],
  tools:[getSchedule,checkAvailability,proposeHours,proposeClosure,proposeReopening],
};
