import { Link } from "react-router-dom";
import type { TenantRole } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listIntegrations } from "../../data/api";
import { instantLabel } from "../../connected/calendar-time";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 28 — Booking Lumin Operator AI. Persistent intelligence and
 * controlled execution over the existing domain APIs. Honest state: no
 * operator capability is connected, so no assistant runs here, nothing is
 * proposed or executed, and no simulated conversation is offered. The
 * evidence ledger below reads the workspace it actually has — tenant profile,
 * role, data snapshot and integration connection records — and the manual
 * screens stay available for the same domain operations.
 */

const ROLE_LABELS: Record<TenantRole, string> = {
  BUSINESS_OWNER: "Business owner",
  BUSINESS_STAFF: "Business staff",
};

/** Manual equivalents of the operations an allowlisted action would perform. */
const MANUAL_SCREENS = [
  { to: "/bookings", label: "Bookings", note: "Review requests and progress booking states." },
  { to: "/calendar", label: "Calendar", note: "See scheduled slots and the availability behind them." },
  { to: "/payments", label: "Payments", note: "Review the payment reference attached to a booking." },
  { to: "/services", label: "Services", note: "Review the offerings and prices an action would touch." },
] as const;

/** Every step of an operator action, and what each one currently needs. */
const ACTION_PATH = [
  { step: "Review proposed change", detail: "Exact action, target, consequences, scope and evidence.", status: "Needs operator service" },
  { step: "Owner approval", detail: "Explicit authorization by the workspace owner before any call.", status: "Needs operator service" },
  { step: "Readback", detail: "Server receipt read back before any result is shown.", status: "Needs operator service" },
] as const;

export function OperatorPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const integrations = listIntegrations(ctx, store);
  const connected = integrations.filter(connection => connection.status === "connected").length;
  return <div className="owp">
    <LxHeader title="Booking Lumin Operator AI" subtitle="Operator service status, workspace context and the manual screens to use instead." eyebrow="Workspace / Operator">
      <Link className="owp-link-button" to="/bookings">
        <PortalIcon name="bookings" size={15} />Open manual bookings
      </Link>
    </LxHeader>
    <p className="owp-scope" role="note">Missing capability · the operator service is not connected. No assistant runs in this workspace.</p>

    <div className="owp-operator">
      <div>
        <section className="lx-panel" aria-labelledby="operator-conversation-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="sparkles" size={19} /></span>
            <div>
              <h2 id="operator-conversation-heading">Operator conversation</h2>
              <p>Explicit mode, server readback and evidence</p>
            </div>
            <LxPill tone="red">Not available</LxPill>
          </header>
          <p className="owp-mode" role="note">
            <PortalIcon name="lock" size={15} />
            <span><strong>Mode: read-only preview.</strong> No conversation, proposal, approval or execution authority is connected, so nothing here can change a booking, payment or configuration.</span>
          </p>
          <div className="owp-empty center" role="status">
            <PortalIcon name="message" size={28} />
            <strong>No operator conversation</strong>
            <p>The operator capability is not connected, so no assistant responds here. Requests are not accepted and nothing is drafted, configured or executed. Manual portal features are unchanged.</p>
          </div>
          <p className="owp-note">A conversation with send and stop controls appears only when an operator interface is connected and authorized. Read-only explanations stay distinct from any future draft, configure or execute authority.</p>
        </section>

        <section className="lx-panel" aria-labelledby="operator-manual-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="bookings" size={19} /></span>
            <div>
              <h2 id="operator-manual-heading">Manual screens</h2>
              <p>The same domain operations, performed by you</p>
            </div>
          </header>
          <ul className="owp-links">
            {MANUAL_SCREENS.map(screen => <li key={screen.to}>
              <span><strong>{screen.label}</strong><small>{screen.note}</small></span>
              <Link to={screen.to}>Open</Link>
            </li>)}
          </ul>
          <p className="owp-note">Manual portal functionality is unchanged and uses the existing domain APIs. These screens are the supported way to act while no operator capability is connected.</p>
        </section>
      </div>
      <div>
        <section className="lx-panel" aria-labelledby="operator-context-heading">
          <header className="owp-panel-head">
            <div>
              <h2 id="operator-context-heading">Context and evidence</h2>
              <p>Business, resource, mode and authority</p>
            </div>
          </header>
          <dl className="owp-pairs">
            <div><dt>Business</dt><dd>{tenant.name}</dd></div>
            <div><dt>Workspace role</dt><dd>{ROLE_LABELS[ctx.role]}</dd></div>
            <div><dt>Resource</dt><dd>Not available</dd></div>
            <div><dt>Mode</dt><dd>Read-only preview</dd></div>
            <div><dt>Authority</dt><dd>None authorized</dd></div>
            <div><dt>Operator service</dt><dd>Not connected</dd></div>
            <div><dt>Provider connections</dt><dd>{connected} of {integrations.length} connected</dd></div>
            <div><dt>Action allowlist</dt><dd>None allowlisted</dd></div>
            <div><dt>Risk policy</dt><dd>None configured</dd></div>
            <div><dt>Data snapshot</dt><dd>{instantLabel(store.now, tenant.timezone)}</dd></div>
          </dl>
          <Link to="/integrations">Review provider connections</Link>
          <p className="owp-note">No operator action is allowlisted for this workspace, and no risk policy or permission has been granted. Provider connections and the data snapshot are read from this workspace; they are not an operator capability.</p>
        </section>
        <section className="lx-panel" aria-labelledby="operator-proposal-heading">
          <header className="owp-panel-head">
            <div>
              <h2 id="operator-proposal-heading">Proposed action</h2>
              <p>Exact target, consequences, scope and evidence</p>
            </div>
          </header>
          <div className="owp-empty" role="status">
            <strong>No proposal</strong>
            <p>Proposed actions, owner approval, rejection and execution require the connected operator capability. No action is proposed or authorized in this workspace.</p>
          </div>
          <details className="demo-guide"><summary>How proposal approval works</summary>
          <ul className="lx-list">
            {ACTION_PATH.map(step => <li className="lx-row" key={step.step}>
              <span className="lx-row-main"><strong>{step.step}</strong><small>{step.detail}</small></span>
              <LxPill tone="grey">{step.status}</LxPill>
            </li>)}
          </ul>
          <p className="owp-note">Ambiguous request, failed action and stale proposal states are not reachable here: no request is accepted and no proposal is stored. No direct SQL, invented fact, unapproved send, payment or booking state override is offered.</p></details>
        </section>
      </div>
    </div>
  </div>;
}
