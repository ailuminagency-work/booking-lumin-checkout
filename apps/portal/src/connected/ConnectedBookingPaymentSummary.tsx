import {useEffect,useId,useRef,useState} from 'react';
import {formatMoney} from '@lumin/contracts';
import {BookingPaymentSummaryError,type BookingPaymentSummary,type RuntimeClient} from '@lumin/runtime-client';
import {ConnectedBookingTestReceiptDownload} from './ConnectedBookingTestReceiptDownload';

export type BookingPaymentSummaryClient=Pick<RuntimeClient,'authContextRevision'|'readBookingPaymentSummary'>
 &Partial<Pick<RuntimeClient,'readBookingTestReceipt'>>;
type Props={client:BookingPaymentSummaryClient;tenantId:string;bookingId:string};
type Result=(Props&{auth:number;revision:number})&(
 {status:'verified';summary:BookingPaymentSummary}
 | {status:'retry'|'hidden'}
);

export function ConnectedBookingPaymentSummary({client,tenantId,bookingId}:Props){
 const auth=client.authContextRevision();
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<Result>();
 const heading=useRef<HTMLHeadingElement>(null);
 const headingId=useId();

 useEffect(()=>{
  const controller=new AbortController();
  const scope={client,tenantId,bookingId,auth,revision};
  if(client.authContextRevision()!==auth)return;
  void client.readBookingPaymentSummary(tenantId,bookingId,controller.signal).then(summary=>{
   if(controller.signal.aborted)return;
   if(client.authContextRevision()!==auth){setResult({...scope,status:'hidden'});return;}
   if(summary.tenantId!==tenantId.toLowerCase()||summary.bookingId!==bookingId.toLowerCase()){
    setResult({...scope,status:'retry'});
    return;
   }
   setResult({...scope,status:'verified',summary});
  },error=>{
   if(controller.signal.aborted)return;
   const retry=client.authContextRevision()===auth&&(!(error instanceof BookingPaymentSummaryError)||error.code==='UNVERIFIED');
   setResult({...scope,status:retry?'retry':'hidden'});
  });
  return ()=>controller.abort();
 },[client,tenantId,bookingId,auth,revision]);

 const current=result?.client===client&&result.tenantId===tenantId&&result.bookingId===bookingId&&result.auth===auth&&result.revision===revision?result:undefined;
 if(current?.status==='hidden')return null;
 const summary=current?.status==='verified'?current.summary:undefined;
 return <section aria-labelledby={headingId} style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
  <h3 id={headingId} ref={heading} tabIndex={-1}>Saved payment summary</h3>
  {!current&&<p role="status">Checking saved payment summary…</p>}
  {current?.status==='retry'&&<>
   <p role="alert">The saved payment summary could not be verified. Try again.</p>
   <button type="button" onClick={()=>{heading.current?.focus();setRevision(value=>value+1);}}>Retry payment summary</button>
  </>}
  {summary?.status==='unavailable'&&<p role="status">A payment summary is unavailable for this booking.</p>}
  {summary?.status==='available'&&<>
   {summary.payment.simulated&&<p>Simulated payment</p>}
   <ul aria-label="Saved price items">
    {summary.pricing.lines.map((line,index)=><li key={index}>{line.label} · Quantity {line.quantity} · {formatMoney(line.amount)} per unit</li>)}
   </ul>
   <dl>
    <dt>Subtotal</dt><dd>{formatMoney(summary.pricing.subtotal)}</dd>
    <dt>Tax</dt><dd>{formatMoney(summary.pricing.tax)}</dd>
    <dt>Total</dt><dd>{formatMoney(summary.pricing.total)}</dd>
    <dt>Recorded payment</dt><dd>{formatMoney(summary.payment.amount)}</dd>
   </dl>
   {summary.payment.simulated&&client.readBookingTestReceipt&&
    !summary.pricing.lines.some(line=>/[\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(line.label))&&
    <ConnectedBookingTestReceiptDownload key={`${tenantId}:${bookingId}:${auth}:${revision}`}
     read={client.readBookingTestReceipt} readAuthRevision={client.authContextRevision}
     tenantId={tenantId} bookingId={bookingId} auth={auth}/>}
  </>}
 </section>;
}
