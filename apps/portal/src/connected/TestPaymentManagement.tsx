import { useEffect, useRef, useState } from "react";
import type { ManagementAction, ManagementProps, ManagementSection, ManagementState } from "./managementContract";
import { Methods, WalletDomains } from "./ManagementMethods";
import "./test-payment-management.css";

const labels:Record<ManagementSection,string>={
  account:"Account information", methods:"Payment methods", domains:"Wallet domains", payouts:"Payout history",
  routing:"Payment routing", environment:"Environment", disconnect:"Disconnect",
};
const sections=Object.keys(labels) as ManagementSection[];
const endpoint="/preview-api/payments";
type Snapshot={nonce:string;state:ManagementState};

async function request(signal:AbortSignal,write?:{nonce:string;action:ManagementAction;revision:number}){
  const response=await fetch(endpoint,{
    method:write?"POST":"GET",cache:"no-store",redirect:"error",credentials:"same-origin",signal,
    headers:{"X-Lumin-Payments":"demo-only",...(write?{"Content-Type":"application/json","X-Preview-Nonce":write.nonce}:{})},
    body:write?JSON.stringify({action:write.action,revision:write.revision,requestId:crypto.randomUUID()}):undefined,
  });
  if(response.status===409)throw Error("stale");
  if(!response.ok)throw Error("unavailable");
  return response.json();
}
async function read(signal:AbortSignal):Promise<Snapshot>{
  const data=await request(signal);
  if(!data?.nonce||data.state?.environment!=="test"||!Number.isSafeInteger(data.state.revision)
    ||!Array.isArray(data.state.routes)||!Array.isArray(data.state.payouts)||!Array.isArray(data.state.domains))throw Error("unavailable");
  return data;
}

export default function TestPaymentManagement(){
  const root=useRef<HTMLDivElement>(null);
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [section,setSection]=useState<ManagementSection>("account");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const running=useRef<AbortController>();
  const heading=useRef<HTMLHeadingElement>(null);
  async function load(action?:ManagementAction){
    if(running.current)return false;
    const controller=new AbortController();
    running.current=controller;
    const timeout=window.setTimeout(()=>controller.abort("timeout"),12000);
    setBusy(true);setError("");setNotice("");
    try{
      const review=action?.type==="readiness"||action?.type==="dashboard";
      if(action){
        if(!snapshot)throw Error("unavailable");
        const value=await request(controller.signal,{nonce:snapshot.nonce,revision:snapshot.state.revision,action});
        if(value.revision!==snapshot.state.revision+(review?0:1))throw Error("stale");
      }
      const fresh=await read(controller.signal);
      if(controller.signal.aborted)throw Error("aborted");
      if(action&&snapshot&&(fresh.nonce!==snapshot.nonce||fresh.state.revision!==snapshot.state.revision+(review?0:1)))throw Error("stale");
      setSnapshot(fresh);
      if(action&&!review)setNotice("Test account updated.");
      return true;
    }catch(e){
      if(running.current!==controller)return false;
      setSnapshot(undefined);
      setError(e instanceof Error&&e.message==="stale"?"Settings changed in another session. Reload before making another change.":
        "Test status unavailable. Reload the account to check the last saved state.");
      return false;
    }finally{
      window.clearTimeout(timeout);
      if(running.current===controller){running.current=undefined;setBusy(false);}
    }
  }
  useEffect(()=>{
    void load();
    return ()=>{running.current?.abort();running.current=undefined;};
  },[]);
  useEffect(()=>{heading.current?.focus();},[section]);
  useEffect(()=>{
    // Local review steps replace their own buttons without re-rendering the parent sheet.
    const body=root.current!;
    const dialog=body.closest("dialog");
    if(!dialog)return;
    const observer=new MutationObserver(()=>{
      if(!dialog.open||dialog.contains(document.activeElement)&&!document.activeElement?.matches(":disabled"))return;
      const target=body.querySelector<HTMLElement>('[role="alert"] button:enabled')??heading.current??dialog.querySelector("h2");
      target?.focus({preventScroll:true});
    });
    observer.observe(body,{childList:true,subtree:true,attributeFilter:["disabled"]});
    return ()=>observer.disconnect();
  },[]);
  function onSection(next:ManagementSection){setSection(next);setNotice("");}
  const state=snapshot?.state;
  return <div className="pw-list pm" ref={root}>
    <div className="pw-note"><strong>Development · Test only</strong>
      <p>Sample account data stays in this preview session for up to two hours. No funds move.</p></div>
    {error&&<div role="alert" className="pw-note pw-warning">{error}
      <button className="btn btn-secondary" disabled={busy} onClick={()=>void load()}>Reload account</button></div>}
    <div role="status">{busy?"Checking test account…":notice}</div>
    {state&&<>
      <div className="pw-row"><strong>{state.business}</strong>
        <span className="pw-pill" data-tone={state.connected?"ok":"warn"}>{state.connected?"Test connected":"Disconnected"}</span></div>
      <div className="pm-menu" role="group" aria-label="Test account sections">
        {sections.map(k=><button className="btn btn-secondary" key={k} disabled={busy} aria-pressed={section===k}
          onClick={()=>onSection(k)}>{k==="disconnect"&&!state.connected?"Restore connection":labels[k]}</button>)}
      </div>
      <h3 ref={heading} tabIndex={-1}>{!state.connected&&section==="disconnect"?"Restore connection":labels[section]}</h3>
      <Section key={section} section={section} state={state} busy={busy} submit={load} onSection={onSection}/>
    </>}
  </div>;
}

function Section(props:ManagementProps&{section:ManagementSection}){
  const {section,state,busy,submit,onSection}=props;
  const [review,setReview]=useState(false);
  const [opened,setOpened]=useState(false);
  const [name,setName]=useState("");
  if(section==="payouts")return <div className="pw-list">
    <p>Sample transfers for {state.account}. Bank information is read-only.</p>
    {state.payouts.length===0?<p>No test transfers recorded.</p>:state.payouts.map(p=>
      <div key={p.id} className="pw-box">
        <div className="pw-row"><strong>{new Intl.NumberFormat("en-US",{style:"currency",currency:p.currency}).format(p.amountMinor/100)}</strong>
          <span className="pw-pill" data-tone={p.status==="paid"?"ok":"warn"}>{p.status==="paid"?"Paid · Test":"Pending · Test"}</span></div>
        <div className="pw-row"><span>{p.destination}</span><time dateTime={p.date}>{p.date}</time></div>
        <small>{p.id} · {state.provider}</small>
      </div>)}
  </div>;
  if(section==="environment")return <>
    <div className="pw-box"><strong>Test environment · Current</strong>
      <p>Live processing requires separate authorization and an eligible live account. Test history stays here.</p>
      <button className="btn btn-secondary" disabled={busy} onClick={async()=>setOpened(await submit({type:"readiness"}))}>Review live readiness</button>
      {opened&&<div className="pw-note pw-warning"><strong>Live activation blocked</strong>
        <ul>{state.blockers.map(b=><li key={b}>{b}</li>)}</ul>
        <button disabled className="btn btn-secondary">Switch to Live</button></div>}
    </div>
  </>;
  if(!state.connected)return <div className="pw-note">
    <strong>Test connection removed</strong><p>Previous transfers remain linked to the original account.</p>
    <button className="btn btn-primary" disabled={busy} onClick={async()=>{
      if(await submit({type:"restoreTestConnection"}))onSection("account");
    }}>Restore test connection</button>
  </div>;
  if(section==="methods")return <Methods {...props}/>;
  if(section==="domains")return <WalletDomains {...props}/>;
  if(section==="routing")return <Routing {...props}/>;
  if(section==="disconnect"){
    const blocked=state.inFlight>0||state.domains.length>0;
    return <div className="pw-list">
      <div className="pw-note pw-warning"><strong>Disconnect {state.account}?</strong>
        <p>This disconnects the sample account only. Payout history stays available and the checkout simulation runs independently.</p>
        <p>Payments in progress · {state.inFlight}</p>
        {state.domains.length>0&&<p>Remove all wallet domains before disconnecting.</p>}
        {state.inFlight>0&&<p>Resolve outstanding test payments first.</p>}</div>
      <label className="pm-field">Type {state.business} to confirm
        <input value={name} autoComplete="off" disabled={busy||blocked} onChange={e=>setName(e.target.value)}/></label>
      <div className="pw-actions"><button className="btn btn-secondary" disabled={busy} onClick={()=>onSection("account")}>Cancel</button>
        <button className="btn pm-danger" disabled={busy||blocked||state.business!==name}
          onClick={async()=>{if(await submit({type:"disconnect",confirmation:name}))setName("");}}>Disconnect test account</button></div>
    </div>;
  }
  return <div className="pw-list">
    <dl className="pw-box"><dt>Processor</dt><dd>{state.provider}</dd><dt>Account</dt><dd>{state.account}</dd><dt>Environment</dt><dd>Test</dd></dl>
    {opened?<div className="pw-box">
      <h3>Test account dashboard</h3>
      <div className="pw-row"><span>Enabled methods</span><strong>{Object.values(state.methods).filter(Boolean).length}</strong></div>
      <div className="pw-row"><span>Verified test domains</span><strong>{state.domains.filter(d=>d.status==="verified").length}</strong></div>
      <div className="pw-row"><span>Payments in progress</span><strong>{state.inFlight}</strong></div>
      <button className="btn btn-secondary" onClick={()=>onSection("payouts")}>View sample payouts</button>
    </div>:review?<div className="pw-note">
      <strong>Open test dashboard?</strong>
      <p>{state.business} · {state.account}. This opens the account overview inside the development preview. External provider access is disabled.</p>
      <div className="pw-actions"><button className="btn btn-secondary" disabled={busy} onClick={()=>setReview(false)}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={async()=>setOpened(await submit({type:"dashboard"}))}>Open test dashboard</button></div>
    </div>:<button className="btn btn-primary" onClick={()=>setReview(true)}>Open dashboard</button>}
  </div>;
}

function Routing({state,busy,submit}:ManagementProps){
  const [draft,setDraft]=useState(state.routing);
  const [review,setReview]=useState(false);
  const route=state.routes.find(r=>r.country===draft.country&&r.currency===draft.currency);
  const changed=draft.country!==state.routing.country||draft.currency!==state.routing.currency||draft.primary!==state.routing.primary;
  return <div className="pw-list">
    <p>Check which processor is eligible for this sample account. Saving a route leaves checkout simulations and existing payments unchanged.</p>
    <label className="pm-field">Test market
      <select disabled={busy||review} value={draft.country} onChange={e=>{
        const next=state.routes.find(r=>r.country===e.target.value);
        if(next)setDraft({country:next.country,currency:next.currency,primary:"auto",fallback:false});
      }}>{state.routes.map(r=><option key={r.country} value={r.country}>{r.country} · {r.currency}</option>)}</select>
    </label>
    <label className="pm-field">Primary processor
      <select disabled={busy||review} value={draft.primary} onChange={e=>setDraft({...draft,primary:e.target.value})}>
        <option value="auto">Automatic</option>
        {route?.providers.map(p=><option key={p} value={p}>{p}</option>)}
      </select>
    </label>
    <div className="pw-note"><strong>Fallback unavailable</strong><p>There is no eligible second processor. Pending and unknown payments never retry automatically.</p></div>
    {review&&<p>Save {draft.primary==="auto"?"automatic selection":draft.primary} for {draft.country} · {draft.currency} on this sample account?</p>}
    <div className="pw-actions">
      <button className="btn btn-secondary" disabled={busy} onClick={()=>{setReview(false);setDraft(state.routing);}}>Cancel</button>
      {review?<button className="btn btn-primary" disabled={busy} onClick={async()=>{
        if(await submit({type:"routing",...draft}))setReview(false);
      }}>Save routing</button>:<button className="btn btn-primary" disabled={!changed||busy||!route?.providers.length} onClick={()=>setReview(true)}>Review routing</button>}
    </div>
  </div>;
}
