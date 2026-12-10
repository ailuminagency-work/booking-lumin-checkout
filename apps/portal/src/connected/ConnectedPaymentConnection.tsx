import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {
  PaymentConnectionEvidence,PaymentConnectionEvidenceError,type RuntimeClient,
} from '@lumin/runtime-client';
import type {PaymentConnectionHealth,PaymentConnectionReason} from '@lumin/contracts';

export type PaymentSettingsClient = Pick<RuntimeClient,'authContextRevision'|'readOwnerPaymentConnectionEvidence'>;
type Props = {client:PaymentSettingsClient;tenantId:string};
type ReadView = {status:'checking'|'unavailable'|'unverified'|'timeout'} | {status:'observed';facts:PaymentConnectionEvidence};

const recordedStatus:Record<PaymentConnectionHealth,string> = {
  chargeable:'Charges and payouts previously enabled',
  degraded:'Needs attention in the last recorded status',
  blocked:'Blocked in the last recorded status',
  not_connected:'Disconnected',
};
const reasons:Record<PaymentConnectionReason,string> = {
  onboarding_incomplete:'Onboarding incomplete',charges_disabled:'Charges disabled',payouts_disabled:'Payouts disabled',
  requirements_past_due:'Requirements past due',credentials_invalid:'Provider rejected the account reference',
  account_rejected:'Provider rejected the account',
};

export function ConnectedPaymentConnection({client,tenantId}:Props) {
  const auth=client.authContextRevision();
  const scope=useMemo(()=>({client,tenantId,auth}),[client,tenantId,auth]);
  const current=useRef<typeof scope|null>(null);
  const pending=useRef<AbortController|null>(null);
  const [state,setState]=useState<{scope:typeof scope;view:ReadView}|null>(null);
  const view=state?.scope===scope?state.view:undefined;

  useLayoutEffect(()=>{
    current.current=scope;
    return ()=>{
      current.current=null;
      pending.current?.abort();
      pending.current=null;
    };
  },[scope]);

  async function check(){
    if(current.current!==scope||pending.current||client.authContextRevision()!==auth)return;
    const controller=new AbortController();
    pending.current=controller;
    const valid=()=>current.current===scope&&pending.current===controller&&
      !controller.signal.aborted&&client.authContextRevision()===auth;
    setState({scope,view:{status:'checking'}});
    try{
      const value=await client.readOwnerPaymentConnectionEvidence(tenantId,controller.signal);
      if(!valid())return;
      const parsed=PaymentConnectionEvidence.safeParse(value);
      if(!parsed.success||parsed.data.tenantId!==tenantId.toLowerCase())throw new PaymentConnectionEvidenceError('UNVERIFIED');
      setState({scope,view:{status:'observed',facts:parsed.data}});
    }catch(error){
      if(!valid())return;
      const code=error instanceof PaymentConnectionEvidenceError?error.code:null;
      const status=code==='UNSUPPORTED_CONFIG'||code==='NOT_AVAILABLE'?'unavailable':code==='TIMEOUT'?'timeout':'unverified';
      setState({scope,view:{status}});
    }finally{
      if(pending.current===controller)pending.current=null;
    }
  }

  return <section aria-label="Payment connection evidence" style={{minWidth:0,maxWidth:'100%',overflowWrap:'anywhere'}}>
    <p>Read the last saved payment provider status for this business.</p>
    <button type="button" disabled={view?.status==='checking'} onClick={()=>void check()}>Check recorded payment status</button>
    {!view&&<p role="status">No check has been run in this view.</p>}
    {view?.status==='checking'&&<p role="status">Checking saved payment connection…</p>}
    {view?.status==='unavailable'&&<p role="status">Payment connection evidence is unavailable for this workspace.</p>}
    {view?.status==='timeout'&&<p role="alert">The saved payment connection took too long to check. Try again.</p>}
    {view?.status==='unverified'&&<p role="alert">The saved payment connection could not be verified. Try the check again.</p>}
    {view?.status==='observed'&&<>
      <p role="status">{view.facts.connections.length?'Saved payment connection checked.':'Disconnected. No payment connection is recorded for this business.'}</p>
      {view.facts.connections.map(facts=><article key={facts.provider}>
        <h3>{facts.provider==='staging_mock'?'Simulated payments':facts.provider==='stripe'?'Stripe':'Recorded payment provider'}</h3>
        {facts.provider==='staging_mock'&&<p>Staging simulation. It cannot verify a live payment connection.</p>}
        <p>{facts.health==='not_connected'?'Disconnected':
          facts.lastObservedAt?recordedStatus[facts.health]:'Status unverified without a recorded observation time.'}</p>
        {facts.lastObservedAt?<p>Last provider observation <time dateTime={facts.lastObservedAt}>
          {new Date(facts.lastObservedAt).toLocaleString()}</time>.</p>:<p>Last provider observation time is unknown.</p>}
        {facts.lastObservedAt&&facts.blockedReason&&<p>{reasons[facts.blockedReason]}.</p>}
      </article>)}
    </>}
  </section>;
}
