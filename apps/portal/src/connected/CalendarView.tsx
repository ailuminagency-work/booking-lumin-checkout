import {useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {CalendarDate,type CalendarEvent,type OwnerCalendar} from '@lumin/contracts';
import {changeDay,dateLabel,instantLabel,occursOn} from './calendar-time';

const statuses:Record<CalendarEvent['kind'],string>={
  confirmed:'Confirmed',cancelled:'Cancelled',pending:'Pending',held:'Held',maintenance:'Maintenance',
  closure:'Closure',unavailable:'Unavailable',assignment:'Assignment',job:'Job',completed:'Completed',
};
function EventDetail({event,data,close}:{event:CalendarEvent;data:OwnerCalendar;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const service=data.inventory.services.find(s=>s.id===event.serviceId);
  const resource=data.inventory.resources.find(r=>r.id===event.resourceId);
  return <dialog ref={dialog} aria-labelledby="event-title" onCancel={e=>{e.preventDefault();dialog.current?.close();close();}}>
    <span className="catalog-badge">{statuses[event.kind]}</span>
    <h2 id="event-title">{event.label}</h2>
    <dl>
      <div><dt>Starts</dt><dd>{instantLabel(event.start,data.timezone)}</dd></div>
      <div><dt>Ends</dt><dd>{instantLabel(event.end,data.timezone)}</dd></div>
      {service&&<div><dt>Offering</dt><dd>{service.name}</dd></div>}
      {resource&&<div><dt>Resource</dt><dd>{resource.name}</dd></div>}
      {event.quantity>0&&<div><dt>Units</dt><dd>{event.quantity}</dd></div>}
      {event.bookingId&&<div><dt>Booking ID</dt><dd>{event.bookingId}</dd></div>}
    </dl>
    <p>Recorded in {data.timezone}. Resource occupancy can include setup and turnaround.</p>
    {event.kind==='cancelled'&&<p>This cancelled booking no longer occupies capacity.</p>}
    <div className="calendar-actions">
      {event.bookingId&&<Link to={'/bookings/'+event.bookingId}>Open booking</Link>}
      {!event.bookingId&&['maintenance','closure','unavailable'].includes(event.kind)&&
        <Link to="/settings/availability">Availability settings</Link>}
      <button type="button" onClick={()=>{dialog.current?.close();close();}}>Close</button>
    </div>
  </dialog>;
}

export function CalendarView({data,reload}:{data:OwnerCalendar;reload:()=>void}){
  const [params,setParams]=useSearchParams();
  const [selected,setSelected]=useState<CalendarEvent>();
  const trigger=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    if(!selected&&trigger.current){
      trigger.current.focus();
      trigger.current=null;
    }
  },[selected]);
  const [stale,setStale]=useState(false);
  const filter=params.get('resource')||'';
  const maintenance=data.inventory.resources.filter(r=>r.maintenance&&(!filter||filter===r.id));
  const days=Array.from({length:data.days},(_,i)=>changeDay(data.date,i));
  const previous=changeDay(data.date,-data.days),next=changeDay(data.date,data.days);
  const events=data.events.filter(e=>!filter||e.resourceId===filter||(!e.resourceId&&e.kind==='closure'))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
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
  return <section className="catalog-body">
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
    {days.map(day=>{
      const items=events.filter(e=>occursOn(e,day,data.timezone));
      return <section key={day} className="calendar-date" aria-label={dateLabel(day)}>
        <h3>{dateLabel(day)}</h3>
        {!items.length&&<p>{filter?'No matching events.':'No recorded events.'}</p>}
        {items.map(event=><button key={event.id} className="calendar-event" onClick={e=>{trigger.current=e.currentTarget;setSelected(event);}}>
          <span className={'catalog-badge'+(event.kind==='confirmed'?' is-active':'')}>{statuses[event.kind]}</span>
          <strong>{event.label}</strong>
          <span>{instantLabel(event.start,data.timezone)} – {instantLabel(event.end,data.timezone)}</span>
        </button>)}
      </section>;
    })}
    {selected&&<EventDetail data={data} event={selected} close={()=>setSelected(undefined)}/>}
  </section>;
}
