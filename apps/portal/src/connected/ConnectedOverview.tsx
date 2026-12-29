import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import type {BookingRow,ServiceRow} from '@lumin/runtime-client';
import type {OwnerBookingPeriodCounts} from '@lumin/contracts';
import {PortalIcon} from '../components/Layout';
import './ConnectedOverview.css';
export const BOOKING_LABELS:Record<string,string>={draft:'Unconfirmed request',pending_payment:'Awaiting payment',confirmed:'Confirmed',completed:'Completed',cancelled:'Cancelled',refunded:'Refunded',failed:'Failed'};
export function BookingRecords({bookings}:{bookings:BookingRow[]}){return <div className="table-wrap"><table className="booking-records"><thead><tr><th>Booking reference</th><th>Scheduled time</th><th>Status</th></tr></thead><tbody>{bookings.map(booking=><tr key={booking.id}><td><Link to={'/bookings/'+booking.id}>{booking.reference}</Link></td><td>{new Date(booking.slot_start).toLocaleString()}</td><td><span className={'booking-status status-'+booking.state}>{BOOKING_LABELS[booking.state]??'Unknown'}</span></td></tr>)}</tbody></table></div>;}
const workspaceLinks=[
 {to:'/embed',title:'Booking form',detail:'Open the booking form workspace',icon:'form'},
 {to:'/services',title:'Services & pricing',detail:'Review your offers',icon:'services'},
 {to:'/settings',title:'Business settings',detail:'Review business configuration',icon:'settings'},
] as const;

type OverviewProps = {
 bookings:BookingRow[];
 services:ServiceRow[];
 loading:boolean;
 readFailures:{bookings:boolean;services:boolean};
 periodCounts?:OwnerBookingPeriodCounts|null;
 onRefresh?:()=>void;
};

function scheduledLabel(value:string,timezone:string) {
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return 'Scheduled time unavailable';
 const options:Intl.DateTimeFormatOptions={weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'};
 try{return new Intl.DateTimeFormat(undefined,{...options,timeZone:timezone}).format(date);}
 catch{return new Intl.DateTimeFormat(undefined,{...options,timeZone:'UTC'}).format(date);}
}

function nextConfirmed(bookings:BookingRow[],now:number) {
 let next:BookingRow|undefined;
 for(const booking of bookings){
  if(booking.state!=='confirmed')continue;
  const scheduled=Date.parse(booking.slot_start);
  if(scheduled>=now&&(!next||scheduled<Date.parse(next.slot_start)))next=booking;
 }
 return next;
}

function NextBooking({booking,loading,failed,timezone}:{booking:BookingRow|undefined;loading:boolean;failed:boolean;timezone:string}) {
 return <section className="owner-home-next" aria-labelledby="owner-home-next-title">
  <div className="owner-home-next-icon"><PortalIcon name="bookings"/></div>
  <div className="owner-home-next-copy">
   <h2 id="owner-home-next-title">Next confirmed booking</h2>
   {loading?<p>Checking the latest bookings…</p>:failed?<p>The next booking is unverified.</p>:booking?<>
    <p className="owner-home-reference">{booking.reference}</p>
    <time dateTime={booking.slot_start}>{scheduledLabel(booking.slot_start,timezone)}</time>
    <p className="owner-home-next-scope">From the latest booking records.</p>
   </>:<p>No upcoming confirmed booking in the latest records.</p>}
  </div>
  {booking&&<Link className="owner-home-next-action" to={'/bookings/'+booking.id}>
   Open next booking <span aria-hidden="true">→</span>
  </Link>}
 </section>;
}

function RecentBookings({bookings,loading,failed,timezone}:{bookings:BookingRow[];loading:boolean;failed:boolean;timezone:string}) {
 return <section className="owner-home-card owner-home-recent" aria-labelledby="owner-home-recent-title">
  <header><h2 id="owner-home-recent-title">Recent bookings</h2></header>
  {loading?<p className="owner-home-muted">Loading booking records…</p>:failed?
   <p className="owner-home-muted">Booking records could not be verified. Use Refresh to try again.</p>:bookings.length?
   <ul className="owner-home-booking-list">{bookings.slice(0,5).map(booking=><li key={booking.id}>
    <Link to={'/bookings/'+booking.id} className="owner-home-booking-link" aria-label={booking.reference}
     aria-describedby={'home-time-'+booking.id+' home-state-'+booking.id}>
     <span className="owner-home-booking-meta">
      <strong>{booking.reference}</strong>
      <time id={'home-time-'+booking.id} dateTime={booking.slot_start}>{scheduledLabel(booking.slot_start,timezone)}</time>
     </span>
     <span id={'home-state-'+booking.id} className={'owner-home-state owner-home-state-'+booking.state}>{BOOKING_LABELS[booking.state]??'Unknown'}</span>
     <span className="owner-home-row-arrow" aria-hidden="true">→</span>
    </Link>
   </li>)}</ul>:<div className="owner-home-empty"><h3>No bookings loaded</h3><p>New bookings will appear here.</p></div>}
 </section>;
}

export function ConnectedOverview({bookings,services,loading,readFailures,onRefresh,periodCounts}:OverviewProps){
 const [clockTick,setClockTick]=useState(0);
 const now=Math.max(Date.now(),clockTick);
 const next=!loading&&!readFailures.bookings?nextConfirmed(bookings,now):undefined;
 const nextStart=next?Date.parse(next.slot_start):null;
 useEffect(()=>{
  if(nextStart===null)return;
  const until=nextStart-Date.now()+1;
  const timer=setTimeout(()=>setClockTick(Date.now()),Math.max(1,Math.min(until,60*60*1000)));
  return ()=>clearTimeout(timer);
 },[nextStart,clockTick]);
 const timezone='UTC';
 const failed=readFailures.bookings||readFailures.services;
 const count=(value:number,unavailable:boolean)=>loading?'—':unavailable?'Unavailable':value;
 const confirmedCount=bookings.filter(booking=>booking.state==='confirmed').length;
 const activeCount=services.filter(service=>service.active).length;
 return <div className="connected-overview owner-home" aria-busy={loading||undefined}>
  <header className="owner-home-header">
   <h1>Dashboard</h1>
   <div className="owner-home-actions">
    {onRefresh&&<button type="button" className="owner-home-refresh" disabled={loading} onClick={onRefresh}>
     {failed&&!loading?'Retry dashboard data':'Refresh dashboard'}
    </button>}
    <Link className="owner-home-primary" to="/bookings">View bookings <span aria-hidden="true">→</span></Link>
   </div>
  </header>
  {loading?<p className="visually-hidden" role="status">Loading dashboard data.</p>:failed?
   <p className="visually-hidden" role="status">Some dashboard data could not be verified.</p>:null}

  <div className="owner-home-snapshot">
   <NextBooking booking={next} loading={loading} failed={readFailures.bookings} timezone={timezone}/>
   <div className="workspace-summary owner-home-record-summary">
    <section><h2>Bookings loaded</h2><strong>{count(bookings.length,readFailures.bookings)}</strong>
     <p>Latest records, up to 100. Not an all-time total.</p>
     {!loading&&!readFailures.bookings&&bookings.length>0&&<div className="owner-home-proportion">
      <span>{confirmedCount} of {bookings.length} confirmed</span>
      <progress aria-label="Confirmed share of loaded bookings" value={confirmedCount} max={bookings.length}/>
     </div>}
    </section>
    <section><h2>Active services loaded</h2><strong>{count(activeCount,readFailures.services)}</strong>
     <p>Connected simple-service catalog.</p>
     {!loading&&!readFailures.services&&services.length>0&&<div className="owner-home-proportion">
      <span>{activeCount} of {services.length} active</span>
      <progress aria-label="Active share of loaded services" value={activeCount} max={services.length}/>
     </div>}
    </section>
   </div>
  </div>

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
  <div className="owner-home-columns">
   <RecentBookings bookings={bookings} loading={loading} failed={readFailures.bookings} timezone={timezone}/>
   <section className="owner-home-card owner-home-tools" aria-labelledby="owner-home-tools-title">
    <h2 id="owner-home-tools-title">Workspace</h2>
    <ul>{workspaceLinks.map(({to,title,detail,icon})=><li key={to}>
     <Link to={to} aria-label={title}><span className="owner-home-tool-icon"><PortalIcon name={icon}/></span>
      <span><strong>{title}</strong><small>{detail}</small></span><span aria-hidden="true" className="owner-home-row-arrow">→</span>
     </Link>
    </li>)}</ul>
   </section>
  </div>
 </div>;
}
