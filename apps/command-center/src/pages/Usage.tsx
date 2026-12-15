import { Link } from "react-router-dom";
import { Unavailable } from "../components/PageKit";
import { activeTenantCount, apiUsageTotals, bookingStateTotals, tenantBreakdown } from "../data/api";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 08 — Usage & limits.
 *
 * Recorded usage: platform-wide API traffic and per-business booking volume.
 * Limits, quotas, and per-business API counters do not exist in this dataset —
 * unknown counters are shown as unavailable, never as zero. No quota change
 * controls exist because no limit definitions exist.
 */
export default function Usage() {
  const api = apiUsageTotals();
  const states = bookingStateTotals();
  const breakdown = [...tenantBreakdown()].sort((a, b) => b.bookings12mo - a.bookings12mo);

  return (
    <section aria-labelledby="usage-heading">
      <header className="page-header">
        <h1 id="usage-heading">Usage &amp; limits</h1>
        <p className="page-subtitle">
          Recorded usage counters over the trailing 12 months — capability limits are not defined in
          this dataset.
        </p>
      </header>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">API requests (12mo)</h2>
          <p className="tile-value">{formatCount(api.requests)}</p>
          <p className="tile-caption">platform-wide recorded traffic</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">API errors (12mo)</h2>
          <p className="tile-value">{formatCount(api.errors)}</p>
          <p className="tile-caption">
            {api.requests === 0 ? "—" : `${((api.errors / api.requests) * 100).toFixed(2)}% of requests`}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Active businesses</h2>
          <p className="tile-value">{formatCount(activeTenantCount())}</p>
          <p className="tile-caption">recorded status in the latest month</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Bookings (12mo)</h2>
          <p className="tile-value">{formatCount(states.total)}</p>
          <p className="tile-caption">
            {formatCount(states.cancelled)} cancelled · {formatCount(states.refunded)} refunded
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Limit warnings</h2>
          <p className="tile-value">
            <Unavailable reason="No meter limits or quota definitions are recorded, so no warning can be raised." />
          </p>
          <p className="tile-caption">not tracked in this dataset</p>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Usage by business</h2>
        <p className="panel-note">
          Booking volume is recorded per business. API usage is recorded only platform-wide, so
          per-business API counters are marked unavailable rather than shown as zero.
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Business</th>
                <th className="num">Bookings (12mo)</th>
                <th className="num">Merchant volume (12mo)</th>
                <th className="num">API usage</th>
                <th>State</th>
                <th>Record</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map((row) => (
                <tr key={row.tenant.id}>
                  <td>{row.tenant.name}</td>
                  <td className="num">{formatCount(row.bookings12mo)}</td>
                  <td className="num">{usd(row.gmv12moMinorUnits)}</td>
                  <td className="num">
                    <Unavailable reason="API counters are recorded platform-wide, not per business." />
                  </td>
                  <td>
                    <span className={`pill pill-${row.tenant.status === "active" ? "ok" : "muted"}`}>
                      <span className="pill-dot" aria-hidden="true" />
                      {row.tenant.status}
                    </span>
                  </td>
                  <td>
                    <Link className="link" to={`/businesses/${row.tenant.id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <article className="panel">
        <h2 className="panel-title">Limit definitions</h2>
        <p className="panel-note">
          No booking quotas, API limits, alert thresholds, or reset periods are defined in this
          dataset, so no limit can be reviewed or changed here. Quota changes would require an
          authorized entitlement workflow that does not exist in this Command Center.
        </p>
        <ul className="context-list">
          <li>
            <span>Booking quota</span>
            <span className="context-value">
              <Unavailable reason="No quota is recorded for any business." />
            </span>
          </li>
          <li>
            <span>API limits</span>
            <span className="context-value">
              <Unavailable reason="No API meter definitions exist." />
            </span>
          </li>
          <li>
            <span>Alerts</span>
            <span className="context-value">
              <Unavailable reason="No alert thresholds are defined." />
            </span>
          </li>
        </ul>
      </article>
    </section>
  );
}
