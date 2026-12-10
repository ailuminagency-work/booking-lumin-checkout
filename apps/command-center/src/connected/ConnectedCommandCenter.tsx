import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {createRuntimeClient,PlatformAggregateAccessError,type RuntimeConfig} from '@lumin/runtime-client';
type Tables=Awaited<ReturnType<ReturnType<typeof createRuntimeClient>['aggregates']>>;
const columns={platform_business_stats:['month','status','tenants_created','tenants_total_to_date'],platform_booking_stats:['month','state','booking_count'],platform_economics:['month','currency','merchant_gmv','refunded_amount'],platform_integration_health:['kind','provider','status','connection_count']} as const;
const titles={platform_business_stats:'Business growth',platform_booking_stats:'Requests by state',platform_economics:'Economics by currency',platform_integration_health:'Connection records'};
const columnLabels:Partial<Record<(typeof columns)[keyof Tables][number],string>>={merchant_gmv:'Booked value',refunded_amount:'Refunds',connection_count:'Count'};
const requestDeadlineMs = 15_000;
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
 return <main style={{maxWidth:1100,margin:'40px auto',padding:24}}>
  <p>Lumin Command Center · Connected preview</p><h1>Platform overview</h1><p>Business activity and connection summaries. Customer details stay private.</p>
  {!client?<p role="alert">Connected mode configuration is missing or invalid.</p>:!signedIn?<form onSubmit={login}>
   <fieldset disabled={busy} style={{display:'grid',gap:16,border:0}}>
    <label>Email<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
    <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
    <button>{busy?'Signing in…':'Sign in'}</button>
   </fieldset><p>Use an existing platform administrator account. Sessions stay in memory.</p>
  </form>:<>
   <button onClick={logout}>Sign out</button><button disabled={busy} onClick={()=>void load()}>Refresh</button>
   {busy&&<p role="status">Loading aggregates…</p>}
   {tables&&(Object.keys(columns) as (keyof Tables)[]).map(key=>{
    const economics=key==='platform_economics';
    const connections=key==='platform_integration_health';
    const titleId=connections?'connected-connections-title':undefined;
    const tableClass=economics?'connected-economics-table':connections?'connected-connections-table':undefined;
    const table=<table className={tableClass}
      aria-describedby={economics?'connected-economics-scope':undefined}>
      <thead><tr>{columns[key].map(column=><th key={column} scope="col">{columnLabels[column]??column.replaceAll('_',' ')}</th>)}</tr></thead>
      <tbody>{tables[key].map((row,index)=><tr key={index}>{columns[key].map(column=><td key={column}>
       {typeof row[column]==='string'||typeof row[column]==='number'?String(row[column]):'—'}
      </td>)}</tr>)}</tbody>
     </table>;
    return <section key={key} style={connections?undefined:{overflowX:'auto'}}>
     <h2 id={titleId}>{titles[key]}</h2>
     {economics&&<p id="connected-economics-scope">Booked value covers confirmed and completed bookings. Refunds reflect recorded amounts. Amounts use each currency’s minor units. Platform revenue is unavailable in this view.</p>}
     {tables[key].length===0?<p>No recorded data.</p>:connections?
      <div className="connected-connections-scroll" role="region" aria-labelledby={titleId} tabIndex={0}>{table}</div>:table}
    </section>;
   })}
   <p>Recorded connection statuses do not confirm provider availability. Each view is limited to 1,000 rows.</p>
  </>}{error&&<p role="alert">{error}</p>}
 </main>
}

