import {useId,useRef,useState} from 'react';
import {formatMoney,hasDefinedMinorUnits} from '@lumin/contracts';
import type {ServiceRow} from '@lumin/runtime-client';
import './service-catalog.css';

type Filter='all'|'active'|'inactive';
type CatalogProps={
  legacy?:boolean;
  services:ServiceRow[]; loading:boolean; readFailed:boolean; locked:boolean;
  onToggle:(service:ServiceRow)=>void; onRetry:()=>void;
};

function Price({service}:{service:ServiceRow}){
  if(!Number.isSafeInteger(service.base_price)||service.base_price<0)return <>Unavailable</>;
  return hasDefinedMinorUnits(service.currency)
    ? <>{formatMoney({amount:service.base_price,currency:service.currency})} <small>{service.currency}</small></>
    : <>{service.base_price} {service.currency} minor units <small>Scale unverified</small></>;
}

export function ConnectedServiceCatalog({services,loading,readFailed,locked,onToggle,onRetry,legacy}:CatalogProps){
  const [query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('all');
  const searchInput=useRef<HTMLInputElement>(null);
  const id=useId(), search=query.trim().toLocaleLowerCase();
  const found=services.filter(service=>(filter==='all'||service.active===(filter==='active'))&&service.name.toLocaleLowerCase().includes(search));
  return <section className="owner-catalog" aria-labelledby={id+'-title'}>
    {legacy?<h2 id={id+'-title'}>Previously published and legacy services</h2>:<header className="catalog-header"><div><p className="catalog-kicker">Business catalog</p><h1 id={id+'-title'}>Services &amp; Pricing</h1><p>Review base prices and durations, and choose which services are active.</p></div></header>}
    <section className="catalog-body" aria-labelledby={id+'-catalog'}>
      <header className="catalog-heading"><h2 id={id+'-catalog'}>Service catalog</h2>{!loading&&!readFailed&&<span className="catalog-count">{services.length} {services.length===1?'service':'services'} loaded</span>}</header>
      {loading?<p role="status" className="catalog-message">Loading services…</p>:readFailed?<div className="catalog-message"><p role="status">The service catalog could not be verified. Refresh to try again.</p><button type="button" onClick={onRetry}>Retry service catalog</button></div>:services.length===0?<p className="catalog-message">No simple services found.</p>:<>
        <div className="catalog-tools"><div className="catalog-search"><label htmlFor={id+'-search'}>Find a service</label><input ref={searchInput} id={id+'-search'} type="search" placeholder="Search by service name" value={query} onChange={event=>setQuery(event.target.value)}/></div>
        <div className="catalog-filter"><label htmlFor={id+'-filter'}>{legacy?'Legacy status':'Status'}</label><select id={id+'-filter'} value={filter} onChange={event=>setFilter(event.target.value as Filter)}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></div></div>
        <p className="catalog-result" role="status">{found.length} of {services.length} shown</p>
        {found.length===0?<div className="catalog-message"><p>No services match these filters.</p><button type="button" onClick={()=>{setQuery('');setFilter('all');searchInput.current?.focus()}}>Clear filters</button></div>:
        <ul className="catalog-rows">{found.map(service=><li key={service.id} className="catalog-row">
          <div className="catalog-identity"><span className={'catalog-badge '+(service.active?'is-active':'')}>{service.active?'Active':'Inactive'}</span><h3 id={id+service.id}>{service.name}</h3></div>
          <dl><div><dt>Base price</dt><dd><Price service={service}/></dd></div><div><dt>Duration</dt><dd>{service.duration_minutes} <small>min</small></dd></div></dl>
          <button type="button" className="catalog-action" aria-describedby={id+service.id} disabled={locked} onClick={()=>onToggle(service)}>{service.active?'Deactivate':'Activate'}</button>
        </li>)}</ul>}
      </>}
    </section>
  </section>;
}
