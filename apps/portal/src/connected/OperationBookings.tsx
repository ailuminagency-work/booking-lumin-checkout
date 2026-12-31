import {useEffect,useRef,useState} from 'react';
import {inDashboardPeriod} from './dashboard-period';
import {Link,useLocation,useSearchParams} from 'react-router-dom';
import {formatMoney,type Money,type OperationBooking,type OwnerOperations} from '@lumin/contracts';
import type {RuntimeClient} from '@lumin/runtime-client';
import type {Workspace,BookingDocumentsClient} from './OwnerOperationsPage';
import {ConnectedBookingPaymentSummary} from './ConnectedBookingPaymentSummary';
import {ConnectedConfirmationReceipts} from './ConnectedConfirmationReceipts';
import {ConnectedBookingTestInvoice,type BookingTestInvoiceClient} from './ConnectedBookingTestInvoice';
import {BookingActions} from './OperationActions';
import {instantLabel,wallMinute} from './calendar-time';

const money=(value:Money)=>formatMoney(value,'en-US','code');
const label=(input:string)=>input.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ').toLowerCase().replace(/^./,s=>s.toUpperCase());
const status=(booking:OperationBooking)=><span className={'catalog-badge'+(booking.state==='confirmed'?' is-active':'')}>
  {label(booking.state)} · {label(booking.phase)}
</span>;

export type HistoryItem=OperationBooking|NonNullable<OwnerOperations['customers'][number]['earlier']>[number];
export function BookingRows({data,rows}:{data:OwnerOperations;rows:HistoryItem[]}){
  return <ul className="catalog-rows">
    {rows.map(b=>'phase' in b?<li className="inventory-row" key={b.id} data-testid={'booking-'+b.id}>
      <div>
        {status(b)}
        <h3><Link to={'/bookings/'+b.id}>{b.reference}</Link> · {b.serviceName}</h3>
        <p>{b.customer.name} · {instantLabel(b.start,data.timezone)}</p>
        <p>{[b.resourceName,b.location].filter(Boolean).join(' · ')} · Quantity {b.quantity}</p>
      </div>
      <div><strong>{money(b.pricing.total)}</strong><p>Payment · {label(b.paymentState)}</p></div>
    </li>:<li className="inventory-row" key={b.id} data-testid={'booking-'+b.id}>
      <div>
        <span className={'catalog-badge'+(b.state==='confirmed'?' is-active':'')}>{label(b.state)}</span>
        <h3><Link to={'/bookings/'+b.id}>{b.reference}</Link> · Earlier booking</h3>
        <p>{instantLabel(b.start,data.timezone)} – {instantLabel(b.end,data.timezone)}</p>
      </div>
    </li>)}
  </ul>;
}

export type OperationBookingFilters={query:string;service:string;state:string;date:string;sort:string};
export const newOperationBookingFilters=():OperationBookingFilters=>({query:'',service:'',state:'',date:'',sort:'soonest'});

export function BookingIndex({data,rememberedFilters}:{data:OwnerOperations;rememberedFilters?:OperationBookingFilters}){
  // Only the signed-in portal owns this memory. Never put customer searches in
  // URLs or persistent browser storage; a new tenant or auth scope gets a new object.
  const [local]=useState(newOperationBookingFilters);
  const memory=rememberedFilters??local;
  const [selection,setSelection]=useState(()=>({scope:memory,values:{...memory}}));
  const filters=selection.scope===memory?selection.values:memory;
  const {query,service,date,sort}=filters;
  function change(patch:Partial<OperationBookingFilters>){
    Object.assign(memory,patch);
    setSelection({scope:memory,values:{...memory}});
  }
  const [params,setParams]=useSearchParams();
  const period=params.get('period');
  const windowed=period==='week'||period==='upcoming';
  const state=windowed?'confirmed':params.get('state')??filters.state;
  function setState(value:string){
    change({state:value});
    const next=new URLSearchParams(params);
    next.delete('period');
    if(value)next.set('state',value);else next.delete('state');
    setParams(next,{replace:true});
  }
  const searchField=useRef<HTMLInputElement>(null);
  const search=query.trim().toLowerCase();
  const offerings=new Map(data.bookings.map(b=>[b.serviceId,b.serviceName]));
  const rows=data.bookings.filter(b=>(!state||state===b.state)&&(!service||b.serviceId===service)
    &&(!windowed||inDashboardPeriod(b,Date.parse(data.now),period))
    &&(!date||wallMinute(b.start,data.timezone).slice(0,10)===date)
    &&[b.reference,b.serviceName,b.resourceName,b.location,b.customer.name,b.customer.email,b.customer.phone,b.paymentState]
      .some(v=>v?.toLowerCase().includes(search)))
    .sort((a,b)=>sort==='customer'?a.customer.name.localeCompare(b.customer.name)
      :(Date.parse(a.start)-Date.parse(b.start))*(sort==='soonest'?1:-1));
  return <div data-testid="operations-list">
    {windowed&&<p>Confirmed bookings · {period==='week'?'Next 7 days':'Upcoming'} · As of {instantLabel(data.now,data.timezone)}</p>}
    <div className="catalog-tools">
      <label className="catalog-search">Search bookings<input ref={searchField} type="search" value={query} onChange={e=>change({query:e.target.value})}
        placeholder="Reference, customer or resource"/></label>
      <label className="catalog-filter">Booking state<select value={state} onChange={e=>setState(e.target.value)}>
        <option value="">All states</option>
        {state&&!data.bookings.some(b=>b.state===state)&&<option value={state}>No matching state</option>}
        {[...new Set(data.bookings.map(b=>b.state))].map(s=><option key={s} value={s}>{label(s)}</option>)}
      </select></label>
      <label className="catalog-filter">Scheduled date<input type="date" value={date} onChange={e=>change({date:e.target.value})}/></label>
      <label className="catalog-filter">Offering<select value={service} onChange={e=>change({service:e.target.value})}>
        <option value="">All offerings</option>
        {service&&!offerings.has(service)&&<option value={service}>Previously selected offering</option>}
        {[...offerings].map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <label className="catalog-filter">Sort by<select value={sort} onChange={e=>change({sort:e.target.value})}>
        <option value="soonest">Earliest first</option>
        <option value="latest">Latest first</option>
        <option value="customer">Customer name</option>
      </select></label>
      {/* The button leaves with the filters it clears, so the keyboard goes to the first filter, not the page body. */}
      {(query||date||state||service)&&<button type="button" onClick={()=>{change({query:'',service:'',date:''});setState('');
        searchField.current?.focus();}}>Clear filters</button>}
    </div>
    <p role="status" className="catalog-result">{rows.length?rows.length+' of '+data.bookings.length+' bookings':
      data.bookings.length?'No bookings match these filters.':'No reservations yet. Check Earlier bookings for previous requests.'}</p>
    <BookingRows data={data} rows={rows}/>
  </div>;
}

export function BookingRecord(props:Workspace&{booking:OperationBooking;client:RuntimeClient['settings'];documents?:BookingDocumentsClient;testInvoices?:BookingTestInvoiceClient}){
  const {data,booking:b}=props;
  const [showReceipts,setShowReceipts]=useState(false);
  const {hash}=useLocation();
  const payment=useRef<HTMLElement>(null);
  // A plain read never carries a receipt. A receipt marks the snapshot of a
  // verified save: this record is then remounted and the page moves focus to
  // its result notice, which must stay there.
  const [afterSave]=useState(!!data.receipt);
  // The record is fetched and rendered after navigation, when the browser has
  // already given up on the #payment fragment (the Payments "Open related
  // booking" link). Honor it here once the section exists.
  useEffect(()=>{
    if(hash!=='#payment'||afterSave)return;
    // Wait a frame: the page focuses its heading when the records load, and
    // that parent effect runs after this one.
    const frame=requestAnimationFrame(()=>{
      payment.current?.scrollIntoView({block:'start'});
      payment.current?.focus({preventScroll:true});
    });
    return ()=>cancelAnimationFrame(frame);
  },[hash,afterSave]);
  const time=(iso:string)=>instantLabel(iso,data.timezone);
  const lead=data.leads.find(l=>l.bookingId===b.id);
  return <div data-testid="operations-detail">
    <div className="catalog-heading">
      <div><h2>{b.serviceName}</h2>{status(b)}</div>
      <Link to={'/calendar?date='+wallMinute(b.start,data.timezone).slice(0,10)}>View on calendar</Link>
    </div>
    <BookingActions {...props}/>
    <div className="operations-grid">
      <section>
        <h2>Schedule</h2>
        <dl>
          <div><dt>Starts</dt><dd>{time(b.start)}</dd></div>
          <div><dt>Ends</dt><dd>{time(b.end)}</dd></div>
          <div><dt>Location</dt><dd>{b.location||'Not recorded'}</dd></div>
          <div><dt>Resource</dt><dd>{b.resourceName||'No assigned resource'}</dd></div>
          {b.category&&<div><dt>Category</dt><dd>{b.category}</dd></div>}
          <div><dt>Quantity</dt><dd>{b.quantity}</dd></div>
          <div><dt>Booking type</dt><dd>{label(b.mode)}</dd></div>
          {b.periodMinutes!==null&&<div><dt>Rental periods</dt><dd>{b.periods} × {b.periodMinutes} min</dd></div>}
        </dl>
      </section>
      <section>
        <h2>Customer</h2>
        <Link to={'/customers/'+b.customerId}>{b.customer.name}</Link>
        <p>{b.customer.email}</p>
        {b.customer.phone&&<p>{b.customer.phone}</p>}
        {lead&&<Link to={'/leads/'+lead.id}>View original lead</Link>}
        <h3>Configuration and answers</h3>
        {b.answers.length?<dl>{b.answers.map((a,i)=><div key={i}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}</dl>:
          <p>No saved answers.</p>}
      </section>
      {(b.odometer!==null||b.pickupAt||b.returnAt)&&<section>
        <h2>Vehicle handover</h2>
        {b.maintenanceDue&&<p><span className="catalog-badge is-maintenance">Maintenance due</span></p>}
        <dl>
          {b.pickupAt&&<div><dt>Picked up</dt><dd>{time(b.pickupAt)}</dd></div>}
          {b.returnAt&&<div><dt>Returned</dt><dd>{time(b.returnAt)}</dd></div>}
          {b.startOdometer!==null&&<div><dt>Starting odometer</dt><dd>{b.startOdometer} km</dd></div>}
          {b.endOdometer!==null&&<div><dt>Ending odometer</dt><dd>{b.endOdometer} km</dd></div>}
          {b.startOdometer!==null&&b.endOdometer!==null&&<div><dt>Trip distance</dt><dd>{b.endOdometer-b.startOdometer} km</dd></div>}
          {b.odometer!==null&&<div><dt>Vehicle odometer</dt><dd>{b.odometer} km</dd></div>}
          {b.maintenanceAt!==null&&<div><dt>Maintenance threshold</dt><dd>{b.maintenanceAt} km</dd></div>}
          {b.turnaroundUntil&&<div><dt>Turnaround until</dt><dd>{time(b.turnaroundUntil)}</dd></div>}
        </dl>
      </section>}
      <section id="payment" ref={payment} tabIndex={-1} aria-labelledby="payment-heading">
        <h2 id="payment-heading">Payment</h2>
        <p>{label(b.paymentState)} · {b.provider}</p>
        <dl>
          {b.pricing.lines.map((line,i)=>{
            // PriceBreakdown stores unit prices. Only extend a line for display,
            // leaving the recorded subtotal, tax and paid amount untouched.
            const amount=line.quantity*line.amount.amount;
            return <div key={i}>
              <dt>{line.label}{line.quantity>1&&<> · {line.quantity} × {money(line.amount)}</>}</dt>
              <dd>{Number.isSafeInteger(amount)?money({amount,currency:line.amount.currency}):'Line amount unavailable'}</dd>
            </div>;
          })}
          <div><dt>Subtotal</dt><dd>{money(b.pricing.subtotal)}</dd></div>
          <div><dt>Tax</dt><dd>{money(b.pricing.tax)}</dd></div>
          {b.pricing.deposit.amount>0&&<div><dt>Deposit</dt><dd>{money(b.pricing.deposit)}</dd></div>}
          <div><dt>Total</dt><dd>{money(b.pricing.total)}</dd></div>
          <div><dt>{b.paymentState==='succeeded'?'Paid':'Original payment'}</dt>
            <dd>{money({amount:b.paid,currency:b.pricing.total.currency})}</dd></div>
        </dl>
        <details><summary>Payment and Journey references</summary><dl>
          <div><dt>Payment ID</dt><dd>{b.paymentId}</dd></div>
          <div><dt>Quote ID</dt><dd>{b.quoteId}</dd></div>
          <div><dt>Journey version</dt><dd>{b.versionId}</dd></div>
        </dl></details>
        {props.documents&&<details onToggle={event=>setShowReceipts(event.currentTarget.open)}>
          <summary>Receipts and confirmations</summary>
          {showReceipts&&<>
            <ConnectedBookingPaymentSummary client={props.documents} tenantId={data.tenantId} bookingId={b.id}/>
            <ConnectedConfirmationReceipts client={props.documents} tenantId={data.tenantId} bookingId={b.id}/>
            {props.testInvoices&&<ConnectedBookingTestInvoice client={props.testInvoices} tenantId={data.tenantId} bookingId={b.id}/>}
          </>}
        </details>}
      </section>
      <section>
        <h2>Activity</h2>
        {b.history.length?<ol>{b.history.map((event,i)=><li key={i}>
          <strong>{label(event.action)}</strong> · <time dateTime={event.at}>{time(event.at)}</time>
          {event.previous&&event.next&&<>
            <p>From {time(event.previous.start)} – {time(event.previous.end)} {event.previous.resource}</p>
            <p>To {time(event.next.start)} – {time(event.next.end)} {event.next.resource}</p>
          </>}
          {event.note&&<p>{event.note}</p>}
        </li>)}</ol>:<p>No activity recorded.</p>}
      </section>
    </div>
  </div>;
}
