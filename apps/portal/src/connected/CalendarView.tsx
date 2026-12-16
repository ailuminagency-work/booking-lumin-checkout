import {Fragment,useEffect,useId,useRef,useState} from 'react';
import {Link,useLocation,useNavigationType,useSearchParams,type Location} from 'react-router-dom';
import {CalendarDate,type CalendarEvent,type OwnerCalendar} from '@lumin/contracts';
import {useDateDraft} from '../pages/platform/shared';
import {changeDay,dateLabel,instantLabel,occursOn,wallMinute} from './calendar-time';

const isCalendarDate=(value:string)=>CalendarDate.safeParse(value).success;
// OwnerCalendarPage draws a new calendar for every date and view, and again for every reload, so the control that
// asked for it is replaced and the focus it had is lost. That control leaves a word here: its name and the drawing it
// asked for. Drawings are numbered. A move puts the number in the state of the history entry it pushes; a reload names
// the visit of the entry it stays on (the router's location, which Back and Forward replace). The calendar of that
// drawing hands the focus back to the control of that name, unless the owner has put the focus somewhere else meanwhile.
// A word is only for a calendar drawn after it was left. React can run the effects of the calendar whose control left
// it after the owner pressed that control, and that calendar leaves the word alone. The first calendar drawn after the
// word uses it up, whether or not it is the calendar the word names, so a word whose request was overtaken (by another
// date, or by Back or Forward) cannot move the focus later. Back or Forward to the entry a move pushed is not that move,
// so the calendar drawn for it does not take the word either.
let drawings=0;
let redrawnBy:{control:string;drawing:number;visit?:Location}|undefined;
/** The name that finds a control of the calendar again in a calendar drawn anew: an event's button by the event, any
 *  other button by its text, a field by its label. Other elements have none. */
function controlName(element:Element){
  if(element instanceof HTMLButtonElement)return element.dataset.event===undefined?element.textContent??'':'event '+element.dataset.event;
  return element instanceof HTMLInputElement||element instanceof HTMLSelectElement?element.getAttribute('aria-label')??'':'';
}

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
<<<<<<< HEAD
  useEffect(()=>{heading.current?.focus();},[event.id]);
  return <aside className="calendar-inspector" aria-label="Selected reservation"
=======
  useEffect(()=>{heading.current?.focus();},[]);
  // A non-modal dialog: it takes focus, closes on Escape and hands focus back to the event that opened it.
  return <section role="dialog" aria-modal="false" className="calendar-inspector" aria-label="Selected reservation"
>>>>>>> origin/claude/base44-frontend-connect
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
  </section>;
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
  const startMinute=segmentMinutes(from);
  // When clocks go back the wall clock repeats an hour, so a recorded event can end at or before the wall
  // time it started at. It still occupies the day: it keeps its place with no length, and the grid gives
  // it the minimum height. An event that occurs on the day is never dropped.
  const endMinute=Math.max(startMinute,until===dayEnd?1440:segmentMinutes(until));
  return {from,until,startMinute,endMinute,startsHere:start>=dayStart,endsHere:end<=dayEnd};
}
// "HH:MM" wall time of the business day, shown the way the agenda and booking pages show times.
function wallTimeLabel(value:string){
  const hours=Number(value.slice(0,2)),minutes=value.slice(3,5);
  return (hours%12||12)+':'+minutes+(hours<12?' AM':' PM');
}
// Axis label for a whole hour, in the same 12-hour form as the blocks beside it. Minute 1440 is midnight again.
function hourLabel(minute:number){
  const hours=Math.floor(minute/60)%24;
  return (hours%12||12)+(hours<12?' AM':' PM');
}
function segmentMinutes(value:string){
  const hours=Number(value.slice(11,13)),minutes=Number(value.slice(14,16));
  return hours*60+minutes;
}
<<<<<<< HEAD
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
=======
// The time axis is 3.25rem to the hour. A block is drawn at least 3% of the axis tall, and never shorter
// than a quarter of an hour: that is a little more than its own padding and border take up, so the
// height in its style is always its height on screen.
const hourHeight=3.25,minimumBlockShare=.03,minimumBlockMinutes=15;
type ScheduleProps={data:OwnerCalendar;days:string[];events:CalendarEvent[];filtered:boolean;select:(e:CalendarEvent,el:HTMLElement|null)=>void};
function ScheduleGrid({data,days,events,filtered,select}:ScheduleProps){
  const zone=data.timezone,gridId=useId();
  const dayEvents=days.map(day=>events.filter(e=>occursOn(e,day,zone)).map(event=>({event,segment:daySegment(event,day,zone)})));
  const segments=dayEvents.flat().map(row=>row.segment);
  if(!segments.length)return <Agenda data={data} days={days} events={events} filtered={filtered} select={select}/>;
  // The axis spans exactly the recorded events, to whole hours and at least one of them, so an empty day
  // is never a fabricated operating window.
  const spanFrom=segments.reduce((min,segment)=>Math.min(min,segment.startMinute),1440);
  const spanTo=segments.reduce((max,segment)=>Math.max(max,segment.endMinute),0);
  const hourFrom=Math.floor(spanFrom/60)*60,hourTo=Math.max(Math.ceil(spanTo/60)*60,hourFrom+60);
  const span=hourTo-hourFrom;
  // Lanes follow what is drawn, not what was recorded: a block stretched to the minimum height takes the
  // room it is drawn in, so it never covers the event after it. A stretched block that would run past the
  // end of the axis is moved up to end there.
  const minimum=Math.max(span*minimumBlockShare,minimumBlockMinutes);
>>>>>>> origin/claude/base44-frontend-connect
  const scheduled=dayEvents.map(rows=>{
    const ends:number[]=[];
    return rows.map(row=>{
      const length=Math.max(row.segment.endMinute-row.segment.startMinute,minimum);
      const top=Math.min(row.segment.startMinute,hourTo-length);
      return {...row,top,bottom:top+length};
    }).sort((a,b)=>a.top-b.top).map(row=>{
      const free=ends.findIndex(end=>end<=row.top);
      const lane=free<0?ends.length:free;
      ends[lane]=row.bottom;
      return {...row,lane};
    });
  });
  const axisHeight=span/60*hourHeight;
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
          {hourLabel(minute)}</span>)}
      </div>
<<<<<<< HEAD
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
=======
      {days.map((day,index)=>{
        const rows=scheduled[index]!,lanes=rows.reduce((count,row)=>Math.max(count,row.lane+1),1);
        const heading=gridId+'-'+day,column={gridColumn:index+2};
        // Each date heads its own column and names it, and is read just before the events of that day.
        return <Fragment key={day}>
          <div id={heading} className="calendar-day-head" style={column}>{dateLabel(day)}</div>
          <div role="group" aria-labelledby={heading} className={'calendar-day-col'+(rows.length?'':' is-empty')}
            style={{...column,height:axisHeight+'rem'}}>
            {!rows.length&&<p>{filtered?'No matching events.':'No recorded events.'}</p>}
            {!!rows.length&&showNow&&nowDay===day&&<span className="calendar-now" aria-hidden="true"
              style={{top:((nowMinute-hourFrom)/span)*100+'%'}}/>}
            {rows.map(({event,segment,top,bottom,lane})=>
              <button key={event.id} type="button" data-event={event.id} className={'calendar-block calendar-event tone-'+tones[event.kind]}
                data-span={segment.startsHere&&segment.endsHere?undefined:segment.startsHere?'starts':segment.endsHere?'ends':'spanning'}
                style={{top:((top-hourFrom)/span)*100+'%',height:((bottom-top)/span)*100+'%',
                  width:`calc(${100/lanes}% - 3px)`,left:`${lane/lanes*100}%`}}
                aria-label={statuses[event.kind]+' '+event.label+', '+instantLabel(event.start,zone)+' to '+instantLabel(event.end,zone)+
                  (!segment.startsHere||!segment.endsHere?'. Part of a longer reservation':'')}
                onClick={e=>select(event,e.currentTarget)}>
                <strong>{event.label}</strong>
                <span>{statuses[event.kind]} · {wallTimeLabel(segment.from.slice(11))} – {wallTimeLabel(segment.until.slice(11))}</span>
              </button>)}
          </div>
        </Fragment>;
      })}
>>>>>>> origin/claude/base44-frontend-connect
    </div>
  </div>;
}
function Agenda({data,days,events,filtered,select}:ScheduleProps){
  return <>{days.map(day=>{
    const items=events.filter(e=>occursOn(e,day,data.timezone));
    return <section key={day} className="calendar-date" aria-label={dateLabel(day)}>
      <h3>{dateLabel(day)}</h3>
<<<<<<< HEAD
      {!items.length&&<p>No recorded events.</p>}
      {items.map(event=><button key={event.id} type="button" data-calendar-event-id={event.id} className="calendar-event" onClick={e=>select(event,e.currentTarget)}>
=======
      {!items.length&&<p>{filtered?'No matching events.':'No recorded events.'}</p>}
      {items.map(event=><button key={event.id} type="button" data-event={event.id} className="calendar-event" onClick={e=>select(event,e.currentTarget)}>
>>>>>>> origin/claude/base44-frontend-connect
        <EventLabel event={event} data={data}/>
      </button>)}
    </section>;
  })}</>;
}

export function CalendarView({data,reload}:{data:OwnerCalendar;reload:()=>void}){
  const [params,setParams]=useSearchParams();
<<<<<<< HEAD
  const [selectedId,setSelectedId]=useState<string>();
  const trigger=useRef<HTMLButtonElement|null>(null);
  const restore=useRef<string>();
  const schedule=useRef<HTMLDivElement>(null);
=======
  // The detail panel follows the event list: it remembers which event was opened, not a copy of it.
  // `turn` counts the presses, so every press of an event button moves focus into the panel.
  const [opened,setOpened]=useState<{id:string;turn:number}>();
  const trigger=useRef<{element:HTMLButtonElement|null;id:string}|null>(null);
  const workspace=useRef<HTMLElement>(null);
  const period=useRef<HTMLHeadingElement>(null);
>>>>>>> origin/claude/base44-frontend-connect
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
  const selected=opened&&events.find(e=>e.id===opened.id);
  useEffect(()=>{
    if(selected)return;
    // No panel is shown. If `opened` is still set the owner did not close it: its event left the list,
    // through the resource filter or a newer snapshot. Forget it, so the panel cannot come back by itself.
    const dropped=!!opened;
    if(dropped)setOpened(undefined);
    const from=trigger.current;
    trigger.current=null;
    if(!from)return;
    // When the owner closes the panel, focus goes back to the event. When the event left the list, focus
    // is only rescued if the panel took it away with it: it is never pulled from the control in use.
    const active=document.activeElement;
    if(dropped&&active&&active!==document.body)return;
    // The grid and the agenda render different buttons for one event. If the width changed while the
    // detail was open, the opener is gone, so return focus to the button that now stands for that event,
    // or to the heading of the period when no button does.
    const target=(from.element?.isConnected?from.element:
      [...workspace.current?.querySelectorAll<HTMLButtonElement>('button[data-event]')??[]].find(button=>button.dataset.event===from.id))
      ??period.current;
    target?.focus();
  },[selected,opened]);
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
  // "Calendar date" moves the calendar once per date, never at each digit on the way. The calendar is drawn anew
  // for every date, field included, so a typed date is applied only when the owner is done with it: on Enter or on
  // leaving the field. Applying it after a pause would redraw the field under the keys still being typed. A date
  // chosen in the picker is applied at once. A date the calendar cannot show puts the field back to the one on screen.
  const location=useLocation(),arrival=useNavigationType();
  // The words this calendar may take are those left before it was drawn (see redrawnBy).
  const [drawnAt]=useState(()=>drawings);
  // React draws a navigation as a transition, so a control can be used before the calendar it asked for is drawn: a
  // date typed in "Calendar date" is applied as the owner leaves the field, for instance to click Next. Until the router
  // draws a new location, the controls go on from that request, not from what is on screen.
  const requested=useRef<{at:Location;date:string|null;days:1|7;resource:string;drawing?:number}>();
  // Set while one of the field's handlers runs: the control the redrawn calendar gives the focus to, if any.
  const settling=useRef<{control?:string}>();
  const dateDraft=useDateDraft(data.date,value=>!!settling.current&&isCalendarDate(value),value=>{
    const from=base();
    navigate(value,from.days,from.resource,settling.current?.control);
  },true);
  // Enter, leaving the field and a value set without the keyboard settle the draft inside these handlers; the
  // draft's own timer after a pause does not, so it never applies anything here. A date applied in the field gives the
  // focus back to the field, unless the owner is leaving it: then `handOff` says where the focus goes.
  const settles=<E,>(handler:(event:E)=>void,control:(event:E)=>string|undefined=()=>'Calendar date')=>(event:E)=>{
    settling.current={control:control(event)};
    try{handler(event);}finally{settling.current=undefined;}
  };
  useEffect(()=>{dateDraft.reset(data.date);},[data.date]);
  useEffect(()=>{
    const by=redrawnBy;
    // A word left after this calendar was drawn is for the calendar its control asked for, even when React runs this
    // effect after the owner has used that control.
    if(!by||by.drawing>drawnAt)return;
    // This calendar is the first one drawn since: the word is used up here, whether or not it names this calendar.
    redrawnBy=undefined;
    const entry=(location.state as {calendarRedraw?:unknown}|null)?.calendarRedraw;
    if(by.visit?by.visit!==location:arrival!=='PUSH'||entry!==by.drawing)return;
    const active=document.activeElement;
    if(active&&active!==document.body)return;
    const control=by.control?[...workspace.current?.querySelectorAll<HTMLButtonElement|HTMLInputElement|HTMLSelectElement>(
      'button,input,select')??[]].find(element=>controlName(element)===by.control):undefined;
    // A control the new view disables, such as Previous on the first date, cannot hold focus, and one it does not have,
    // such as the Close button of a detail panel, cannot get it: the period heading takes it.
    (control&&!control.disabled?control:period.current)?.focus();
  },[]);
  /** The request this calendar has made that the router has not drawn yet, if any. */
  function going(){
    const asked=requested.current;
    return asked?.at===location?asked:undefined;
  }
  /** The date, view and filter the controls go on from: those of a request not drawn yet, or those on screen. A request
   *  for today has no date. */
  function base(){
    return going()??{date:data.date as string|null,days:data.days,resource:filter};
  }
  /** The drawing this calendar is waiting for, if any: a move not drawn yet, or a reload of the calendar. */
  function awaited():{drawing:number;visit?:Location}|undefined{
    const asked=going();
    if(asked?.drawing!==undefined)return {drawing:asked.drawing};
    if(redrawnBy?.visit===location&&redrawnBy.drawing>drawnAt)return {drawing:redrawnBy.drawing,visit:location};
  }
  /** One navigation. `control` names the control asking for it, which gets the focus back if the calendar is redrawn. */
  function navigate(date:string|null,span:1|7,id:string,control?:string){
    if(date!==null&&!isCalendarDate(date))return;
    const now=going()??{date:params.get('date'),days:data.days,resource:filter};
    if(date===now.date&&span===now.days&&id===now.resource){
      // The calendar already shows, or is already going to show, what was asked. If it is waiting for a drawing, the
      // control just used gets the focus once that drawing is done.
      const waiting=control!==undefined&&awaited();
      if(waiting)redrawnBy={control,...waiting};
      return;
    }
    // A new date or view draws a new calendar. Otherwise this one stays, and its field goes back to the date it shows,
    // since a date applied there may never be drawn.
    const drawing=date!==params.get('date')||span!==data.days?++drawings:undefined;
    redrawnBy=drawing!==undefined&&control!==undefined?{control,drawing}:undefined;
    if(drawing===undefined)dateDraft.reset(data.date);
    requested.current={at:location,date,days:span,resource:id,drawing};
    setParams({...date&&{date},...span===7&&{view:'week'},...id&&{resource:id}},
      drawing===undefined?undefined:{state:{calendarRedraw:drawing}});
  }
  /** Shows one day or seven from the date the calendar is going to show. */
  function show(span:1|7,control:string){
    const from=base();
    navigate(from.date,span,from.resource,control);
  }
  /** Moves one period back or forward from the period the calendar is going to show. A request for today has no date:
   *  today in this snapshot stands for it. */
  function step(by:-1|1,control:string){
    const from=base();
    navigate(changeDay(from.date??wallMinute(data.now,data.timezone).slice(0,10),by*from.days),from.days,from.resource,control);
  }
  /** Today has no date in the address. When the calendar already shows today, or is going to, it is read again. */
  function today(){
    const asked=going();
    if((asked?asked.date:params.get('date'))===null)refresh('Today');
    else navigate(null,asked?.days??data.days,asked?.resource??filter,'Today');
  }
  /** Reads the calendar again, which redraws it; `control` gets the focus back. */
  function refresh(control:string){
    // A calendar this one is waiting for reads the calendar anyway: the control only takes over the word for it.
    const waiting=awaited();
    redrawnBy={control,...waiting??{drawing:++drawings,visit:location}};
    if(!waiting)reload();
  }
  /** Where the focus goes when a date applied as the owner leaves the field redraws the calendar: to the control of the
   *  calendar the owner left the field for, found again by its name; nowhere when the owner left the calendar, so the
   *  focus stays where it went; back to the field when nothing took the focus. */
  function handOff(to:EventTarget|null){
    // Into another control of the calendar: that control, found again in the redrawn calendar. Anywhere else, or nowhere:
    // the field. The redrawn calendar moves the focus only from the page body, so a control outside the calendar keeps
    // it, unless the redraw replaced that control too, as it does the page header's links.
    if(to instanceof Element&&workspace.current?.contains(to))return controlName(to);
    return 'Calendar date';
  }
  function select(event:CalendarEvent,element:HTMLElement|null){
<<<<<<< HEAD
    trigger.current=element instanceof HTMLButtonElement?element:null;
    setSelectedId(event.id);
=======
    trigger.current={element:element instanceof HTMLButtonElement?element:null,id:event.id};
    setOpened(current=>({id:event.id,turn:(current?.turn??0)+1}));
>>>>>>> origin/claude/base44-frontend-connect
  }
  return <section ref={workspace} className="catalog-body calendar-workspace">
    <div className="catalog-heading">
      <h2 ref={period} tabIndex={-1}>{data.days===7?'Week of ':''}{dateLabel(data.date)}</h2>
      <div className="calendar-actions">
        <button aria-pressed={data.days===1} onClick={()=>show(1,'Day')}>Day</button>
        <button aria-pressed={data.days===7} onClick={()=>show(7,'Week')}>Week</button>
      </div>
    </div>
    <div className="catalog-tools">
      <div className="calendar-actions">
        <button onClick={()=>step(-1,'Previous')} disabled={!isCalendarDate(previous)}>Previous</button>
        <button onClick={today}>Today</button>
        <button onClick={()=>step(1,'Next')} disabled={!isCalendarDate(next)}>Next</button>
      </div>
      <label>Calendar date<input aria-label="Calendar date" type="date" min="1900-01-01" max="9998-12-31"
        {...dateDraft.bind} onChange={settles(dateDraft.bind.onChange)} onKeyDown={settles(dateDraft.bind.onKeyDown)}
        onBlur={settles(dateDraft.bind.onBlur,event=>handOff(event.relatedTarget))}/></label>
      <label>Resource filter<select value={filter} aria-label="Resource filter"
        onChange={e=>{const from=base();navigate(from.date,from.days,e.target.value,'Resource filter');}}>
        <option value="">All resources</option>
        {filter&&!data.inventory.resources.some(r=>r.id===filter)&&<option value={filter}>Unknown resource</option>}
        {data.inventory.resources.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
      <button onClick={()=>refresh('Refresh calendar')}>Refresh calendar</button>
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
            <Agenda data={data} days={days} events={events} filtered={!!filter} select={select}/>:
            <ScheduleGrid data={data} days={days} events={events} filtered={!!filter} select={select}/>):
          <>
            <p className="catalog-message" role="status">{filter?'No events match this resource filter in this period.':'No recorded events for this period.'} Empty time still requires an availability check.</p>
            {/* Each day is still listed by date, as before the grid: an empty day says so in words. */}
            <Agenda data={data} days={days} events={events} filtered={!!filter} select={select}/>
          </>}
        {!!legendKinds.length&&<div className="calendar-legend" aria-label="Capacity legend">
          {legendKinds.map(kind=><span key={kind} className={'catalog-badge tone-'+tones[kind]}>{statuses[kind]}</span>)}
          <p>States recorded in this period. Unlisted states have no events here.</p>
        </div>}
      </div>
<<<<<<< HEAD
      {selected&&<EventInspector data={data} event={selected} close={close}/>}
=======
      {opened&&selected&&<EventInspector key={opened.turn} data={data} event={selected} close={()=>setOpened(undefined)}/>}
>>>>>>> origin/claude/base44-frontend-connect
    </div>
  </section>;
}
