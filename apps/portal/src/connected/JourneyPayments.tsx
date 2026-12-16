import {useState} from 'react';
import {SettingsError,type RuntimeClient} from '@lumin/runtime-client';
import type {PaymentConnectionHealth,PaymentConnectionReason} from '@lumin/contracts';

type Reader=Pick<RuntimeClient['settings'],'journeyPaymentStatus'>;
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
  switch(provider){
    case 'staging_mock':return 'Booking Lumin simulator';
    case 'stripe_connect':return 'Stripe Connect';
    case 'stripe':return 'Stripe';
    case 'paypal':return 'PayPal';
    default:return 'Other payment provider';
  }
}

export function JourneyPayments({client,tenant}:{client:Reader;tenant:string}){
  const [rows,setRows]=useState<Rows>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function check(){
    if(busy)return;
    setBusy(true);setRows(undefined);setError('');
    try{setRows(await client.journeyPaymentStatus(tenant));}
    catch(err){
      const kind=err instanceof SettingsError?err.kind:'dependency';
      setError(kind==='unsupported'?'Merchant status is unavailable on this server.':
        kind==='forbidden'?'You do not have access to this business’s payment settings.':
        kind==='session'?'Sign in again to check payment connections.':
        kind==='stale'?'The stored payment check has expired. Refresh the account status before relying on it.':
        'Payment connections could not be verified. Check your connection and retry.');
    }finally{setBusy(false);}
  }
  return <details className="journey-look journey-merchant">
    <summary>Payments <span>Test reservations only</span></summary>
    <p>This journey uses the Booking Lumin simulator. Checking saved merchant information does not enable a gateway or charge a card.</p>
    <button type="button" disabled={busy} onClick={()=>void check()}>{rows?'Refresh payment connections':error?'Retry payment check':'Check payment connections'}</button>
    <p role="status">{busy?'Checking saved connections…':rows?'Saved connections loaded.':''}</p>
    {error&&<p role="alert">{error}</p>}
    {rows&&<>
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
