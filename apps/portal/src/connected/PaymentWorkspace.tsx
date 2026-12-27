import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import type { RuntimeClient } from "@lumin/runtime-client";
import { PortalIcon } from "../components/icons";
import { usePaymentOverview, type PaymentOverviewClient } from "./usePaymentOverview";
import { Diagnostics, linkedOrPending, observed, ReadNotice, SavedChecks, Status, SupportCopy, type Processor } from "./PaymentChecks";
import { PaymentProcessors, processorService } from "./PaymentProcessors";
import { SampleStripeCheck, StripeTestDetails } from "./StripeTestDetails";
import { processorLabels } from "./processor-labels";
import { providerStateGuidance } from "./ProviderEditor";
import "./payment-workspace.css";

const Checkout = lazy(async () => ({default:(await import("./PaymentCheckoutTest")).PaymentCheckoutTest}));
const TestManagement = import.meta.env.VITE_PAYMENT_MANAGEMENT_PREVIEW==="true" &&
  import.meta.env.VITE_RUNTIME_ENV==="demo" && import.meta.env.VITE_RUNTIME_MODE==="demo"
  ? lazy(()=>import("./TestPaymentManagement")) : undefined;
export type WorkspaceClient = PaymentOverviewClient & {
  settings: Partial<Pick<RuntimeClient["settings"],"changePaymentProcessor"|"stripeTestDetails">>;
};
type Props = {
  client?:WorkspaceClient; tenantId:string; role?:string; enabled:boolean; savedOnly?:boolean;
  demo?:{name:string;currency:string}; snapshotAt?:string; hasAttention?:boolean;
  canReadRecords:boolean; canOpenServices?:boolean; canPreviewBookingForm?:boolean; assistantAvailable?:boolean;
  children:ReactNode;
};
const panels = {
  choose:"Choose a payment provider", manage:"Manage connection", diagnostics:"Diagnostics", management:"Manage test account",
  assistant:"Lumin Assistant", checkout:"Test checkout", domains:"Payment domains", environment:"Payment environment",
};
type Panel = {kind:keyof typeof panels; id?:Processor["id"]} | {kind:"confirm"; offer:Processor};
const tabs = ["Overview", "Transactions", "Settings"];
const setup = "/settings/payments";
const environment = "Test only · Live payments are unavailable";

function Sheet({title, kind, close, children}: {title:string;kind:Panel["kind"];close:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const el=ref.current!;
    const opener=document.activeElement;
    const overflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    if(el.showModal) el.showModal();
    else el.setAttribute("open","");
    return ()=>{
      el.close?.();
      document.body.style.overflow=overflow;
      // A check replaces the account list. Restore the matching new button, or
      // the workspace heading if the account became unavailable.
      const target=opener instanceof HTMLElement&&opener.isConnected ? opener :
        (opener?.id?document.getElementById(opener.id):null)??document.getElementById("pw-heading");
      target?.focus({preventScroll:true});
    };
  },[]);
  useLayoutEffect(()=>{
    body.current!.scrollTop=0;
    ref.current?.querySelector("h2")?.focus({preventScroll:true});
  },[kind]);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    if(!dialog.contains(document.activeElement)||document.activeElement?.matches(":disabled")){
      dialog.querySelector("h2")?.focus({preventScroll:true});
    }
  });
  const centered=["confirm","choose","environment"].includes(kind);
  return <dialog ref={ref} aria-labelledby="pw-panel-title" className={"pw pw-dialog "+(centered?"pw-modal":"pw-sheet")}
    data-kind={kind} onCancel={event=>{event.preventDefault();close();}}
    onKeyDown={event=>{
      if(event.key==="Escape"){event.preventDefault();close();}
      if(event.key!=="Tab")return;
      const stops=Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
        "button, a[href], summary, input, select, textarea, [tabindex]"
      )).filter(item=>item.tabIndex>=0&&!item.matches(":disabled")&&item.getClientRects().length);
      const first=stops[0], last=stops.at(-1);
      if(!first||!last)return;
      if(event.shiftKey&&(document.activeElement===first||!stops.includes(document.activeElement as HTMLElement))){
        event.preventDefault();last.focus();
      }else if(!event.shiftKey&&document.activeElement===last){
        event.preventDefault();first.focus();
      }
    }}>
    <header><h2 tabIndex={-1} id="pw-panel-title">{title}</h2>
      <button className="pw-x" aria-label="Close panel" onClick={close}>×</button></header>
    <div className="pw-body" ref={body}>{children}</div>
  </dialog>;
}

function Domains({domain,demo}: {domain?:string; demo:boolean}) {
  return <>
    <strong>Website address</strong><p>{domain??"No verified website address available here."}</p>
    <p>A saved website address does not verify payment methods. Hosted and embedded wallet domains require separate provider verification.</p>
    <p className="pw-note">Registration, status checks and removal are unavailable for this account.</p>
    {!demo&&<Link to="/settings/domains">Review website settings</Link>}
  </>;
}

export function PaymentWorkspace(props:Props) {
  // Clear the open panel and any provider consent on an identity or permission change.
  return <Workspace key={JSON.stringify([props.tenantId,props.role,props.client?.authContextRevision(),props.enabled,props.savedOnly,!!props.demo])} {...props}/>;
}

function Workspace({tenantId,client,role,enabled,savedOnly,demo,snapshotAt,hasAttention,canReadRecords,canOpenServices,
  canPreviewBookingForm,assistantAvailable,children}:Props) {
  const {paymentId}=useParams();
  const {search,key}=useLocation();
  const query=new URLSearchParams(search);
  const explicit=query.get("tab");
  const filtered=["search","from","to","state","bucket"].some(name=>query.has(name));
  // A legacy deep link with filters opens the register. Its own URL writes
  // should never change sections while someone is typing or clearing filters.
  const [initialSection]=useState(filtered?"transactions":"overview");
  const tab=paymentId?"transactions":explicit==="settings"?"settings":explicit==="overview"?"overview":
    explicit==="transactions"?"transactions":initialSection;
  function destination(value:string) {
    const params=new URLSearchParams(search);
    params.set("tab",value);
    return "/payments?"+params.toString();
  }
  const owner=role==="BUSINESS_OWNER";
  const saved=!!(savedOnly&&owner&&client&&!enabled&&!demo);
  const access=owner&&enabled;
  // Never ask for a fresh merchant check when we can only display a saved observation.
  const reader=useMemo(()=>saved&&client?{
    authContextRevision:()=>client.authContextRevision(),
    settings:{journeyPaymentStatus:client.settings.journeyPaymentStatus},
  }:client,[client,saved]);
  const testAccount=demo&&access&&!client&&TestManagement;
  const facts=usePaymentOverview({client:reader,role,tenantId,enabled:saved?tab==="overview":access&&!demo&&tab!=="transactions"});
  const [panel,setPanel]=useState<Panel>();
  const [authorization,setAuthorization]=useState<"idle"|"pending"|"recheck">("idle");
  useLayoutEffect(()=>{
    if(authorization!=="recheck"||panel?.kind==="confirm")return;
    setAuthorization("idle");
    if(!facts.denied)facts.refresh();
  },[authorization,panel,facts.denied,facts.refresh]);
  const close=()=>setPanel(undefined);
  useLayoutEffect(()=>setPanel(undefined),[key,client,facts.denied]);
  const open=(kind:keyof typeof panels,id?:Processor["id"])=>setPanel({kind,id});
  const profile=demo?{...demo,domain:undefined}:facts.profile;
  const service=client&&!demo?processorService(client.settings):undefined;
  const rows=facts.catalog?.processors??[];
  const active=rows.filter(linkedOrPending);
  const available=rows.filter(row=>!linkedOrPending(row));
  const selected=panel?.kind==="manage"?rows.find(row=>row.id===panel.id):undefined;
  const mode=demo?"Demo · Test":"Test environment";
  const canBegin=(row:Processor)=>!!service&&!!profile&&row.actions.includes("begin")&&row.status!=="UNKNOWN";
  const test=<button className="btn btn-secondary" onClick={()=>open("checkout")}><PortalIcon name="form" size={17}/> Test checkout</button>;
  const checks=<button className="btn btn-secondary" onClick={()=>open("diagnostics")}><PortalIcon name="sliders" size={17}/> Diagnostics</button>;
  const choose=<button className="btn btn-primary" disabled={authorization!=="idle"} onClick={()=>open("choose")}>{demo?"Explore providers":"Connect provider"}</button>;
  const editor=demo?<Link to="/integrations">Review demo integrations</Link>:<Link to={setup}>Open payment settings</Link>;
  const providers=(list:Processor[],selector=false)=>{
    const ids=demo?Object.keys(processorLabels) as Processor["id"][]:list.map(row=>row.id);
    return ids.map(id=>{
      const row=list.find(entry=>entry.id===id);
      const name=processorLabels[id];
      const allowed=row&&canBegin(row);
      const account=row&&linkedOrPending(row);
      const label=demo?"Demo only · No connection":!row?.actions.includes("begin")?"Not enabled for setup":
        !profile?"Business settings unavailable":!service?"Setup unavailable":"Available for test setup";
      return <div className={"pw-provider"+(id==="stripe"?" pw-feature":"")} key={id}>
        <span className={"pw-icon pw-"+id} aria-hidden="true">{name[0]}</span>
        <div className="pw-grow"><strong>{name}</strong>
          {account?<><Status row={row}/><small>Last check · {observed(row.checkedAt)}</small></>:<small>{label}</small>}
        </div>
        {selector ? <button className="btn btn-secondary" disabled={!allowed||authorization!=="idle"}
          onClick={()=>row&&setPanel({kind:"confirm",offer:row})}>Select {name}</button>
        : account?<button id={"pw-manage-"+id} className="btn btn-secondary" onClick={()=>open("manage",id)}>Manage</button>
        : id==="stripe" ? choose : allowed ? <button className="btn btn-secondary" disabled={authorization!=="idle"}
          onClick={()=>setPanel({kind:"confirm",offer:row})}>Connect {name}</button>:null}
      </div>;
    });
  };
  const connected=active.filter(row=>row.status==="CONNECTED");
  const summary=demo?"Demo only · No providers connected":facts.busy?"Checking…":!facts.catalog?"Unverified":
    connected.length?connected.length+" connected for testing":active.length?"Review setup":"No providers connected";
  const domains=<Domains domain={profile?.domain} demo={!!demo}/>;
  const unavailableDetails=<>
    <details><summary>Payment methods</summary><p>Card acceptance, Apple Pay and Google Pay eligibility are unverified. Method changes are unavailable.</p></details>
    <details><summary>Domains</summary>{domains}</details>
    <details><summary>Payouts</summary><p>No verified payout schedule, destination or transfer history is available. Manage bank details directly with your provider.</p></details>
  </>;
  const troubleshooting=<Diagnostics facts={facts} demo={!!demo} snapshotAt={snapshotAt}
    attention={hasAttention} transactions={destination("transactions")}/>;
  function review(row:Processor) {
    if(!rows.includes(row)||!profile||!service||!canBegin(row)){
      return <><ReadNotice facts={facts}/><p>This offer is no longer available. Close this panel and review the latest connection status.</p></>;
    }
    return <>
      <p>Continue on {processorLabels[row.id]} to authorize this business. Enter account details only on the provider’s site.</p>
      <dl className="pw-box">
        <dt>Business</dt><dd>{profile.name}</dd><dt>Website</dt><dd>{profile.domain??"Unavailable"}</dd>
        <dt>Environment</dt><dd>Test only</dd>
      </dl>
      <p className="pw-note">Return here to check the saved status. Leaving the provider’s site does not establish verification.</p>
      <PaymentProcessors tenantId={tenantId} service={service}
        reviewActivity={pending=>setAuthorization(pending?"pending":"recheck")}
        catalog={{value:facts.catalog,busy:facts.busy,refresh:facts.refresh}} review={row}/>
      {authorization==="pending"&&<p role="status">Setup request sent. Closing this panel will stop the redirect. Check saved status when the request finishes.</p>}
      <button className="btn btn-secondary" onClick={close}>{authorization==="idle"?"Cancel":"Close"}</button>
    </>;
  }
  function content(view:Panel) {
    switch(view.kind){
      case "confirm":return review(view.offer);
      case "choose":return <>
        <p>{demo?"Provider setup requires a connected business.":"Choose an available provider for "+(profile?.name??"this business")+". Only test connections are offered."}</p>
        {!demo&&<ReadNotice facts={facts}/>}
        {providers(available,true)}
        {!demo&&!!facts.catalog&&!available.length&&<p>Manage your existing connections from Overview.</p>}
        {editor}
      </>;
      case "management":return testAccount&&TestManagement ? <Suspense fallback={<p role="status">Loading test controls…</p>}>
        <TestManagement/>
      </Suspense> : null;
      case "checkout":return <Suspense fallback={<p role="status">Opening checkout preview…</p>}>
        <Checkout demo={!!demo} canReadRecords={canReadRecords} canPreviewBookingForm={canPreviewBookingForm} onClose={close}/>
      </Suspense>;
      case "domains":return domains;
      case "environment":return <>
        <strong>{mode}</strong><p>Test connections and simulated previews cannot activate live payments.</p>
        <div className="pw-note"><strong>Live environment unavailable</strong>
          <p>A separately authorized live installation and verified merchant account are required.</p></div>
        <button className="btn btn-primary" onClick={close}>Close</button>
      </>;
      case "diagnostics":return <>{testAccount&&<SampleStripeCheck/>}{troubleshooting}</>;
      case "assistant":return <>
        <span className="pw-pill">Payments · {mode}</span>
        {assistantAvailable&&!demo?<><p>Payment guidance is read-only. Open Operator AI for other authorized tasks. Payment or account details are not sent with this link.</p>
          <Link to="/operator">Open Operator AI</Link></>:<><h3>Operator service not connected</h3><p>Use these manual checks to review your setup.</p></>}
        <details><summary>Check my setup</summary><p>{summary}</p>
          {facts.readAt&&<p>Processor settings read {observed(facts.readAt)}</p>}{checks}</details>
        <details><summary>Why is Apple Pay unavailable?</summary>
          <p>Wallet eligibility depends on the provider, domain, device and browser. This workspace cannot verify which condition applies.</p>
          <button className="btn btn-secondary" onClick={()=>open("domains")}>Review domain setup</button></details>
        <details><summary>Test my booking</summary><p>Review a saved service without initiating a payment.</p>{test}</details>{editor}
      </>;
      case "manage":return <>
        <ReadNotice facts={facts}/>
        {selected ? <>
          <div className="pw-row"><strong>{processorLabels[selected.id]} · {mode}</strong><Status row={selected}/></div>
          <details open><summary>Account information</summary>
            <dl><dt>Business</dt><dd>{profile?.name??"Unavailable"}</dd><dt>Last recorded check</dt><dd>{observed(selected.checkedAt)}</dd>
              {/* The catalog GET checks charges and onboarding for both processors.
                  Only Stripe also requires payouts. Neither status verifies settlement. */}
              <dt>Test charges</dt><dd>{selected.status==="CONNECTED"?"Enabled":"Unverified"}</dd>
              <dt>Test payouts</dt><dd>{selected.status==="CONNECTED"&&selected.id==="stripe"?"Enabled":"Unverified"}</dd></dl>
            <p>{providerStateGuidance[selected.status]??(selected.status==="VERIFYING"?"Verification in progress.":"Check the provider for individual capabilities.")}</p>
            <p className="pw-note">Dashboard unavailable. No verified account-specific link was supplied.</p>
            {selected.actions.includes("refresh")&&<p><Link to={setup}>Verify in payment settings</Link></p>}
            {canBegin(selected)&&<button className="btn btn-secondary" disabled={authorization!=="idle"} onClick={()=>setPanel({kind:"confirm",offer:selected})}>Review authorization</button>}
          </details>
          {import.meta.env.VITE_PAYMENT_TEST_DETAILS==="true"&&access&&!demo&&selected.id==="stripe"&&
            selected.status==="CONNECTED"&&client?.settings.stripeTestDetails
            ? <StripeTestDetails key={selected.revision} tenantId={tenantId} revision={selected.revision}
                read={client.settings.stripeTestDetails}>{unavailableDetails}</StripeTestDetails>
            : unavailableDetails}
          <details><summary>Diagnostics</summary>{checks}</details>
          <details><summary>Advanced</summary>
            <p>Disconnect unavailable. Active payments and dependencies cannot be verified here. Historical payments stay with their original provider.</p>
            <p>Review existing authorization and verification options in payment settings.</p>{editor}</details>
        </>:!facts.busy&&facts.catalog&&<p>This provider is no longer listed.</p>}
        <div className="pw-actions"><button className="btn btn-primary" disabled={facts.busy} onClick={facts.refresh}>Reload saved status</button>
          <button className="btn btn-secondary" onClick={close}>Close</button></div>
      </>;
    }
  }
  return <>
    <div className="pw pw-page">
      <header>
        <h1 tabIndex={-1} id="pw-heading">Payments</h1>
        <div className="pw-actions">
          {access&&tab!=="transactions"&&!facts.denied ? <>
            <button className="btn btn-secondary" onClick={()=>open("environment")}>{mode} <span aria-hidden="true">⌄</span></button>
            {checks}
            <button className="btn btn-secondary pw-assist" onClick={()=>open("assistant")}><PortalIcon name="sparkles" size={17}/> Ask Lumin</button>
          </>:<span className="pw-pill">{saved?"Staging · Read only":access?mode:"Payment records"}</span>}
        </div>
      </header>
      <nav aria-label="Payments sections">{tabs.map(title=><Link key={title} aria-current={tab===title.toLowerCase()?"page":undefined}
        to={destination(title.toLowerCase())}>{title}</Link>)}</nav>
      {saved ? tab==="overview" ? <section className="pw-box pw-list">
        <div className="pw-row"><h2>Payment connections</h2>
          <button className="btn btn-secondary" disabled={facts.busy} onClick={facts.refresh}>Reload saved status</button>
        </div>
        {facts.busy||facts.denied ? <ReadNotice facts={facts}/> : <SavedChecks facts={facts}/>}
        <p className="pw-note">This view reads saved staging records. You can preview a booking without changing a provider account.</p>
        <div className="pw-actions">{canPreviewBookingForm&&<Link to="/embed">Open Booking Form</Link>}<Link to="/bookings">View bookings</Link></div>
      </section> : tab==="settings" ? <section className="pw-box pw-list">
        <h2>Payment settings</h2>
        <p>Provider setup, routing changes and checkout tests are unavailable on this staging server.</p>
        <p>Leave pending payments unconfirmed until their original status is verified. Never automatically retry an unknown payment.</p>
        <Link to={destination("overview")}>Review saved connections</Link>
      </section> : <section className="pw-box pw-list">
        <h2>Transactions</h2><p>Transaction history is unavailable on this staging server. You can still review your booking records.</p>
        <Link to="/bookings">View bookings</Link>
      </section> : tab!=="transactions"&&(!access?<div className="pw-note"><strong>{owner?"Payment settings unavailable":"Connection management is restricted"}</strong>
        <p>Only an authorized owner can manage connections. Your permitted payment records remain available in Transactions.</p></div>
      :facts.denied?<ReadNotice facts={facts}/>:<>
        {authorization==="pending"&&panel?.kind!=="confirm"&&<p className="pw-note" role="status">Waiting for provider setup. Saved status will be checked before another request.</p>}
        {!demo&&<ReadNotice facts={facts}/>}
        {testAccount&&<section className="pw-provider pw-feature">
          <span className="pw-icon" aria-hidden="true"><PortalIcon name="shield"/></span>
          <div className="pw-grow"><strong>Test account</strong><small>Practice with sample data. No provider is contacted.</small></div>
          <button className="btn btn-primary" onClick={()=>open("management")}>Manage test account</button>
        </section>}
        {tab==="overview"?<>
          {(demo||facts.catalog&&!active.length)&&<section className="pw-hero">
            <div><h2>Set up payments</h2><p>{demo?"Explore payment setup and preview a booking with local demo data.":"Connect a provider to test payments for your bookings."}</p></div>
            <div><strong>Get ready in 3 steps</strong>
              <ol><li>Choose a provider</li><li>Complete provider onboarding</li><li>Return and verify your connection</li></ol></div>
          </section>}
          {!!active.length&&<section className={"pw-note "+(active.length===connected.length?"pw-good":"pw-warning")}>
            <strong>{connected.length===active.length?"Test connection verified":"Review your test connection"}</strong>
            <p>{summary} · {environment}</p></section>}
          {(demo||facts.catalog)&&<section className="pw-list">
            <div className="pw-row"><h2>{active.length?"Payment providers":"Choose a payment provider"}</h2>
              {active.length>0&&available.length>0&&choose}</div>
            {active.length>0&&providers(active)}
            {active.length>0?<details><summary>Other providers</summary>{providers(available,true)}</details>:providers(available)}
          </section>}
          <section className="pw-box pw-list">
            <div className="pw-row"><h2>Setup checklist</h2>{test}</div>
            <details><summary>Connect provider <small>{summary}</small></summary>
              <p>{environment}. Each processor requires its own authorization.</p>{editor}</details>
            <details><summary>Verify merchant <small>{connected.length?"Review capabilities":"Unverified"}</small></summary>
              <p>Check saved onboarding, charge and payout observations separately from the processor connection.</p>{checks}</details>
            <details><summary>Checkout test <small>{demo?"Preview only":"Provider test unavailable"}</small></summary>
              <p>Preview the booking experience without charging a customer. Provider verification remains separate.</p>{test}</details>
            <details><summary>Wallet domain <small>Optional</small></summary>{domains}</details>
          </section>
        </>:<section className="pw-list pw-settings">
          <div className="pw-row"><h2>Advanced settings</h2>{editor}</div>
          <details><summary><PortalIcon name="settings"/>Defaults and currency</summary>
            <div className="pw-row"><strong>Business default currency</strong><span>{profile?.currency??"Unavailable"}</span></div>
            <Link to="/settings/business">Open business settings</Link>
            <p>Service prices and deposits are managed in Services. Booking Journey controls step placement. Booking Form controls appearance.</p>
            <div className="pw-actions">{canOpenServices&&<Link to="/services">Open Services</Link>}{canPreviewBookingForm&&<Link to="/embed">Open Booking Form</Link>}</div>
          </details>
          <details><summary><PortalIcon name="link"/>Payment routing</summary>
            <p>The installation determines the test processor. Connecting an account does not change routing.</p>
            {rows.map(row=><div className="pw-row" key={row.id}><strong>{processorLabels[row.id]}</strong><Status row={row}/></div>)}
            <p>Primary provider selection and fallback are unavailable. Existing payments remain linked to their original processor.</p>
            <p className="pw-note pw-warning">Never automatically retry an unknown or pending payment. Check its original status before taking further action.</p>
          </details>
          <details><summary><PortalIcon name="globe"/>Environment</summary>
            <p>{environment}</p><button className="btn btn-secondary" onClick={()=>open("environment")}>Review environment</button></details>
          <details><summary><PortalIcon name="shield"/>Security and advanced diagnostics</summary>
            <p>Access role · Business owner</p><p>Provider credentials and bank details stay outside this workspace. Support details contain check states and timestamps only.</p>
            <div className="pw-actions">{checks}<SupportCopy facts={facts} demo={!!demo}/></div>
          </details>
        </section>}
      </>)}
    </div>
    {!saved&&tab!=="settings"&&children}
    {access&&panel&&!facts.denied&&tab!=="transactions"&&<Sheet kind={panel.kind}
      title={panel.kind==="confirm"?"Connect "+processorLabels[panel.offer.id]:panels[panel.kind]} close={close}>
      {content(panel)}
    </Sheet>}
  </>;
}
