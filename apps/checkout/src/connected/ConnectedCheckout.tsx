import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {createRuntimeClient,type RuntimeConfig,type ServiceRow} from '@lumin/runtime-client';
import './connected-checkout.css';
export function ConnectedCheckout({config}:{config:RuntimeConfig}){
 const client=useMemo(()=>{try{return createRuntimeClient(config)}catch{return null}},[config.url,config.publishableKey,config.tenantId]);
 const [services,setServices]=useState<ServiceRow[]>([]),[service,setService]=useState(''),[date,setDate]=useState(''),[name,setName]=useState(''),[email,setEmail]=useState('');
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
 }
 // Presentation only: the same fields, labels, bindings and request states as before,
 // laid out with the shared checkout Journey shell (navy header, white cards).
 return <div className="checkout-root"><main className="checkout-card checkout-shell connected-request">
  <header className="checkout-header">
   <div className="customer-brand-copy"><p>Booking Lumin</p><h1>Request a service</h1></div>
   <span className="customer-preview-label">Connected preview</span>
  </header>
  <div className="request-body">
   <p className="request-lead">Save a request directly to the business. This does not charge a payment or reserve availability.</p>
   {!client?<p role="alert" className="request-alert">Connected mode configuration is missing or invalid.</p>
   :saved?<section role="status" className="request-panel request-receipt">
    <h2>Request saved — unconfirmed</h2>
    <p className="request-reference">Your reference is <strong>{saved}</strong>.</p>
    <p className="request-note">No payment was taken and no appointment is guaranteed.</p>
    <button type="button" className="btn primary request-submit" onClick={()=>{setSaved('');key.current=undefined;setDate('')}}>Start another request</button>
   </section>
   :loading?<p role="status" className="request-status">Loading services…</p>
   :catalogFailed?null
   :services.length===0?<p className="request-empty">No active simple services are available for requests.</p>
   :<form className="request-panel request-form" onSubmit={submit}><fieldset className="request-fields" disabled={busy}>
    <label className="request-field request-field-wide"><span className="request-field-label">Service</span><select value={service} onChange={e=>{changed();setService(e.target.value)}} required>{services.map(s=><option key={s.id} value={s.id}>{s.name} · {s.duration_minutes} minutes</option>)}</select></label>
    <label className="request-field request-field-wide"><span className="request-field-label">Desired date and time ({Intl.DateTimeFormat().resolvedOptions().timeZone})</span><input type="datetime-local" value={date} onChange={e=>{changed();setDate(e.target.value)}} required/></label>
    <label className="request-field"><span className="request-field-label">Your name</span><input autoComplete="name" maxLength={150} required value={name} onChange={e=>{changed();setName(e.target.value)}}/></label>
    <label className="request-field"><span className="request-field-label">Email</span><input type="email" autoComplete="email" maxLength={254} required value={email} onChange={e=>{changed();setEmail(e.target.value)}}/></label>
    <button type="submit" className="btn primary request-submit">{busy?'Saving request…':'Save unconfirmed request'}</button>
   </fieldset></form>}
   {error&&<p role="alert" className="request-alert">{error}</p>}
  </div>
 </main></div>;
}
