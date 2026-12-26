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
  { title: "Payments", icon: "wallet", description: "Review payment references linked to bookings.", kind: "payment", to: "/payments", action: "Open payment register" },
  { title: "Calendar", icon: "calendar", description: "Review bookings on your workspace calendar.", kind: "calendar", to: "/calendar", action: "Open calendar" },
  { title: "Communications", icon: "mail", description: "Review email and SMS adapters and message templates.", kind: "notification", to: "/communications", action: "Open Communications" },
  { title: "Website", icon: "globe", description: "Preview the booking form for your website.", kind: null, to: "/embed", action: "Open Booking Form" },
  { title: "Developer access", icon: "send", description: "Inspect recorded events in Communications. This demo cannot send webhooks.", kind: "webhook", to: "/communications", action: "Review recorded events" },
] as const;

function name(row: IntegrationConnection) { return PROVIDER_LABELS[row.provider] ?? row.provider; }
function badge(row: IntegrationConnection) {
  return <KitPill tone={row.status === "error" || row.status === "revoked" ? "amber" : "grey"}>{STATES[row.status]}</KitPill>;
}
function checkTime(row: IntegrationConnection, format: Intl.DateTimeFormat) {
  if (!row.lastCheckAt || !Number.isFinite(Date.parse(row.lastCheckAt))) return "Not verified";
  return <>{row.status !== "connected" && "Not verified · Last check "}<time dateTime={row.lastCheckAt}>{format.format(new Date(row.lastCheckAt))}</time></>;
}

export function IntegrationsPage() {
  const { ctx, store } = usePortal();
  const connections = listIntegrations(ctx, store);
  const timeZone = getTenant(ctx, store).timezone;
  const format = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" });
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
            return <KitCard key={group.title} icon={group.icon} title={group.title} description={group.description}
              footer={<Link to={group.to}>{group.action}</Link>}>
              {rows.length ? <div className="integration-grid">{rows.map(row => (
                <article key={row.id} className="integration-card">
                  <div className="integration-top"><h3>{name(row)}</h3>{badge(row)}</div>
                  <details className="owp-details">
                    <summary aria-label={`View details for ${name(row)}${repeated.has(name(row)) ? ` (${group.title})` : ""}`}>View details</summary>
                    <dl className="owp-pairs">
                      <div><dt>Capability</dt><dd>{CAPABILITIES[row.kind]}</dd></div>
                      <div><dt>Adapter</dt><dd><code>{row.provider}</code></dd></div>
                      <div><dt>Last verified</dt><dd>{checkTime(row, format)}</dd></div>
                      {row.lastError && <div><dt>Recorded issue</dt><dd>{row.lastError}</dd></div>}
                    </dl>
                  </details>
                </article>
              ))}</div> : <div className="owp-empty">
                <strong>No {group.title.toLowerCase()} integration configured</strong>
              </div>}
            </KitCard>;
          })}
        </div>
        <KitCard icon="shield" title="Connection health" description={`Recorded demo status in ${timeZone}. No provider checks run here.`}>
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
