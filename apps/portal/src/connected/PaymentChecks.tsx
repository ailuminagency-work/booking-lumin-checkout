import { useState } from "react";
import { Link } from "react-router-dom";
import type { PaymentConnectionReason, PaymentProcessors } from "@lumin/contracts";
import { PortalIcon } from "../components/icons";
import { processorLabels, processorName } from "./processor-labels";
import { providerStateLabel } from "./ProviderEditor";
import type { PaymentOverview } from "./usePaymentOverview";

export type Processor = PaymentProcessors["processors"][number];
export const linkedOrPending = (row: Processor) => !["DISCONNECTED", "NOT_CONNECTED"].includes(row.status);
export const observed = (value?: string | null) => value ? <time dateTime={value}>{new Date(value).toLocaleString()}</time> : "No recorded check";
const reasons: Record<PaymentConnectionReason,string> = {
  charges_disabled:"Charges disabled", payouts_disabled:"Payouts disabled", account_rejected:"Account rejected",
  credentials_invalid:"Review account access", onboarding_incomplete:"Setup incomplete",
  requirements_past_due:"Merchant information overdue",
};

export function Status({row}: {row:Processor}) {
  return <span className="pw-pill" data-tone={row.status==="CONNECTED"?"ok":linkedOrPending(row)?"warn":"neutral"}>
    {row.status==="AUTHORIZING"?"Authorization pending":providerStateLabel[row.status]}
  </span>;
}

export function ReadNotice({facts}: {facts:PaymentOverview}) {
  if (facts.denied) return <p role="alert" className="pw-note">Sign in with an authorized owner account to review provider settings.</p>;
  if (facts.busy) return <p role="status" className="pw-note"><span className="pw-spin" /> Checking saved payment settings…</p>;
  const unknown = facts.catalog?.processors.some(row => row.status==="UNKNOWN");
  if (facts.catalog && !unknown) return null;
  const prior = facts.previousCatalog?.processors.filter(row => row.checkedAt && linkedOrPending(row) && row.status!=="UNKNOWN");
  return <div className="pw-note pw-warning" role="status">
    <strong>{facts.cancelled?"Checks cancelled":facts.errors.catalog==="unsupported"?"Provider setup unavailable":
      facts.errors.catalog==="stale"?"Saved check expired":"Connection status unknown"}</strong>
    <p>{facts.errors.catalog==="unsupported"?"This workspace does not provide processor setup. Contact your administrator.":
      "Check the saved status before starting setup. If this continues, share redacted diagnostics with support."}</p>
    {prior?.map(row => <p key={row.id}>Previous observation · {processorLabels[row.id]} · {providerStateLabel[row.status]} · {observed(row.checkedAt)}</p>)}
    <button className="btn btn-secondary" onClick={facts.refresh}>Retry check</button>
  </div>;
}

export function SavedChecks({facts}: {facts: PaymentOverview}) {
  return <>
    <h3>Last saved observations</h3>
    <p>These checks can be older than the current account status. They do not establish live readiness.</p>
    {facts.connections?.length===0 && <p>No connection observations recorded.</p>}
    {!facts.connections && <p>Connection history · {facts.errors.connections ?? "Unavailable"}</p>}
    {facts.connections?.map(row => <div className="pw-item" key={row.provider}>
      <strong>{row.provider==="staging_mock"?"Simulator":processorName(row.provider)??"Other processor"}</strong>
      <p>{row.health==="chargeable"?"Charges and payouts enabled at last check":
        row.health==="degraded"?"Restricted":row.health==="blocked"?"Blocked":"Not connected"}
        {row.blockedReason && " · "+reasons[row.blockedReason]}</p>
      <small>{row.onboardingComplete?"Onboarding complete":"Onboarding incomplete"} · {observed(row.lastObservedAt)}</small>
    </div>)}
    {facts.provider && <div className="pw-item"><strong>Test merchant simulator · {providerStateLabel[facts.provider.status]}</strong>
      <p>{facts.provider.capabilities.join(" · ") || "No capabilities verified"} · {observed(facts.provider.checkedAt)}</p></div>}
  </>;
}

// Explicit allowlist. Do not serialize the client, server payloads, profile or record data.
export function SupportCopy({facts, demo}: {facts:PaymentOverview;demo:boolean}) {
  const [result,setResult] = useState<{text:string;copied:boolean}>();
  const report = JSON.stringify({
    area:"Payments", environment: demo?"demo":"staging", readAt:facts.readAt,
    catalog:facts.errors.catalog ?? (facts.catalog?"received":"unavailable"),
    processors:facts.catalog?.processors.map(({id,status,checkedAt})=>({id,status,checkedAt})),
    history:facts.errors.connections ?? (facts.connections?"received":"unavailable"),
    profile:facts.errors.profile ?? (facts.profile?"received":"unavailable"),
    webhook:"unobserved",
  },null,2);
  async function copy() {
    try { await navigator.clipboard.writeText(report); setResult({text:report,copied:true}); }
    catch { setResult({text:report,copied:false}); }
  }
  return <div>
    <button className="btn btn-secondary" onClick={copy} disabled={facts.busy}><PortalIcon name="copy" size={16}/> Copy redacted details</button>
    {result?.text===report && (result.copied?<p role="status">Redacted details copied.</p>:
      <label>Copy these details manually<textarea readOnly rows={6} value={report} onFocus={event=>event.target.select()}/></label>)}
  </div>;
}

export function Diagnostics({facts,demo,snapshotAt,attention,transactions}: {
  facts:PaymentOverview;demo:boolean;snapshotAt?:string;attention?:boolean;transactions:string;
}) {
  return <>
    <p>Read-only checks · {demo?"Local demo":"Test environment"}</p>
    {demo ? <p className="pw-note">Provider checks require a connected business. Demo previews use local booking data.</p> : <>
      <ReadNotice facts={facts}/>
      <div className="pw-actions">
        {facts.busy ? <button className="btn btn-secondary" onClick={facts.cancel}>Cancel checks</button> :
          <button className="btn btn-primary" onClick={facts.refresh}>Run checks</button>}
        {facts.readAt && <small role="status">Partial results · Read {observed(facts.readAt)}</small>}
      </div>
      <section className="pw-box">
        <h3>Processor access</h3>
        {facts.catalog?.processors.map(row=><div className="pw-row" key={row.id}>
          <div><strong>{processorLabels[row.id]}</strong><small>{observed(row.checkedAt)}</small></div>
          <Status row={row}/>
        </div>)}
        <p>Business settings · {facts.profile?"Read successfully":facts.errors.profile??"Unavailable"}</p>
        <p>Webhook delivery · No event history available</p>
        <p>Booking snapshot · {snapshotAt?observed(snapshotAt):"Unavailable"}</p>
        <p>Open an individual record to compare booking and payment amounts. Settlement is unverified.</p>
        <Link to={transactions}>{attention?"Review transactions and payment attention":"Review transactions"}</Link>
      </section>
      {facts.readAt && <SavedChecks facts={facts}/>}
    </>}
    <SupportCopy facts={facts} demo={demo}/>
  </>;
}
