import type {Pool,PoolClient} from 'pg';
import {CalendarCheck,CalendarProof,isTourDateClosure,OwnerCalendar,TenantId,tourDateLimits,type CalendarSchedule,type CalendarEvent,
  type InventoryService,type InventoryResource} from '@lumin/contracts';
import {dateLabel,durationLabel,timeLabel} from '@lumin/assistant/src/time';
import {createAvailabilityEngine,localMinuteToUtcMs} from '@lumin/core';
import {overlaps,resourceAvailability} from '@lumin/resources';
import {calendarServicePolicy,readCalendarSnapshot} from './owner-calendar';
import {FlowError} from './repository';

const minute=60_000,day=1440*minute;
const iso=(epoch:number)=>new Date(epoch).toISOString();
const engine=createAvailabilityEngine();
type Policy=NonNullable<CalendarSchedule['policy']>;
type Option=CalendarProof['options'][number];
type Span={start:number;end:number};
type Wall=ReturnType<ReturnType<typeof localClock>['wall']>;

/** Tenant wall clock. UTC requests that map to a repeated local minute cannot
 * silently pick one of two departures. A missing local boundary is closed. */
function localClock(zone:string){
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,hourCycle:'h23',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  const wall=(utc:number)=>{
    const parts=Object.fromEntries(formatter.formatToParts(utc).map(p=>[p.type,p.value]));
    const midnight=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day));
    const clock=Number(parts.hour)*60+Number(parts.minute);
    return {midnight,clock,weekday:new Date(midnight).getUTCDay(),date:iso(midnight).slice(0,10),
      value:midnight+clock*minute};
  };
  function unambiguous(utc:number){
    const value=wall(utc).value;
    for(const sample of [utc-day,utc+day]){
      const alternative=value-(wall(sample).value-sample);
      if(alternative!==utc&&wall(alternative).value===value)return false;
    }
    return true;
  }
  function windowAt(schedule:CalendarSchedule,utc:number){
    const {midnight,weekday,date}=wall(utc);
    const span=schedule.special.find(v=>v.date===date)??schedule.windows.find(v=>v.weekday===weekday);
    if(!span)return schedule.scope!=='business'&&!schedule.windows.length?'inherit':null;
    const d=new Date(midnight);
    const boundary=(m:number)=>{
      const time=localMinuteToUtcMs(zone,d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate(),m);
      return wall(time).value===midnight+minute*m&&unambiguous(time)?time:NaN;
    };
    const from=boundary(span.startMinute),to=boundary(span.endMinute);
    return from<to?{from,to}:null;
  }
  function includes(schedule:CalendarSchedule,utc:number,allowEnd=false){
    const w=windowAt(schedule,utc);
    return w==='inherit'||!!w&&utc>=w.from&&(allowEnd?utc<=w.to:utc<w.to);
  }
  /** The first moment that is not open, or null when all of it is. */
  function gap(schedule:CalendarSchedule,start:number,end:number):number|null{
    // Walk contiguous day boundaries, not just the first occupied minute.
    for(let cursor=start;cursor<end;){
      const window=windowAt(schedule,cursor);
      if(!window)return cursor;
      if(window==='inherit'){
        const tomorrow=new Date(wall(cursor).midnight+day);
        const next=localMinuteToUtcMs(zone,tomorrow.getUTCFullYear(),tomorrow.getUTCMonth()+1,tomorrow.getUTCDate(),0);
        if(!(next>cursor))return cursor;
        cursor=next;
      }else{
        if(cursor<window.from||cursor>=window.to)return cursor;
        cursor=window.to;
      }
    }
    return null;
  }
  return {wall,unambiguous,gap,includes,windowAt};
}

function onGrid(calendar:OwnerCalendar,s:InventoryService,start:string,policy:Policy,schedule:CalendarSchedule){
  const tenantId=calendar.tenantId,serviceId=s.id;
  // The core engine decides lead time, horizon and slot grid. Intersections,
  // elapsed duration, occupied intervals and units are additional requirements.
  return engine.isSlotAvailable({
    tenantTimezone:calendar.timezone,serviceId,policy,now:calendar.now,from:start,to:start,durationMinutes:1,
    existing:[],rules:schedule.windows.map(w=>({...w,id:serviceId,tenantId,serviceId,capacity:1})),
    overrides:schedule.special.map(w=>({...w,id:serviceId,tenantId,serviceId,kind:'open',capacity:1})),
  },start);
}

const counted=(event:CalendarEvent)=>['confirmed','pending','held','completed','assignment','job'].includes(event.kind);
function units(s:InventoryService,q:CalendarCheck){return s.mode==='SCHEDULED_CAPACITY'?q.quantity:1;}
function matchesResource(s:InventoryService,r:InventoryResource){
  return (s.resourceId===r.id||!!s.categoryId&&s.categoryId===r.categoryId)&&(!s.locationId||r.locationId===s.locationId);
}

/** `bound` are the bookings that have a unit. It is the same for every unit that is asked about. */
function availableUnits(calendar:OwnerCalendar,s:InventoryService,policy:Policy,r:InventoryResource|null,start:string,end:string,
  bound:ReadonlySet<string>){
  const hit=(e:CalendarEvent)=>counted(e)&&overlaps(e.start,e.end,start,end);
  const shared=s.mode==='SCHEDULED_CAPACITY',rental=s.mode==='DATE_RANGE_RESOURCE';
  const max=shared?Math.min(policy.capacity,s.capacity):policy.capacity;
  let remaining=max;
  if(!rental){
    for(const e of calendar.events){
      if(!e.resourceId&&e.serviceId===s.id&&hit(e))remaining-=e.quantity||max;
    }
    if(remaining<=0)return 0;
  }
  if(!r)return remaining;
  const rows=calendar.events.filter(e=>{
    if(e.resourceId)return e.resourceId===r.id&&hit(e);
    // Existing bookings without an allocation must not silently free a
    // mandatory resource. A missing category allocation cannot prove a unit.
    if(e.bookingId&&bound.has(e.bookingId)||!hit(e))return false;
    const owner=calendar.inventory.services.find(item=>item.id===e.serviceId);
    return !!owner&&matchesResource(owner,r);
  });
  const available=resourceAvailability({
    id:r.id,tenantId:calendar.tenantId,name:r.name,kind:'generic',mode:r.mode,capacity:r.capacity,active:r.active&&!r.maintenance,
  },rows.map(e=>({
    id:e.id,tenantId:calendar.tenantId,resourceId:r.id,bookingId:e.bookingId??e.id,
    // The database projection already excludes expired and released holds.
    // Treat each remaining claim as occupied at this snapshot's instant.
    status:'consumed' as const,slotStart:e.start,slotEnd:e.end,expiresAt:e.end,quantity:e.quantity||r.capacity,
  })),{start,end},calendar.now);
  return rental?available:Math.min(remaining,available);
}

function interval(q:CalendarCheck,service:InventoryService){
  const start=Date.parse(q.start),rental=service.rental;
  const duration=rental?rental.periodMinutes*q.periods:service.durationMinutes;
  const end=start+duration*minute;
  if(!Number.isSafeInteger(end)||end>=Date.UTC(9999,0,1)||end<=start)throw new FlowError('INVALID_REQUEST');
  return {start,end};
}

function occupancy(requested:Span,policy:Policy,s:InventoryService,r:InventoryResource|null){
  const occupiedStart=requested.start-(policy.prepMinutes+policy.travelMinutes)*minute;
  const occupiedEnd=requested.end+(policy.cleanupMinutes+policy.travelMinutes+
    Math.max(s.turnaroundMinutes,r?.turnaroundMinutes??0))*minute;
  return {resourceId:r?.id??null,occupiedStart:iso(occupiedStart),occupiedEnd:iso(occupiedEnd)};
}

/** What is in the way, for the owner. Written only when somebody asks, not for every slot a customer looks at. */
type Why=()=>string;
const quoted=(name:string)=>'"'+name+'"';
const weekdays=['Sundays','Mondays','Tuesdays','Wednesdays','Thursdays','Fridays','Saturdays'];
const plurals:Partial<Record<InventoryResource['kind'],string>>={vessel:'boats',atv:'ATVs',equipment:'units',other:'units'};
const monthDay=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
/** `9:00 AM to 5:00 PM on Fridays`, or null on a day without hours. */
function hoursOn(schedule:CalendarSchedule,{date,weekday,midnight}:Wall):string|null{
  const special=schedule.special.find(w=>w.date===date),span=special??schedule.windows.find(w=>w.weekday===weekday);
  return span?timeLabel(span.startMinute)+' to '+timeLabel(span.endMinute)+' on '+
    (special?monthDay.format(midnight):weekdays[weekday]):null;
}
/** `Dec 24 to Dec 26` for whole days, otherwise with the times. */
function period(from:Wall,to:Wall):string{
  const [last,until]=to.clock?[to.midnight,to.clock]:[to.midnight-day,1440];
  const first=monthDay.format(from.midnight),end=from.midnight===last?'':monthDay.format(last);
  if(!from.clock&&until===1440)return first+(end&&' to '+end);
  return first+', '+timeLabel(from.clock)+' to '+(end&&end+', ')+timeLabel(until);
}

/** What is on a calendar, with the times as numbers. Reading them again for every start time and unit takes longer than all the rest. */
const timed=(calendar:OwnerCalendar)=>calendar.events.map(event=>
  ({event,booking:event.bookingId??event.id,from:Date.parse(event.start),to:Date.parse(event.end)}));

/** One walk through every rule. It says whether a request fits, and why not if it does not. */
function prove(calendar:OwnerCalendar,q:CalendarCheck,service:InventoryService,events=timed(calendar)):{proof:CalendarProof;why:Why|null}{
  const asked=interval(q,service),{start,end}=asked,rental=service.rental,{inventory}=calendar;
  const proof:CalendarProof={tenantId:calendar.tenantId,serviceId:service.id,start:q.start,end:iso(end),quantity:q.quantity,
    periods:q.periods,revision:calendar.revision,inventoryRevision:calendar.inventory.revision,timezone:calendar.timezone,options:[]};
  const no=(why:Why)=>({proof,why}),name=quoted(service.name);
  const nameOf=(list:readonly {id:string;name:string}[],id:string|null)=>quoted(list.find(item=>item.id===id)?.name??'');
  const enabledLocation=(id:string|null)=>!id||inventory.locations.some(l=>l.id===id&&l.active);
  const policy=calendarServicePolicy(calendar,service);
  const business=calendar.schedules.find(s=>s.scope==='business');
  const schedule=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===service.id);
  if(!business)return no(()=>'The business has no opening hours yet.');
  if(!schedule||!policy)return no(()=>name+' has no booking hours yet.');
  if(!service.active)return no(()=>name+' is switched off.');
  if(!enabledLocation(service.locationId))return no(()=>'The location '+nameOf(inventory.locations,service.locationId)+' is switched off.');
  if(rental&&q.periods<rental.minPeriods)return no(()=>'The shortest rental is '+durationLabel(rental.minPeriods*rental.periodMinutes)+'.');
  if(rental&&q.periods>rental.maxPeriods)return no(()=>'The longest rental is '+durationLabel(rental.maxPeriods*rental.periodMinutes)+'.');
  if(!rental&&q.periods!==1)return no(()=>name+' always takes '+durationLabel(service.durationMinutes)+'. Only rentals can be longer.');
  if(q.quantity>service.capacity)return no(()=>service.capacity===1?name+' is booked one at a time.':
    'One booking can have at most '+service.capacity+' guests.');
  if(service.categoryId&&!inventory.categories.some(c=>c.id===service.categoryId&&c.active))
    return no(()=>'The category '+nameOf(inventory.categories,service.categoryId)+' is switched off.');
  const clock=localClock(calendar.timezone),wall=clock.wall(start);
  const clockChange=(utc:number)=>'The clock changes on '+monthDay.format(clock.wall(utc).midnight)+
    '. Opening hours and bookings cannot begin or end during the change.';
  if(!clock.unambiguous(start)||!clock.unambiguous(end))return no(()=>clockChange(clock.unambiguous(start)?end:start));
  /** `at` is the first moment outside these hours. It can be in the time that is needed before or after the booking. */
  function outside(h:CalendarSchedule,at:number,occupied:Span,unit:InventoryResource|null):string{
    const then=clock.wall(at),hours=hoursOn(h,then),window=clock.windowAt(h,at);
    if(window==='inherit'||hours&&!window)return clockChange(at);
    const who=h.scope==='business'?'The business':h.scope==='service'?name:quoted(unit?.name??'');
    const [open,closed]=h.scope==='business'?[' is open ',' is closed']:[' is available ',' is not available'];
    const usual=hours?open+hours+'.':closed+' on '+weekdays[then.weekday]+'.';
    if(at===start)return who+(hours?closed+' then. It':'')+usual;
    const label=(utc:number)=>timeLabel(clock.wall(utc).clock);
    const extra=(time:number,side:string)=>time?'With the '+durationLabel(time/minute)+' '+side+' it, this':'This';
    const reach=rental?'It would come back on '+monthDay.format(then.midnight)+' at '+label(end):
      at<start?extra(start-occupied.start,'before')+' begins at '+label(occupied.start):
        extra(occupied.end-end,'after')+' takes until '+label(occupied.end);
    return reach+'. '+who+usual;
  }
  const grid=schedule.windows.length||schedule.special.some(w=>w.date===wall.date)?schedule:business;
  // A nonexistent DST wall time can normalize to a real instant on another
  // grid. Check the actual wall minute before asking the availability engine.
  const opening=grid.special.find(w=>w.date===wall.date)??grid.windows.find(w=>w.weekday===wall.weekday);
  if(!opening||wall.clock<opening.startMinute||wall.clock>=opening.endMinute)return no(()=>outside(grid,start,asked,null));
  if((wall.clock-opening.startMinute)%policy.slotIntervalMinutes!==0)return no(()=>'Start times are every '+
    durationLabel(policy.slotIntervalMinutes).replace(/^1 (\w+)$/,'$1')+' from '+timeLabel(opening.startMinute)+'.');
  const now=Date.parse(calendar.now);
  if(start<now+policy.leadTimeMinutes*minute)return no(()=>start<now?'This time has already passed.':
    'Bookings need '+durationLabel(policy.leadTimeMinutes)+' notice.');
  if(start>now+policy.horizonDays*day)return no(()=>'Bookings are possible up to '+durationLabel(policy.horizonDays*1440)+' ahead.');
  if(!onGrid(calendar,service,q.start,policy,grid))return no(()=>clockChange(start));
  const resourceBound=!!(service.categoryId||service.resourceId);
  const candidates:(InventoryResource|null)[]=resourceBound?
    inventory.resources.filter(r=>matchesResource(service,r)&&(!q.resourceId||q.resourceId===r.id)):
    q.resourceId?[]:[null];
  // Only what touches this time can be in the way. A booking and the unit it has are two events that belong together.
  const turnaroundMinutes=Math.max(service.turnaroundMinutes,...candidates.map(r=>r?.turnaroundMinutes??0));
  const widest=occupancy(asked,policy,{...service,turnaroundMinutes},null),first=Date.parse(widest.occupiedStart),last=Date.parse(widest.occupiedEnd);
  const touching=new Set(events.flatMap(({booking,from,to})=>from>last||to<first?[]:[booking]));
  calendar={...calendar,events:events.flatMap(({event,booking})=>touching.has(booking)?[event]:[])};
  const bound=new Set(calendar.events.flatMap(e=>e.resourceId&&counted(e)&&e.bookingId?[e.bookingId]:[]));
  // The higher the rule, the further a unit came. `own` reasons say nothing about the other units.
  const refused:{rule:number;own:boolean;unit:InventoryResource|null;why:Why}[]=[];
  for(const r of candidates){
    const refuse=(rule:number,own:boolean,why:Why)=>{refused.push({rule,own,unit:r,why});};
    if(r&&(!r.active||r.maintenance||!enabledLocation(r.locationId))){
      refuse(1,true,()=>quoted(r.name)+(!r.active?' is switched off.':r.maintenance?' is in maintenance.':
        ' is at '+nameOf(inventory.locations,r.locationId)+', which is switched off.'));
      continue;
    }
    if((rental||service.mode==='EXCLUSIVE_RESOURCE_SLOT')&&r?.mode!=='exclusive'||
       service.mode==='SCHEDULED_CAPACITY'&&r?.mode!=='pooled'){
      refuse(2,true,()=>r?quoted(r.name)+' cannot be used for '+name+'.':name+' has no unit yet.');
      continue;
    }
    const span=occupancy(asked,policy,service,r);
    const occupied={start:Date.parse(span.occupiedStart),end:Date.parse(span.occupiedEnd)};
    if(occupied.start<now){
      refuse(3,false,()=>'It is too late for this time. The '+durationLabel((start-occupied.start)/minute)+
        ' before it are needed for preparation and travel.');
      continue;
    }
    const hours=[business,schedule,...calendar.schedules.filter(v=>v.scope==='resource'&&v.targetId===r?.id)];
    // Rental handovers must fit operating hours. Between handovers the
    // physical unit remains occupied overnight, including all intervening days.
    const gap=(h:CalendarSchedule)=>!rental?clock.gap(h,occupied.start,occupied.end):
      !clock.includes(h,start)?start:!clock.includes(h,end,true)?end:null;
    const shut=hours.find(h=>gap(h)!==null);
    if(shut){refuse(4,shut.scope==='resource',()=>outside(shut,gap(shut)!,occupied,r));continue;}
    const from=span.occupiedStart,to=span.occupiedEnd;
    const block=calendar.blocks.find(b=>(b.scope==='business'||b.scope==='service'&&b.targetId===service.id||
      b.scope==='resource'&&b.targetId===r?.id)&&overlaps(b.start,b.end,from,to));
    if(block){
      // The owner knows the package dates, not the two closures that keep them.
      const [before,after]=isTourDateClosure(block)?tourDateLimits(calendar.blocks,service.id):[];
      if(before&&after){
        const midnight=(time:string)=>clock.wall(Date.parse(time)).midnight,on=(utc:number)=>dateLabel(iso(utc).slice(0,10));
        refuse(5,false,()=>name+' can only be booked for '+on(midnight(before.end))+' to '+on(midnight(after.start)-day)+'. The whole trip has to fit between these dates.');
        continue;
      }
      refuse(5,block.scope==='resource',()=>(block.scope==='business'?'Closed: ':(block.scope==='service'?name:quoted(r!.name))+
        (block.kind==='maintenance'?' is in maintenance: ':' is not available: '))+
        block.label+', '+period(clock.wall(Date.parse(block.start)),clock.wall(Date.parse(block.end)))+'.');
      continue;
    }
    const remaining=availableUnits(calendar,service,policy,r,from,to,bound);
    if(remaining>=units(service,q)){proof.options.push({...span,remaining});continue;}
    if(service.mode==='SCHEDULED_CAPACITY')refuse(6,false,()=>!remaining?'No places are left.':
      'Only '+remaining+(remaining===1?' place is':' places are')+' left.');
    // A unit that is free itself does not help when the offering takes no more bookings at once.
    else if(!r||availableUnits(calendar,service,{...policy,capacity:Number.MAX_SAFE_INTEGER},r,from,to,bound))
      refuse(7,false,()=>name+' is fully booked then: '+policy.capacity+' of '+policy.capacity+' at the same time.');
    else refuse(6,true,()=>{
      const count=(list:(InventoryResource|null)[])=>list.reduce((sum,unit)=>sum+unit!.capacity,0),all=count(candidates);
      const busy=count(refused.filter(item=>item.rule===6).map(item=>item.unit)),kind=plurals[r.kind]??r.kind+'s';
      return q.resourceId?quoted(r.name)+' is busy then.':busy===all?'All '+kind+' are busy then: '+busy+' of '+all+'.':
        busy+' of '+all+' '+kind+(busy===1?' is':' are')+' busy then.';
    });
  }
  if(proof.options.length)return {proof,why:null};
  return no(()=>{
    const units=refused.sort((a,b)=>b.rule-a.rule),reasons=[...new Set(units.slice(0,units[0]?.own?undefined:1).map(item=>item.why()))];
    if(reasons.length>3)return reasons.slice(0,3).join(' ')+' '+(reasons.length-3)+' more cannot be used either.';
    return reasons.join(' ')||(q.resourceId?nameOf(inventory.resources,q.resourceId)+' cannot be used for '+name+'.':name+' has no unit yet.');
  });
}

/** Why a request does not fit, for the owner. Null exactly when `checkCalendarAllocation` finds room in the same calendar.
 * Like `calendarDepartures` it takes the calendar as it is, because it is asked once for every start time of a day. */
export function calendarObstacle(calendar:OwnerCalendar,request:CalendarCheck):string|null{
  const query=CalendarCheck.safeParse(request);
  if(!query.success)throw new FlowError('INVALID_REQUEST');
  const service=calendar.inventory.services.find(s=>s.id===query.data.serviceId);
  if(!service)throw new FlowError('NOT_AVAILABLE');
  if(service.mode==='RESERVATION_GROUP')return quoted(service.name)+' is only the outline of a combined trip. It cannot be booked.';
  return prove(calendar,query.data,service).why?.()??null;
}

/** The owner's calendar shows a booking from its start to its end. Its crew or unit is taken for longer, because of
 * preparation, travel, cleaning and turnaround. The database adds that time only for its own check. This adds it to
 * a calendar that was read for the owner, so that both say the same about what is free. */
export function withOccupancy(calendar:OwnerCalendar):OwnerCalendar{
  const unitsOf=new Map<string,Set<string>>();
  for(const {bookingId,resourceId} of calendar.events)
    if(bookingId&&resourceId)unitsOf.set(bookingId,(unitsOf.get(bookingId)??new Set()).add(resourceId));
  return {...calendar,events:calendar.events.map(event=>{
    const service=calendar.inventory.services.find(s=>s.id===event.serviceId),policy=service&&calendarServicePolicy(calendar,service);
    // The row of an assigned unit has all of its time already.
    if(!policy||!event.bookingId||event.resourceId||!['held','pending','confirmed','completed'].includes(event.kind))return event;
    const assigned=unitsOf.get(event.bookingId);
    const slowest=calendar.inventory.resources.filter(r=>assigned?assigned.has(r.id):matchesResource(service,r))
      .sort((a,b)=>b.turnaroundMinutes-a.turnaroundMinutes)[0]??null;
    const {occupiedStart,occupiedEnd}=occupancy({start:Date.parse(event.start),end:Date.parse(event.end)},policy,service,slowest);
    return {...event,start:occupiedStart,end:occupiedEnd};
  })};
}

/** Enumerate the same server schedule used at allocation. Never normalize
 * nonexistent local times or expose two choices for a repeated wall minute. */
export function calendarDepartures(calendar:OwnerCalendar,service:InventoryService,date:string,
  quantity:number,periods:number):CalendarProof[]{
  const policy=calendarServicePolicy(calendar,service);
  const schedule=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===service.id);
  const business=calendar.schedules.find(s=>s.scope==='business');
  if(!schedule||!business||!policy)return [];
  const grid=schedule.windows.length||schedule.special.some(w=>w.date===date)?schedule:business;
  const d=new Date(date+'T00:00:00Z');
  const window=grid.special.find(w=>w.date===date)??grid.windows.find(w=>w.weekday===d.getUTCDay());
  if(!window)return [];
  const result:CalendarProof[]=[],clock=localClock(calendar.timezone),events=timed(calendar);
  for(let m=window.startMinute;m<window.endMinute;m+=policy.slotIntervalMinutes){
    const time=localMinuteToUtcMs(calendar.timezone,d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate(),m);
    if(!Number.isFinite(time)||clock.wall(time).value!==d.getTime()+m*minute)continue;
    const q=CalendarCheck.parse({serviceId:service.id,start:iso(time),periods,quantity,resourceId:null});
    const {proof}=prove(calendar,q,service,events);
    if(proof.options.length)result.push(CalendarProof.parse(proof));
  }
  return result;
}

/** What was found out about a calendar, null when it is not a valid one. Every start time and unit asks for the same one, and checking it takes long. */
const checked=new WeakMap<OwnerCalendar,{calendar:OwnerCalendar;events:ReturnType<typeof timed>}|null>();
/** A calendar that was asked about once must not be changed afterwards. Whoever needs another one makes a copy. */
export function checkCalendarAllocation(input:OwnerCalendar,request:CalendarCheck):CalendarProof{
  const query=CalendarCheck.safeParse(request);
  if(!checked.has(input)){
    const {data}=OwnerCalendar.safeParse(input);
    checked.set(input,data?{calendar:data,events:timed(data)}:null);
  }
  const current=checked.get(input);
  if(!query.success)throw new FlowError('INVALID_REQUEST');
  if(!current)throw new FlowError('INTERNAL_ERROR');
  const service=current.calendar.inventory.services.find(s=>s.id===query.data.serviceId);
  if(!service||service.mode==='RESERVATION_GROUP')throw new FlowError('NOT_AVAILABLE');
  return CalendarProof.parse(prove(current.calendar,query.data,service,current.events).proof);
}

export type CalendarHold={
  bookingId:string;serviceId:string;resourceId:string|null;holdId:string;reservationId:string|null;
  quantity:number;occupiedStart:string;occupiedEnd:string;expiresAt:string;
};

async function existing(client:PoolClient,tenant:string,bookingId:string){
  const {rows}=await client.query(
    "select id,service_id as service, null::uuid as resource,slot_start as start,slot_end as finish,"+
    " status='active' and expires_at>clock_timestamp() as live,expires_at as expiry,1 as quantity"+
    " from public.capacity_holds where tenant_id=$1 and booking_id=$2"+
    " union all select id,null,resource_id,slot_start,slot_end,status='held' and expires_at>clock_timestamp(),expires_at,quantity"+
    " from public.resource_reservations where tenant_id=$1 and booking_id=$2",[tenant,bookingId]);
  return rows;
}

function receipt(rows:Awaited<ReturnType<typeof existing>>,bookingId:string,s:InventoryService,q:CalendarCheck,
  end:string,chosen:Omit<Option,'remaining'>):CalendarHold{
  const capacity=rows.find(row=>row.service===s.id);
  const reservation=chosen.resourceId?rows.find(row=>row.resource===chosen.resourceId):null;
  if(rows.length!==Number(!s.rental)+Number(!!chosen.resourceId)||!rows.length||rows.some(row=>!row.live)
    ||(!s.rental&&(!capacity||iso(+capacity.start)!==q.start||iso(+capacity.finish)!==end))
    ||(chosen.resourceId&&(!reservation||reservation.quantity!==units(s,q)||
       iso(+reservation.start)!==chosen.occupiedStart||iso(+reservation.finish)!==chosen.occupiedEnd)))
    throw new FlowError('CONFLICT');
  return {bookingId,serviceId:s.id,resourceId:chosen.resourceId,quantity:q.quantity,
    holdId:(capacity??reservation).id,reservationId:reservation?.id??null,
    occupiedStart:chosen.occupiedStart,occupiedEnd:chosen.occupiedEnd,expiresAt:iso(Math.min(...rows.map(r=>+r.expiry)))};
}

export async function assertLiveCalendarHold(client:PoolClient,calendar:OwnerCalendar,q:CalendarCheck,hold:CalendarHold){
  const service=calendar.inventory.services.find(s=>s.id===q.serviceId);
  if(!service||hold.serviceId!==service.id||hold.resourceId!==q.resourceId||hold.quantity!==q.quantity)
    throw new FlowError('CONFLICT');
  const rows=await existing(client,calendar.tenantId,hold.bookingId);
  const actual=receipt(rows,hold.bookingId,service,q,iso(interval(q,service).end),hold);
  if(actual.holdId!==hold.holdId||actual.reservationId!==hold.reservationId||actual.expiresAt!==hold.expiresAt)
    throw new FlowError('CONFLICT');
}

/** Internal allocation only, never an HTTP booking/charge/confirmation route.
 * The actor must own this tenant and the trusted booking must already exist.
 * One transaction covers fresh schedules, booking identity, capacity and unit.
 * Replay can read a matching live claim only. It never revives an expired row. */
export async function holdCalendarAllocation(pool:Pool,actor:string,tenant:string,bookingId:string,input:CalendarCheck):Promise<CalendarHold>{
  const parsed=CalendarCheck.safeParse(input);
  if(!parsed.success||![actor,tenant,bookingId].every(id=>TenantId.safeParse(id).success))throw new FlowError('INVALID_REQUEST');
  actor=actor.toLowerCase();tenant=tenant.toLowerCase();bookingId=bookingId.toLowerCase();
  const q=parsed.data,client=await pool.connect();
  let discard=false;
  try{
    await client.query("begin isolation level read committed;set local role service_role;set local lock_timeout='3s';set local statement_timeout='6s'");
    // Match the 0022 service lock even for different starts inside one window.
    // The snapshot also serializes on the same tenant as inventory/calendar edits.
    await client.query("select pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||$1||':'||$2,0))",[tenant,q.serviceId]);
    const calendar=await readCalendarSnapshot(client,actor,tenant,null,7,q);
    if(calendar.tenantId!==tenant)throw new FlowError('NOT_AVAILABLE');
    const result=await allocateCalendarHold(client,calendar,bookingId,q);
    await client.query('commit');
    return result;
  }catch(error){
    try{await client.query('rollback');}catch{discard=true;}
    if(error instanceof FlowError)throw error;
    const code=(error as {code?:string})?.code;
    throw new FlowError(code==='42501'?'FORBIDDEN':code==='0A000'||code==='P0002'?'NOT_AVAILABLE':code==='22023'?'INVALID_REQUEST':
      ['40001','40P01','55P03','23505','23503'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
  }finally{client.release(discard);}
}

/** Caller must hold the service and tenant locks and supply a fresh, complete
 * occupancy projection. The owner allocator and customer checkout share all
 * capacity, quantity, interval and replay checks here. */
export async function allocateCalendarHold(client:PoolClient,calendar:OwnerCalendar,bookingId:string,q:CalendarCheck):Promise<CalendarHold>{
  const tenant=calendar.tenantId;
  const service=calendar.inventory.services.find(s=>s.id===q.serviceId);
  if(!service)throw new FlowError('NOT_AVAILABLE');
  const prior=await existing(client,tenant,bookingId);
  const allocated=prior.find(r=>r.resource)?.resource;
  if(allocated&&q.resourceId&&allocated!==q.resourceId)throw new FlowError('CONFLICT');
  if(prior.some(r=>!r.live))throw new FlowError('CONFLICT');
  const requested=interval(q,service),end=iso(requested.end);
  const booking=(await client.query(
    "select b.selection from public.bookings b where b.tenant_id=$1 and b.id=$2 and b.state='draft' and b.payment_id is null"+
    " and b.slot_start=$3::timestamptz and b.slot_end=$4::timestamptz and not exists"+
    " (select 1 from public.payment_reviews p where p.tenant_id=b.tenant_id and p.booking_id=b.id) for update of b",
    [tenant,bookingId,q.start,end])).rows[0];
  const selection=booking?.selection;
  const guests=service.mode==='SCHEDULED_CAPACITY'||service.mode==='EXCLUSIVE_RESOURCE_SLOT';
  if(!selection||selection.serviceId!==service.id||q.quantity>service.capacity||
     (guests&&selection.answers?.guests?.quantity!==q.quantity)||
     (service.rental?selection.rentalPeriods!==q.periods:q.periods!==1))throw new FlowError('CONFLICT');
  const policy=calendarServicePolicy(calendar,service);
  if(!policy)throw new FlowError('NOT_AVAILABLE');
  let chosen:Omit<Option,'remaining'>;
  if(prior.length){
    // A lost acknowledgement can be recovered after the lead-time cutoff.
    // Verify the actual live rows and original bound unit, without checking
    // whether a NEW hold would still be permitted or extending either TTL.
    const unit=calendar.inventory.resources.find(r=>r.id===allocated)??null;
    if(!!(service.resourceId||service.categoryId)!==!!allocated||(q.resourceId&&q.resourceId!==allocated)||
      (allocated&&(!unit||!matchesResource(service,unit))))throw new FlowError('CONFLICT');
    chosen=occupancy(requested,policy,service,unit);
  }else{
    const available=checkCalendarAllocation(calendar,q).options[0];
    if(!available)throw new FlowError('NOT_AVAILABLE');
    chosen=available;
    if(!service.rental){
      const claim=await client.query("select * from public.reserve_capacity($1,$2,$3,$4,$5,$6,interval '10 minutes')",
        [tenant,service.id,q.start,end,bookingId,policy.capacity]);
      if(claim.rows[0]?.result!=='GRANTED'||claim.rows[0].hold_status!=='active')throw new FlowError('NOT_AVAILABLE');
    }
    if(chosen.resourceId){
      const claim=await client.query("select * from lumin.reserve_resource_quantity($1,$2,$3,$4,$5,interval '10 minutes',$6)",
        [tenant,chosen.resourceId,chosen.occupiedStart,chosen.occupiedEnd,bookingId,units(service,q)]);
      if(claim.rows[0]?.result!=='GRANTED'||claim.rows[0].reservation_status!=='held')throw new FlowError('NOT_AVAILABLE');
    }
  }
  const result=receipt(await existing(client,tenant,bookingId),bookingId,service,q,end,chosen);
  return result;
}
