import {useRef,useState,type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import type {OperationLead,OwnerOperations} from '@lumin/contracts';
import {WebsiteOrigin} from '@lumin/workflow';
import {BookingRows,type HistoryItem} from './OperationBookings';
import type {Workspace} from './OwnerOperationsPage';
import {instantLabel,dateLabel} from './calendar-time';

function LeadRow({data,lead}:{data:OwnerOperations;lead:OperationLead}){
  const service=data.services.find(s=>s.id===lead.serviceId);
  return <li className="inventory-row">
    <div><span className="catalog-badge">{lead.state}</span>
      <h3><Link to={'/leads/'+lead.id}>{lead.name}</Link></h3>
      <p>{lead.email}{lead.phone&&' · '+lead.phone}</p>
    </div>
    <div><strong>{service?.name??'Offering unavailable'}</strong>
      <p>{lead.requestedDate?dateLabel(lead.requestedDate):'No requested date'}</p>
    </div>
  </li>;
}

export function Customers({data,id}:{data:OwnerOperations;id?:string}){
  const [query,setQuery]=useState('');
  const customer=data.customers.find(c=>c.id===id);
  if(!id){
    const rows=data.customers.filter(c=>[c.name,c.email,c.phone].some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())));
    return <div data-testid="operations-list">
      <div className="catalog-tools"><label className="catalog-search">Search customers
        <input type="search" value={query} placeholder="Name, email or phone" onChange={e=>setQuery(e.target.value)}/>
      </label></div>
      <p className="catalog-result" role="status">{rows.length?(data.customers.length===1?'1 customer':rows.length+' of '+data.customers.length+' customers'):
        data.customers.length?'No matching customers.':'No customers yet.'}</p>
      <ul className="catalog-rows">{rows.map(c=><li key={c.id} className="inventory-row">
        <div><h3><Link to={'/customers/'+c.id}>{c.name}</Link></h3><p>{c.email}{c.phone&&' · '+c.phone}</p></div>
      </li>)}</ul>
    </div>;
  }
  if(!customer)return <p role="alert" className="catalog-message">Customer unavailable. <Link to="/customers">View customers</Link></p>;
  const knownIds=new Set(data.bookings.map(b=>b.id));
  const history:HistoryItem[]=[
    ...data.bookings.filter(b=>b.customerId===id),
    ...(customer.earlier??[]).filter(b=>!knownIds.has(b.id)),
  ].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  // The scheduled end is not proof of a return, check-out or finished job.
  const current:typeof history=[],previous:typeof history=[];
  const now=Date.parse(data.now);
  for(const b of history){
    const underway='phase' in b&&['IN_USE','IN_SERVICE','ARRIVED','DISPATCHED','CHECKED_IN'].includes(b.phase);
    if(b.state==='confirmed'&&(underway||Date.parse(b.end)>now))current.push(b);
    else previous.push(b);
  }
  previous.reverse();
  const leads=data.leads.filter(l=>l.customerId===id);
  return <div data-testid="operations-detail">
    <div className="catalog-heading"><h2>Contact</h2><div>{customer.email}{customer.phone&&' · '+customer.phone}</div></div>
    <p className="catalog-message">Open a booking for its details. Times shown in {data.timezone}.</p>
    <h2 className="catalog-heading">Current and upcoming</h2>
    {current.length?<BookingRows data={data} rows={current}/>:<p className="catalog-message">No current or upcoming bookings.</p>}
    <h2 className="catalog-heading">Past and cancelled</h2>
    {previous.length?<BookingRows data={data} rows={previous}/>:<p className="catalog-message">No past or cancelled bookings.</p>}
    <h2 className="catalog-heading">Linked leads</h2>
    {leads.length?<ul className="catalog-rows">{leads.map(l=><LeadRow key={l.id} lead={l} data={data}/>)}</ul>:
      <p className="catalog-message">No linked leads.</p>}
  </div>;
}

function NewLead({save,saving,data,cancel}:Workspace&{cancel:()=>void}){
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fields=Object.fromEntries(new FormData(e.currentTarget).entries());
    save({action:'createLead',name:fields.name,email:fields.email,phone:fields.phone||undefined,serviceId:fields.serviceId,
      requestedDate:fields.requestedDate||undefined,notes:fields.notes||undefined});
  }
  return <form className="inventory-editor" data-testid="operations-action" onSubmit={submit}
    onKeyDown={e=>{if(e.key==='Escape'&&!saving)cancel();}}>
    <fieldset disabled={saving}>
      <legend>New lead</legend>
      <div className="inventory-fields">
        <label>Name<input required name="name" autoFocus maxLength={200} pattern=".*\S.*"/></label>
        <label>Email<input name="email" type="email" required maxLength={254}/></label>
        <label>Phone<input name="phone" type="tel" maxLength={32} placeholder="+ country code and number"
          pattern="[+](?=(?:[^0-9]*[0-9]){7,15}[^0-9]*$)[1-9][0-9 \(\)\-]{6,30}"
          title="Include + and country code with 7 to 15 digits. Spaces, parentheses and hyphens are allowed."/></label>
        <label>Offering<select required name="serviceId" defaultValue="">
          <option value="" disabled>Choose an offering</option>
          {data.services.filter(s=>s.active).map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
        </select></label>
        <label>Requested date<input type="date" name="requestedDate"/></label>
        <label>Notes<input name="notes" maxLength={1000}/></label>
      </div>
      <div className="inventory-actions">
        <button type="submit" className="inventory-primary">Save lead</button>
        <button type="button" onClick={cancel}>Discard</button>
      </div>
    </fieldset>
  </form>;
}

function LeadRecord({data,lead,saving,save}:Workspace&{lead:OperationLead}){
  const service=data.services.find(s=>s.id===lead.serviceId);
  const website=service?.active&&WebsiteOrigin.safeParse(service.website).data;
  const linked=data.bookings.find(b=>b.id===lead.bookingId);
  const eligible=data.bookings.filter(b=>b.serviceId===lead.serviceId&&(b.state==='confirmed'||b.state==='completed')
    &&b.customer.email.toLowerCase()===lead.email.toLowerCase()&&!data.leads.some(l=>l.bookingId===b.id));
  const active=lead.state==='NEW'||lead.state==='CONTACTED';
  const request={leadId:lead.id,revision:lead.revision};
  return <div data-testid="operations-detail">
    <div className="catalog-heading"><h2>{service?.name??'Offering unavailable'}</h2><span className="catalog-badge">{lead.state}</span></div>
    <div className="operations-grid">
      <section><h2>Contact</h2><p>{lead.email}</p>{lead.phone&&<p>{lead.phone}</p>}
        <p>Created {instantLabel(lead.createdAt,data.timezone)}</p>
        <p>{lead.requestedDate?'Requested '+dateLabel(lead.requestedDate):'No requested date'}</p>
        {lead.notes&&<><h3>Notes</h3><p>{lead.notes}</p></>}
        {lead.customerId&&<Link to={'/customers/'+lead.customerId}>View customer</Link>}
        {linked&&<p><Link to={'/bookings/'+linked.id}>{linked.reference}</Link></p>}
      </section>
      {active&&<section>
        <div className="inventory-actions">
          {lead.state==='NEW'&&<button disabled={saving} onClick={()=>save({...request,action:'contactLead'})}>Mark contacted</button>}
          <button disabled={saving} onClick={()=>save({...request,action:'closeLead'})}>Close lead</button>
        </div>
        <h3>Link a confirmed booking</h3>
        <p>Link a confirmed or completed booking with the same email and offering. Refresh to check for new bookings.</p>
        {website?<a target="_blank" rel="noopener noreferrer" href={website}>Open website in a new tab</a>:
          <p>No verified website link for this offering.</p>}
        {!eligible.length&&<p>No matching confirmed booking yet.</p>}
      </section>}
    </div>
    {active&&eligible.length>0&&<form data-testid="operations-action" className="inventory-editor" onSubmit={e=>{
      e.preventDefault();
      save({...request,action:'convertLead',bookingId:new FormData(e.currentTarget).get('bookingId')});
    }}>
      <fieldset disabled={saving}>
        <label>Confirmed booking<select required name="bookingId" defaultValue="">
          <option value="" disabled>Select a booking</option>
          {eligible.map(b=><option key={b.id} value={b.id}>{b.reference} · {b.customer.name} · {instantLabel(b.start,data.timezone)}</option>)}
        </select></label>
        <button type="submit" className="inventory-primary">Link booking</button>
      </fieldset>
    </form>}
  </div>;
}

export function Leads(props:Workspace&{id?:string}){
  const {data,id}=props;
  const [creating,setCreating]=useState(false);
  const [query,setQuery]=useState('');
  const add=useRef<HTMLButtonElement>(null);
  if(id){
    const lead=data.leads.find(l=>l.id===id);
    return lead?<LeadRecord {...props} lead={lead}/>:<p role="alert" className="catalog-message">Lead unavailable. <Link to="/leads">View leads</Link></p>;
  }
  const rows=data.leads.filter(l=>[l.name,l.email,l.phone,l.state].some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())));
  return <div data-testid="operations-list">
    {creating?<NewLead {...props} cancel={()=>{setCreating(false);props.clear();requestAnimationFrame(()=>add.current?.focus());}}/>:
      <div className="catalog-tools">
        <label className="catalog-search">Search leads<input type="search" value={query} onChange={e=>setQuery(e.target.value)}
          placeholder="Name, email, phone or status"/></label>
        {data.services.some(s=>s.active)?<button type="button" className="inventory-primary" ref={add} onClick={()=>{props.clear();setCreating(true);}}>Add lead</button>:
          <Link to="/services">Enable an offering to add leads</Link>}
      </div>}
    <p role="status" className="catalog-result">{rows.length?(data.leads.length===1?'1 lead':rows.length+' of '+data.leads.length+' leads'):
      data.leads.length?'No matching leads.':'No leads yet.'}</p>
    <ul className="catalog-rows">{rows.map(l=><LeadRow lead={l} data={data} key={l.id}/>)}</ul>
  </div>;
}
