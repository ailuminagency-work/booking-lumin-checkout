import {useCallback,useEffect,useId,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {BusinessTimezone} from '@lumin/contracts';
import type {BookingRow} from '@lumin/runtime-client';
import {BOOKING_LABELS} from './ConnectedOverview';
import './ConnectedBookingList.css';

type TimezoneReader=()=>Promise<string|undefined>;
// Keep the owner's filter choices across routes. Every remount rechecks the business timezone.
export type BookingFilterMemory={status:string;requestedDate:string;dateEnabled:boolean};
type DateFilter={reader:TimezoneReader;scope:BookingFilterMemory}&(
 {phase:'loading'|'unavailable'}|
 {phase:'ready';timezone:string;date:string}
);

function scheduledDate(formatter:Intl.DateTimeFormat,timestamp:string){
 const scheduled=new Date(timestamp);
 if(!Number.isFinite(scheduled.getTime()))return undefined;
 const parts=formatter.formatToParts(scheduled);
 const year=parts.find(part=>part.type==='year')?.value.padStart(4,'0');
 const month=parts.find(part=>part.type==='month')?.value;
 const day=parts.find(part=>part.type==='day')?.value;
 return year&&month&&day?`${year}-${month}-${day}`:undefined;
}

export function ConnectedBookingList({bookings,loading,readFailed,readBusinessTimezone,rememberedFilters,onRetry}:{
 bookings:BookingRow[];
 loading:boolean;
 readFailed:boolean;
 readBusinessTimezone?:TimezoneReader;
 rememberedFilters:BookingFilterMemory;
 onRetry:()=>void;
}){
 const [statusSelection,setStatusSelection]=useState({scope:rememberedFilters,value:rememberedFilters.status});
 const [dateFilter,setDateFilter]=useState<DateFilter>();
 const pendingTimezone=useRef<{reader:TimezoneReader;scope:BookingFilterMemory}|null>(null);
 const statusSelect=useRef<HTMLSelectElement>(null);
 const dateInput=useRef<HTMLInputElement>(null);
 const scopeId=useId();
 const timezoneId=useId();
 const listHeading=useRef<HTMLHeadingElement>(null);

 const status=statusSelection.scope===rememberedFilters?statusSelection.value:rememberedFilters.status;
 const currentDateFilter=dateFilter?.reader===readBusinessTimezone&&dateFilter?.scope===rememberedFilters?dateFilter:undefined;
 const verifiedDateFilter=currentDateFilter?.phase==='ready'?currentDateFilter:undefined;
 const restoringDate=!!readBusinessTimezone&&!!rememberedFilters.requestedDate&&
  (!currentDateFilter||currentDateFilter.phase==='loading');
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

 const verifyTimezone=useCallback(async(requestedDate:string)=>{
  if(!readBusinessTimezone||(pendingTimezone.current?.reader===readBusinessTimezone&&pendingTimezone.current.scope===rememberedFilters))return;
  const request={reader:readBusinessTimezone,scope:rememberedFilters};
  pendingTimezone.current=request;
  setDateFilter({...request,phase:'loading'});
  const timezone=BusinessTimezone.safeParse(await readBusinessTimezone().catch(()=>undefined));
  if(pendingTimezone.current!==request)return;
  pendingTimezone.current=null;
  if(timezone.success)rememberedFilters.dateEnabled=true;
  setDateFilter(timezone.success?
   {...request,phase:'ready',timezone:timezone.data,date:requestedDate}:
   {...request,phase:'unavailable'}
  );
 },[readBusinessTimezone,rememberedFilters]);

 useEffect(()=>{
  if(rememberedFilters.dateEnabled)void verifyTimezone(rememberedFilters.requestedDate);
  return ()=>{pendingTimezone.current=null;};
 },[rememberedFilters,verifyTimezone]);

 function changeStatus(value:string){
  rememberedFilters.status=value;
  setStatusSelection({scope:rememberedFilters,value});
 }
 function changeDate(value:string){
  if(!verifiedDateFilter)return;
  rememberedFilters.requestedDate=value;
  setDateFilter({...verifiedDateFilter,date:value});
 }

 return <section className="connected-bookings">
  <div className="page-header">
   <div>
    <h1>Bookings</h1>
    <p className="page-subtitle">Review recent bookings and requests from your business.</p>
   </div>
  </div>
  <div className="panel">
   <div className="panel-header">
    <h2 ref={listHeading} tabIndex={-1}>Recent bookings and requests</h2>
    <div className="booking-list-filters">
     <label className="field">Booking status
      <select ref={statusSelect} aria-describedby={scopeId} value={status} onChange={event=>changeStatus(event.target.value)}>
       <option value="">All statuses</option>
       {Object.entries(BOOKING_LABELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
     </label>
     {status&&<button className="btn btn-secondary" type="button" onClick={()=>{
      changeStatus('');
      statusSelect.current?.focus();
     }}>Reset status filter</button>}
     {readBusinessTimezone&&<button className="btn btn-secondary" type="button"
      disabled={currentDateFilter?.phase==='loading'||restoringDate} onClick={()=>{
       if(verifiedDateFilter)rememberedFilters.requestedDate='';
       void verifyTimezone(rememberedFilters.requestedDate);
      }}>
      {verifiedDateFilter?'Refresh business timezone':currentDateFilter?.phase==='unavailable'?'Retry business timezone':'Filter by scheduled date'}
     </button>}
     {verifiedDateFilter&&<>
      <label className="field">Scheduled date
       <input type="date" ref={dateInput} value={date} aria-describedby={timezoneId}
        onChange={event=>changeDate(event.target.value)}/>
      </label>
      {date&&<button className="btn btn-secondary" type="button" onClick={()=>{
       changeDate('');
       dateInput.current?.focus();
      }}>Reset scheduled date</button>}
     </>}
    </div>
   </div>
   <p id={scopeId} className="muted">Filters up to 100 recent records loaded for this business.</p>
   {verifiedDateFilter&&<p id={timezoneId} className="muted">Date filtering uses {verifiedDateFilter.timezone}. The list shows times in your device timezone.</p>}
   {(currentDateFilter?.phase==='loading'||restoringDate)&&<p role="status">Verifying the business timezone.</p>}
   {currentDateFilter?.phase==='unavailable'&&<p role="status">The business timezone could not be verified. Status filtering is still available.</p>}
   {loading?<p role="status" className="workspace-empty">Loading.</p>:
    readFailed?<div className="booking-list-unavailable"><p role="status">Booking records could not be verified.</p><button className="btn btn-secondary" type="button" onClick={()=>{listHeading.current?.focus();onRetry();}}>Retry booking records</button></div>:
    restoringDate?null:
    bookings.length===0?<p role="status" className="workspace-empty">No bookings found.</p>:
    visibleBookings.length===0?<p role="status" className="workspace-empty">{noMatch}</p>:
    <>
     {(status||date)&&<p role="status" className="muted">Showing {visibleBookings.length} of {bookings.length} loaded bookings.</p>}
     <ul className="booking-list-results" aria-label="Loaded booking records">{visibleBookings.map(booking=>{
      const scheduled=new Date(booking.slot_start);
      const validDate=Number.isFinite(scheduled.getTime());
      const rowId=scopeId+'-'+booking.id;
      return <li key={booking.id}>
       <Link to={'/bookings/'+booking.id} aria-label={booking.reference} aria-describedby={rowId+'-time '+rowId+'-state'}>
        <strong>{booking.reference}</strong>
        <time id={rowId+'-time'} dateTime={validDate?booking.slot_start:undefined}>{validDate?scheduled.toLocaleString():'Scheduled time unavailable'}</time>
        <span id={rowId+'-state'} className={'booking-status status-'+booking.state}>{BOOKING_LABELS[booking.state]??'Unknown'}</span>
        <span className="booking-list-arrow" aria-hidden="true">→</span>
       </Link>
      </li>;
     })}</ul>
    </>}
   <p className="panel-footnote">Status comes from the business database. Unconfirmed requests do not guarantee an appointment.</p>
  </div>
 </section>;
}
