import {useEffect,useId,useRef,useState} from 'react';
import {BookingScheduleActivityError,type OwnerBookingScheduleActivity,type RuntimeClient} from '@lumin/runtime-client';

export type BookingScheduleActivityClient=Pick<RuntimeClient,'readBookingScheduleActivity'|'authContextRevision'>;
type Result={status:'saved';activity:OwnerBookingScheduleActivity}|{status:'unavailable'|'failed'};
type Props={client:BookingScheduleActivityClient;tenantId:string;bookingId:string};

// The key prevents private history from surviving a record or account switch.
export function ConnectedBookingScheduleActivity(props:Props){
 const {client,tenantId,bookingId}=props;
 return <ScheduleActivity key={tenantId+':'+bookingId+':'+client.authContextRevision()} {...props}/>;
}

function ScheduleActivity({client,tenantId,bookingId}:Props){
 const id=useId();
 const heading=useRef<HTMLHeadingElement>(null);
 const [request,setRequest]=useState(0);
 const [result,setResult]=useState<{client:BookingScheduleActivityClient;request:number;data:Result}|null>(null);
 const current=result?.client===client&&result.request===request?result.data:null;
 useEffect(()=>{
  const controller=new AbortController(),auth=client.authContextRevision();
  const update=(data:Result)=>{
   if(!controller.signal.aborted&&client.authContextRevision()===auth)setResult({client,request,data});
  };
  void client.readBookingScheduleActivity(tenantId,bookingId,controller.signal).then(activity=>{
   if(activity.tenantId!==tenantId.toLowerCase()||activity.bookingId!==bookingId.toLowerCase()){
    update({status:'failed'});return;
   }
   update({status:'saved',activity});
  },error=>{
   const unavailable=error instanceof BookingScheduleActivityError&&
    ['FORBIDDEN','NOT_AVAILABLE','UNSUPPORTED_CONFIG'].includes(error.code);
   update({status:unavailable?'unavailable':'failed'});
  });
  return ()=>controller.abort();
 },[client,tenantId,bookingId,request]);
 const time=(instant:string)=><time dateTime={instant}>{new Date(instant).toLocaleString()}</time>;
 return <section aria-labelledby={id}>
  <h3 id={id} ref={heading} tabIndex={-1}>Schedule changes</h3>
  {!current&&<p role="status">Checking saved schedule changes…</p>}
  {current?.status==='unavailable'&&<p>Saved schedule changes are unavailable for this booking.</p>}
  {current?.status==='failed'&&<>
   <p role="alert">Saved schedule changes could not be verified.</p>
   <button type="button" onClick={()=>{heading.current?.focus();setRequest(value=>value+1);}}>Retry schedule history</button>
  </>}
  {current?.status==='saved'&&(current.activity.events.length===0?<p>No appointment moves recorded.</p>:<>
   <ol aria-label="Saved appointment moves">
    {current.activity.events.map(event=><li key={event.revision}>
     <p>Rescheduled from {time(event.previousStart)} to {time(event.newStart)}. Recorded {time(event.recordedAt)}.</p>
    </li>)}
   </ol>
   {current.activity.hasOlderEvents&&<p>Showing the 25 most recent moves.</p>}
  </>)}
 </section>;
}
