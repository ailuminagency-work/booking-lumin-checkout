import {ConnectedBookingFormAnswers,type BookingFormAnswersClient} from './ConnectedBookingFormAnswers';
import {ConnectedBookingPaymentSummary,type BookingPaymentSummaryClient} from './ConnectedBookingPaymentSummary';
import {ConnectedBookingTestInvoice,type BookingTestInvoiceClient} from './ConnectedBookingTestInvoice';
import {ConnectedBookingScheduleActivity,type BookingScheduleActivityClient} from './ConnectedBookingScheduleActivity';
import {ConnectedOwnerServiceReschedule,type OwnerServiceRescheduleClient} from './ConnectedOwnerServiceReschedule';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ConnectedConfirmationReceipts,type ConfirmationReceiptsClient} from './ConnectedConfirmationReceipts';
import {Link,useParams} from 'react-router-dom';
import {formatMoney,type OwnerDetailingBookingLocation} from '@lumin/contracts';
import type {RuntimeClient,ConnectedBookingDetail,ServiceRow} from '@lumin/runtime-client';

const bookingReadDeadlineMs=15_000;

type BookingCancellationClient = {
 readBookingCancellation(tenantId:string,bookingId:string,signal?:AbortSignal):Promise<{tenantId:string;bookingId:string;state:string;cancellation?:{expectedState:'confirmed'}}>;
 cancelOwnerBooking(tenantId:string,bookingId:string,expectedState:'confirmed'):Promise<unknown>;
};
type CancellationStatus = 'available'|'unavailable'|'read-error'|'sign-in'|'saving'|'uncertain';

// Conservative actionable subset only; unsupported saved values stay readable.
// Encode only a recipient, never mailto headers, and never add a country code.
function emailLink(value:string):string|undefined{
 if(value.length>254||/[\u0000-\u001f\u007f-\u009f]/.test(value))return;
 const parts=value.split('@');if(parts.length!==2)return;
 const [local,domain]=parts;
 if(!local||local.length>64||!/^[A-Za-z0-9._+-]+$/.test(local)||local.startsWith('.')||local.endsWith('.')||local.includes('..'))return;
 if(!domain||!domain.includes('.')||domain.split('.').some(label=>!label||label.length>63||!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)))return;
 return `mailto:${encodeURIComponent(value)}`;
}
function phoneLink(value:string|null):string|undefined{
 if(!value||value.length>100||/[\u0000-\u001f\u007f-\u009f]/.test(value)||!/^\+?[0-9(][0-9 .()-]*[0-9)]$/.test(value))return;
 let depth=0;for(const char of value){if(char==='('&&++depth>1)return;if(char===')'&&--depth<0)return;}if(depth!==0)return;
 const digits=value.replace(/[^0-9]/g,'');if(digits.length<7||digits.length>15)return;
 return `tel:${value.startsWith('+')?'+':''}${digits}`;
}

export function ConnectedBookingRecord({client,tenantId,bookingId,services,canReadPaymentSummary=false,canRescheduleService=false,canReadScheduleActivity=false,onRescheduleSessionExpired}:{
 client:Pick<RuntimeClient,'bookingDetail'>&Partial<ConfirmationReceiptsClient>&Partial<BookingFormAnswersClient>&Partial<BookingCancellationClient>&Partial<BookingPaymentSummaryClient>&Partial<Pick<RuntimeClient,'readBookingDetailingLocation'>>&Partial<OwnerServiceRescheduleClient>&Partial<BookingTestInvoiceClient>&Partial<BookingScheduleActivityClient>;
 tenantId:string;bookingId:string;services:ServiceRow[];canReadPaymentSummary?:boolean;canRescheduleService?:boolean;canReadScheduleActivity?:boolean;
 onRescheduleSessionExpired?:(expiredAuth:number)=>void;
}){
 const auth=client.authContextRevision?.()??0;
 const [result,setResult]=useState<{client:typeof client;tenant:string;id:string;auth:number;revision:number;data:ConnectedBookingDetail|null;error:string}|null>(null);
 const [cancellation,setCancellation]=useState<{record:NonNullable<typeof result>;status:CancellationStatus}|null>(null);
 const [location,setLocation]=useState<{record:NonNullable<typeof result>;value:OwnerDetailingBookingLocation|null|'failed'}|null>(null);
 const currentRecord=useRef<typeof result>(null);
 const cancelPending=useRef<typeof result>(null);
 const heading=useRef<HTMLHeadingElement>(null);
 const [retry,setRetry]=useState(0);
 const [moved,setMoved]=useState<{client:typeof client;tenantId:string;bookingId:string;auth:number;start:string;timezone:string}|null>(null);
 const readPending=useRef(true);
 useEffect(()=>{
  let active=true;
  readPending.current=true;
  setResult(null);
  const finish=(data:ConnectedBookingDetail|null,error:string)=>{
   if(!active)return;
   active=false;
   clearTimeout(deadline);
   readPending.current=false;
   setResult({client,tenant:tenantId,id:bookingId,auth,revision:retry,data,error});
  };
  const deadline=setTimeout(()=>finish(null,'Booking details took too long to load. Try again.'),bookingReadDeadlineMs);
  void client.bookingDetail(tenantId,bookingId).then(
   data=>finish(data,''),
   ()=>finish(null,'Booking details could not be loaded. Check your connection or sign in again.'),
  );
  return()=>{
   active=false;
   clearTimeout(deadline);
  };
 },[client,tenantId,bookingId,retry,auth]);
 // Withhold the old connection's private record and error before passive effects.
 const current=result?.client===client&&result.tenant===tenantId&&result.id===bookingId&&result.auth===auth&&result.revision===retry?result:null;
 const refresh=()=>{if(!current||readPending.current)return;readPending.current=true;setRetry(n=>n+1);};
 const error=current?.error??'';
 const detail=current?.data;
 const savedAnswers=detail?.selection.answers;
 const answerEntries=savedAnswers!==null&&typeof savedAnswers==='object'&&!Array.isArray(savedAnswers)?Object.entries(savedAnswers):null;
 // These saved choices only decide whether to check the optional Detailing
 // projection. Its mode and address must come from the scoped owner response.
 const detailingChoices=['package','vehicle','location'].every(key=>answerEntries?.some(([name,answer])=>{
  if(name!==key||!answer||typeof answer!=='object'||Array.isArray(answer))return false;
  const {choiceIds}=answer as {choiceIds?:unknown};
  return Array.isArray(choiceIds)&&choiceIds.length===1&&typeof choiceIds[0]==='string'&&choiceIds[0].length>0;
 }));
 const canReadLocation=canReadPaymentSummary&&detailingChoices&&!!client.readBookingDetailingLocation&&!!client.authContextRevision;
 const savedLocation=canReadLocation&&location?.record===current?location?.value:undefined;
 const cancellationStatus=cancellation?.record===current?cancellation?.status:undefined;
 useLayoutEffect(()=>{
  currentRecord.current=current;
  return ()=>{currentRecord.current=null;};
 },[current]);
 useEffect(()=>{
  if(!current?.data||!canReadLocation||!client.readBookingDetailingLocation)return;
  const {serviceId}=current.data;
  const controller=new AbortController();
  const storeLocation=(value:OwnerDetailingBookingLocation|null|'failed')=>{
   if(!controller.signal.aborted&&currentRecord.current===current)setLocation({record:current,value});
  };
  void client.readBookingDetailingLocation(tenantId,bookingId,controller.signal).then(receipt=>{
   if(receipt.tenantId!==tenantId||receipt.bookingId!==bookingId){storeLocation('failed');return;}
   const value=receipt.location;
   storeLocation(value&&value.mode!=='unverified'&&value.serviceId!==serviceId?{mode:'unverified'}:value);
  },()=>storeLocation('failed'));
  return ()=>controller.abort();
 },[client,tenantId,bookingId,current,canReadLocation]);
 useEffect(()=>{
  if(!current||current.data?.state!=='confirmed'||!client.readBookingCancellation||!client.cancelOwnerBooking)return;
  const controller=new AbortController();
  const update=(status:CancellationStatus)=>{
   if(!controller.signal.aborted&&currentRecord.current===current)setCancellation({record:current,status});
  };
  void client.readBookingCancellation(tenantId,bookingId,controller.signal).then(
   capability=>update(capability?.tenantId===tenantId&&capability.bookingId===bookingId&&capability.state==='confirmed'&&capability.cancellation?.expectedState==='confirmed'?'available':'unavailable'),
   error=>{
    const code=typeof error==='object'&&error!==null&&'code' in error?error.code:null;
    if(code==='UNAUTHENTICATED')update('sign-in');
    else if(code==='UNSUPPORTED_CONFIG'||code==='FORBIDDEN'||code==='STALE_CONTEXT')update('unavailable');
    else update('read-error');
   },
  );
  return ()=>controller.abort();
 },[client,current,tenantId,bookingId]);
 async function confirmCancellation(){
  if(!current||currentRecord.current!==current||cancellationStatus!=='available'||cancelPending.current===current||!client.cancelOwnerBooking)return;
  if(!window.confirm('Cancel this booking and release the reserved time? Any completed payment stays in place.'))return;
  const authChanged=()=>(client.authContextRevision?.()??0)!==auth;
  if(authChanged()){refresh();return;}
  cancelPending.current=current;
  setCancellation({record:current,status:'saving'});
  try{
   await client.cancelOwnerBooking(tenantId,bookingId,'confirmed');
   if(currentRecord.current!==current)return;
   heading.current?.focus();
   refresh();
  }catch{
   if(currentRecord.current===current){
    heading.current?.focus();
    if(authChanged())refresh();
    else setCancellation({record:current,status:'uncertain'});
   }
  }finally{
   if(cancelPending.current===current)cancelPending.current=null;
  }
 }
 const emailHref=detail?.customer?emailLink(detail.customer.email):undefined;
 const phoneHref=detail?.customer?phoneLink(detail.customer.phone):undefined;
 const when=(v:string)=>new Date(v).toLocaleString();
 const statusLabel=(state:string)=>state.replaceAll('_',' ').replace(/^./,first=>first.toUpperCase());
 const show=(v:unknown):string=>v===null?'Not provided':typeof v==='object'?JSON.stringify(v):String(v);
 const renderAnswer=(value:unknown)=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))return <span>{show(value)}</span>;
  const answer=value as Record<string,unknown>;
  // Do not interpret unfamiliar stored shapes or drop their saved fields.
  if(Object.keys(answer).some(key=>key!=='choiceIds'&&key!=='quantity')||
   (answer.choiceIds!==undefined&&(!Array.isArray(answer.choiceIds)||!answer.choiceIds.every(choice=>typeof choice==='string')))||
   (answer.quantity!==undefined&&(!Number.isSafeInteger(answer.quantity)||Number(answer.quantity)<0)))return <span>{show(value)}</span>;
  const choices=answer.choiceIds as string[]|undefined;
  return <>{choices&&<>{choices.length?<><p>Saved choice references:</p><ul>{choices.map((choice,index)=><li key={index}>{choice}</li>)}</ul></>:<p>No choice references recorded.</p>}</>}{answer.quantity!==undefined&&<p>Quantity: {String(answer.quantity)}</p>}{!choices&&answer.quantity===undefined&&<p>No choice references or quantity recorded.</p>}</>;
 };
 return <section style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}><p><Link to="/bookings">Back to bookings</Link></p>
  <h1 ref={heading} tabIndex={-1}>{detail?`Booking ${detail.reference}`:'Booking detail'}</h1>
  {moved?.client===client&&moved.tenantId===tenantId&&moved.bookingId===bookingId&&moved.auth===auth&&
    (!current||(detail?.state==='confirmed'&&Date.parse(detail.slotStart)===Date.parse(moved.start)))&&
    <p role="status">Appointment now recorded at {new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:moved.timezone}).format(new Date(moved.start))} ({moved.timezone}).</p>}
  <button type="button" disabled={!current||cancellationStatus==='saving'} onClick={refresh}>Refresh booking</button>
  {error?<p role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>:!current?<p role="status">Loading booking…</p>:!detail?<p>No booking is available for this business and reference.</p>:<>
   <p>Status: {detail.state.replaceAll('_',' ')}</p>
   {(cancellationStatus==='available'||cancellationStatus==='saving')&&<button type="button" disabled={cancellationStatus==='saving'} onClick={()=>void confirmCancellation()}>Cancel booking</button>}
   {cancellationStatus==='saving'&&<p role="status">Cancelling booking…</p>}
   {cancellationStatus==='sign-in'&&<p role="status">Sign in again to check booking actions.</p>}
   {cancellationStatus==='read-error'&&<p role="status">Booking actions could not be checked. Refresh the booking to try again.</p>}
   {cancellationStatus==='uncertain'&&<p role="alert">Cancellation could not be verified. Refresh the booking to check its current status.</p>}
   <h2>Customer</h2>{detail.customer?<dl><dt>Name</dt><dd>{detail.customer.name}</dd><dt>Email</dt><dd>{emailHref?<a href={emailHref} aria-label="Email saved customer">{detail.customer.email}</a>:detail.customer.email}</dd><dt>Phone</dt><dd>{phoneHref?<a href={phoneHref} aria-label="Call saved customer">{detail.customer.phone}</a>:detail.customer.phone??'Not provided'}</dd></dl>:<p>No customer record is linked.</p>}
   <h2>Service and schedule</h2><dl><dt>Service</dt><dd>{services.find(s=>s.id===detail.serviceId&&s.tenant_id===tenantId)?.name??detail.serviceId}</dd><dt>Starts</dt><dd>{when(detail.slotStart)}</dd><dt>Ends</dt><dd>{when(detail.slotEnd)}</dd><dt>Timezone shown</dt><dd>{Intl.DateTimeFormat().resolvedOptions().timeZone}</dd><dt>Duration</dt><dd>{(Date.parse(detail.slotEnd)-Date.parse(detail.slotStart))/60000} minutes</dd></dl>
   {canRescheduleService&&detail.state==='confirmed'&&Object.keys(detail.selection).length===1&&
    detail.selection.serviceId===detail.serviceId&&client.readOwnerServiceReschedule&&client.rescheduleOwnerServiceSlot&&client.authContextRevision&&
    <ConnectedOwnerServiceReschedule client={client as OwnerServiceRescheduleClient} tenantId={tenantId} bookingId={bookingId} serviceId={detail.serviceId}
     currentSlot={{start:detail.slotStart,end:detail.slotEnd}} onRefreshBooking={refresh} onSessionExpired={onRescheduleSessionExpired}
     onScheduleVerified={(slot,timezone)=>{
      if(currentRecord.current!==current||client.authContextRevision?.()!==auth)return;
      setMoved({client,tenantId,bookingId,auth,start:slot.start,timezone});
      refresh();
     }}/>}
   <h2>Payment</h2><dl><dt>Booking total</dt><dd>{detail.total?formatMoney(detail.total):'Not priced yet'}</dd><dt>Configured deposit</dt><dd>{detail.deposit?formatMoney(detail.deposit):'Not priced yet'}</dd><dt>Payment status</dt><dd>{detail.payment?.state.replaceAll('_',' ')??'No linked payment'}</dd>{detail.payment&&<><dt>Payment record amount</dt><dd>{formatMoney(detail.payment.amount)}</dd><dt>Provider</dt><dd>{['mock','staging_mock'].includes(detail.payment.provider)?'STAGING TEST — simulated payment':detail.payment.provider}</dd></>}</dl><p>Amounts come from the saved booking and payment records. Refund totals and outstanding balances are not available on this page yet.</p>
   {canReadPaymentSummary&&client.readBookingPaymentSummary&&client.authContextRevision&&<ConnectedBookingPaymentSummary client={client as BookingPaymentSummaryClient} tenantId={tenantId} bookingId={bookingId}/>}
   {import.meta.env.VITE_RUNTIME_ENV==='staging'&&canReadPaymentSummary&&
    client.readBookingTestInvoice&&client.issueBookingTestInvoice&&client.authContextRevision&&
    <ConnectedBookingTestInvoice client={client as BookingTestInvoiceClient} tenantId={tenantId} bookingId={bookingId}/>}
   <h2>Location</h2>
   {savedLocation===null||savedLocation===undefined||savedLocation==='failed'?<>
    {detail.address?<dl>{Object.entries(detail.address).map(([key,value])=><div key={key}><dt>{key}</dt><dd style={{overflowWrap:'anywhere'}}>{show(value)}</dd></div>)}</dl>:
     !canReadLocation||savedLocation===null?<p>No address was provided.</p>:null}
    {canReadLocation&&savedLocation===undefined&&<p role="status">Checking saved booking location…</p>}
    {savedLocation==='failed'&&<p role="status">The Detailing location could not be checked. Refresh the booking to try again.</p>}
   </>:savedLocation.mode==='unverified'?<p role="status">The saved Detailing location could not be verified.</p>:
    savedLocation.mode==='mobile'?<><p>Mobile service</p><address style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
     <span>{savedLocation.address.line1}</span><br/>
     {savedLocation.address.line2&&<><span>{savedLocation.address.line2}</span><br/></>}
     <span>{[savedLocation.address.city,[savedLocation.address.region,savedLocation.address.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</span><br/>
     <span>{savedLocation.address.country}</span>
    </address></>:<><p>Shop appointment</p><p>The service takes place at the shop.</p></>}
   <h2>Form responses</h2><ConnectedBookingFormAnswers client={typeof client.readBookingFormAnswers==='function'&&typeof client.authContextRevision==='function'?client as BookingFormAnswersClient:undefined} tenantId={tenantId} bookingId={bookingId}/><h3>Saved selection answers</h3><p>These are the answers stored with this booking selection. Choice references are saved identifiers; {typeof client.readBookingFormAnswers==='function'?'historical selection question and choice labels are not available here.':'historical question and choice labels and separate customer-form answers are not available here.'}</p>{answerEntries?answerEntries.length?<dl>{answerEntries.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{renderAnswer(value)}</dd></div>)}</dl>:<p>No selection answers are recorded for this booking.</p>:savedAnswers===undefined?<p>No selection answers are recorded for this booking.</p>:<p>Saved answers: {show(savedAnswers)}</p>}<dl>{Object.entries(detail.selection).filter(([key])=>key!=='serviceId'&&key!=='answers').map(([key,value])=><div key={key}><dt>{key}</dt><dd style={{overflowWrap:'anywhere'}}>{show(value)}</dd></div>)}</dl>
   {detail.notes&&<><h2>Notes</h2><p style={{overflowWrap:'anywhere'}}>{detail.notes}</p></>}
   <ConnectedConfirmationReceipts client={typeof client.readConfirmationReceiptStatus==='function'&&typeof client.authContextRevision==='function'?client as ConfirmationReceiptsClient:undefined} tenantId={tenantId} bookingId={bookingId}/>
   <h2>Activity</h2><p>Created {when(detail.createdAt)}</p>{detail.history.length===0?<p>No saved status changes are recorded for this booking.</p>:<ol>{detail.history.map((h,index)=><li key={index}><p>{h.from===null?`Status set to ${statusLabel(h.to)}.`:`Status changed from ${statusLabel(h.from)} to ${statusLabel(h.to)}.`} Recorded {when(h.at)}.</p>{h.reason&&<p>Saved reason: {h.reason}</p>}</li>)}</ol>}
   {canReadScheduleActivity&&client.readBookingScheduleActivity&&client.authContextRevision&&
    <ConnectedBookingScheduleActivity client={client as BookingScheduleActivityClient} tenantId={tenantId} bookingId={bookingId}/>}
  </>}
 </section>;
}
export function ConnectedBookingDetail(props:{client:RuntimeClient;tenantId:string;services:ServiceRow[];canReadPaymentSummary?:boolean;canRescheduleService?:boolean;canReadScheduleActivity?:boolean;onRescheduleSessionExpired?:(expiredAuth:number)=>void}){const {bookingId=''}=useParams();return <ConnectedBookingRecord {...props} bookingId={bookingId}/>}
