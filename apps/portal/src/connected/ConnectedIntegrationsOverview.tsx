import {Link} from 'react-router-dom';
import {
  providerTestCapabilities, type ProviderKey, type ProviderSettingsItem, type ProviderSettingsState,
} from '@lumin/contracts';
import {providerStateGuidance, providerStateLabel} from './ProviderEditor';
import './connected-integrations.css';

// Read-only overview of the existing provider-settings read for this business.
// It renders only facts the server returned: no connect, verify, disconnect or
// provider-health request starts here, and no live account is implied.
type Props={providers?:ProviderSettingsState;busy?:boolean;timezone?:string;websiteUrl?:string};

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
function stamp(value:string,zone?:string){
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return 'Unverified timestamp';
  try{
    return new Intl.DateTimeFormat('en-US',{...(zone?{timeZone:zone}:{}),dateStyle:'medium',timeStyle:'short'}).format(date);
  }catch{
    return date.toLocaleString();
  }
}

function Verified({item,zone}:{item:ProviderSettingsItem;zone?:string}){
  return <>{item.checkedAt?<time dateTime={item.checkedAt}>{stamp(item.checkedAt,zone)}</time>:'Not verified'}</>;
}

function ProviderRow({item,zone}:{item:ProviderSettingsItem;zone?:string}){
  const name=providerName[item.provider];
  const guidance=providerStateGuidance[item.status];
  return <div className="ci-provider">
    <div className="ci-provider-head">
      <h3>{name}</h3>
      <span data-status={item.status}>{stateText(item)}</span>
    </div>
    <p className="ci-scope">{providerScope[item.provider]}</p>
    <p className="ci-quiet">{item.capabilities.length>0?
      'Verified capabilities · '+item.capabilities.join(' · '):'No capability is verified.'}</p>
    <p className="ci-quiet">Last verified · <Verified item={item} zone={zone}/></p>
    {guidance&&<p className="ci-guidance">{guidance}</p>}
    <details className="ci-details">
      <summary>View details for {name}</summary>
      <dl>
        <div><dt>Capability scope</dt><dd>{providerTestCapabilities[item.provider].join(' · ')}</dd></div>
        <div><dt>Account label</dt><dd>{item.accountLabel??'Not verified'}</dd></div>
        <div><dt>State</dt><dd>{stateText(item)}</dd></div>
        <div><dt>Last verified</dt><dd><Verified item={item} zone={zone}/></dd></div>
        {item.expiresAt&&<div><dt>Authorization expires</dt>
          <dd><time dateTime={item.expiresAt}>{stamp(item.expiresAt,zone)}</time></dd></div>}
      </dl>
    </details>
  </div>;
}

export function ConnectedIntegrationsOverview({providers,busy,timezone,websiteUrl}:Props){
  const connections=providers?.connections??[];
  const find=(key:ProviderKey)=>connections.find(item=>item.provider===key);
  const unverified=busy?'Checking this provider…':'No verified connection state is available in this read.';
  return <div className="connected-integrations">
    <p className="ci-note" role="note">Test mode · these states come from the staging provider read for this business.
      {' '}No live provider account is connected, verified or changed from this page.</p>
    <section className="ci-groups" aria-label="Provider connections">
      {groups.map(group=><article className="ci-card" key={group.id} aria-labelledby={'ci-'+group.id}>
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
          <p>Booking form address and setup source.</p>
        </div>
        <dl className="ci-facts">
          <div><dt>Address</dt><dd>{websiteUrl===undefined?'Not verified in this read':
            websiteUrl||'No website address recorded'}</dd></div>
        </dl>
        <p className="ci-quiet">No website provider connection is recorded in this read.
          {' '}The address is managed in the existing Website settings.</p>
        <div className="ci-card-actions"><Link to="/settings/domains">Open website settings</Link></div>
      </article>
      <article className="ci-card" aria-labelledby="ci-developer">
        <div className="ci-card-head">
          <h2 id="ci-developer">Developer access</h2>
          <p>Send booking events to your systems.</p>
        </div>
        <p className="ci-quiet">No developer access capability or connection is available in this workspace.
          {' '}Nothing can be configured here.</p>
      </article>
    </section>
    <section className="ci-health" aria-labelledby="ci-health-title">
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
            <td><Verified item={item} zone={timezone}/></td>
          </tr>)}</tbody>
        </table>
      </div>:<p className="ci-quiet">{busy?'Checking recorded connection health…':
        unverified+' Reload settings to try again.'}</p>}
      <p className="ci-quiet">Website and developer access have no provider connection in this read,
        {' '}so they are not listed above.</p>
    </section>
  </div>;
}
