import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { usePortal } from "../../components/PortalProvider";
import { listServices } from "../../data/api";
import { LxHeader } from "./shared";
import { useDemoRecord } from "./useDemoRecord";
import "./platform.css";
import "./demo-actions.css";

// The connected Leads screen uses OperationContacts. These test enquiries are
// local to the chosen demo workspace and cannot produce customers or bookings.
const stages = ["New", "Contacted", "Closed"] as const;
type Lead = { id:string; name:string; email:string; service:string; stage:typeof stages[number] };
const valid = (value:unknown): value is Lead[] => Array.isArray(value) && value.every(row =>
  row && typeof row.id === "string" && /^[a-z0-9-]+$/i.test(row.id) && typeof row.name === "string" &&
  typeof row.email === "string" && typeof row.service === "string" && stages.includes(row.stage));

export function LeadsPage(){
  const {ctx,store}=usePortal();
  const {leadId}=useParams();
  const navigate=useNavigate();
  const services=listServices(ctx,store);
  const records=useDemoRecord<Lead[]>("leads",[],valid);
  const [creating,setCreating]=useState(false);
  const [search,setSearch]=useState("");
  const [validation,setValidation]=useState("");
  const selected=records.value.find(row=>row.id===leadId);
  const matches=records.value.filter(row=>[row.name,row.email,row.stage].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const service=services.find(item=>item.id===selected?.service);
  return <div className="demo-actions">
    <LxHeader title="Leads" subtitle="Follow up on enquiries before a booking is made."/>
    <section className="lx-panel" aria-label="Lead pipeline">
      <p role="note">Local demo · Use synthetic details only. Enquiries stay in this browser.</p>
      {records.error&&<p role="alert">{records.error} <button onClick={records.refresh}>Reload leads</button></p>}
      {leadId?<><Link to="/leads">All leads</Link>
        {!selected?<p role="status">Lead unavailable in this workspace.</p>:<>
          <h2>{selected.name}</h2>
          <p>{selected.email} · {selected.stage}</p>
          <p>{service?.name??"Service unavailable"}</p>
          <div className="owner-shortcuts">
            {selected.stage==="New"&&<button onClick={()=>change("Contacted")}>Mark contacted</button>}
            {selected.stage==="Closed"?<button onClick={()=>change("New")}>Reopen lead</button>:<button onClick={()=>change("Closed")}>Close lead</button>}
            {service?.active&&selected.stage!=="Closed"&&<Link to={"/book/"+encodeURIComponent(service.id)}>Open booking form</Link>}
          </div>
          <p>Opening a form leaves the enquiry unchanged. A booking requires a separate checkout.</p>
        </>}</>:<>
        <div className="lx-panel-head"><h2>Lead pipeline</h2>
          {!creating&&<button onClick={()=>{setValidation("");setCreating(true);}}>Add lead</button>}
        </div>
        {creating&&<form onSubmit={event=>{
          event.preventDefault();
          const fields=new FormData(event.currentTarget);
          const name=String(fields.get("name")??"").trim(),email=String(fields.get("email")??"").trim(),service=String(fields.get("service")??"");
          if(!name||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||!services.some(s=>s.active&&s.id===service)){
            setValidation("Enter a name, valid email and active service.");return;
          }
          if(records.value.some(r=>r.email.toLowerCase()===email.toLowerCase()&&r.service===service&&r.stage!=="Closed")){
            setValidation("An open enquiry already exists for this email and service.");return;
          }
          const id=crypto.randomUUID();
          if(records.save([{id,name,email,service,stage:"New"},...records.value])){
            setCreating(false); setSearch(""); navigate("/leads/"+id);
          }
        }}>
          <label>Contact name<input required maxLength={100} name="name"/></label>
          <label>Contact email<input type="email" required maxLength={254} name="email"/></label>
          <label>Requested service<select name="service" required><option value="">Select service</option>
            {services.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>
          {!services.some(s=>s.active)&&<Link to="/services">Set up an active service</Link>}
          {validation&&<p role="alert">{validation}</p>}
          <button>Save lead</button> <button type="button" onClick={()=>setCreating(false)}>Cancel</button>
        </form>}
        {records.value.length>0&&<label>Search leads<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
        {matches.length?<ul className="lx-list">{matches.map(row=><li key={row.id} className="lx-row">
          <Link to={"/leads/"+row.id}>{row.name}</Link><span>{row.email}</span><span>{row.stage}</span></li>)}</ul>:
          !records.error&&<p role="status">{records.value.length?"No matching leads":"No leads yet"}</p>}
      </>}
    </section>
  </div>;
  function change(stage:Lead["stage"]){
    records.save(records.value.map(row=>row.id===leadId?{...row,stage}:row));
  }
}
