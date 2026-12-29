import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatMoney, StripeTestDetails as Details } from "@lumin/contracts";
import { SettingsError, type RuntimeClient } from "@lumin/runtime-client";
import { observed } from "./PaymentChecks";

type Props={
  tenantId:string;
  revision:number;
  read:RuntimeClient["settings"]["stripeTestDetails"];
  children:ReactNode;
};
const expiryMessage="This check has expired. Check again to see current test settings.";
const status={paid:"Paid",pending:"Pending",in_transit:"In transit",failed:"Failed",canceled:"Canceled"};
const wallet={active:"Active",inactive:"Inactive",unknown:"Unknown"};

export function StripeTestDetails({tenantId,revision,read,children}:Props){
  return <DetailsPanel load={async()=>{
    const value=Details.parse(await read(tenantId,revision));
    if(value.tenantId!==tenantId.toLowerCase()||value.revision!==revision)throw new SettingsError("stale");
    return value;
  }}>{children}</DetailsPanel>;
}

export function SampleStripeCheck(){
  return <section className="pw-list">
    <h3>Stripe integration check</h3>
    <p>Simulated responses only. This separate example checks how the server reads Stripe settings. It does not contact a provider or change your test account.</p>
    <DetailsPanel sample load={async()=>{
      const response=await fetch("/preview-api/details",{cache:"no-store",credentials:"omit",redirect:"error",
        signal:AbortSignal.timeout(12000)});
      if(!response.ok||response.headers.get("X-Lumin-Data")!=="synthetic")throw Error("Unavailable");
      const result=await response.json();
      if(!result.ok||result.data?.tenantId!=="10000000-0000-4000-8000-000000000001")throw Error("Unavailable");
      return Details.parse(result.data);
    }}/>
  </section>;
}

function DetailsPanel({load,children,sample=false}:{load:()=>Promise<Details>;children?:ReactNode;sample?:boolean}){
  const [details,setDetails]=useState<Details>();
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const checking=useRef(false);
  useEffect(()=>{
    if(!details)return;
    const expiresAt=Date.parse(details.observedAt)+60000;
    const expire=()=>{setDetails(undefined);setNotice(expiryMessage);};
    const wake=()=>{if(Date.now()>=expiresAt)expire();};
    const timer=window.setTimeout(expire,Math.min(60000,expiresAt-Date.now()));
    document.addEventListener("visibilitychange",wake);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",wake);};
  },[details]);

  // The user requests each observation. Expiry, reopening and refresh never start a provider read.
  async function check(){
    if(checking.current)return;
    checking.current=true;
    setBusy(true);setDetails(undefined);setNotice("");
    try{
      const value=await load();
      if(!(Math.abs(Date.now()-Date.parse(value.observedAt))<60000))throw new SettingsError("stale");
      setDetails(value);
    }catch(error){
      const kind=error instanceof SettingsError?error.kind:"dependency";
      setNotice(kind==="session"||kind==="forbidden"?"An authorized owner session is required.":
        kind==="stale"?"Reload saved status before checking this test account again.":
        "Test account details are unavailable. The last saved connection status is unchanged.");
    }finally{
      checking.current=false;setBusy(false);
    }
  }

  return <>
    <div className="pw-note">
      <button type="button" className="btn btn-secondary" aria-disabled={busy} onClick={check}>{sample?"Check sample Stripe data":"Check test account details"}</button>
      <div role="status">{busy?"Checking test account…":notice||(
        details?<>{sample?"Simulated Stripe":"Stripe"} · Test only · Checked {observed(details.observedAt)}</>:"Read-only check of test methods, domains and payouts."
      )}</div>
    </div>
    {!details?children:<>
      <details><summary>Payment methods</summary>
        {details.methods?<dl>
          <dt>Cards</dt><dd>{details.methods.card?"Enabled":"Off"}</dd>
          <dt>Apple Pay</dt><dd>{details.methods.applePay?"Enabled":"Off"}</dd>
          <dt>Google Pay</dt><dd>{details.methods.googlePay?"Enabled":"Off"}</dd>
        </dl>:<p>Method configuration is unavailable.</p>}
        <p>These are test settings. Wallet availability also depends on the domain, device, browser and wallet setup.</p>
      </details>
      <details><summary>Domains</summary>
        {!details.domains.length&&<p>No test domains returned.</p>}
        {details.domains.map(d=><div key={d.host} className="pw-box">
          <strong style={{overflowWrap:"anywhere"}}>{d.host}</strong>
          <dl><dt>Domain</dt><dd>{d.enabled?"Enabled":"Disabled"}</dd>
            <dt>Apple Pay</dt><dd>{wallet[d.applePay]}</dd>
            <dt>Google Pay</dt><dd>{wallet[d.googlePay]}</dd>
          </dl>
        </div>)}
        {details.moreDomains&&<small>Only the first page of test domains is shown.</small>}
        <p>Domain status alone does not guarantee wallet availability.</p>
      </details>
      <details><summary>Payouts</summary>
        <p>Recent test payouts only. Arrival dates are estimates.</p>
        {!details.payouts.length&&<p>No test payouts returned.</p>}
        {details.payouts.map((p,i)=><div key={i} className="pw-box">
          <div className="pw-row"><strong>{formatMoney({amount:p.amountMinor,currency:p.currency},"en-US","code")}</strong>
            <span className="pw-pill">{status[p.status]}</span></div>
          <small>Arrival · <time dateTime={p.arrival}>{p.arrival.slice(0,10)}</time></small>
        </div>)}
        {details.morePayouts&&<small>Only the first page of test payouts is shown.</small>}
      </details>
    </>}
  </>;
}
