import {Link} from 'react-router-dom';
import {
  providerTestCapabilities, type ProviderKey, type ProviderSettingsItem, type ProviderSettingsState,
} from '@lumin/contracts';
import {providerStateGuidance, providerStateLabel} from './ProviderEditor';
import './connected-integrations.css';

// Read-only overview of the existing provider-settings read for this business.
// It renders only facts the server returned: no connect, verify, disconnect or
// provider-health request starts here, and no live account is implied.
type Props={
  providers?:ProviderSettingsState;busy?:boolean;
  /** Why the provider read returned nothing. The page states the reason above, with Retry only for 'retry'. */
  unavailable?:'denied'|'unsupported'|'retry';
  timezone?:string;websiteUrl?:string;
  /** The settings read that supplies the timezone and the saved website address is still pending. */
  settingsBusy?:boolean;
};

const providerName:Record<ProviderKey,string>={payment:'Payment',calendar:'Calendar',email:'Email',sms:'SMS'};
const providerScope:Record<ProviderKey,string>={
  payment:'Test merchant for checkout payments.',
  calendar:'Test calendar access. Availability stays with Booking Lumin.',
  email:'Test email delivery adapter.',
  sms:'Test SMS delivery adapter.',
};
const groups=[
  {id:'payments',title:'Payments',description:'Collect payment at checkout.',keys:['payment'] as const,
    href:'/settings/payments',action:'Open payment settings'},
  {id:'calendar',title:'Calendar',description:'Check calendar access.',keys:['calendar'] as const,
    href:'/settings/calendar',action:'Open calendar settings'},
  {id:'communications',title:'Communications',description:'Email and SMS adapters.',keys:['email','sms'] as const,
    href:'/settings/notifications',action:'Open notification settings'},
] as const;

function stateText(item:ProviderSettingsItem){
  // The read is TEST-scoped, so an active state is never a live connection.
  return item.status==='CONNECTED'?'Connected (test)':providerStateLabel[item.status];
}
// The API stamps checkedAt on every check: a verification, an inconclusive or failed check, a detected
// revocation and a disconnect. Only CONNECTED and DEGRADED mean that check verified capabilities.
const verifies=(item:ProviderSettingsItem)=>item.status==='CONNECTED'||item.status==='DEGRADED';
const checkLabel=(item:ProviderSettingsItem)=>verifies(item)||!item.checkedAt?'Last verified':'Last check';

function formatted(date:Date,zone?:string){
  // The business timezone once the settings read supplied a valid one, otherwise this device's zone.
  // The zone is always named, so a time never reads as an unlabelled clock time.
  for(const timeZone of zone?[zone,undefined]:[undefined]){
    try{
      return {text:new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone}).format(date),
        zone:new Intl.DateTimeFormat('en-US',{timeZoneName:'short',timeZone}).formatToParts(date)
          .find(part=>part.type==='timeZoneName')?.value};
    }catch{/* An unrecognised zone falls back to this device's zone. */}
  }
  return {text:date.toUTCString()};
}
function Stamp({value,zone}:{value:string;zone?:string}){
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return <>Unverified timestamp</>;
  const shown=formatted(date,zone);
  // The zone sits beside the time element, which holds only the formatted instant.
  return <><time dateTime={value}>{shown.text}</time>{shown.zone&&<span className="ci-zone"> {shown.zone}</span>}</>;
}
function Checked({item,zone}:{item:ProviderSettingsItem;zone?:string}){
  return <>{item.checkedAt?<Stamp value={item.checkedAt} zone={zone}/>:'Not verified'}</>;
}

function ProviderRow({item,zone}:{item:ProviderSettingsItem;zone?:string}){
  const name=providerName[item.provider];
  const guidance=providerStateGuidance[item.status];
  const expired=!!item.expiresAt&&(item.status==='EXPIRED'||Date.parse(item.expiresAt)<=Date.now());
  return <div className="ci-provider">
    <div className="ci-provider-head">
      <h3>{name}</h3>
      <span data-status={item.status}>{stateText(item)}</span>
    </div>
    <p className="ci-scope">{providerScope[item.provider]}</p>
    <p className="ci-quiet">{item.capabilities.length>0?
      'Verified capabilities · '+item.capabilities.join(' · '):'No capability is verified.'}</p>
    <p className="ci-quiet">{checkLabel(item)} · <Checked item={item} zone={zone}/></p>
    {guidance&&<p className="ci-guidance">{guidance}</p>}
    <details className="ci-details">
      <summary>View details for {name}</summary>
      <dl>
        {/* What the test adapter checks for this provider: a fixed list, not part of the read. */}
        <div><dt>Test adapter checks</dt><dd>{providerTestCapabilities[item.provider].join(' · ')}</dd></div>
        <div><dt>Account label</dt><dd>{item.accountLabel??'Not verified'}</dd></div>
        <div><dt>State</dt><dd>{stateText(item)}</dd></div>
        <div><dt>{checkLabel(item)}</dt><dd><Checked item={item} zone={zone}/></dd></div>
        {item.expiresAt&&<div><dt>{expired?'Request expired at':'Request expires at'}</dt>
          <dd><Stamp value={item.expiresAt} zone={zone}/></dd></div>}
      </dl>
    </details>
  </div>;
}

export function ConnectedIntegrationsOverview({providers,busy,unavailable,timezone,websiteUrl,settingsBusy}:Props){
  const connections=providers?.connections??[];
  const find=(key:ProviderKey)=>connections.find(item=>item.provider===key);
  const unverified=busy?'Checking this provider…':'No verified connection state is available in this read.';
  // Refer to the page's Retry button only when the page shows one.
  const retry=unavailable==='retry'?' Use Retry above to read it again.':'';
  // A workspace without provider settings gets no provider groups or health table, as on the Settings home.
  const providerGroups=unavailable!=='unsupported';
  return <div className="connected-integrations">
    <p className="ci-note" role="note">{providers?'Test mode · these states come from the staging provider read for this business.':
      'Test mode · no provider state has been read for this business.'}
      {' '}No live provider account is connected, verified or changed from this page.</p>
    <section className="ci-groups" aria-label="Provider connections">
      {providerGroups&&groups.map(group=><article className="ci-card" key={group.id} aria-labelledby={'ci-'+group.id}>
        <div className="ci-card-head">
          <h2 id={'ci-'+group.id}>{group.title}</h2>
          <p>{group.description}</p>
        </div>
        {group.keys.map(key=>{
          const item=find(key);
          return item?<ProviderRow item={item} zone={timezone} key={key}/>:
            <p className="ci-quiet" key={key}>{providerName[key]} · {unverified}</p>;
        })}
        <div className="ci-card-actions">
          <Link to={group.href}>{group.action}</Link>
        </div>
      </article>)}
      <article className="ci-card" aria-labelledby="ci-website">
        <div className="ci-card-head">
          <h2 id="ci-website">Website</h2>
          <p>The website address saved with your business information.</p>
        </div>
        <dl className="ci-facts">
          <div><dt>Saved website address</dt><dd>{settingsBusy?'Checking saved settings…':
            websiteUrl===undefined?'Not verified in this read':websiteUrl||'No website address recorded'}</dd></div>
        </dl>
        <p className="ci-quiet">This is a saved address. Domain verification and booking form installation have not been
          {' '}checked here, and no website provider connection is recorded in this read.</p>
        <p className="ci-quiet">Website settings show where the address came from and link to your business information,
          {' '}where it can be changed.</p>
        <div className="ci-card-actions"><Link to="/settings/domains">Open website settings</Link></div>
      </article>
      <article className="ci-card" aria-labelledby="ci-developer">
        <div className="ci-card-head">
          <h2 id="ci-developer">Developer access</h2>
          <p>Sending booking events to your own systems is not available.</p>
        </div>
        <p className="ci-quiet">No developer access capability or connection is available in this workspace.
          {' '}Nothing can be configured here.</p>
        <div className="ci-card-actions"><Link to="/bookings">Inspect recorded bookings</Link></div>
      </article>
    </section>
    {providerGroups&&<section className="ci-health" aria-labelledby="ci-health-title">
      <div className="ci-card-head">
        <h2 id="ci-health-title">Connection health</h2>
        <p>Recorded provider readback only. This page does not run a provider health check.</p>
      </div>
      {connections.length>0?<div className="table-wrap" role="region" aria-label="Connection health table" tabIndex={0}>
        <table className="data-table ci-health-table">
          <caption className="ci-sr">Provider capability state and last verification</caption>
          <thead><tr>
            <th scope="col">Provider</th><th scope="col">Capability</th>
            <th scope="col">State</th><th scope="col">Last verified</th>
          </tr></thead>
          <tbody>{connections.map(item=><tr key={item.provider}>
            <th scope="row">{providerName[item.provider]}</th>
            <td>{item.capabilities.length>0?item.capabilities.join(' · '):'No verified capability'}</td>
            <td><span data-status={item.status}>{stateText(item)}</span></td>
            {/* A check that did not verify (inconclusive, revoked, disconnected) is shown as a check, not a verification. */}
            <td>{verifies(item)&&item.checkedAt?<Stamp value={item.checkedAt} zone={timezone}/>:<>Not verified
              {item.checkedAt&&<>{' '}<span className="ci-check">Last check · <Stamp value={item.checkedAt} zone={timezone}/></span></>}</>}</td>
          </tr>)}</tbody>
        </table>
      </div>:<p className="ci-quiet">{busy?'Checking recorded connection health…':unverified+retry}</p>}
      <p className="ci-quiet">Website and developer access have no provider connection in this read,
        {' '}so they are not listed above.</p>
    </section>}
  </div>;
}
