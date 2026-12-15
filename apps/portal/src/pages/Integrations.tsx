import type { IntegrationKind } from "@lumin/contracts";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import { listIntegrations } from "../data/api";
import "./platform/owner-pages.css";

const KIND_META: Record<IntegrationKind, { title: string; blurb: string }> = {
  payment: { title: "Payment", blurb: "Charge customers at checkout." },
  calendar: { title: "Calendar", blurb: "Sync confirmed bookings to a calendar." },
  notification: { title: "Communications", blurb: "Email / SMS confirmations and reminders." },
  webhook: { title: "Developer access", blurb: "Push booking events to your own systems." },
};

const PROVIDER_LABELS: Record<string, string> = {
  mock: "Mock Provider",
  stripe: "Stripe",
  mercado_pago: "Mercado Pago",
  mollie: "Mollie",
  google_calendar: "Google Calendar",
  email_smtp: "Email (SMTP)",
  sms_gateway: "SMS Gateway",
  custom_endpoint: "Custom Endpoint",
};

/** Groups per the owner integrations reference: payments, calendar, communications, website, developer access. */
const GROUPS: Array<{ title: string; blurb: string; kinds: IntegrationKind[] }> = [
  { title: "Payments", blurb: "Charge customers at checkout.", kinds: ["payment"] },
  { title: "Calendar", blurb: "Sync confirmed bookings to a calendar.", kinds: ["calendar"] },
  { title: "Communications", blurb: "Email and SMS confirmations and reminders.", kinds: ["notification"] },
  { title: "Website", blurb: "Publish or embed on your own website.", kinds: [] },
  { title: "Developer access", blurb: "Push booking events to your own systems.", kinds: ["webhook"] },
];

export function IntegrationsPage() {
  const { ctx, store } = usePortal();
  const connections = listIntegrations(ctx, store);

  return (
    <div className="owp">
      <PageHeader
        title="Integrations"
        subtitle="Approved provider adapters and their connection health."
      />
      <p className="note-banner" role="note">
        Every connection starts NOT CONNECTED — no inherited credentials, ever. Connections are enabled after
        security gates pass. Development runs entirely on mock providers.
      </p>

      {GROUPS.map(group => {
        const groupConnections = group.kinds.length
          ? connections.filter(c => group.kinds.includes(c.kind))
          : [];
        return (
          <section key={group.title} className="panel" aria-label={`${group.title} integrations`}>
            <div className="panel-header">
              <h2>{group.title}</h2>
              <span className="muted">{group.blurb}</span>
            </div>
            {groupConnections.length ? (
              <div className="integration-grid">
                {groupConnections.map(c => (
                  <article key={c.id} className="integration-card">
                    <div className="integration-top">
                      <h3>{PROVIDER_LABELS[c.provider] ?? c.provider}</h3>
                      <span className={`pill pill-${c.status}`}>
                        {c.status === "not_connected" ? "Not connected" : c.status}
                      </span>
                    </div>
                    {c.provider === "mock" ? (
                      <p className="muted">Built-in development provider — nothing to connect.</p>
                    ) : (
                      <p className="muted">Connects per-tenant; credentials never reach the browser.</p>
                    )}
                    {c.provider === "mock" ? (
                      <span className="pill pill-used">Used in development</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled
                        aria-disabled="true"
                        title="Connections are enabled after security gates pass"
                      >
                        Connect
                      </button>
                    )}
                    <details className="owp-details">
                      <summary>View details</summary>
                      <dl className="owp-pairs" style={{ marginTop: 8 }}>
                        <div>
                          <dt>Scope</dt>
                          <dd>No authorization granted</dd>
                        </div>
                        <div>
                          <dt>Account label</dt>
                          <dd>Not available — no credentials stored</dd>
                        </div>
                        <div>
                          <dt>Last verified</dt>
                          <dd>Never verified</dd>
                        </div>
                      </dl>
                    </details>
                  </article>
                ))}
              </div>
            ) : (
              <div className="owp-empty" role="status">
                <strong>No {group.title.toLowerCase()} integration configured</strong>
                <p>
                  This workspace has no {group.title.toLowerCase()} adapter to connect. A supported provider
                  appears here only when it is offered for this workspace.
                </p>
              </div>
            )}
          </section>
        );
      })}

      <section className="panel" aria-labelledby="integration-health-heading">
        <div className="panel-header">
          <h2 id="integration-health-heading">Connection health</h2>
          <span className="muted">Recorded verification evidence only.</span>
        </div>
        <p className="owp-note" style={{ marginTop: 0 }}>
          A connection is reported healthy only with authoritative provider readback. No connection has been
          verified in this workspace.
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Capability</th>
                <th scope="col">State</th>
                <th scope="col">Last verified</th>
              </tr>
            </thead>
            <tbody>
              {connections.map(c => (
                <tr key={c.id}>
                  <th scope="row">{PROVIDER_LABELS[c.provider] ?? c.provider}</th>
                  <td>{KIND_META[c.kind].title}</td>
                  <td>
                    <span className={`pill pill-${c.status}`}>
                      {c.status === "not_connected" ? "Not connected" : c.status}
                    </span>
                  </td>
                  <td>{c.lastCheckAt ? c.lastCheckAt : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
