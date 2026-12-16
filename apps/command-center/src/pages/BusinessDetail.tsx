import { Link, useParams } from "react-router-dom";
import { Chart } from "../components/Chart";
import { Unavailable } from "../components/PageKit";
import { failuresForTenant, months, shortMonthLabel, tenantDetail } from "../data/api";
import { formatCount, formatDate, formatTimestamp, usd } from "../lib/format";

/**
 * COMMAND 03 — Business record.
 *
 * Everything on this screen comes from the recorded aggregate dataset for
 * this tenant. Panels the dataset cannot back (per-tenant provider health,
 * support cases, entitlement records) say so explicitly instead of showing
 * sample values.
 */
export default function BusinessDetail() {
  const { businessId } = useParams<{ businessId: string }>();
  const detail = businessId ? tenantDetail(businessId) : null;

  if (!detail) {
    return (
      <section aria-labelledby="business-notfound-heading" className="page-header">
        <h1 id="business-notfound-heading">Business not found</h1>
        <p className="page-subtitle">
          No business record matches this reference. It may have been removed, or the identifier is
          invalid.
        </p>
        <p>
          <Link className="link" to="/businesses">
            Back to the business directory
          </Link>
        </p>
      </section>
    );
  }

  const { tenant } = detail;
  const failures = failuresForTenant(tenant.id);
  const labels = months().map(shortMonthLabel);

  return (
    <section aria-labelledby="business-detail-heading">
      <header className="page-header">
        <p className="page-eyebrow">
          <Link className="link" to="/businesses">
            Business directory
          </Link>{" "}
          / {tenant.slug}
        </p>
        <h1 id="business-detail-heading">{tenant.name}</h1>
        <p className="page-subtitle">
          Recorded usage aggregates for this business — no customer records are included.
        </p>
      </header>

      <div className="detail-layout">
        <div className="detail-main">
          <article className="panel">
            <h2 className="panel-title">Identity</h2>
            <dl className="kv-list">
              <div className="kv-row">
                <dt>Business ID</dt>
                <dd>
                  <code className="code-chip">{tenant.id}</code>
                </dd>
              </div>
              <div className="kv-row">
                <dt>Profile</dt>
                <dd>{tenant.slug}</dd>
              </div>
              <div className="kv-row">
                <dt>Status</dt>
                <dd>
                  <span className={`pill pill-${tenant.status === "active" ? "ok" : "muted"}`}>
                    <span className="pill-dot" aria-hidden="true" />
                    {tenant.status}
                  </span>
                </dd>
              </div>
              <div className="kv-row">
                <dt>Created</dt>
                <dd>{formatDate(tenant.joinedAt)}</dd>
              </div>
              <div className="kv-row">
                <dt>Currency</dt>
                <dd>{tenant.currency}</dd>
              </div>
              <div className="kv-row">
                <dt>Plan</dt>
                <dd>
                  {usd(tenant.planMinorUnits)} / month ·{" "}
                  <Link
                    className="link"
                    to={`/subscriptions?business=${encodeURIComponent(tenant.id)}`}
                    aria-label={`Subscription record for ${tenant.name}`}
                  >
                    Open subscription
                  </Link>
                </dd>
              </div>
            </dl>
          </article>

          <article className="panel">
            <h2 className="panel-title">Operational summary</h2>
            <div className="tile-grid tile-grid-tight">
              <article className="tile">
                <h3 className="tile-label">Bookings (latest month)</h3>
                <p className="tile-value">{formatCount(detail.bookings30d)}</p>
                <p className="tile-caption">recorded in {labels[labels.length - 1]}</p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Bookings (12mo)</h3>
                <p className="tile-value">{formatCount(detail.bookings12mo)}</p>
                <p className="tile-caption">trailing 12 recorded months</p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Merchant volume (12mo)</h3>
                <p className="tile-value">{usd(detail.gmv12moMinorUnits)}</p>
                <p className="tile-caption">GMV — not Lumin revenue</p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Cancellations (12mo)</h3>
                <p className="tile-value">{formatCount(detail.cancellations12mo)}</p>
                <p className="tile-caption">
                  {detail.bookings12mo === 0
                    ? "—"
                    : `${((detail.cancellations12mo / detail.bookings12mo) * 100).toFixed(1)}% of bookings`}
                </p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Refunds (12mo)</h3>
                <p className="tile-value">{formatCount(detail.refunds12mo)}</p>
                <p className="tile-caption">
                  {detail.bookings12mo === 0
                    ? "—"
                    : `${((detail.refunds12mo / detail.bookings12mo) * 100).toFixed(1)}% of bookings`}
                </p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Provider status</h3>
                <p className="tile-value">
                  <Unavailable reason="Provider health is recorded platform-wide, not per business." />
                </p>
                <p className="tile-caption">no per-business connection records</p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Usage</h3>
                <p className="tile-value">
                  {formatCount(detail.bookings12mo)} bookings
                </p>
                <p className="tile-caption">
                  <Link
                    className="link"
                    to={`/usage?business=${encodeURIComponent(tenant.id)}`}
                    aria-label={`Usage for ${tenant.name}`}
                  >
                    Open usage
                  </Link>{" "}
                  — scoped to this business
                </p>
              </article>
              <article className="tile">
                <h3 className="tile-label">Open support cases</h3>
                <p className="tile-value">
                  <Unavailable reason="Support case records are not part of this dataset." />
                </p>
                <p className="tile-caption">no support backend connected</p>
              </article>
            </div>
          </article>

          <article className="panel">
            <h2 className="panel-title">Monthly bookings</h2>
            <Chart
              variant="bar"
              labels={labels}
              series={[
                { name: "Bookings", values: detail.monthly.map((m) => m.bookings), color: "#5b3df5" },
              ]}
              ariaLabel={`Bar chart of monthly bookings for ${tenant.name} over the last 12 recorded months, latest ${detail.bookings30d}`}
            />
          </article>

          <article className="panel">
            <h2 className="panel-title">Business-scoped events</h2>
            <p className="panel-note">
              Recorded operational events naming this business — references only, never customer
              identity. This is the operational event feed, not an administrative audit log.
            </p>
            {failures.length === 0 ? (
              <p className="empty-state">No recorded events name this business.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time (UTC)</th>
                      <th>Event</th>
                      <th>Code</th>
                      <th>Booking ref</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {failures.map((f) => (
                      <tr key={f.id} className={`sev-row-${f.severity}`}>
                        <td>{formatTimestamp(f.timestamp)}</td>
                        <td>{f.kind.replace(/_/g, " ")}</td>
                        <td>
                          <code className="code-chip">{f.code}</code>
                        </td>
                        <td>{f.bookingReference ?? "—"}</td>
                        <td>
                          <span className={`pill sev-${f.severity}`}>
                            <span className="pill-dot" aria-hidden="true" />
                            {f.severity}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </div>

        <aside className="detail-side">
          <article className="panel">
            <h2 className="panel-title">Administrative context</h2>
            <ul className="context-list">
              <li>
                <span>Subscription</span>
                <span className="context-value">
                  {usd(tenant.planMinorUnits)} / month ·{" "}
                  <Link
                    className="link"
                    to={`/subscriptions?business=${encodeURIComponent(tenant.id)}`}
                    aria-label={`Subscription record for ${tenant.name}`}
                  >
                    Open
                  </Link>
                </span>
                <span className="context-note">
                  Opens the subscription directory scoped to this business. Plan assignment is
                  recorded; billing is not connected in this dataset.
                </span>
              </li>
              <li>
                <span>Usage</span>
                <span className="context-value">
                  <Link
                    className="link"
                    to={`/usage?business=${encodeURIComponent(tenant.id)}`}
                    aria-label={`Usage for ${tenant.name}`}
                  >
                    Open
                  </Link>
                </span>
                <span className="context-note">
                  Opens the recorded usage counters scoped to this business.
                </span>
              </li>
              <li>
                <span>Integration health</span>
                <span className="context-value">
                  <Link className="link" to="/integrations">
                    Open
                  </Link>
                </span>
                <span className="context-note">
                  Recorded platform-wide — no per-business connection records exist, so this link
                  carries no business scope.
                </span>
              </li>
              <li>
                <span>Audit</span>
                <span className="context-value">
                  <Link className="link" to={`/audit?business=${encodeURIComponent(tenant.id)}`}>
                    Open
                  </Link>
                </span>
                <span className="context-note">
                  {failures.length > 0
                    ? `Recorded operational events for ${tenant.name}.`
                    : "Recorded operational event feed, scoped by its own filters. No recorded event names this business."}
                </span>
              </li>
              <li>
                <span>Support cases</span>
                <span className="context-value">
                  <Unavailable reason="Support case records are not part of this dataset." />
                </span>
                <span className="context-note">
                  There is no connected support backend, so no case workflow is available.
                </span>
              </li>
            </ul>
          </article>
          <article className="panel">
            <h2 className="panel-title">Scope</h2>
            <p className="panel-note">
              Admin scope: platform staff reading aggregates. No tenant impersonation and no direct
              tenant edits exist in this Command Center.
            </p>
          </article>
        </aside>
      </div>
    </section>
  );
}
