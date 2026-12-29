import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Link, useLocation} from 'react-router-dom';
import type {OperatingSettings, ProviderSettingsState} from '@lumin/contracts';
import {SettingsError, type RuntimeClient} from '@lumin/runtime-client';
import {ConnectedNotificationSettings} from './ConnectedNotificationSettings';
import {ConnectedServiceAvailability} from './ConnectedServiceAvailability';
import {BusinessEditor, WebsiteSummary} from './BusinessEditor';
import {hasSettingsGuide, SettingsGuidance} from './SettingsGuidance';
import {ConnectedIntegrationsOverview} from './ConnectedIntegrationsOverview';
import {ProviderEditor, providerStatus} from './ProviderEditor';
import {PaymentProcessors, processorService, processorSummary} from './PaymentProcessors';
import type {ProcessorJourney} from './route-reload-hint';
import './operating-settings.css';

type Props={client:RuntimeClient;tenantId:string;role?:string;paymentsAvailable?:boolean;productionOwner?:boolean;onIdentityVerified?:()=>void;returnJourney?:ProcessorJourney};
type Snapshot<T>={value?:T;error?:SettingsError;busy:boolean};

function useVerifiedRead<T>(enabled:boolean,read:()=>Promise<T>){
  const [snapshot,set]=useState<Snapshot<T>>({busy:enabled});
  const [serial,reload]=useState(0);
  const readRef=useRef(read);
  readRef.current=read;
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    set({busy:true});
    void readRef.current().then(value=>{if(active)set({value,busy:false});},
      error=>{if(active)set({error:error instanceof SettingsError?error:new SettingsError('dependency'),busy:false});});
    return ()=>{active=false;};
  },[enabled,serial]);
  return {...snapshot,refresh:()=>{set({busy:true});reload(v=>v+1);}};
}

// The three outcomes ReadState shows for a failed read. Only 'retry' renders a Retry button.
type ReadFailure='denied'|'unsupported'|'retry';
function failure(error?:SettingsError):ReadFailure|undefined{
  if(!error)return undefined;
  if(error.kind==='forbidden'||error.kind==='session')return 'denied';
  return error.kind==='unsupported'?'unsupported':'retry';
}

function ReadState({snapshot}:{snapshot:Snapshot<unknown>&{refresh:()=>void}}){
  if(snapshot.busy)return <p role="status">Checking current settings…</p>;
  const kind=failure(snapshot.error);
  if(!kind)return null;
  if(kind==='denied')return <p role="alert">Owner access could not be verified. Sign in again with the business owner account.</p>;
  if(kind==='unsupported')return <p role="status">This capability is unavailable for this workspace.</p>;
  return <div role="alert">The server could not verify these settings. <button onClick={snapshot.refresh}>Retry</button></div>;
}

const sections={
  business:['Business','Identity, phone, timezone and currency'],
  locations:['Locations','Addresses and operational roles'],
  defaults:['Booking defaults','Minimum notice, horizon and interval'],
  payments:['Payments','Payment processors'],
  calendar:['Calendar','Test calendar access and verification'],
  notifications:['Notifications','Email and SMS connections'],
  domains:['Website','Website address and setup source'],
  integrations:['Integrations','Connection health'],
  availability:['Availability','Service availability'],
  documents:['Documents & invoices','Booking documents'],
  team:['Team & permissions','Workspace access'],
  subscription:['Subscription & usage','Plan details'],
  developer:['Developer access','Webhooks and API keys'],
  security:['Security','Account security'],
  support:['Support','Help with a booking'],
} as const;
type Section=keyof typeof sections;
const groups=['business','locations','defaults','payments','calendar','notifications','domains'] as const;
const integrations=['payments','calendar','notifications'] as const;

function status(id:typeof groups[number],s?:OperatingSettings,providers?:ProviderSettingsState){
  switch(id){
    case 'business':return !s?'Unknown':s.phone&&s.businessType?'Configured':'Incomplete';
    case 'locations':return !s?'Unknown':s.locations.some(l=>l.active)?'Configured':'Incomplete';
    case 'defaults':return !s?'Unknown':s.defaults?'Configured':'Incomplete';
    case 'domains':return !s?'Unknown':s.websiteUrl?'Configured':'Incomplete';
    case 'payments':return providerStatus(providers,'payment');
    case 'calendar':return providerStatus(providers,'calendar');
    case 'notifications':return 'Email · '+providerStatus(providers,'email')+' / SMS · '+providerStatus(providers,'sms');
  }
}

export function OperatingSettingsPage(props:Props){
  if(props.role!=='BUSINESS_OWNER'||!props.tenantId)return <section><h1>Settings</h1>
    <p role="alert">Only a business owner can manage settings and connections.</p><Link to="/">Back to Home</Link></section>;
  return <OwnerSettings {...props}/>;
}

// ConnectedPortal keys this to the selected tenant, auth revision and pathname.
// Changing any of them discards pending dialogs, responses and unsaved drafts.
function OwnerSettings({client,tenantId,role,paymentsAvailable,productionOwner=false,onIdentityVerified,returnJourney}:Props){
  const path=useLocation().pathname.replace(/\/+$/,'').split('/').slice(2).join('/');
  const id=Object.hasOwn(sections,path)?path as Section:null;
  const home=path==='',overview=home||id==='integrations';
  const connectionPage=id==='integrations'||integrations.some(section=>section===id);
  const profile=useVerifiedRead(!(productionOwner&&connectionPage)&&(overview||groups.some(group=>group===id)),
    ()=>client.settings.read(tenantId));
  const providers=useVerifiedRead(!productionOwner&&(home||connectionPage),
    ()=>client.settings.providers(tenantId));
  const service=productionOwner?undefined:processorService(client.settings);
  const processors=useVerifiedRead(!!service&&(overview||id==='payments'),
    ()=>service!.paymentProcessors(tenantId));
  useEffect(()=>{
    if(!(overview||id==='payments')||!processors.value?.processors.some(p=>p.status==='CONNECTED'))return;
    const refresh=()=>{if(document.visibilityState==='visible')processors.refresh();};
    const timer=window.setInterval(refresh,5*60_000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[overview,id,processors.value]);
  let body:ReactNode;
  if(productionOwner&&connectionPage){
    body=<>
      <p role="status">Provider setup and connection checks are unavailable in this workspace.</p>
      <div className="settings-actions">
        {paymentsAvailable&&(id==='payments'||id==='integrations')&&<Link to="/payments">Open payments</Link>}
        {id==='integrations'&&<Link to="/settings/domains">Open website settings</Link>}
        {id==='calendar'&&<Link to="/settings/availability">Review service availability</Link>}
      </div>
    </>;
  }else if(overview){
    // A workspace can support merchant onboarding independently of the test adapters.
    const tiles=(home?groups:integrations).filter(key=>!integrations.some(id=>id===key)||
      (!productionOwner&&(providers.error?.kind!=='unsupported'||(key==='payments'&&service))));
    body=<>
      <ReadState snapshot={profile}/>
      {profile.value&&<p>{profile.value.name} · {profile.value.timezone}</p>}
      {!(service&&providers.error?.kind==='unsupported')&&<ReadState snapshot={providers}/>}
      {tiles.length>0&&<nav className="settings-groups" aria-label="Settings sections">
        {tiles.map(key=><Link to={'/settings/'+key} key={key} aria-label={sections[key][0]}>
          <strong>{sections[key][0]}</strong><span>{sections[key][1]}</span>
          <small>{key==='payments'&&service?processorSummary(processors):status(key,profile.value,providers.value)}</small>
        </Link>)}
      </nav>}
      {home?<div className="settings-actions">
        <Link to="/settings/business-type">Business type &amp; template</Link>
        <Link to="/settings/availability">Service availability</Link>
        <Link to="/settings/integrations">Review integrations</Link>
        {paymentsAvailable&&!service&&<Link to="/payments">Open payments</Link>}
        {providers.error?.kind==='unsupported'&&<Link to="/settings/notifications">Notification planning</Link>}
        <Link to="/settings/support">Help with a booking</Link>
      </div>:<ConnectedIntegrationsOverview providers={providers.value} busy={providers.busy}
        unavailable={failure(providers.error)} settingsBusy={profile.busy}
        timezone={profile.value?.timezone} websiteUrl={profile.value?.websiteUrl}/>}
      {profile.value&&(providers.value||processors.value)&&<button type="button" className="btn btn-secondary"
        onClick={()=>{profile.refresh();providers.refresh();if(service)processors.refresh();}}>Refresh saved settings</button>}
    </>;
  }else if(id==='availability'){
    body=<ConnectedServiceAvailability client={client} tenantId={tenantId}/>;
  }else if(id==='payments'||id==='calendar'||id==='notifications'){
    const providerControls=<>
      <ReadState snapshot={profile}/>
      <ReadState snapshot={providers}/>
      {profile.value&&providers.value&&<ProviderEditor client={client.settings} businessName={profile.value.name}
        initial={providers.value} section={id}/>}
    </>;
    body=<>
      {id==='payments'&&service?<PaymentProcessors tenantId={tenantId} service={service} catalog={processors}
        actor={client.businessImportActor?.()} returnJourney={returnJourney}/>:null}
      {id==='payments'&&service
        ? import.meta.env.VITE_PROCESSOR_DIAGNOSTICS==='true'&&providers.value&&<details className="processor-diagnostics"><summary>Test merchant checks</summary>{providerControls}</details>
        : providerControls}
      <div className="settings-actions">
        <Link to="/settings/integrations">Review integrations</Link>
        {id==='payments'&&paymentsAvailable&&<Link to="/payments">Open payments</Link>}
        {id==='calendar'&&<Link to="/settings/availability">Review service availability</Link>}
      </div>
      {id==='notifications'&&<details open={providers.error?.kind==='unsupported'}><summary>Notification planning</summary>
        <ConnectedNotificationSettings client={client} tenantId={tenantId} role={role}/>
      </details>}
    </>;
  }else if(id==='business'||id==='defaults'||id==='locations'||id==='domains'){
    body=<><ReadState snapshot={profile}/>
      {profile.value&&(id==='domains'?<WebsiteSummary business={profile.value}/>:
        <BusinessEditor client={client.settings} initial={profile.value} section={id} onIdentityVerified={onIdentityVerified}/>)}</>;
  }else if(id&&hasSettingsGuide(id)){
    body=<SettingsGuidance id={id} operating paymentsAvailable={paymentsAvailable}/>;
  }else body=<p role="status">No settings are available at this address.</p>;
  return <section className="operating-settings" aria-label="Connected settings">
    {!home&&<Link to="/settings">← Back to settings</Link>}
    <h1>{home?'Settings':id?sections[id][0]:'Settings section not found'}</h1>
    {body}
  </section>;
}
