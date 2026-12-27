import { useState } from "react";
import type { Channel, ManagementProps, Method, WalletDomain } from "./managementContract";
import { observed } from "./PaymentChecks";

const methods: {id:Method; label:string}[] = [
  {id:"card",label:"Cards"},
  {id:"applePay",label:"Apple Pay"},
  {id:"googlePay",label:"Google Pay"},
];

export function Methods({state,busy,submit,onSection}: ManagementProps) {
  const [draft,setDraft] = useState(state.methods);
  const [review,setReview] = useState(false);
  const verified = state.domains.some(d=>d.status==="verified");
  const changes = methods.filter(m=>state.methods[m.id]!==draft[m.id]);
  const allowed = state.connected && changes.length>0 && Object.values(draft).some(Boolean)
    && (verified || !(draft.applePay || draft.googlePay));
  const cancel = ()=>{setDraft(state.methods);setReview(false)};
  if(!state.connected) return <p className="pw-note">Restore the test connection to manage payment methods.</p>;
  if(review) return <section className="pw-list">
    <h3>Review method changes</h3>
    <p>{state.provider} · {state.business} · Test only</p>
    <dl className="pw-box">
      {changes.map(({id,label})=><div key={id} style={{display:"contents"}}>
        <dt>{label}</dt><dd>{draft[id]?"Enable":"Disable"}</dd>
      </div>)}
    </dl>
    <p>These changes apply only to this test account. Your existing payments stay with their original provider.</p>
    <div className="pw-actions">
      <button className="btn btn-secondary" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={busy||!allowed} onClick={async()=>{
        if(await submit({type:"methods",methods:draft}))setReview(false);
      }}>Save changes</button>
    </div>
  </section>;
  return <section className="pw-list">
    <h3>Payment methods</h3>
    <p className="pw-note">Wallet eligibility is simulated. Actual availability also depends on the provider, device, browser and wallet setup.</p>
    {methods.map(({id,label})=>{
      const locked = id!=="card"&&!verified;
      const dirty = draft[id]!==state.methods[id];
      return <div key={id} className="pw-box">
        <div className="pw-row">
          <strong>{label}</strong>
          <span className="pw-pill" data-tone={locked?"warn":dirty?"neutral":draft[id]?"ok":"neutral"}>
            {locked?"Action required":dirty?(draft[id]?"Enable on save":"Disable on save"):draft[id]?"Enabled":"Off"}
          </span>
          <input type="checkbox" className="pm-switch" role="switch" aria-label={label} checked={draft[id]}
            disabled={busy||locked} onChange={e=>setDraft({...draft,[id]:e.currentTarget.checked})}/>
        </div>
        <small>{id==="card"?"Accept cards in test mode.":locked?"Verify a test domain to enable this wallet.":"Eligible on verified test domains."}</small>
      </div>;
    })}
    {!Object.values(draft).some(Boolean)&&<p role="alert" className="pw-note pw-warning">Keep at least one payment method enabled.</p>}
    <div className="pw-actions">
      {changes.length>0
        ? <button className="btn btn-secondary" disabled={busy} onClick={cancel}>Cancel</button>
        : <button className="btn btn-secondary" disabled={busy} onClick={()=>onSection("domains")}>Manage domains</button>}
      <button className="btn btn-primary" disabled={busy||!allowed} onClick={()=>setReview(true)}>Review changes</button>
    </div>
  </section>;
}

const hostByChannel:Record<Channel,string> = {hosted:"booking.example.test",embedded:"client.example.test"};
const integration:Record<Channel,string> = {hosted:"Hosted",embedded:"Embedded"};
type DomainKey = Pick<WalletDomain,"host"|"channel">;
type View = "list" | "add" | "review" | "detail" | "remove";
const labels = {pending:"Pending check",verified:"Verified for testing",failed:"Check failed"};

export function WalletDomains({state,busy,submit,onSection}: ManagementProps) {
  const [view,setView] = useState<View>("list");
  const [channel,setChannel] = useState<Channel>("hosted");
  const [input,setInput] = useState("");
  const [attempted,setAttempted] = useState(false);
  const [selection,setSelection] = useState<DomainKey>();
  const expected = hostByChannel[channel];
  const host = /^(?:https:\/\/)?([a-z0-9.-]+)\/?$/i.exec(input.trim())?.[1]?.toLowerCase();
  const problem = !host||host!==expected||!state.ownedHosts.includes(host)
    ? "Use the owned test hostname "+expected+" with no path, port or credentials."
    : state.domains.some(d=>d.host===host&&d.channel===channel)?"This domain is already listed for this integration.":"";
  const selected = state.domains.find(d=>d.host===selection?.host&&d.channel===selection.channel);
  const protectedDomain = selected?.status==="verified" && state.domains.filter(d=>d.status==="verified").length===1
    && (state.methods.applePay||state.methods.googlePay);
  const back = ()=>{setView("list");setSelection(undefined);setAttempted(false);setInput("")};
  if(!state.connected)return <p className="pw-note">Restore the test connection to manage wallet domains.</p>;
  if(view==="add")return <form className="pw-list" onSubmit={event=>{
    event.preventDefault();
    setAttempted(true);
    if(!busy&&!problem&&host){setSelection({host,channel});setView("review")}
  }}>
    <h3>Add a domain</h3>
    <p>{state.provider} · Test only</p>
    <label className="pm-field">Integration type
      <select value={channel} disabled={busy} onChange={event=>{
        setChannel(event.currentTarget.value as Channel);setAttempted(false);
      }}>
        <option value="hosted">Hosted</option><option value="embedded">Embedded</option>
      </select>
    </label>
    <label className="pm-field">Domain
      <input value={input} placeholder={expected} disabled={busy} autoCapitalize="none" autoComplete="off"
        spellCheck={false} maxLength={260} aria-invalid={attempted&&!!problem} aria-describedby="pm-domain-help"
        onChange={event=>setInput(event.currentTarget.value)}/>
    </label>
    <p id="pm-domain-help">Use <strong>{expected}</strong> for this test. Checks use the demo ownership list and never contact the website.</p>
    {attempted&&problem&&<p className="pw-note pw-warning" role="alert">{problem}</p>}
    <div className="pw-actions">
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={back}>Cancel</button>
      <button type="submit" className="btn btn-primary" disabled={busy}>Review domain</button>
    </div>
  </form>;
  if(view==="review"&&selection)return <section className="pw-list">
    <h3>Review domain</h3>
    <dl className="pw-box">
      <dt>Domain</dt><dd>{selection.host}</dd>
      <dt>Integration</dt><dd>{integration[selection.channel]}</dd>
      <dt>Provider</dt><dd>{state.provider} · Test</dd>
    </dl>
    <p>After adding this address, run a separate check for test wallet eligibility.</p>
    <div className="pw-actions">
      <button className="btn btn-secondary" disabled={busy} onClick={back}>Cancel</button>
      <button className="btn btn-primary" disabled={busy||!!problem} onClick={async()=>{
        if(await submit({type:"addDomain",...selection}))setView("detail");
      }}>Add test domain</button>
    </div>
  </section>;
  if(selected&&selection&&(view==="detail"||view==="remove")){
    const verified = selected.status==="verified";
    return <section className="pw-list">
      <h3>{view==="remove"?"Remove this domain?":selected.host}</h3>
      <p>{integration[selected.channel]} · {state.provider} · Test only</p>
      {view==="remove"?<div className="pw-note pw-warning">
        <strong>{selected.host}</strong>
        <p>Removal ends wallet eligibility on this test domain. The website and its settings stay unchanged.</p>
      </div>:<>
        <div className="pw-row"><span className="pw-pill" data-tone={verified?"ok":"warn"}>{labels[selected.status]}</span>
          <small>Last checked · {observed(selected.checkedAt)}</small></div>
        <div className="pw-box">{methods.filter(m=>m.id!=="card").map(({id,label})=>
          <div key={id} className="pw-row"><strong>{label}</strong>
            <span className="pw-pill" data-tone={verified?"ok":"neutral"}>{verified?"Eligible in test":"Unverified"}</span>
          </div>)}</div>
        <p>Verification applies to this test domain only. Enable eligible wallets in Payment methods.</p>
      </>}
      {protectedDomain&&<p className="pw-note pw-warning">This is the last verified domain. Disable both wallets or verify another test domain before removing it.</p>}
      <div className="pw-actions">
        {view==="remove"?<>
          <button className="btn btn-secondary" disabled={busy} onClick={()=>setView("detail")}>Cancel</button>
          <button className="btn btn-secondary pm-danger" disabled={busy||protectedDomain} onClick={async()=>{
            if(await submit({type:"removeDomain",...selection}))back();
          }}>Confirm removal</button>
        </>:<>
          <button className="btn btn-primary" disabled={busy} onClick={()=>submit({type:"checkDomain",...selection})}>
            {selected.status==="pending"?"Check domain":"Retry check"}</button>
          <button className="btn btn-secondary pm-danger" disabled={busy||protectedDomain} onClick={()=>setView("remove")}>Remove domain</button>
          <button className="btn btn-secondary" disabled={busy} onClick={()=>onSection("methods")}>Manage methods</button>
          <button className="btn btn-secondary" disabled={busy} onClick={back}>Back to domains</button>
        </>}
      </div>
    </section>;
  }
  const free = (["hosted","embedded"] as const).find(c=>state.ownedHosts.includes(hostByChannel[c])&&!state.domains.some(d=>d.channel===c&&d.host===hostByChannel[c]));
  return <section className="pw-list">
    <h3>Wallet domains</h3>
    <p>Hosted and embedded checkouts require separate checks. A verified test domain only demonstrates wallet eligibility in this demo.</p>
    {state.domains.length===0&&<p className="pw-note">No test domains added yet.</p>}
    {state.domains.map(d=><div className="pw-box" key={d.channel+d.host}>
      <strong>{d.host}</strong>
      <small>{integration[d.channel]} · {state.provider}</small>
      <div className="pw-row">
        <span className="pw-pill" data-tone={d.status==="verified"?"ok":"warn"}>{labels[d.status]}</span>
        <button className="btn btn-secondary" disabled={busy} aria-label={"View "+d.host} onClick={()=>{
          setSelection({host:d.host,channel:d.channel});setView("detail");
        }}>View details</button>
      </div>
    </div>)}
    {free?<button className="btn btn-primary" disabled={busy} onClick={()=>{setChannel(free);setView("add")}}>Add domain</button>
      :<p>All owned test domains are listed.</p>}
    <button className="btn btn-secondary" disabled={busy} onClick={()=>onSection("methods")}>Manage methods</button>
  </section>;
}
