import { PortalIcon } from "../../components/icons";
import { usePortal } from "../../components/PortalProvider";
import { getTenant } from "../../data/api";
import { LxHeader, LxPill } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 28 — Booking Lumin Operator AI. Persistent intelligence and
 * controlled execution over the existing domain APIs. Honest state: no
 * operator capability is connected, so no assistant runs here, nothing is
 * proposed or executed, and no simulated conversation is offered. Manual
 * portal features are unchanged.
 */
export function OperatorPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  return <div className="owp">
    <LxHeader title="Booking Lumin Operator AI" subtitle="Persistent intelligence and controlled execution over the existing domain APIs." eyebrow="Workspace / Operator" />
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
          <div className="owp-empty center" role="status">
            <PortalIcon name="message" size={28} />
            <strong>No operator conversation</strong>
            <p>The operator capability is not connected, so no assistant responds here. Requests are not accepted and nothing is drafted, configured or executed. Manual portal features are unchanged.</p>
          </div>
          <p className="owp-note">A conversation with send and stop controls appears only when an operator interface is connected and authorized. Read-only explanations stay distinct from any future draft, configure or execute authority.</p>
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
            <div><dt>Resource</dt><dd>Not available</dd></div>
            <div><dt>Mode</dt><dd>Read-only preview</dd></div>
            <div><dt>Authority</dt><dd>None authorized</dd></div>
          </dl>
          <p className="owp-note">No operator action is allowlisted for this workspace, and no risk policy or permission has been granted.</p>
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
        </section>
      </div>
    </div>
  </div>;
}
