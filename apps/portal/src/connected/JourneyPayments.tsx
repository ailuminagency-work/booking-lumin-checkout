import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import type {PaymentConnectionHealth,PaymentConnectionReason} from '@lumin/contracts';
import {processorLabels,processorName} from './processor-labels';
import {providerStateLabel} from './ProviderEditor';

type Reader=Pick<RuntimeClient['settings'],'journeyPaymentStatus'>&
  Partial<Pick<RuntimeClient['settings'],'paymentProcessors'|'changePaymentProcessor'>>;
type Catalog=Awaited<ReturnType<RuntimeClient['settings']['paymentProcessors']>>;
type Rows=Awaited<ReturnType<Reader['journeyPaymentStatus']>>;
const health:Record<PaymentConnectionHealth,string>={
  chargeable:'Charges and payouts enabled',degraded:'Restricted',blocked:'Blocked',not_connected:'Not connected',
};
const reason:Record<PaymentConnectionReason,string>={
  charges_disabled:'Charges disabled',payouts_disabled:'Payouts disabled',account_rejected:'Account rejected',
  credentials_invalid:'Account access needs attention',onboarding_incomplete:'Setup incomplete',
  requirements_past_due:'Merchant information overdue',
};
function label(provider:string){
  if(provider==='staging_mock')return 'Booking Lumin simulator';
  return processorName(provider)??'Other payment provider';
}

type Props={client:Reader;tenant:string;serviceId?:string;editing?:boolean;disabled?:boolean};
export function JourneyPayments({client,tenant,serviceId,editing,disabled}:Props){
  const [rows,setRows]=useState<Rows>();
  const [catalog,setCatalog]=useState<Catalog>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const generation=useRef(0);
  function reset(){
    generation.current++;
    setRows(undefined);setCatalog(undefined);setError('');setBusy(false);
  }
  useEffect(()=>{
    reset();
    function restored(event:PageTransitionEvent){if(event.persisted)reset();}
    function hidden(){if(document.visibilityState==='hidden')reset();}
    window.addEventListener('pageshow',restored);
    document.addEventListener('visibilitychange',hidden);
    return ()=>{
      generation.current++;
      window.removeEventListener('pageshow',restored);
      document.removeEventListener('visibilitychange',hidden);
    };
  },[tenant,client]);
  useEffect(()=>{
    if(!catalog&&!rows)return;
    const timeout=window.setTimeout(reset,5*60_000);
    return ()=>window.clearTimeout(timeout);
  },[catalog,rows]);
  async function check(){
    if(busy||disabled)return;
    const current=++generation.current;
    setBusy(true);setRows(undefined);setCatalog(undefined);setError('');
    try{
      if(client.paymentProcessors){
        try{
          const snapshot=await client.paymentProcessors(tenant);
          if(current!==generation.current)return;
          if(snapshot.tenantId!==tenant.toLowerCase())throw new SettingsError('forbidden');
          setCatalog(snapshot);return;
        }catch(err){
          // Only an older API may use the stored observation. A current
          // verification failure must never look like a healthy account.
          if(current!==generation.current||!(err instanceof SettingsError&&err.kind==='unsupported'))throw err;
        }
      }
      const saved=await client.journeyPaymentStatus(tenant);
      if(current===generation.current)setRows(saved);
    }
    catch(err){
      if(current!==generation.current)return;
      const kind=err instanceof SettingsError?err.kind:'dependency';
      setError(kind==='unsupported'?'Merchant status is unavailable on this server.':
        kind==='forbidden'?'You do not have access to this business’s payment settings.':
        kind==='session'?'Sign in again to check payment connections.':
        kind==='stale'?'The stored payment check has expired. Refresh the account status before relying on it.':
        'Payment connections could not be verified. Check your connection and retry.');
    }finally{if(current===generation.current)setBusy(false);}
  }
  const canManage=serviceId&&client.paymentProcessors&&client.changePaymentProcessor&&!rows&&!error;
  const accounts=catalog?.processors.filter(row=>!['NOT_CONNECTED','DISCONNECTED'].includes(row.status));
  return <details className="journey-look journey-merchant">
    <summary>Payments <span>Test reservations only</span></summary>
    <p>The installation determines which test payment method guests use. Connecting an account here does not change that method.</p>
    <div className="journey-actions">
      <button type="button" disabled={busy||disabled} onClick={()=>void check()}>{rows||catalog?'Refresh payment connections':error?'Retry payment check':'Check payment connections'}</button>
      {canManage&&!busy&&!disabled&&!editing&&<Link to="/settings/payments?add=processor"
        state={{journeyServiceId:serviceId,journeyTenantId:tenant}}>Manage payment processors</Link>}
    </div>
    {canManage&&editing&&<p>Save or discard your edits before leaving to manage payment processors.</p>}
    <p role="status">{busy?'Checking connections…':rows?'Saved connections loaded.':catalog?'Sandbox account status loaded.':''}</p>
    {error&&<p role="alert">{error}</p>}
    {accounts&&(!accounts.length?<p>No sandbox account is linked.</p>:accounts.map(row=><div key={row.id}>
      <strong>{processorLabels[row.id]}</strong>
      <p>{providerStateLabel[row.status]}</p>
    </div>))}
    {rows&&<>
      <p>Last recorded status only. Current processor access cannot be verified here.</p>
      {!rows.some(r=>r.provider!=='staging_mock')&&<p>No external payment account is listed for this business.</p>}
      {rows.map(row=><div key={row.provider}>
        <strong>{label(row.provider)}</strong>
        <p>{row.provider==='staging_mock'?'Simulation only · ':''}
          {health[row.health]}{row.blockedReason?' · '+reason[row.blockedReason]:
            !row.onboardingComplete&&row.health!=='not_connected'?' · Setup incomplete':''}</p>
        <p>{row.lastObservedAt?'Last observed '+new Date(row.lastObservedAt).toLocaleString():'No verification time recorded.'}</p>
      </div>)}
    </>}
  </details>;
}
