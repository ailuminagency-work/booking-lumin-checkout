import {useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react';
import type {JourneyDisplay} from '@lumin/workflow';

export type CalendarDesign = 'native' | 'month' | 'strip';

// Dates in the booking contract are business-local civil dates. Use UTC only
// for whole-day arithmetic, so a DST boundary never shifts the selected day.
const day = 86400000;
const toDay = (value:string) => Date.parse(value+'T00:00:00Z') / day;
const asISO = (value:number) => new Date(value*day).toISOString().slice(0,10);
const lastAllowed = toDay('9998-12-31');
const longDate = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'full'});
const month = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
const stripHeading = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',year:'numeric',day:'numeric'});
const labels = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const weekday = (d:number) => new Date(d*day).getUTCDay();
const dateNumber = (d:number) => new Date(d*day).getUTCDate();
const firstOfMonth = (d:number) => d-dateNumber(d)+1;
const nextMonth = (d:number) => firstOfMonth(firstOfMonth(d)+32);
const previousMonth = (d:number) => firstOfMonth(firstOfMonth(d)-1);

type Bounds = {today:number; min:number; max:number; step:number};
type Clock = {now:string;website:{contract:Pick<JourneyDisplay,'timezone'|'periodMinutes'|'minPeriods'|'maxPeriods'>}};
export function dateBounds(state:Clock, returnDate:boolean, pickup:unknown):Bounds {
  const {contract} = state.website;
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:contract.timezone,
    year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(state.now));
  const today = toDay(['year','month','day'].map(key=>parts.find(p=>p.type===key)!.value).join('-'));
  const standard = {today, min:today, max:lastAllowed, step:1};
  const {periodMinutes,minPeriods,maxPeriods} = contract;
  if (!periodMinutes || !minPeriods || !maxPeriods) return standard;
  if (!returnDate) {
    // A rental must still have room for the shortest permitted return.
    return {...standard,max:lastAllowed-Math.floor(minPeriods*periodMinutes/1440)};
  }
  if (typeof pickup!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(pickup)) return standard;
  const start = toDay(pickup);
  if (!Number.isInteger(start) || start<today || start>lastAllowed || asISO(start)!==pickup) return standard;
  // The design preview also displays hourly pickup and return dates.
  // Actual hourly checkout requests a number of periods rather than an end date.
  if (periodMinutes%1440) return {today, min:start, max:Math.min(lastAllowed,start+365),step:1};
  const step = periodMinutes/1440;
  // Mirror runtime-configuration's whole period and one-year upper limits.
  return {today,step,min:start+step*minPeriods,max:Math.min(lastAllowed,start+step*maxPeriods,start+365)};
}

// Clear only a stale dependent answer. Changing a pickup within the
// allowed date window preserves the return the guest explicitly chose.
export function validReturnDate(state:Clock,pickup:unknown,returnDate:unknown) {
  if (typeof pickup!=='string' || typeof returnDate!=='string') return false;
  const start = toDay(pickup), end = toDay(returnDate);
  const {min,max,step,today} = dateBounds(state,true,pickup);
  return Number.isInteger(start) && start>=today && start<=lastAllowed && asISO(start)===pickup &&
    Number.isInteger(end) && end>=min && end<=max && (end-min)%step===0 && asISO(end)===returnDate;
}

export function dateAttributes({min,max,step}:Bounds) {
  return {min:asISO(Math.min(lastAllowed,min)),max:asISO(max),step};
}

type Props = {previewOnly?:boolean;design:Exclude<CalendarDesign,'native'>;label:string;value:string;bounds:Bounds;choose:(iso:string)=>void};
export function JourneyCalendar({design,label,value,bounds,choose,previewOnly=false}:Props) {
  const {today,min,max,step} = bounds;
  const strip = design==='strip';
  const selected = toDay(value);
  const limit = min+Math.floor((max-min)/step)*step;
  const possible = (d:number) => d>=min && d<=max && (d-min)%step===0;
  const initial = possible(selected) ? selected : min;
  const [cursor,move] = useState(initial);
  const target = useRef<HTMLButtonElement|null>(null);
  const refocus = useRef(false);
  useLayoutEffect(()=>{move(initial);},[initial]);
  useLayoutEffect(()=>{
    if (refocus.current) {refocus.current=false;target.current?.focus();}
  },[cursor]);

  if (min>max) return <small>Choose an earlier pickup date to continue.</small>;
  const current = possible(cursor) ? cursor : initial;
  const first = strip ? current-(current-min)%7 : firstOfMonth(current);
  const last = strip ? first+6 : nextMonth(first)-1;
  const page = strip ? 'week' : 'month';
  const heading = strip ? stripHeading.formatRange(first*day,Math.min(last,max)*day) : month.format(first*day);
  const offset = strip ? 0 : weekday(first);
  const days = Array.from({length:last-first+1},(_,i)=>first+i);

  function shift(amount:number) {
    if (strip) return current+amount*7;
    const start = amount>0 ? nextMonth(current) : previousMonth(current);
    return Math.min(start+dateNumber(current)-1,nextMonth(start)-1);
  }
  function navigate(d:number,focus=false) {
    const distance = (d-min)/step;
    const rounded = d>current ? Math.ceil(distance) : Math.floor(distance);
    const destination = Math.max(min,Math.min(limit,min+rounded*step));
    if(destination===current)return;
    refocus.current=focus;
    move(destination);
  }
  function onKey(e:KeyboardEvent<HTMLButtonElement>,d:number) {
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    const keys:Record<string,number>={
      ArrowRight:d+step, ArrowLeft:d-step, ArrowUp:d-7, ArrowDown:d+7,
      Home:first+((min-first)%step+step)%step, End:last-((last-min)%step+step)%step,
      PageUp:shift(-1), PageDown:shift(1),
    };
    if(!Object.hasOwn(keys,e.key))return;
    e.preventDefault();
    navigate(keys[e.key]!,true);
  }
  return <div className="journey-calendar" role="group" aria-label={label+' calendar'} data-view={design}>
    <div className="calendar-toolbar">
      {([-1,1] as const).map(direction=><button type="button" key={direction}
        className={direction<0?'calendar-prev':'calendar-next'}
        aria-label={(direction<0?'Previous ':'Next ')+page}
        disabled={direction<0 ? first<=min : last>=limit}
        onClick={()=>navigate(shift(direction))}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d={direction<0?'M12.5 4.5 7 10l5.5 5.5':'M7.5 4.5 13 10l-5.5 5.5'}/>
        </svg>
      </button>)}
      <strong aria-live="polite" aria-atomic="true">{heading}</strong>
    </div>
    <div className="calendar-dates">
      {!strip&&labels.map(name=><span className="calendar-weekday" key={name} aria-hidden="true">{name}</span>)}
      {days.map((d,i)=><button type="button" className="calendar-date" key={d}
        style={!i&&offset ? {gridColumnStart:offset+1}:undefined}
        aria-label={longDate.format(d*day)} aria-pressed={d===selected}
        aria-current={d===today?'date':undefined} disabled={!possible(d)}
        tabIndex={current===d?0:-1} ref={current===d?target:undefined}
        onKeyDown={e=>onKey(e,d)}
        onClick={()=>{move(d);if(d!==selected)choose(asISO(d));}}>
        {strip&&<span className="calendar-weekday">{labels[weekday(d)]}</span>}
        <span>{dateNumber(d)}</span>
      </button>)}
    </div>
    {!previewOnly&&<small>Choose a date, then check availability.</small>}
  </div>;
}
