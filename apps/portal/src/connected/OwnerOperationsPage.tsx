import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,NavLink,useLocation,useParams} from 'react-router-dom';
import {SaveOwnerOperation,type OwnerOperations} from '@lumin/contracts';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import {BookingIndex,BookingRecord,type OperationBookingFilters} from './OperationBookings';
import type {BookingTestInvoiceClient} from './ConnectedBookingTestInvoice';
import type {BookingPaymentSummaryClient} from './ConnectedBookingPaymentSummary';
import type {ConfirmationReceiptsClient} from './ConnectedConfirmationReceipts';
import {Customers,Leads} from './OperationContacts';
import {instantLabel} from './calendar-time';
import './service-catalog.css';
import './inventory.css';
import './owner-operations.css';

export type BookingDocumentsClient=BookingPaymentSummaryClient & ConfirmationReceiptsClient;
type Props={client:RuntimeClient['settings'];tenantId:string;legacy:ReactNode;documents?:BookingDocumentsClient;testInvoices?:BookingTestInvoiceClient;bookingFilters?:OperationBookingFilters};
export type Workspace={
  data:OwnerOperations;
  saving:boolean;
  save:(input:unknown)=>void;
  fail:(error:unknown)=>void;
  clear:()=>void;
};
const errors={
  invalid:'Check the details and the current status. This change cannot be applied.',
  stale:'Conflict. The record changed or the time is no longer available. Reload before making another change.',
  forbidden:'A current business owner membership is required to access these records.',
  session:'Your session expired. Sign in again to check the current records.',
  dependency:'Unable to verify the records. Check your connection and try again.',
  unknown:'We could not verify the result. Reload and check the record before trying again.',
  unsupported:'Owner operations are unavailable for this business.',
};

export function OwnerOperationsPage({client,tenantId,legacy,documents,testInvoices,bookingFilters}:Props){
  const {bookingId,customerId,leadId}=useParams();
  const {pathname}=useLocation();
  const page=pathname.split('/')[1];
  const [data,setData]=useState<OwnerOperations>();
  const [error,setError]=useState<SettingsError['kind']>();
  const [saved,setSaved]=useState(false);
  const [saving,setSaving]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null),notice=useRef<HTMLDivElement>(null);
  const busy=useRef(false),mounted=useRef(false);
  const fail=(e:unknown)=>setError(e instanceof SettingsError?e.kind:'dependency');
  const clear=()=>{setSaved(false);setError(undefined);};
  const refresh=()=>{clear();setData(undefined);setAttempt(n=>n+1);};
  useEffect(()=>{
    let active=true;
    mounted.current=true;
    void client.readOwnerOperations(tenantId).then(value=>{
      if(!active)return;
      if(value.tenantId!==tenantId.toLowerCase())setError('dependency');
      else setData(value);
    },e=>{if(active)fail(e);});
    return ()=>{active=false;mounted.current=false;};
  },[client,tenantId,attempt]);
  useEffect(()=>{
    if(error||saved)notice.current?.focus();
    else if(data)heading.current?.focus();
  },[data,error,saved]);
  async function save(input:unknown){
    if(!data||busy.current||error&&error!=='invalid')return;
    clear();
    const parsed=SaveOwnerOperation.safeParse({...input as object,idempotencyKey:crypto.randomUUID()});
    if(!parsed.success){setError('invalid');return;}
    const request=parsed.data;
    busy.current=true;
    setSaving(true);
    try{
      // The runtime client retrieves a fresh snapshot after the write, even if
      // the acknowledgement is lost. Never issue another write to find out.
      const next=await client.saveOwnerOperation(tenantId,request);
      if(!mounted.current)return;
      if(next.tenantId!==data.tenantId||next.receipt?.idempotencyKey!==request.idempotencyKey
        ||next.receipt.action!==request.action)throw new SettingsError('unknown');
      setData(next);
      setSaved(true);
    }catch(e){
      if(mounted.current)fail(e instanceof SettingsError?e:new SettingsError('unknown'));
    }finally{
      busy.current=false;
      if(mounted.current)setSaving(false);
    }
  }
  const booking=data?.bookings.find(row=>row.id===bookingId);
  const customer=data?.customers.find(row=>row.id===customerId);
  const lead=data?.leads.find(row=>row.id===leadId);
  const section=page==='customers'?'Customers':page==='leads'?'Leads':'Bookings';
  const title=booking?.reference??customer?.name??lead?.name??section;
  const locked=error&&(error!=='invalid'||!data);
  if(!locked&&data&&bookingId&&!booking)return <>{legacy}</>;
  const workspace=data?{data,saving,save,fail,clear}:null;
  return <section className="owner-catalog owner-inventory owner-operations">
    <header className="catalog-header"><div>
      <p className="catalog-kicker">Owner operations</p>
      <h1 tabIndex={-1} ref={heading}>{locked?section:title}</h1>
      {data&&!locked&&<p>{data.timezone} · As of {instantLabel(data.now,data.timezone)}</p>}
    </div></header>
    <section className="catalog-body">
      <nav aria-label="Owner operations" className="catalog-heading">
        <NavLink to="/bookings">Bookings</NavLink>
        <NavLink to="/customers">Customers</NavLink>
        <NavLink to="/leads">Leads</NavLink>
        <Link to="/calendar">Calendar</Link>
        <Link to="/bookings/legacy">Earlier bookings</Link>
        {data&&!locked&&<button type="button" disabled={saving} onClick={refresh}>Refresh</button>}
      </nav>
      <div tabIndex={-1} ref={notice}>
        {error?<div className="catalog-message" role="alert"><p>{errors[error]}</p>
          {locked&&<button type="button" onClick={refresh}>{data?'Reload current records':'Retry'}</button>}</div>:
        saved?<p role="status" className="catalog-message">Saved and verified.</p>:
        (!data||saving)&&<p role="status" className="catalog-message">{saving?'Saving and verifying…':'Loading records…'}</p>}
      </div>
      {workspace&&!locked&&(page==='customers'?
        <Customers data={workspace.data} id={customerId}/>:
        page==='leads'?<Leads key={workspace.data.receipt?.idempotencyKey} {...workspace} id={leadId}/>:
        booking?<BookingRecord key={booking.id+':'+booking.revision} {...workspace} booking={booking}
          client={client} documents={workspace.data.tenantId===tenantId?documents:undefined}
          testInvoices={workspace.data.tenantId===tenantId?testInvoices:undefined}/>:
        <BookingIndex data={workspace.data} rememberedFilters={bookingFilters}/>)}
    </section>
  </section>;
}
