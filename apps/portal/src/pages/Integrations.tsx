import type { IntegrationConnection } from "@lumin/contracts";
import { Link } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { PageHeader } from "../components/ui";
import { getTenant, listIntegrations } from "../data/api";
import { KitCard, KitPill } from "./platform/kit";
import "./platform/owner-pages.css";

const PROVIDER_LABELS: Record<string, string> = {
  mock: "Mock Provider", stripe: "Stripe", mercado_pago: "Mercado Pago", mollie: "Mollie",
  google_calendar: "Google Calendar", email_smtp: "Email (SMTP)", sms_gateway: "SMS Gateway", custom_endpoint: "Custom Endpoint",
};
const STATES = { not_connected: "Not connected", connected: "Connected (demo)", error: "Error", revoked: "Revoked" } as const;
const CAPABILITIES = { payment: "Payments", calendar: "Calendar", notification: "Communications", webhook: "Developer access" } as const;
const GROUPS = [
  { title: "Payments", icon: "wallet", description: "Collect payment at checkout.", kind: "payment" },
  { title: "Calendar", icon: "calendar", description: "Sync bookings to a calendar.", kind: "calendar" },
  { title: "Communications", icon: "mail", description: "Email and SMS adapters.", kind: "notification" },
  { title: "Website", icon: "globe", description: "Preview the booking form for your website.", kind: null },
  { title: "Developer access", icon: "send", description: "Send booking events to your systems.", kind: "webhook" },
] as const;

function name(row: IntegrationConnection) { return PROVIDER_LABELS[row.provider] ?? row.provider; }
function badge(row: IntegrationConnection) {
  return <KitPill tone={row.status === "error" || row.status === "revoked" ? "amber" : "grey"}>{STATES[row.status]}</KitPill>;
}
function checkTime(row: IntegrationConnection, format: Intl.DateTimeFormat) {
  return row.lastCheckAt ? <time dateTime={row.lastCheckAt}>{format.format(new Date(row.lastCheckAt))}</time> : "Not verified";
}

export function IntegrationsPage() {
  const { ctx, store } = usePortal();
  const connections = listIntegrations(ctx, store);
  const format = new Intl.DateTimeFormat("en-US", { timeZone: getTenant(ctx, store).timezone, dateStyle: "medium", timeStyle: "short" });
  // A provider that serves several groups (the mock adapter) gets the group in its disclosure name.
  const names = connections.map(name);
  const repeated = new Set(names.filter((label, index) => names.indexOf(label) !== index));

  return (
    <div className="owp">
      <PageHeader title="Integrations" subtitle="Review provider adapters and their recorded connection state.">
        <Link className="kit-btn" to="/settings#operations">Back to settings</Link>
      </PageHeader>
      <p className="owp-scope" role="note">Local demo · No external accounts are authorized or verified from this workspace.</p>
      <div className="owp-integration-layout">
        <div className="owp-connection-groups" role="group" aria-label="Provider connections">
          {GROUPS.map(group => {
            const rows = connections.filter(row => row.kind === group.kind);
            return <KitCard key={group.title} icon={group.icon} title={group.title} description={group.description}>
              {rows.length ? <div className="integration-grid">{rows.map(row => (
                <article key={row.id} className="integration-card">
                  <div className="integration-top"><h3>{name(row)}</h3>{badge(row)}</div>
                  <details className="owp-details">
                    <summary aria-label={`View details for ${name(row)}${repeated.has(name(row)) ? ` (${group.title})` : ""}`}>View details</summary>
                    <dl className="owp-pairs">
                      <div><dt>Authorization scope</dt><dd>Not recorded</dd></div>
                      <div><dt>Account label</dt><dd>Not recorded</dd></div>
                      <div><dt>Last verified</dt><dd>{checkTime(row, format)}</dd></div>
                      {row.lastError && <div><dt>Recorded issue</dt><dd>{row.lastError}</dd></div>}
                    </dl>
                  </details>
                </article>
              ))}</div> : <div className="owp-empty">
                <strong>No {group.title.toLowerCase()} integration configured</strong>
                {group.kind === null && <p><Link to="/embed">Open Booking Form</Link></p>}
              </div>}
            </KitCard>;
          })}
        </div>
        <KitCard icon="shield" title="Connection health" description="Recorded demo evidence only; this does not run a provider health check.">
          {connections.length ? <div className="table-wrap" tabIndex={0} role="region" aria-label="Connection health table">
            <table className="data-table">
              <thead><tr><th scope="col">Provider</th><th scope="col">Capability</th><th scope="col">State</th><th scope="col">Last verified</th></tr></thead>
              <tbody>{connections.map(row => <tr key={row.id}>
                <th scope="row">{name(row)}</th><td>{CAPABILITIES[row.kind]}</td><td>{badge(row)}</td><td>{checkTime(row, format)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p role="status">No connection records in this workspace.</p>}
        </KitCard>
      </div>
    </div>
  );
}
