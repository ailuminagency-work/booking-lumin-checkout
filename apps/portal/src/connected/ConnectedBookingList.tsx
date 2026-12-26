import {useEffect,useId,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {BusinessTimezone} from '@lumin/contracts';
import type {BookingRow} from '@lumin/runtime-client';
import {BOOKING_LABELS,BookingRecords} from './ConnectedOverview';

type TimezoneReader=()=>Promise<string|undefined>;
type DateFilter={reader:TimezoneReader}&(
 {phase:'loading'|'unavailable'}|
 {phase:'ready';timezone:string;date:string}
);

function scheduledDate(formatter:Intl.DateTimeFormat,timestamp:string){
 const parts=formatter.formatToParts(new Date(timestamp));
 const year=parts.find(part=>part.type==='year')?.value.padStart(4,'0');
 const month=parts.find(part=>part.type==='month')?.value;
 const day=parts.find(part=>part.type==='day')?.value;
 return year&&month&&day?`${year}-${month}-${day}`:undefined;
}

export function ConnectedBookingList({bookings,loading,readFailed,readBusinessTimezone,showCalendar}:{
 showCalendar?:boolean;
 bookings:BookingRow[];
 loading:boolean;
 readFailed:boolean;
 readBusinessTimezone?:TimezoneReader;
}){
 const [status,setStatus]=useState('');
 const [dateFilter,setDateFilter]=useState<DateFilter>();
 const pendingTimezone=useRef<{reader:TimezoneReader}|null>(null);
 const statusSelect=useRef<HTMLSelectElement>(null);
 const dateInput=useRef<HTMLInputElement>(null);
 const scopeId=useId();
 const timezoneId=useId();
 useEffect(()=>()=>{pendingTimezone.current=null;},[readBusinessTimezone]);

 const currentDateFilter=dateFilter?.reader===readBusinessTimezone?dateFilter:undefined;
 const verifiedDateFilter=currentDateFilter?.phase==='ready'?currentDateFilter:undefined;
 const date=verifiedDateFilter?.date??'';
 const formatter=date&&verifiedDateFilter?new Intl.DateTimeFormat('en-US',{
  timeZone:verifiedDateFilter.timezone,calendar:'iso8601',numberingSystem:'latn',
  year:'numeric',month:'2-digit',day:'2-digit',
 }):undefined;
 const visibleBookings=bookings.filter(booking=>
  (!status||booking.state===status)&&(!formatter||scheduledDate(formatter,booking.slot_start)===date)
 );
 const noMatch=status&&date?'No loaded bookings match the selected status and date.':
  date?'No loaded bookings match this scheduled date.':'No loaded bookings match this status.';

 async function verifyTimezone(){
  if(!readBusinessTimezone||pendingTimezone.current?.reader===readBusinessTimezone)return;
  const request={reader:readBusinessTimezone};
  pendingTimezone.current=request;
  setDateFilter({...request,phase:'loading'});
  const timezone=BusinessTimezone.safeParse(await readBusinessTimezone().catch(()=>undefined));
  if(pendingTimezone.current!==request)return;
  pendingTimezone.current=null;
  setDateFilter(timezone.success?
   {...request,phase:'ready',timezone:timezone.data,date:''}:
   {...request,phase:'unavailable'}
  );
 }

 return <section className="connected-bookings">
  <div className="page-header">
   <div>
    <h1>Bookings</h1>
    <p className="page-subtitle">Review recent bookings and requests from your business.</p>
   </div>
   {showCalendar?<Link className="workspace-chip" to="/calendar">Calendar</Link>:<span className="workspace-chip">Connected records</span>}
  </div>
  <div className="panel">
   <div className="panel-header">
    <h2>Recent bookings and requests</h2>
    <div style={{display:'flex',alignItems:'end',flexWrap:'wrap',gap:'0.5rem',maxWidth:'100%'}}>
     <label className="field">Booking status
      <select ref={statusSelect} aria-describedby={scopeId} value={status} onChange={event=>setStatus(event.target.value)}>
       <option value="">All statuses</option>
       {Object.entries(BOOKING_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
     </label>
     {status&&<button className="btn btn-secondary" type="button" onClick={()=>{
      setStatus('');
      statusSelect.current?.focus();
     }}>Reset status filter</button>}
     {readBusinessTimezone&&<button className="btn btn-secondary" type="button"
      disabled={currentDateFilter?.phase==='loading'} onClick={()=>void verifyTimezone()}>
      {verifiedDateFilter?'Refresh business timezone':currentDateFilter?.phase==='unavailable'?'Retry business timezone':'Filter by scheduled date'}
     </button>}
     {verifiedDateFilter&&<>
      <label className="field">Scheduled date
       <input type="date" ref={dateInput} value={date} aria-describedby={timezoneId}
        onChange={event=>setDateFilter({...verifiedDateFilter,date:event.target.value})}/>
      </label>
      {date&&<button className="btn btn-secondary" type="button" onClick={()=>{
       setDateFilter({...verifiedDateFilter,date:''});
       dateInput.current?.focus();
      }}>Reset scheduled date</button>}
     </>}
    </div>
   </div>
   <p id={scopeId} className="muted">Filters up to 100 recent records loaded for this business.</p>
   {verifiedDateFilter&&<p id={timezoneId} className="muted">Date filtering uses {verifiedDateFilter.timezone}. The table shows times in your device timezone.</p>}
   {currentDateFilter?.phase==='loading'&&<p role="status">Verifying the business timezone.</p>}
   {currentDateFilter?.phase==='unavailable'&&<p role="status">The business timezone could not be verified. Status filtering is still available.</p>}
   {loading?<p role="status" className="workspace-empty">Loading.</p>:
    readFailed?<p role="status" className="workspace-empty">Booking records could not be verified.</p>:
    bookings.length===0?<p role="status" className="workspace-empty">No bookings found.</p>:
    visibleBookings.length===0?<p role="status" className="workspace-empty">{noMatch}</p>:
    <>
     {(status||date)&&<p role="status" className="muted">Showing {visibleBookings.length} of {bookings.length} loaded bookings.</p>}
     <BookingRecords bookings={visibleBookings}/>
    </>}
   <p className="panel-footnote">Status comes from the business database. Unconfirmed requests do not guarantee an appointment.</p>
  </div>
 </section>;
}
