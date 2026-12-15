import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {CalendarDate,type CalendarEvent,type OwnerCalendar} from '@lumin/contracts';
import {changeDay,dateLabel,instantLabel,occursOn,wallMinute} from './calendar-time';

const statuses:Record<CalendarEvent['kind'],string>={
  confirmed:'Confirmed',cancelled:'Cancelled',pending:'Pending',held:'Held',maintenance:'Maintenance',
  closure:'Closure',unavailable:'Unavailable',assignment:'Assignment',job:'Job',completed:'Completed',
};
// Committed, held, blocked and internal work are distinct states; colour never
// replaces the text badge.
const tones:Record<CalendarEvent['kind'],string>={
  confirmed:'confirmed',cancelled:'cancelled',pending:'pending',held:'held',maintenance:'maintenance',
  closure:'closure',unavailable:'unavailable',assignment:'assignment',job:'job',completed:'completed',
};
function useCompactCalendar(){
  const query=typeof window!=='undefined'&&typeof window.matchMedia==='function'?
    window.matchMedia('(max-width: 767px)'):null;
  const [compact,setCompact]=useState(()=>query?.matches??false);
  useEffect(()=>{
    if(!query)return;
    const update=()=>setCompact(query.matches);
    query.addEventListener('change',update);
    update();
    return ()=>query.removeEventListener('change',update);
  },[query]);
  return compact;
}
function eventDetailList(event:CalendarEvent,data:OwnerCalendar){
  const service=data.inventory.services.find(s=>s.id===event.serviceId);
  const resource=data.inventory.resources.find(r=>r.id===event.resourceId);
  return <>
    <div><dt>Starts</dt><dd>{instantLabel(event.start,data.timezone)}</dd></div>
    <div><dt>Ends</dt><dd>{instantLabel(event.end,data.timezone)}</dd></div>
    {service&&<div><dt>Offering</dt><dd>{service.name}</dd></div>}
    {resource&&<div><dt>Resource</dt><dd>{resource.name}</dd></div>}
    {event.quantity>0&&<div><dt>Units</dt><dd>{event.quantity}</dd></div>}
    {event.bookingId&&<div><dt>Booking ID</dt><dd>{event.bookingId}</dd></div>}
  </>;
}
function EventInspector({event,data,close}:{event:CalendarEvent;data:OwnerCalendar;close:()=>void}){
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[event.id]);
  return <aside className="calendar-inspector" aria-label="Selected reservation"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
    <header>
      <span className={'catalog-badge tone-'+tones[event.kind]}>{statuses[event.kind]}</span>
      <h2 ref={heading} tabIndex={-1}>{event.label}</h2>
    </header>
    <dl>{eventDetailList(event,data)}</dl>
    <p>Recorded in {data.timezone}. Resource occupancy can include setup and turnaround.</p>
    {event.kind==='cancelled'&&<p>This cancelled booking no longer occupies capacity.</p>}
    <div className="calendar-actions">
      {event.bookingId&&<Link to={'/bookings/'+event.bookingId}>Open booking</Link>}
      {!event.bookingId&&['maintenance','closure','unavailable'].includes(event.kind)&&
        <Link to="/settings/availability">Availability settings</Link>}
      <button type="button" onClick={close}>Close</button>
    </div>
  </aside>;
}
function EventLabel({event,data}:{event:CalendarEvent;data:OwnerCalendar}){
  return <><span className={'catalog-badge tone-'+tones[event.kind]}>{statuses[event.kind]}</span>
    <strong>{event.label}</strong>
    <span>{instantLabel(event.start,data.timezone)} – {instantLabel(event.end,data.timezone)}</span></>;
}

// Position a recorded event inside one day column. A reservation that spans
// several days is clipped to each day it occupies; nothing is invented.
function daySegment(event:CalendarEvent,day:string,zone:string){
  const start=wallMinute(event.start,zone),end=wallMinute(event.end,zone);
  const dayStart=day+'T00:00',dayEnd=changeDay(day,1)+'T00:00';
  const from=start<dayStart?dayStart:start,until=end>dayEnd?dayEnd:end;
  if(from>=until)return null;
  return {from,until,startMinute:segmentMinutes(from),endMinute:until===dayEnd?1440:segmentMinutes(until),startsHere:start>=dayStart,endsHere:end<=dayEnd};
}
function segmentMinutes(value:string){
  const hours=Number(value.slice(11,13)),minutes=Number(value.slice(14,16));
  return hours*60+minutes;
}
function ScheduleGrid({data,days,events,select}:{data:OwnerCalendar;days:string[];events:CalendarEvent[];select:(e:CalendarEvent,el:HTMLElement|null)=>void}){
  const zone=data.timezone;
  const segments=days.map(day=>events.filter(e=>occursOn(e,day,zone))
    .map(e=>({event:e,segment:daySegment(e,day,zone)})));
  // An offset change can reverse a wall-clock interval; sub-minute work can
  // also have equal displayed endpoints. Never silently drop either event.
  if(segments.some(rows=>rows.some(row=>!row.segment)))return <>
    <p role="status">Showing an agenda because some recorded intervals cannot be represented accurately on the time grid.</p>
    <Agenda data={data} days={days} events={events} select={select}/>
  </>;
  const dayEvents=segments.map(rows=>rows
    .filter((row):row is {event:CalendarEvent;segment:NonNullable<ReturnType<typeof daySegment>>}=>!!row.segment)
    .sort((a,b)=>a.segment.startMinute-b.segment.startMinute));
  const scheduled=dayEvents.map(rows=>{
    const ends:number[]=[];
    return rows.map(row=>{
      const free=ends.findIndex(end=>end<=row.segment.startMinute);
      const lane=free<0?ends.length:free;
      ends[lane]=row.segment.endMinute;
      return {...row,lane};
    });
  });
  // The axis spans exactly the recorded events, so an empty day is never a
  // fabricated operating window.
  const spanFrom=dayEvents.flat().reduce((min,row)=>Math.min(min,row.segment.startMinute),1440);
  const spanTo=dayEvents.flat().reduce((max,row)=>Math.max(max,row.segment.endMinute),0);
  if(spanFrom>=spanTo)return <Agenda data={data} days={days} events={events} select={select}/>;
  const hourFrom=Math.floor(spanFrom/60)*60,hourTo=Math.ceil(spanTo/60)*60;
  const span=hourTo-hourFrom||1;
  const hourHeight=3.25, axisHeight=span/60*hourHeight;
  const ticks=[];for(let m=hourFrom;m<=hourTo;m+=60)ticks.push(m);
  const nowWall=wallMinute(data.now,zone),nowDay=nowWall.slice(0,10);
  const nowMinute=segmentMinutes(nowWall);
  const showNow=days.includes(nowDay)&&nowMinute>=hourFrom&&nowMinute<=hourTo;
  return <div className="calendar-gridview" role="group" aria-label="Schedule grid">
    <div className="calendar-grid-inner" style={{gridTemplateColumns:'4rem repeat('+days.length+',minmax(0,1fr))'}}>
      <span className="calendar-grid-day" aria-hidden="true"/>
      {days.map(day=><h3 key={day} className="calendar-grid-day">{dateLabel(day)}</h3>)}
      <div className="calendar-axis" aria-hidden="true" style={{height:axisHeight+'rem'}}>
        {ticks.map(minute=><span key={minute} className="calendar-tick" style={{top:((minute-hourFrom)/span)*100+'%'}}>
          {String(Math.floor(minute/60)).padStart(2,'0')}:00</span>)}
      </div>
      {days.map((day,index)=>dayEvents[index]!.length===0?
        <div key={day} className="calendar-day-col is-empty" style={{height:axisHeight+'rem'}}>
          <p>No recorded events.</p>
        </div>:
        <div key={day} className="calendar-day-col" style={{height:axisHeight+'rem'}}>
          {showNow&&nowDay===day&&<span className="calendar-now" aria-hidden="true"
            style={{top:((nowMinute-hourFrom)/span)*100+'%'}}/>}
          {scheduled[index]!.map(({event,segment,lane})=>{
            const {startMinute:start,endMinute:end}=segment;
            const overlaps=scheduled[index]!.reduce((count,row)=>Math.max(count,row.lane+1),1);
            return <button key={event.id} type="button" data-calendar-event-id={event.id} className={'calendar-block tone-'+tones[event.kind]}
              data-span={segment.startsHere&&segment.endsHere?undefined:segment.startsHere?'starts':segment.endsHere?'ends':'spanning'}
              style={{top:((start-hourFrom)/span)*100+'%',height:Math.max(((end-start)/span)*100,3)+'%',
                width:`calc(${100/overlaps}% - 3px)`,left:`${lane/overlaps*100}%`}}
              aria-label={[statuses[event.kind],event.label,instantLabel(event.start,zone)+' to '+instantLabel(event.end,zone),
                !segment.startsHere||!segment.endsHere?'Part of a longer reservation':undefined].filter(Boolean).join(' · ')}
              onClick={e=>select(event,e.currentTarget)}>
              <strong>{statuses[event.kind]} · {event.label}</strong>
              <span>{segment.from.slice(11)}–{segment.until.slice(11)}</span>
            </button>;
          })}
        </div>)}
    </div>
  </div>;
}
function Agenda({data,days,events,select}:{data:OwnerCalendar;days:string[];events:CalendarEvent[];select:(e:CalendarEvent,el:HTMLElement|null)=>void}){
  return <>{days.map(day=>{
    const items=events.filter(e=>occursOn(e,day,data.timezone));
    return <section key={day} className="calendar-date" aria-label={dateLabel(day)}>
      <h3>{dateLabel(day)}</h3>
      {!items.length&&<p>No recorded events.</p>}
      {items.map(event=><button key={event.id} type="button" data-calendar-event-id={event.id} className="calendar-event" onClick={e=>select(event,e.currentTarget)}>
        <EventLabel event={event} data={data}/>
      </button>)}
    </section>;
  })}</>;
}

export function CalendarView({data,reload}:{data:OwnerCalendar;reload:()=>void}){
  const [params,setParams]=useSearchParams();
  const [selectedId,setSelectedId]=useState<string>();
  const trigger=useRef<HTMLButtonElement|null>(null);
  const restore=useRef<string>();
  const schedule=useRef<HTMLDivElement>(null);
  const compact=useCompactCalendar();
  const [stale,setStale]=useState(false);
  const filter=params.get('resource')||'';
  const maintenance=data.inventory.resources.filter(r=>r.maintenance&&(!filter||filter===r.id));
  const days=Array.from({length:data.days},(_,i)=>changeDay(data.date,i));
  const previous=changeDay(data.date,-data.days),next=changeDay(data.date,data.days);
  const events=data.events.filter(e=>!filter||e.resourceId===filter||(!e.resourceId&&e.kind==='closure'))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  const selected=events.find(e=>e.id===selectedId);
  const legendKinds=[...new Set(events.map(e=>e.kind))];
  useEffect(()=>{
    if(selectedId&&!selected){setSelectedId(undefined);trigger.current=null;restore.current=undefined;}
    if(!selectedId&&restore.current){
      const target=trigger.current?.isConnected?trigger.current:Array.from(schedule.current?.querySelectorAll<HTMLButtonElement>('button[data-calendar-event-id]')??[]).find(el=>el.dataset.calendarEventId===restore.current);
      target?.focus();
      trigger.current=null;restore.current=undefined;
    }
  },[selectedId,selected,compact]);
  function close(){restore.current=selectedId;setSelectedId(undefined);}
  useEffect(()=>{
    const mark=()=>setStale(true);
    const id=setTimeout(mark,60000);
    document.addEventListener('visibilitychange',mark);
    return ()=>{clearTimeout(id);document.removeEventListener('visibilitychange',mark);};
  },[]);
  function navigate(date:string|null,span=data.days,id=filter){
    if(date!==null&&!CalendarDate.safeParse(date).success)return;
    setParams({...date&&{date},...span===7&&{view:'week'},...id&&{resource:id}});
  }
  function select(event:CalendarEvent,element:HTMLElement|null){
    trigger.current=element instanceof HTMLButtonElement?element:null;
    setSelectedId(event.id);
  }
  return <section className="catalog-body calendar-workspace">
    <div className="catalog-heading">
      <h2>{data.days===7?'Week of ':''}{dateLabel(data.date)}</h2>
      <div className="calendar-actions">
        <button aria-pressed={data.days===1} onClick={()=>navigate(data.date,1)}>Day</button>
        <button aria-pressed={data.days===7} onClick={()=>navigate(data.date,7)}>Week</button>
      </div>
    </div>
    <div className="catalog-tools">
      <div className="calendar-actions">
        <button onClick={()=>navigate(previous)} disabled={!CalendarDate.safeParse(previous).success}>Previous</button>
        <button onClick={()=>{if(params.has('date'))navigate(null);else reload();}}>Today</button>
        <button onClick={()=>navigate(next)} disabled={!CalendarDate.safeParse(next).success}>Next</button>
      </div>
      <label>Calendar date<input aria-label="Calendar date" type="date" min="1900-01-01" max="9998-12-31"
        value={data.date} onChange={e=>navigate(e.target.value)}/></label>
      <label>Resource filter<select value={filter} aria-label="Resource filter"
        onChange={e=>navigate(data.date,data.days,e.target.value)}>
        <option value="">All resources</option>
        {filter&&!data.inventory.resources.some(r=>r.id===filter)&&<option value={filter}>Unknown resource</option>}
        {data.inventory.resources.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
      <button onClick={reload}>Refresh calendar</button>
    </div>
    <p className="catalog-message" role="status">
      {stale?'This view may be out of date. Refresh to check for changes. ':''}
      Snapshot from {instantLabel(data.now,data.timezone)}. Empty time still requires an availability check.
      {filter?' Includes closures across the business.':''}
    </p>
    {!!maintenance.length&&<div className="catalog-message"><h3>Currently under maintenance</h3>
      <p>{maintenance.map(r=>r.name).join(', ')}. This inventory status has no scheduled start or end.
        {' '}<Link to="/services/resources">Review resources</Link></p>
    </div>}
    <div className={'calendar-layout'+(selected?' has-inspector':'')}>
      <div className="calendar-schedule" ref={schedule}>
        {events.length?
          (compact?
            <Agenda data={data} days={days} events={events} select={select}/>:
            <ScheduleGrid data={data} days={days} events={events} select={select}/>):
          <p className="catalog-message" role="status">No recorded events for this period. Empty time still requires an availability check.</p>}
        {!!legendKinds.length&&<div className="calendar-legend" aria-label="Capacity legend">
          {legendKinds.map(kind=><span key={kind} className={'catalog-badge tone-'+tones[kind]}>{statuses[kind]}</span>)}
          <p>States recorded in this period. Unlisted states have no events here.</p>
        </div>}
      </div>
      {selected&&<EventInspector data={data} event={selected} close={close}/>}
    </div>
  </section>;
}
