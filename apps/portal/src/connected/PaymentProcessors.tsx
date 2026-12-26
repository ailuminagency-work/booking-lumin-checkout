import {useEffect, useRef, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import type {ProviderSettingsStatus} from '@lumin/contracts';
import {SettingsError, type RuntimeClient} from '@lumin/runtime-client';
import {PortalIcon} from '../components/icons';
import {providerStateLabel} from './ProviderEditor';
import {processorLabels} from './processor-labels';
import './payment-processors.css';

type ProcessorId = keyof typeof processorLabels;
type Processor = {
  id: ProcessorId; status: ProviderSettingsStatus; revision: number;
  actions: ('begin'|'refresh')[]; checkedAt: string|null;
};
type Catalog = {tenantId: string; mode: 'SANDBOX'; processors: Processor[]};
type ProcessorClient = {
  paymentProcessors(tenantId: string): Promise<Catalog>;
  changePaymentProcessor(tenantId: string, request: {
    id: ProcessorId; revision: number; action: 'begin'|'refresh'; shareSetup?:true;
  }): Promise<Catalog & {authorizationUrl?: string}>;
};
type CatalogRead = {value?: Catalog; error?: SettingsError; busy: boolean; refresh: () => void};

export function processorService(settings: RuntimeClient['settings']): ProcessorClient|undefined {
  const service = settings as Partial<ProcessorClient>;
  if (typeof service.paymentProcessors === 'function' && typeof service.changePaymentProcessor === 'function') {
    return service as ProcessorClient;
  }
}

const marks: Record<ProcessorId,string> = {stripe:'S',airwallex:'A',paypal:'P',mercado_pago:'MP',mollie:'m'};
const guidance: Partial<Record<ProviderSettingsStatus,string>> = {
  AUTHORIZING:'Finish authorization, then refresh status.',
  VERIFYING:'Verification in progress.',
  EXPIRED:'Start a new authorization.',
  DEGRADED:'Some payment capabilities are unavailable.',
  ACTION_REQUIRED:'Check permissions with your processor.',
  UNKNOWN:'Account access could not be verified.',
};
const unlinked = (row: Processor) => row.status === 'NOT_CONNECTED' || row.status === 'DISCONNECTED';
const connected = (row: Processor) => row.status === 'CONNECTED';
export function processorSummary({busy,error,value}: CatalogRead) {
  if (busy) return 'Checking…';
  if (error?.kind === 'unsupported') return 'Unavailable';
  if (!value) return 'Unknown';
  if (value.processors.some(row=>!connected(row) && !unlinked(row))) return 'Review setup';
  const count = value.processors.filter(connected).length;
  if (count) return count+' connected · Sandbox';
  return value.processors.some(row=>row.actions.includes('begin')) ? 'Not connected' : 'Setup unavailable';
}

function message(error: SettingsError) {
  switch(error.kind){
    case 'forbidden': case 'session': return 'Sign in again with the business owner account.';
    case 'unsupported': return 'Processor setup is unavailable for this workspace.';
    case 'stale': return 'This account changed elsewhere. Reload its status before continuing.';
    case 'unknown': return 'Authorization could not be confirmed. Check the saved status before trying again.';
    default: return 'Unable to verify processor status.';
  }
}

export function PaymentProcessors({tenantId,service,catalog}: {
  tenantId:string; service:ProcessorClient; catalog:CatalogRead;
}) {
  const [params,setParams] = useSearchParams();
  const expanded = params.get('add') === 'processor';
  const [error,setError] = useState<SettingsError>();
  const [shareSetup,setShareSetup] = useState(false);
  const [pending,setPending] = useState<{id:ProcessorId;action:'begin'|'refresh'}>();
  const flight = useRef(false);
  const mounted = useRef(false);
  const reload = useRef(catalog.refresh);
  reload.current = catalog.refresh;
  useEffect(()=>{
    mounted.current = true;
    // Back from provider authorization may restore this document from the browser cache.
    function restored(event: PageTransitionEvent){
      if(!event.persisted)return;
      flight.current = false;
      setShareSetup(false);
      setPending(undefined);
      setError(undefined);
      reload.current();
    }
    window.addEventListener('pageshow',restored);
    return ()=>{mounted.current=false;window.removeEventListener('pageshow',restored);};
  },[]);
  const problem = error ?? catalog.error;
  const blocked = problem?.kind === 'forbidden' || problem?.kind === 'session';
  const rows = !problem && !catalog.busy ? catalog.value?.processors : undefined;
  const active = rows?.filter(row=>!unlinked(row)) ?? [];
  const available = rows?.filter(unlinked) ?? [];
  function toggle(){
    setShareSetup(false);
    const next = new URLSearchParams(params);
    if(expanded) next.delete('add'); else next.set('add','processor');
    setParams(next,{replace:true});
  }
  async function change(row: Processor, action:'begin'|'refresh'){
    if(flight.current || !row.actions.includes(action))return;
    const referral = row.id==='paypal' && action==='begin';
    if(referral && !shareSetup)return;
    flight.current = true;
    setShareSetup(false);
    setPending({id:row.id,action});
    try{
      // The SDK validates the tenant, processor, status, revision and provider URL.
      // Returning from an external site never establishes account status here.
      const result = await service.changePaymentProcessor(tenantId,{id:row.id, revision:row.revision,action,
        ...(referral?{shareSetup:true as const}:{})});
      if(!mounted.current)return;
      if(action==='begin'){
        if(!result.authorizationUrl)throw new SettingsError('unknown');
        window.location.assign(result.authorizationUrl);
      }
      catalog.refresh();
    }catch(e){
      if(mounted.current)setError(e instanceof SettingsError ? e : new SettingsError('unknown'));
    }finally{
      flight.current=false;
      if(mounted.current)setPending(undefined);
    }
  }
  function entry(row: Processor){
    const name=processorLabels[row.id];
    const current=pending?.id===row.id ? pending.action : undefined;
    const status=current==='begin'?'CONNECTING':current==='refresh'?'VERIFYING':row.status;
    const connect=unlinked(row)?'Connect':row.status==='AUTHORIZING'?'Restart setup':'Reconnect';
    const unavailable=unlinked(row)&&!row.actions.includes('begin');
    const needsConsent=row.id==='paypal'&&row.actions.includes('begin');
    const hint=unavailable?'Partner setup required':guidance[status];
    return <li className="processor-entry" key={row.id}>
      <div className="processor-identity">
        <span className={'processor-mark processor-'+row.id} aria-hidden="true">{marks[row.id]}</span>
        <div><h3>{name}</h3>
          <span className="processor-status" data-state={status}>{unavailable?'Unavailable':providerStateLabel[status]}</span>
        </div>
      </div>
      <div className="processor-meta">
        {hint && <small>{hint}</small>}
        {row.checkedAt && !current && <small>Checked <time dateTime={row.checkedAt}>{new Date(row.checkedAt).toLocaleString()}</time></small>}
        {needsConsent && <label className="processor-consent">
          <input type="checkbox" checked={shareSetup} disabled={!!pending} onChange={e=>setShareSetup(e.target.checked)}/>
          Share this sandbox setup request with PayPal.
        </label>}
      </div>
      {!!row.actions.length && <div className="processor-buttons">
        {row.actions.includes('refresh') && <button type="button" className="btn btn-secondary" disabled={!!pending}
          aria-label={'Refresh status for '+name} onClick={()=>void change(row,'refresh')}>Refresh status</button>}
        {row.actions.includes('begin') && <button type="button" className="btn btn-primary" disabled={!!pending||(needsConsent&&!shareSetup)}
          aria-label={connect+' '+name} onClick={()=>void change(row,'begin')}>{connect}<PortalIcon name="arrowUpRight" size={16}/></button>}
      </div>}
    </li>;
  }
  return <section className="processor-panel" aria-labelledby="processor-heading">
    <header className="processor-bar">
      <div><h2 id="processor-heading">Payment processors</h2><p>Sandbox · No live charges</p></div>
      {!!available.length && <button type="button" className="btn btn-primary" disabled={!!pending}
        aria-expanded={expanded} aria-controls="processor-options" onClick={toggle}>
        <span aria-hidden="true">{expanded?'−':'+'}</span> {expanded?'Close list':'Add payment processor'}
      </button>}
    </header>
    {problem ? <div className="processor-feedback" role={problem.kind==='unsupported'?'status':'alert'}>
      {message(problem)}
      {!blocked && <button type="button" className="btn btn-secondary" onClick={()=>{setError(undefined);catalog.refresh();}}>Reload processors</button>}
    </div> : catalog.busy ? <p role="status">Checking payment processors…</p> : <>
      {pending && <p role="status">{pending.action==='begin'?'Opening':'Checking'} {processorLabels[pending.id]}…</p>}
      {!!active.length && <ul aria-label="Processor accounts">{active.map(entry)}</ul>}
      {!active.length && (!expanded||!available.length) && <p className="processor-empty">{available.some(row=>row.actions.includes('begin'))
        ? 'No processors connected.' : 'No processors are enabled for this workspace.'}</p>}
      <div id="processor-options" hidden={!expanded}>
        <ul aria-label="Choose a processor">{available.map(entry)}</ul>
        {available.some(row=>!row.actions.includes('begin')) && <p className="processor-footnote">
          Ask your platform administrator to enable partner access for unavailable processors.
        </p>}
      </div>
    </>}
  </section>;
}
