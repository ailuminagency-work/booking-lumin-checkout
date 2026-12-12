import type {Pool,PoolClient} from 'pg';
import {CalendarCheck,CalendarProof,OwnerCalendar,TenantId,type CalendarSchedule,type CalendarEvent,
  type InventoryService,type InventoryResource} from '@lumin/contracts';
import {createAvailabilityEngine,localMinuteToUtcMs} from '@lumin/core';
import {overlaps,resourceAvailability} from '@lumin/resources';
import {calendarServicePolicy,readCalendarSnapshot} from './owner-calendar';
import {FlowError} from './repository';

const minute=60_000,day=1440*minute;
const iso=(epoch:number)=>new Date(epoch).toISOString();
const engine=createAvailabilityEngine();
type Policy=NonNullable<CalendarSchedule['policy']>;
type Option=CalendarProof['options'][number];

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
  function covers(schedule:CalendarSchedule,start:number,end:number){
    // Walk contiguous day boundaries, not just the first occupied minute.
    for(let cursor=start;cursor<end;){
      const window=windowAt(schedule,cursor);
      if(!window)return false;
      if(window==='inherit'){
        const tomorrow=new Date(wall(cursor).midnight+day);
        const next=localMinuteToUtcMs(zone,tomorrow.getUTCFullYear(),tomorrow.getUTCMonth()+1,tomorrow.getUTCDate(),0);
        if(!(next>cursor))return false;
        cursor=next;
      }else{
        if(cursor<window.from||cursor>=window.to)return false;
        cursor=window.to;
      }
    }
    return true;
  }
  return {wall,unambiguous,covers,includes};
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

function availableUnits(calendar:OwnerCalendar,s:InventoryService,policy:Policy,r:InventoryResource|null,start:string,end:string){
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
  const bound=new Set(calendar.events.filter(e=>e.resourceId&&counted(e)&&e.bookingId).map(e=>e.bookingId));
  const rows=calendar.events.filter(e=>{
    if(!hit(e))return false;
    if(e.resourceId)return e.resourceId===r.id;
    // Existing bookings without an allocation must not silently free a
    // mandatory resource. A missing category allocation cannot prove a unit.
    if(e.bookingId&&bound.has(e.bookingId))return false;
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

function occupancy(requested:{start:number;end:number},policy:Policy,s:InventoryService,r:InventoryResource|null){
  const occupiedStart=requested.start-(policy.prepMinutes+policy.travelMinutes)*minute;
  const occupiedEnd=requested.end+(policy.cleanupMinutes+policy.travelMinutes+
    Math.max(s.turnaroundMinutes,r?.turnaroundMinutes??0))*minute;
  return {resourceId:r?.id??null,occupiedStart:iso(occupiedStart),occupiedEnd:iso(occupiedEnd)};
}

function prove(calendar:OwnerCalendar,q:CalendarCheck,service:InventoryService):CalendarProof{
  const {start,end}=interval(q,service),rental=service.rental;
  const proof:CalendarProof={tenantId:calendar.tenantId,serviceId:service.id,start:q.start,end:iso(end),quantity:q.quantity,
    periods:q.periods,revision:calendar.revision,inventoryRevision:calendar.inventory.revision,timezone:calendar.timezone,options:[]};
  const enabledLocation=(id:string|null)=>!id||calendar.inventory.locations.some(l=>l.id===id&&l.active);
  const policy=calendarServicePolicy(calendar,service);
  const business=calendar.schedules.find(s=>s.scope==='business');
  const schedule=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===service.id);
  if(!business||!schedule||!policy||!service.active||!enabledLocation(service.locationId))return proof;
  if(rental?q.periods<rental.minPeriods||q.periods>rental.maxPeriods:q.periods!==1)return proof;
  if(q.quantity>service.capacity)return proof;
  if(service.categoryId&&!calendar.inventory.categories.some(c=>c.id===service.categoryId&&c.active))return proof;
  const clock=localClock(calendar.timezone);
  if(!clock.unambiguous(start)||!clock.unambiguous(end))return proof;
  const wall=clock.wall(start);
  const grid=schedule.windows.length||schedule.special.some(w=>w.date===wall.date)?schedule:business;
  // A nonexistent DST wall time can normalize to a real instant on another
  // grid. Check the actual wall minute before asking the availability engine.
  const opening=grid.special.find(w=>w.date===wall.date)??grid.windows.find(w=>w.weekday===wall.weekday);
  if(!opening||(wall.clock-opening.startMinute)%policy.slotIntervalMinutes!==0)return proof;
  if(!onGrid(calendar,service,q.start,policy,grid))return proof;
  const resourceBound=!!(service.categoryId||service.resourceId);
  const candidates:(InventoryResource|null)[]=resourceBound?
    calendar.inventory.resources.filter(r=>matchesResource(service,r)&&(!q.resourceId||q.resourceId===r.id)):
    q.resourceId?[]:[null];
  for(const r of candidates){
    if(r&&(!r.active||r.maintenance||!enabledLocation(r.locationId)))continue;
    if((rental||service.mode==='EXCLUSIVE_RESOURCE_SLOT')&&r?.mode!=='exclusive')continue;
    if(service.mode==='SCHEDULED_CAPACITY'&&r?.mode!=='pooled')continue;
    const span=occupancy({start,end},policy,service,r);
    const occupiedStart=Date.parse(span.occupiedStart),occupiedEnd=Date.parse(span.occupiedEnd);
    if(occupiedStart<Date.parse(calendar.now))continue;
    const hours=[business,schedule,...calendar.schedules.filter(v=>v.scope==='resource'&&v.targetId===r?.id)];
    // Rental handovers must fit operating hours. Between handovers the
    // physical unit remains occupied overnight, including all intervening days.
    if(!hours.every(h=>rental?clock.includes(h,start)&&clock.includes(h,end,true):clock.covers(h,occupiedStart,occupiedEnd)))continue;
    const from=span.occupiedStart,to=span.occupiedEnd;
    if(calendar.blocks.some(b=>(b.scope==='business'||b.scope==='service'&&b.targetId===service.id||
      b.scope==='resource'&&b.targetId===r?.id)&&overlaps(b.start,b.end,from,to)))continue;
    const remaining=availableUnits(calendar,service,policy,r,from,to);
    if(remaining>=units(service,q))proof.options.push({...span,remaining});
  }
  return proof;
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
  const result:CalendarProof[]=[],clock=localClock(calendar.timezone);
  for(let m=window.startMinute;m<window.endMinute;m+=policy.slotIntervalMinutes){
    const time=localMinuteToUtcMs(calendar.timezone,d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate(),m);
    if(!Number.isFinite(time)||clock.wall(time).value!==d.getTime()+m*minute)continue;
    const q=CalendarCheck.parse({serviceId:service.id,start:iso(time),periods,quantity,resourceId:null});
    const proof=prove(calendar,q,service);
    if(proof.options.length)result.push(CalendarProof.parse(proof));
  }
  return result;
}

export function checkCalendarAllocation(input:OwnerCalendar,request:CalendarCheck):CalendarProof{
  const current=OwnerCalendar.safeParse(input),query=CalendarCheck.safeParse(request);
  if(!query.success)throw new FlowError('INVALID_REQUEST');
  if(!current.success)throw new FlowError('INTERNAL_ERROR');
  const service=current.data.inventory.services.find(s=>s.id===query.data.serviceId);
  if(!service||service.mode==='RESERVATION_GROUP')throw new FlowError('NOT_AVAILABLE');
  return CalendarProof.parse(prove(current.data,query.data,service));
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
