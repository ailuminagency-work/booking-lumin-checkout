import {useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {formatMoney,hasDefinedMinorUnits} from '@lumin/contracts';
import {createRuntimeClient,PlatformAggregateAccessError,type RuntimeConfig} from '@lumin/runtime-client';
import {formatMoney,hasDefinedMinorUnits} from '@lumin/contracts';

type Tables=Awaited<ReturnType<ReturnType<typeof createRuntimeClient>['aggregates']>>;
type TableKey=keyof Tables;
type AggregateRow=Record<string,unknown>;

const requestDeadlineMs=15_000;
const aggregateRowLimit=1000;
const monthNames=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] as const;
const countFormat=new Intl.NumberFormat('en-US');

class CommandCenterDeadlineError extends Error {}

async function beforeDeadline<T>(controller:AbortController,request:(signal:AbortSignal)=>Promise<T>):Promise<T>{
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

/**
 * Aggregate explorer for platform staff.
 *
 * The connected surface is aggregate-only: four authorized views, each rendered
 * from the rows the runtime client already fetched. Filters narrow those loaded
 * rows in the browser and never invent a query, a sample row, an export or a
 * per-record drilldown the backend does not expose.
 */
<<<<<<< HEAD
interface ColumnSpec{readonly field:string;readonly label:string;readonly numeric?:boolean;readonly money?:boolean;readonly pill?:boolean}
=======
interface ColumnSpec{
 readonly field:string;
 readonly label:string;
 readonly numeric?:boolean;
 readonly pill?:boolean;
 /** Integer minor units in the currency named by the row's `currency` field. */
 readonly money?:boolean;
}
>>>>>>> origin/claude/base44-frontend-connect
interface FilterSpec{readonly field:string;readonly label:string;readonly kind:'select'|'search';readonly allLabel?:string;readonly placeholder?:string}
interface SortSpec{readonly field:string;readonly direction:'asc'|'desc'}
interface ViewSpec{
 readonly key:TableKey;
 readonly title:string;
 readonly purpose:string;
 /** A capability the view's columns stand in for but the backend does not provide yet. */
 readonly notConnected?:string;
 readonly columns:readonly ColumnSpec[];
 readonly filters:readonly FilterSpec[];
 readonly sort:readonly SortSpec[];
}

const BUSINESS_VIEW:ViewSpec={
 key:'platform_business_stats',
 title:'Business growth',
 purpose:'New businesses per month with the running total per status. This aggregate carries no business identity, so no business search or record drilldown is offered.',
 columns:[
  {field:'month',label:'Month'},
  {field:'status',label:'Status',pill:true},
  {field:'tenants_created',label:'Created',numeric:true},
  {field:'tenants_total_to_date',label:'Total to date',numeric:true}
 ],
 filters:[
  {field:'status',label:'Status',kind:'select',allLabel:'All statuses'},
  {field:'month',label:'Month',kind:'select',allLabel:'All months'}
 ],
 sort:[{field:'month',direction:'desc'},{field:'status',direction:'asc'}]
};

const BOOKING_VIEW:ViewSpec={
 key:'platform_booking_stats',
 title:'Requests by state',
 purpose:'Recorded requests per month by booking state. References, businesses and offerings are not exposed by this aggregate, so no register search or export is offered.',
 columns:[
  {field:'month',label:'Month'},
  {field:'state',label:'State',pill:true},
  {field:'booking_count',label:'Requests',numeric:true}
 ],
 filters:[
  {field:'state',label:'State',kind:'select',allLabel:'All states'},
  {field:'month',label:'Month',kind:'select',allLabel:'All months'}
 ],
 sort:[{field:'month',direction:'desc'},{field:'state',direction:'asc'}]
};

const ECONOMICS_VIEW:ViewSpec={
 key:'platform_economics',
 title:'Economics by currency',
<<<<<<< HEAD
 blueprint:'COMMAND 05 · Economics',
 purpose:'Recorded merchant volume and external refunds per month and currency. Platform subscription and transaction revenue are not connected. Currencies are never combined.',
=======
 purpose:'Merchant volume and external refunds per month and currency. Each amount is shown in its own row\'s currency and is never summed across currencies.',
 // The view's subscription_revenue and transaction_revenue columns are fixed at
 // 0 until billing exists (0008_command_center_views.sql). They are placeholders,
 // not amounts, so they are never rendered as figures.
 notConnected:'Platform revenue is not connected. Billing does not exist yet, so the subscription and transaction revenue in this view are fixed placeholders, not amounts, and are not shown.',
>>>>>>> origin/claude/base44-frontend-connect
 columns:[
  {field:'month',label:'Month'},
  {field:'currency',label:'Currency'},
  {field:'merchant_gmv',label:'Merchant volume',numeric:true,money:true},
  {field:'refunded_amount',label:'External refunds',numeric:true,money:true}
 ],
 filters:[
  {field:'currency',label:'Currency',kind:'select',allLabel:'All currencies'},
  {field:'month',label:'Month',kind:'select',allLabel:'All months'}
 ],
 sort:[{field:'month',direction:'desc'},{field:'currency',direction:'asc'}]
};

const INTEGRATION_VIEW:ViewSpec={
 key:'platform_integration_health',
 title:'Connection records',
 purpose:'Recorded connection counts by kind, provider and status. A recorded status does not confirm that a provider is currently available.',
 columns:[
  {field:'kind',label:'Kind'},
  {field:'provider',label:'Provider'},
  {field:'status',label:'Status',pill:true},
  {field:'connection_count',label:'Connections',numeric:true}
 ],
 filters:[
  {field:'kind',label:'Kind',kind:'select',allLabel:'All kinds'},
  {field:'status',label:'Status',kind:'select',allLabel:'All statuses'},
  {field:'provider',label:'Search provider',kind:'search',placeholder:'Provider name'}
 ],
 sort:[{field:'kind',direction:'asc'},{field:'provider',direction:'asc'},{field:'status',direction:'asc'}]
};

const VIEWS:readonly ViewSpec[]=[BUSINESS_VIEW,BOOKING_VIEW,ECONOMICS_VIEW,INTEGRATION_VIEW];

const healthyStates=new Set(['active','confirmed','completed','connected','enabled','succeeded']);
const pendingStates=new Set(['draft','pending','pending_payment','degraded','trialing']);
// 'error' and 'revoked' are the terminal failure states of every connection table.
const failingStates=new Set(['cancelled','failed','refunded','revoked','error','disabled','suspended','expired']);
const neutralStates=new Set(['inactive','not_connected']);

export function statusTone(value:string):'ok'|'degraded'|'down'|'muted'{
 const normalized=value.trim().toLowerCase();
 if(healthyStates.has(normalized))return 'ok';
 if(pendingStates.has(normalized))return 'degraded';
 if(failingStates.has(normalized))return 'down';
 if(neutralStates.has(normalized))return 'muted';
 return 'muted';
}

function formatMonth(value:string):string{
 const match=/^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(value);
 if(!match)return value;
 const index=Number(match[2])-1;
 const name=monthNames[index];
 return name===undefined?value:`${name} ${match[1]}`;
}

function optionLabel(field:string,value:string):string{
 return field==='month'?formatMonth(value):value;
}

/** A whole number of minor units, or null when the value cannot be read exactly. */
function minorUnits(value:unknown):number|null{
 if(typeof value==='number')return Number.isSafeInteger(value)?value:null;
 // PostgREST may hand back bigint sums as decimal strings.
 if(typeof value==='string'&&/^-?\d+$/.test(value)){
  const parsed=Number(value);
  return Number.isSafeInteger(parsed)?parsed:null;
 }
 return null;
}

/**
 * Money in its own row's currency, in major units. The currency's exponent
 * comes from the platform money contract (ISO 4217 minor units), the same scale
 * the amounts were stored in. A currency without a defined minor unit is shown
 * as raw minor units rather than guessed at.
 */
export function formatAggregateMoney(value:unknown,currency:unknown):string{
 const amount=minorUnits(value);
 if(amount===null)return typeof value==='string'&&value.trim()?`${value.trim()} minor units`:'—';
 if(typeof currency==='string'&&/^[A-Z]{3}$/.test(currency)&&hasDefinedMinorUnits(currency)){
  try{return formatMoney({amount,currency},'en-US','code')}catch{/* fall through to minor units */}
 }
 return `${countFormat.format(amount)} minor units`;
}

function displayValue(column:ColumnSpec,row:AggregateRow):string{
 const value=row[column.field];
<<<<<<< HEAD
 if(column.money){
  const currency=row.currency;
  if(typeof currency!=='string'||!hasDefinedMinorUnits(currency))return 'Unavailable — unknown currency';
  // PostgREST can return bigint as decimal text. Never round an unsafe number
  // into a purported exact currency value or default an unknown currency.
  const integer=typeof value==='string'&&/^-?\d+$/.test(value)?Number(value):value;
  if(typeof integer==='number'&&Number.isSafeInteger(integer))return formatMoney({amount:integer,currency},'en-US','code');
  if(typeof value==='string'&&/^-?\d+$/.test(value))return value+' minor units ('+currency+')';
  return 'Unavailable — invalid amount';
 }
 if(typeof value==='number')return column.numeric?numberFormat.format(value):String(value);
=======
 if(column.money)return formatAggregateMoney(value,row.currency);
 if(typeof value==='number')return column.numeric?countFormat.format(value):String(value);
>>>>>>> origin/claude/base44-frontend-connect
 if(typeof value==='string'){
  if(column.field==='month')return formatMonth(value);
  // PostgREST may hand back bigint counts as decimal strings; format only
  // values short enough to convert without losing precision.
  if(column.numeric&&value.length<=15&&/^-?\d+$/.test(value))return countFormat.format(Number(value));
  return value;
 }
 return '—';
}

function filterOptions(rows:readonly AggregateRow[],field:string):string[]{
 const seen=new Set<string>();
 for(const row of rows){
  const value=row[field];
  if(typeof value==='string'||typeof value==='number')seen.add(String(value));
 }
 return [...seen].sort((left,right)=>left.localeCompare(right));
}

function matchesFilters(view:ViewSpec,row:AggregateRow,filters:Record<string,string>):boolean{
 for(const spec of view.filters){
  const selected=(filters[`${view.key}:${spec.field}`]??'').trim();
  if(!selected)continue;
  const value=row[spec.field];
  const text=typeof value==='string'||typeof value==='number'?String(value):'';
  if(spec.kind==='search'){
   if(!text.toLowerCase().includes(selected.toLowerCase()))return false;
  }else if(text!==selected)return false;
 }
 return true;
}

function sortRows(rows:readonly AggregateRow[],sort:readonly SortSpec[]):AggregateRow[]{
 return [...rows].sort((left,right)=>{
  for(const {field,direction} of sort){
   const a=left[field];
   const b=right[field];
   const comparison=typeof a==='number'&&typeof b==='number'
    ?a-b
    :String(a??'').localeCompare(String(b??''));
   if(comparison!==0)return direction==='asc'?comparison:-comparison;
  }
  return 0;
 });
}

export function ConnectedCommandCenter({config}:{config:RuntimeConfig}){
 return <AggregateWorkspace key={JSON.stringify([config.url,config.tenantId,config.publishableKey])} config={config}/>;
}
function AggregateWorkspace({config}:{config:RuntimeConfig}){
 const client=useMemo(()=>{try{return createRuntimeClient(config)}catch{return null}},[config.url,config.publishableKey,config.tenantId]);
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[signedIn,setSignedIn]=useState(false),[tables,setTables]=useState<Tables|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [loadedAt,setLoadedAt]=useState<number|null>(null);
 const [viewKey,setViewKey]=useState<TableKey>(BUSINESS_VIEW.key);
 const [filters,setFilters]=useState<Record<string,string>>({});
 const generation=useRef(0);
 const activeRequest=useRef<AbortController|null>(null);
 useEffect(()=>()=>{generation.current++;activeRequest.current?.abort();},[]);
 // Keyboard focus after each transition. Disabling the pending form, or
 // replacing the explorer while it reloads, would otherwise leave focus on the
 // page body: rejected credentials return to the cleared password, sign-out and
 // lost access return to Email, a failed read stays on Refresh, and a
 // successful read lands on the active view's heading.
 const signInForm=useRef<HTMLFormElement>(null);
 const emailInput=useRef<HTMLInputElement>(null);
 const passwordInput=useRef<HTMLInputElement>(null);
 const refreshButton=useRef<HTMLButtonElement>(null);
 const viewHeading=useRef<HTMLHeadingElement>(null);
 const firstFilter=useRef<HTMLElement|null>(null);
 const rememberFirstFilter=(element:HTMLElement|null)=>{firstFilter.current=element};
 const nextFocus=useRef<'email'|'password'|'refresh'|'heading'|null>(null);
 useEffect(()=>{
  const target=nextFocus.current;
  if(!target||busy)return;
  const element=target==='email'?emailInput.current:target==='password'?passwordInput.current:target==='refresh'?refreshButton.current:viewHeading.current;
  if(!element)return;
  nextFocus.current=null;
  // Move only focus the transition dropped, or focus still on the control that
  // started it; never pull focus from somewhere the administrator moved it.
  const active=document.activeElement;
  const dropped=!active||active===document.body||active===refreshButton.current||(signInForm.current?.contains(active)??false);
  if(dropped)element.focus();
 });
 const accessLostFocus=(error:PlatformAggregateAccessError)=>error.code==='ADMIN_REQUIRED'?'email' as const:'password' as const;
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
<<<<<<< HEAD
=======
  // The read time describes the aggregates on screen; none are while reading.
>>>>>>> origin/claude/base44-frontend-connect
  setLoadedAt(null);
  try{
   const result=await beforeDeadline(beginRequest(),signal=>client.aggregates(signal));
   if(current===generation.current){
    setTables(result);
    setLoadedAt(Date.now());
    // Filters are scoped to the rows in hand; a re-read starts from the full
    // authorized set so a stale option can never hide fresh data.
    setFilters({});
    nextFocus.current='heading';
   }
  }catch(error){
   if(current!==generation.current)return;
   if(error instanceof PlatformAggregateAccessError){
    client.signOut();
    nextFocus.current=accessLostFocus(error);
    setSignedIn(false);
    setPassword('');
    setError(error.message);
   }else{
    nextFocus.current='refresh';
    setError(error instanceof CommandCenterDeadlineError?'Aggregates took too long to load. Refresh to try again.':'Unable to load aggregates. Refresh to try again.');
   }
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
   nextFocus.current=error instanceof PlatformAggregateAccessError?accessLostFocus(error):'password';
   setSignedIn(false);
   setError(error instanceof PlatformAggregateAccessError?error.message:error instanceof CommandCenterDeadlineError?'Sign-in took too long. Try again.':'Unable to sign in. Check your credentials and try again.');
  }finally{
   if(current===generation.current){
    setPassword('');
    setBusy(false);
   }
  }
 }
 function logout(){generation.current++;activeRequest.current?.abort();client?.signOut();nextFocus.current='email';setSignedIn(false);setTables(null);setEmail('');setPassword('');setBusy(false);setError('');setLoadedAt(null);setViewKey(BUSINESS_VIEW.key);setFilters({})}
 function setFilter(field:string,value:string){
  setFilters(current=>{
   const key=`${viewKey}:${field}`;
   const next={...current};
   if(value)next[key]=value;else delete next[key];
   return next;
  });
 }
 function clearViewFilters(){
  setFilters(current=>{
   const next:Record<string,string>={};
   for(const [key,value] of Object.entries(current))if(!key.startsWith(`${viewKey}:`))next[key]=value;
   return next;
  });
  // Clear filters disappears once nothing is filtered; hand focus to the first
  // filter so it never falls to the page body.
  firstFilter.current?.focus();
 }

 const activeView=VIEWS.find(view=>view.key===viewKey)??BUSINESS_VIEW;
 const activeRows=tables?tables[activeView.key]:[];
 const capped=activeRows.length>=aggregateRowLimit;
 const visibleRows=sortRows(activeRows.filter(row=>matchesFilters(activeView,row,filters)),activeView.sort);
 const filtersActive=activeView.filters.some(spec=>Boolean((filters[`${activeView.key}:${spec.field}`]??'').trim()));
 const filteredCount=(view:ViewSpec)=>tables?tables[view.key].filter(row=>matchesFilters(view,row,filters)).length:0;
 const emptySources=VIEWS.filter(view=>tables!==null&&tables[view.key].length===0);

 return <main className="content">
  <header className="page-header">
   <p className="page-eyebrow">Lumin Command Center · Connected</p>
   <h1>Platform overview</h1>
   <p className="page-subtitle">Business activity and connection summaries. Customer details stay private.</p>
   {signedIn&&<div className="page-actions">
    {/* Stays focusable while reading (aria-disabled), so keyboard focus is kept on it. */}
    <button type="button" ref={refreshButton} className="btn btn-primary" aria-disabled={busy||undefined} onClick={()=>{if(!busy)void load()}}>Refresh</button>
    <button type="button" className="btn btn-ghost" onClick={logout}>Sign out</button>
    {loadedAt!==null&&<span className="observed-at">Aggregates read {new Date(loadedAt).toLocaleTimeString()}</span>}
   </div>}
  </header>
  {!client?<p role="alert">Connected mode configuration is missing or invalid.</p>
  :<>
  {error&&<p role="alert">{error}</p>}
  {!signedIn?<section className="panel" style={{maxWidth:440}}>
   <h2 className="panel-title">Administrator sign-in</h2>
   <p className="panel-note">Use an existing platform administrator account. Sessions stay in memory.</p>
   <form ref={signInForm} onSubmit={login}>
    <fieldset disabled={busy} style={{display:'grid',gap:14,border:0,padding:0,margin:0}}>
     <label className="toolbar-field"><span>Email</span><input ref={emailInput} className="search-input" type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
     <label className="toolbar-field"><span>Password</span><input ref={passwordInput} className="search-input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
     <div><button type="submit" className="btn btn-primary">{busy?'Signing in…':'Sign in'}</button></div>
    </fieldset>
   </form>
  </section>
  :<>
   {busy&&<p role="status">Loading aggregates…</p>}
   {tables&&<>
    <nav className="toolbar" aria-label="Aggregate views">
     {VIEWS.map(view=><button key={view.key} type="button" aria-label={view.title} aria-pressed={view.key===activeView.key}
      className={`filter-btn ${view.key===activeView.key?'is-active':''}`} title={`${filteredCount(view)} of ${tables[view.key].length} rows`}
      onClick={()=>setViewKey(view.key)}>
      {view.title}<span aria-hidden="true"> {filteredCount(view)}</span>
     </button>)}
    </nav>
    <p className="data-view-note"><span className="note-tag">Read-only</span>Filters narrow the authorized aggregate rows loaded in this session. Exports, per-record drilldown and write actions are not offered here.</p>
    {emptySources.length>0&&<p className="data-view-note">
     <span className="note-tag">{emptySources.length===VIEWS.length?'No data':'Partial source'}</span>
     {emptySources.length===VIEWS.length
      ?'No recorded platform aggregates were returned. Nothing is substituted for missing data.'
      :`${emptySources.map(view=>view.title).join(', ')} returned no recorded rows. Other views show authorized rows only.`}
    </p>}
    <section className="panel" aria-labelledby={`${activeView.key}-heading`}>
     <h2 className="panel-title" id={`${activeView.key}-heading`} ref={viewHeading} tabIndex={-1}>{activeView.title}</h2>
     <p className="panel-note">{activeView.purpose}</p>
<<<<<<< HEAD
     {capped&&<p className="data-view-note" role="status"><span className="note-tag">Source limit</span>The 1,000-row source limit was reached. More records may exist; filters and counts apply only to loaded rows.</p>}
=======
     {activeView.notConnected&&<p className="data-view-note"><span className="note-tag">Not connected</span>{activeView.notConnected}</p>}
>>>>>>> origin/claude/base44-frontend-connect
     {activeRows.length===0?<p className="empty-state">No recorded data.</p>:<>
      <div className="toolbar" role="group" aria-label={`Filter ${activeView.title}`}>
       {activeView.filters.map((spec,index)=>{
        const key=`${activeView.key}:${spec.field}`;
        const value=filters[key]??'';
        const ref=index===0?rememberFirstFilter:undefined;
        if(spec.kind==='search')return <label className="toolbar-field" key={key}>
         <span>{spec.label}</span>
         <input ref={ref} type="search" className="search-input" value={value} placeholder={spec.placeholder} onChange={e=>setFilter(spec.field,e.target.value)}/>
        </label>;
        return <label className="toolbar-field" key={key}>
         <span>{spec.label}</span>
<<<<<<< HEAD
         <select aria-label={spec.label} className="select-input" value={value} onChange={e=>setFilter(spec.field,e.target.value)}>
=======
         <select ref={ref} className="select-input" value={value} onChange={e=>setFilter(spec.field,e.target.value)}>
>>>>>>> origin/claude/base44-frontend-connect
          <option value="">{spec.allLabel??`All ${spec.label.toLowerCase()}s`}</option>
          {filterOptions(activeRows,spec.field).map(option=><option key={option} value={option}>{optionLabel(spec.field,option)}</option>)}
         </select>
        </label>;
       })}
       {filtersActive&&<button type="button" className="btn btn-ghost" onClick={clearViewFilters}>Clear filters</button>}
       <span className="toolbar-note" aria-live="polite">Showing {visibleRows.length} of {activeRows.length} rows</span>
      </div>
      {visibleRows.length===0?<p className="empty-state">{capped?'No loaded rows match the current filters. Additional records may exist.':'No rows match the current filters.'}</p>:<div className="table-wrap" role="region" aria-label={`${activeView.title} rows`} tabIndex={0}>
       <table className="data-table" aria-label={`${activeView.title} aggregate rows`}>
        <thead><tr>{activeView.columns.map(column=><th key={column.field} scope="col" className={column.numeric?'num':undefined}>{column.label}</th>)}</tr></thead>
        <tbody>{visibleRows.map((row,index)=>{
         const rowKey=activeView.columns.map(column=>String(row[column.field]??'')).join('|')||String(index);
         return <tr key={rowKey}>{activeView.columns.map(column=>{
          const text=displayValue(column,row);
          return <td key={column.field} className={column.numeric?'num':undefined}>
           {column.pill?<span className={`pill pill-${statusTone(text)}`}><span className="pill-dot" aria-hidden="true"/>{text}</span>:text}
          </td>;
         })}</tr>;
        })}</tbody>
       </table>
      </div>}
     </>}
    </section>
<<<<<<< HEAD
    <p className="panel-note">Recorded amounts are grouped by currency. Platform billing is not connected. Recorded connection statuses do not confirm provider availability. Each view is limited to 1,000 rows.</p>
=======
    <p className="panel-note">Each amount is shown in its own currency and is never summed across currencies. Platform revenue is not connected. Recorded connection statuses do not confirm provider availability. Each view is limited to 1,000 rows.</p>
>>>>>>> origin/claude/base44-frontend-connect
   </>}
  </>}
  </>}
 </main>;
}
