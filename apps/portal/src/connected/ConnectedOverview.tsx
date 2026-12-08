import {Link} from 'react-router-dom';
import type {BookingRow,ServiceRow} from '@lumin/runtime-client';
import type {OwnerBookingPeriodCounts} from '@lumin/contracts';
import {PortalIcon} from '../components/Layout';
export const BOOKING_LABELS:Record<string,string>={draft:'Unconfirmed request',pending_payment:'Awaiting payment',confirmed:'Confirmed',completed:'Completed',cancelled:'Cancelled',refunded:'Refunded',failed:'Failed'};
export function BookingRecords({bookings}:{bookings:BookingRow[]}){return <div className="table-wrap"><table className="booking-records"><thead><tr><th>Booking reference</th><th>Scheduled time</th><th>Status</th></tr></thead><tbody>{bookings.map(booking=><tr key={booking.id}><td><Link to={'/bookings/'+booking.id}>{booking.reference}</Link></td><td>{new Date(booking.slot_start).toLocaleString()}</td><td><span className={'booking-status status-'+booking.state}>{BOOKING_LABELS[booking.state]??'Unknown'}</span></td></tr>)}</tbody></table></div>;}
/** Loaded records only. No demo metrics, inferred revenue or provider readiness. */
export function ConnectedOverview({
 bookings,
 services,
 loading,
 readFailures,
 periodCounts,
}:{
 bookings:BookingRow[];
 services:ServiceRow[];
 loading:boolean;
 readFailures:{bookings:boolean;services:boolean};
 periodCounts?:OwnerBookingPeriodCounts|null;
}){
 const count=(value:number,unavailable:boolean)=>loading?'—':unavailable?'Unavailable':value;
 return <div className="connected-overview">
  <div className="page-header"><div><h1>Dashboard</h1><p className="page-subtitle">Your booking workspace, at a glance.</p></div><Link className="btn btn-primary" to="/bookings">View bookings <span aria-hidden="true">↗</span></Link></div>
  <div className="workspace-summary"><section className="summary-card"><span className="summary-icon"><PortalIcon name="bookings"/></span><div><h2>Bookings loaded</h2><strong>{count(bookings.length,readFailures.bookings)}</strong><p>Latest records, up to 100. Not an all-time total.</p></div></section><section className="summary-card"><span className="summary-icon"><PortalIcon name="services"/></span><div><h2>Active services loaded</h2><strong>{count(services.filter(service=>service.active).length,readFailures.services)}</strong><p>From the connected simple-service catalog.</p></div></section></div>
  {periodCounts!==undefined&&<section className="panel">
   <h2>Scheduled bookings</h2>
   {loading?<p role="status">Loading scheduled booking counts.</p>:periodCounts?<div className="table-wrap">
    <table className="booking-records">
     <caption>By scheduled start in {periodCounts.timezone}. Weeks begin Monday.</caption>
     <thead><tr><th scope="col">Period</th><th scope="col">Confirmed</th><th scope="col">Completed</th><th scope="col">Cancelled</th></tr></thead>
     <tbody>{([['Today','today'],['This week','week'],['This month','month']] as const).map(([label,period])=><tr key={period}>
      <th scope="row">{label}</th>
      <td>{periodCounts[period].confirmed}</td>
      <td>{periodCounts[period].completed}</td>
      <td>{periodCounts[period].cancelled}</td>
     </tr>)}</tbody>
    </table>
   </div>:<p role="status">Scheduled booking counts could not be verified. Use Refresh to try again.</p>}
  </section>}
  <div className="workspace-grid"><section className="panel recent-bookings"><div className="panel-header"><h2><PortalIcon name="bookings"/> Recent bookings</h2><Link to="/bookings">View all <span aria-hidden="true">→</span></Link></div>{loading?<p role="status" className="workspace-empty">Loading booking records.</p>:readFailures.bookings?<p role="status" className="workspace-empty">Booking records could not be verified. Use Refresh to try again.</p>:bookings.length?<BookingRecords bookings={bookings.slice(0,5)}/>:<div className="workspace-empty"><PortalIcon name="bookings"/><h3>No bookings loaded</h3><p>Bookings and requests will appear here when they are available in your business database.</p></div>}<p className="panel-footnote">Unconfirmed requests do not guarantee an appointment.</p></section>
  <section className="panel workspace-tools"><div className="panel-header"><h2><PortalIcon name="form"/> Your workspace</h2></div><Link to="/embed" className="workspace-tool"><span><strong>Booking form</strong><small>Open your booking form workspace</small></span><span aria-hidden="true">→</span></Link><Link to="/services" className="workspace-tool"><span><strong>Services &amp; pricing</strong><small>Review the connected service catalog</small></span><span aria-hidden="true">→</span></Link><Link to="/settings" className="workspace-tool"><span><strong>Business settings</strong><small>Review your business configuration</small></span><span aria-hidden="true">→</span></Link></section></div>
 </div>;
}
