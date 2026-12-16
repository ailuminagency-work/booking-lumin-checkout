import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {createRuntimeClient,type DraftInput,type RuntimeConfig,type ServiceRow} from '@lumin/runtime-client';
import './connected-checkout.css';

type CatalogState = 'loading' | 'ready' | 'failed';
type RecoveryState = 'ready' | 'previous' | 'unavailable';

const recoveryMessage = 'Request status could not be verified. Retry this same request without editing its details.';

// Store only an opaque pending marker, never the request, contact details, or
// idempotency key. A reload cannot safely reconstruct the exact request.
function recoveryKey(config: RuntimeConfig): string {
 return 'lumin:request-pending:' + encodeURIComponent(config.url) + ':' + encodeURIComponent(config.tenantId);
}

function initialRecovery(key: string): RecoveryState {
 try { return sessionStorage.getItem(key) === null ? 'ready' : 'previous'; }
 catch { return 'unavailable'; }
}

export function ConnectedCheckout({config}:{config:RuntimeConfig}){
 // A configuration change must not retain another business's request or receipt.
 return <RequestForm key={JSON.stringify([config.url,config.tenantId,config.publishableKey])} config={config}/>;
}

function RequestForm({config}:{config:RuntimeConfig}){
 const client=useMemo(()=>{try{return createRuntimeClient(config)}catch{return null}},[config.url,config.publishableKey,config.tenantId]);
 const marker=recoveryKey(config);
 const [recovery,setRecovery]=useState<RecoveryState>(()=>initialRecovery(marker));
 const [services,setServices]=useState<ServiceRow[]>([]),[service,setService]=useState(''),[date,setDate]=useState(''),[name,setName]=useState(''),[email,setEmail]=useState('');
<<<<<<< HEAD
 const [catalog,setCatalog]=useState<CatalogState>('loading'),[catalogRetry,setCatalogRetry]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 const [frozen,setFrozen]=useState(false);
 const attempt=useRef<DraftInput>();
 const submitting=useRef(false);
 const live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[]);
 useEffect(()=>{
  if(!client||recovery!=='ready')return;
  let active=true;
  setCatalog('loading');setServices([]);setService('');
  client.services().then(rows=>{if(active){setServices(rows);setService(rows[0]?.id??'');setCatalog('ready')}})
    .catch(()=>{if(active)setCatalog('failed')});
  return()=>{active=false};
 },[client,catalogRetry,recovery]);

 async function submit(e:FormEvent){
  e.preventDefault();
  if(!client||submitting.current||saved||recovery!=='ready'||catalog!=='ready')return;
  setError('');
  if(!attempt.current){
   const selected=services.find(s=>s.id===service),start=new Date(date);
   const contact={name:name.trim(),email:email.trim()};
   if(!selected||!Number.isFinite(start.getTime())||start.getTime()<=Date.now()||!contact.name||!contact.email){
    setError('Choose a service, a future date, and valid contact details.');return;
   }
   let input:DraftInput;
   try {
    input={serviceId:service,slotStart:start.toISOString(),slotEnd:new Date(start.getTime()+selected.duration_minutes*60_000).toISOString(),customer:contact,idempotencyKey:crypto.randomUUID()};
    // Write before transport; never submit when reload protection is unavailable.
    if(sessionStorage.getItem(marker)!==null){setRecovery('previous');return;}
    sessionStorage.setItem(marker,'pending');
   } catch {setRecovery('unavailable');return;}
   attempt.current=input;setFrozen(true);
  }
  submitting.current=true;setBusy(true);
  try {
   const result=await client.saveDraft(attempt.current);
   attempt.current=undefined;
   if(live.current){setSaved(result.reference);setName('');setEmail('');}
  } catch {if(live.current)setError(recoveryMessage)}
  finally {submitting.current=false;if(live.current)setBusy(false)}
=======
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 // A failed catalog read is not an empty catalog: only a successful read may say no services are available.
 const [catalogFailed,setCatalogFailed]=useState(false);
 const key=useRef<string|undefined>(undefined);
 useEffect(()=>{let live=true;if(!client){setLoading(false);return}setLoading(true);setCatalogFailed(false);client.services().then(rows=>{if(live){setServices(rows);setService(rows[0]?.id??'')}}).catch(()=>{if(live){setCatalogFailed(true);setError('The service catalog could not be loaded. Reload to retry.')}}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[client]);
 const changed=()=>{key.current=undefined;setError('')};
 async function submit(e:FormEvent){e.preventDefault();if(!client||busy||saved)return;setError('');setBusy(true);
  try{const selected=services.find(s=>s.id===service);const start=new Date(date);if(!selected||!Number.isFinite(start.getTime())||start.getTime()<=Date.now())throw Error('Choose a service and a future date.');
   key.current??=crypto.randomUUID();const result=await client.saveDraft({serviceId:service,slotStart:start.toISOString(),slotEnd:new Date(start.getTime()+selected.duration_minutes*60_000).toISOString(),customer:{name:name.trim(),email:email.trim()},idempotencyKey:key.current});setSaved(result.reference);
  }catch(e){setError(e instanceof Error?e.message:'Request unavailable. Retry this same request.')}finally{setBusy(false)}
>>>>>>> origin/claude/base44-frontend-connect
 }

 function startAnother(){
  try{sessionStorage.removeItem(marker)}catch{setError('Unable to start another request safely. Your saved reference is shown above.');return;}
  attempt.current=undefined;setFrozen(false);setSaved('');setDate('');setError('');
  setCatalogRetry(value=>value+1);
 }

 return <div className="checkout-root"><main className="checkout-card checkout-shell connected-request">
  <header className="checkout-header">
   <div className="customer-brand-copy"><p>Booking Lumin</p><h1>Request a service</h1></div>
   <span className="customer-preview-label">Connected preview</span>
  </header>
  <div className="request-body">
   <p className="request-lead">Save a request directly to the business. This does not charge a payment or reserve availability.</p>
   {!client?<p role="alert" className="request-alert">Connected mode configuration is missing or invalid.</p>
   :recovery==='previous'?<p role="alert" className="request-alert">A previous request may have been saved. Contact the business to check its status before starting another request. This page cannot safely recover the earlier request after a reload.</p>
   :recovery==='unavailable'?<p role="alert" className="request-alert">Safe request recovery is unavailable in this browser. No new request has been sent. Enable session storage and reload, or contact the business.</p>
   :saved?<section role="status" className="request-panel request-receipt">
    <h2>Request saved — unconfirmed</h2>
    <p className="request-reference">Your reference is <strong>{saved}</strong>.</p>
    <p className="request-note">No payment was taken and no appointment is guaranteed.</p>
    <button type="button" className="btn primary request-submit" onClick={startAnother}>Start another request</button>
   </section>
   :catalog==='loading'?<p role="status" className="request-status">Loading services…</p>
   :catalog==='failed'?<section className="request-panel">
    <p role="alert" className="request-alert">The service catalog could not be loaded.</p>
    <button type="button" className="btn primary request-submit" onClick={()=>{setCatalog('loading');setCatalogRetry(value=>value+1)}}>Retry loading services</button>
   </section>
<<<<<<< HEAD
=======
   :loading?<p role="status" className="request-status">Loading services…</p>
   :catalogFailed?null
>>>>>>> origin/claude/base44-frontend-connect
   :services.length===0?<p className="request-empty">No active simple services are available for requests.</p>
   :<form className="request-panel request-form" onSubmit={submit} aria-busy={busy}>
    <fieldset className="request-fields" disabled={busy||frozen}>
     <label className="request-field request-field-wide"><span className="request-field-label">Service</span><select aria-label="Service" value={service} onChange={e=>{setError('');setService(e.target.value)}} required>{services.map(s=><option key={s.id} value={s.id}>{s.name} · {s.duration_minutes} minutes</option>)}</select></label>
     <label className="request-field request-field-wide"><span className="request-field-label">Desired date and time ({Intl.DateTimeFormat().resolvedOptions().timeZone})</span><input type="datetime-local" value={date} onChange={e=>{setError('');setDate(e.target.value)}} required/></label>
     <label className="request-field"><span className="request-field-label">Your name</span><input autoComplete="name" maxLength={150} required value={name} onChange={e=>{setError('');setName(e.target.value)}}/></label>
     <label className="request-field"><span className="request-field-label">Email</span><input type="email" autoComplete="email" maxLength={254} required value={email} onChange={e=>{setError('');setEmail(e.target.value)}}/></label>
    </fieldset>
    <button type="submit" className="btn primary request-submit" disabled={busy}>{busy?'Saving request…':frozen?'Retry same request':'Save unconfirmed request'}</button>
   </form>}
   {error&&<p role="alert" className="request-alert">{error}</p>}
  </div>
 </main></div>;
}
