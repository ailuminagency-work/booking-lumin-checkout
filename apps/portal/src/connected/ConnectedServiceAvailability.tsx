import {useEffect,useRef,useState,type FormEvent} from 'react';
import {OwnerServiceAvailabilityError,type OwnerServiceAvailability,type OwnerAvailabilityService,type RuntimeClient} from '@lumin/runtime-client';

type Client=Pick<RuntimeClient,'authContextRevision'|'readOwnerAvailabilityServices'|'readOwnerServiceAvailability'>;
type Scope={client:Client;tenantId:string;auth:number};
type PanelState={
 scope:Scope;
 phase:'loading'|'loaded'|'checking'|'error';
 services?:readonly OwnerAvailabilityService[];
 serviceId:string;
 day:string;
 receipt?:OwnerServiceAvailability;
 message?:string;
};

const todayUtc=()=>new Date().toISOString().slice(0,10);
const utcTime=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});

export function ConnectedServiceAvailability({client,tenantId}:{client:Client;tenantId:string}){
 const [state,setState]=useState<PanelState|null>(null);
 const operation=useRef<AbortController|null>(null);
 const auth=client.authContextRevision();
 const view=state?.scope.client===client&&state.scope.tenantId===tenantId&&state.scope.auth===auth?state:null;
 const busy=view?.phase==='loading'||view?.phase==='checking';

 useEffect(()=>()=>{operation.current?.abort();operation.current=null;},[client,tenantId,auth]);

 function finish(at:AbortController,next:PanelState){
  if(operation.current!==at)return;
  operation.current=null;
  const currentAuth=client.authContextRevision();
  setState(currentAuth===next.scope.auth?next:{
   scope:{client,tenantId,auth:currentAuth},phase:'error',serviceId:'',day:'',
   message:'Your sign-in changed or expired. Sign in again to check open times.',
  });
 }

 async function loadServices(){
  if(operation.current)return;
  const at=new AbortController(),scope={client,tenantId,auth};
  operation.current=at;
  const checking:PanelState={scope,phase:'loading',serviceId:'',day:''};
  setState(checking);
  try{
   const services=await client.readOwnerAvailabilityServices(tenantId,at.signal);
   finish(at,{...checking,phase:'loaded',services});
  }catch(error){
   const message=error instanceof OwnerServiceAvailabilityError?error.message:'The active service catalog could not be verified. Try again.';
   finish(at,{...checking,phase:'error',message});
  }
 }

 async function checkTimes(event:FormEvent){
  event.preventDefault();
  if(operation.current||!view?.services?.some(service=>service.id===view.serviceId)||!view.day)return;
  const at=new AbortController();
  operation.current=at;
  const checking:PanelState={...view,phase:'checking',receipt:undefined,message:undefined};
  setState(checking);
  try{
   const receipt=await client.readOwnerServiceAvailability(tenantId,view.serviceId,view.day,at.signal);
   if(receipt.tenantId!==tenantId.toLowerCase()||receipt.serviceId!==view.serviceId.toLowerCase()||receipt.utcDate!==view.day){
    throw new Error('Availability receipt does not match the selected business, service and date');
   }
   finish(at,{...checking,phase:'loaded',receipt});
  }catch(error){
   const message=error instanceof OwnerServiceAvailabilityError?error.message:'Open times could not be verified. Check again.';
   const expired=error instanceof OwnerServiceAvailabilityError&&error.code==='UNAUTHENTICATED';
   finish(at,{...checking,phase:'error',services:expired?undefined:checking.services,message});
  }
 }

 function change(field:'serviceId'|'day',value:string){
  if(!view||busy)return;
  setState({...view,[field]:value,receipt:undefined,message:undefined});
 }

 return <section aria-label="Check availability for an existing service">
  <h3>Check open times</h3>
  <button type="button" onClick={()=>void loadServices()} disabled={busy}>Load active services</button>
  {view?.phase==='loading'&&<p role="status">Verifying your business and loading active services…</p>}
  {view?.message&&<p role="alert">{view.message}</p>}
  {view?.services?.length===0&&<p role="status">No active services found for this business.</p>}
  {view?.services&&view.services.length>0&&<form onSubmit={event=>void checkTimes(event)}>
   <fieldset className="form-stack" disabled={busy}>
    <legend>Choose a service and date</legend>
    <label>Service<select required value={view.serviceId} onChange={event=>change('serviceId',event.target.value)}>
     <option value="">Choose a service</option>
     {view.services.map(service=><option key={service.id} value={service.id}>{service.name}</option>)}
    </select></label>
    <label>Date (UTC)<input type="date" required min={todayUtc()} value={view.day} onChange={event=>change('day',event.target.value)}/></label>
    <button type="submit" disabled={!view.serviceId||!view.day}>Check open times</button>
   </fieldset>
  </form>}
  {view?.phase==='checking'&&<p role="status">Checking server availability…</p>}
  {view?.receipt&&<section aria-label="Server availability">
   <h4>Open times for {view.receipt.utcDate} (UTC)</h4>
   {view.receipt.slots.length===0?<p role="status">No open times begin and end within this UTC date.</p>:
    <ul>{view.receipt.slots.map(slot=><li key={slot.start}>
     <time dateTime={slot.start}>{utcTime.format(new Date(slot.start))}</time>{' – '}
     <time dateTime={slot.end}>{utcTime.format(new Date(slot.end))}</time>{' · '}
     {slot.remainingCapacity} {slot.remainingCapacity===1?'place':'places'} available
    </li>)}</ul>}
   <p>Only times fully within the selected UTC day are shown. Open times can change. This check creates no holds and changes no scheduling settings.</p>
  </section>}
 </section>;
}
