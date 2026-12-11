import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {createRuntimeClient,PlatformAggregateAccessError,type RuntimeConfig} from '@lumin/runtime-client';
import { CommandBar } from "../components/CommandBar";
type Tables=Awaited<ReturnType<ReturnType<typeof createRuntimeClient>['aggregates']>>;
const columns={platform_business_stats:['month','status','tenants_created','tenants_total_to_date'],platform_booking_stats:['month','state','booking_count'],platform_economics:['month','currency','merchant_gmv','refunded_amount','subscription_revenue','transaction_revenue'],platform_integration_health:['kind','provider','status','connection_count']} as const;
const titles={platform_business_stats:'Business growth',platform_booking_stats:'Requests by state',platform_economics:'Economics by currency',platform_integration_health:'Connection records'};
const requestDeadlineMs = 15_000;
const reports = Object.keys(columns) as (keyof Tables)[];
const descriptions = {
  platform_business_stats: "Business counts by month and status",
  platform_booking_stats: "Booking counts by month and state",
  platform_economics: "Amounts in minor units by month and currency",
  platform_integration_health: "Recorded connections by provider and status",
};

function AggregateReports({ tables, selected, setSelected }: {
  tables: Tables;
  selected: keyof Tables;
  setSelected: (key: keyof Tables) => void;
}) {
  const rows = tables[selected];
  return (
    <div className="report-workspace">
      <div className="report-directory">
        <h2 className="panel-title">Reports</h2>
        <div className="report-choices" role="group" aria-label="Select report">
          {reports.map(key => (
            <button key={key} type="button" className="report-choice" aria-pressed={selected === key}
              aria-controls="aggregate-report" onClick={() => setSelected(key)}>
              <span>{titles[key]}</span>
              <span className="row-count" aria-label={tables[key].length + " rows"}>{tables[key].length}</span>
            </button>
          ))}
        </div>
      </div>
      <section id="aggregate-report" className="report-detail" aria-labelledby="report-title">
        <header><h2 id="report-title">{titles[selected]}</h2>
          <p>{descriptions[selected]}</p></header>
        {rows.length === 0 ? <p className="empty-report">No recorded data.</p> :
          <div className="table-wrap" role="region" aria-label={titles[selected] + " records"} tabIndex={0}>
            <table className="data-table"><thead><tr>
              {columns[selected].map(column => <th scope="col" key={column}>{column.replaceAll("_", " ")}</th>)}
            </tr></thead><tbody>{rows.map((row, index) => (
              <tr key={index}>{columns[selected].map(column => <td key={column} data-label={column.replaceAll("_", " ")}>
                {typeof row[column] === "string" || typeof row[column] === "number" ? String(row[column]) : "—"}
              </td>)}</tr>
            ))}</tbody></table>
          </div>}
        <p className="report-footnote">Each view is limited to 1,000 rows.
          {selected === "platform_economics" && " Platform billing is not connected."}
          {selected === "platform_integration_health" && " Recorded connection statuses do not confirm provider availability."}
        </p>
      </section>
    </div>
  );
}
class CommandCenterDeadlineError extends Error {}

async function beforeDeadline<T>(controller:AbortController, request:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 const {signal}=controller;
 let cancel!:()=>void;
 let timer!:ReturnType<typeof setTimeout>;
 const interruption=new Promise<never>((_resolve,reject)=>{
  cancel=()=>reject(new Error('Request cancelled.'));
  signal.addEventListener('abort',cancel,{once:true});
  timer=setTimeout(()=>{
   reject(new CommandCenterDeadlineError());
   controller.abort();
  },requestDeadlineMs);
 });
 try{return await Promise.race([request(signal),interruption]);}
 finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);}
}
export function ConnectedCommandCenter({config}:{config:RuntimeConfig}){
 const client=useMemo(()=>{try{return createRuntimeClient(config)}catch{return null}},[config.url,config.publishableKey,config.tenantId]);
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[signedIn,setSignedIn]=useState(false),[tables,setTables]=useState<Tables|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');const generation=useRef(0);
 const activeRequest=useRef<AbortController|null>(null);
 const [selectedReport, setSelectedReport] = useState<keyof Tables>("platform_business_stats");
 useEffect(()=>()=>{generation.current++;activeRequest.current?.abort();},[]);
 function beginRequest(){
  activeRequest.current?.abort();
  const controller=new AbortController();
  activeRequest.current=controller;
  return controller;
 }
 async function load(current=++generation.current){
  if(!client)return;
  setBusy(true);
  setError('');
  setTables(null);
  try{
   const result=await beforeDeadline(beginRequest(),signal=>client.aggregates(signal));
   if(current===generation.current)setTables(result);
  }catch(error){
   if(current!==generation.current)return;
   if(error instanceof PlatformAggregateAccessError){
    client.signOut();
    setSignedIn(false);
    setPassword('');
    setError(error.message);
   }else setError(error instanceof CommandCenterDeadlineError?'Aggregates took too long to load. Refresh to try again.':'Unable to load aggregates. Refresh to try again.');
  }finally{
   if(current===generation.current)setBusy(false);
  }
 }
 async function login(event:FormEvent){
  event.preventDefault();
  if(!client||busy)return;
  setSelectedReport("platform_business_stats");
  const current=++generation.current;
  setBusy(true);
  setError('');
  try{
   await beforeDeadline(beginRequest(),async signal=>{
    await client.signIn(email,password,signal);
    if(!await client.isPlatformAdmin(signal))throw new PlatformAggregateAccessError('ADMIN_REQUIRED');
   });
   if(current!==generation.current)return;
   setSignedIn(true);
   await load(current);
  }catch(error){
   if(current!==generation.current)return;
   client.signOut();
   setSignedIn(false);
   setError(error instanceof PlatformAggregateAccessError?error.message:error instanceof CommandCenterDeadlineError?'Sign-in took too long. Try again.':'Unable to sign in. Check your credentials and try again.');
  }finally{
   if(current===generation.current){
    setPassword('');
    setBusy(false);
   }
  }
 }
 function logout(){generation.current++;activeRequest.current?.abort();client?.signOut();setSignedIn(false);setTables(null);setEmail('');setPassword('');setBusy(false);setError('')}
 return (
  <div className="shell">
    <CommandBar status={<span className="environment">Connected preview</span>}
      actions={signedIn && <button type="button" className="secondary-action" onClick={logout}>Sign out</button>} />
    <main className={signedIn ? "content" : "gate-layout"}>
      <header className="page-header">
        <div><h1>Platform overview</h1>
          <p className="page-subtitle">Business activity and connection summaries. Customer details stay private.</p></div>
        {signedIn && <button className="primary-action" disabled={busy} onClick={() => void load()}>Refresh</button>}
      </header>
      {!client ? <p className="notice" role="alert">Connected mode configuration is missing or invalid.</p> :
        !signedIn ? <form className="gate-panel" onSubmit={login}>
          <h2>Administrator sign-in</h2>
          <p>Use an existing platform administrator account. Sessions stay in memory.</p>
          <fieldset disabled={busy}>
            <label>Email<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required /></label>
            <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required /></label>
            <button className="primary-action">{busy ? "Signing in…" : "Sign in"}</button>
          </fieldset>
          {error && <p className="notice" role="alert">{error}</p>}
        </form> :
        <>
          {busy && <p className="loading-state" role="status">Loading aggregates…</p>}
          {tables && <AggregateReports tables={tables} selected={selectedReport} setSelected={setSelectedReport} />}
          {error && <p className="notice" role="alert">{error}</p>}
        </>}
    </main>
  </div>
 );
}

