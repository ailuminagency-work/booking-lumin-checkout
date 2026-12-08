import {useId,useRef,useState} from 'react';
import type {BookingRow} from '@lumin/runtime-client';
import {BOOKING_LABELS,BookingRecords} from './ConnectedOverview';

export function ConnectedBookingList({bookings,loading,readFailed}:{
 bookings:BookingRow[];
 loading:boolean;
 readFailed:boolean;
}){
 const [status,setStatus]=useState('');
 const statusSelect=useRef<HTMLSelectElement>(null);
 const scopeId=useId();
 const visibleBookings=status?bookings.filter(booking=>booking.state===status):bookings;

 return <section className="connected-bookings">
  <div className="page-header">
   <div>
    <h1>Bookings</h1>
    <p className="page-subtitle">Review recent bookings and requests from your business.</p>
   </div>
   <span className="workspace-chip">Connected records</span>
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
    </div>
   </div>
   <p id={scopeId} className="muted">Filters up to 100 recent records loaded for this business.</p>
   {loading?<p role="status" className="workspace-empty">Loading.</p>:
    readFailed?<p role="status" className="workspace-empty">Booking records could not be verified.</p>:
    bookings.length===0?<p role="status" className="workspace-empty">No bookings found.</p>:
    visibleBookings.length===0?<p role="status" className="workspace-empty">No loaded bookings match this status.</p>:
    <>
     {status&&<p role="status" className="muted">Showing {visibleBookings.length} of {bookings.length} loaded bookings.</p>}
     <BookingRecords bookings={visibleBookings}/>
    </>}
   <p className="panel-footnote">Status comes from the business database. Unconfirmed requests do not guarantee an appointment.</p>
  </div>
 </section>;
}
