import { Link } from "react-router-dom";
import { Chart } from "../components/Chart";
import {
  activeTenantCount,
  adapterHealthSnapshots,
  apiFailureRateByMonth,
  bookingsMoMGrowthPct,
  formatPct,
  gmvMoMGrowthPct,
  latestMonth,
  monthlyTotals,
  months,
  platformRevenueForMonth,
  recentFailures,
  shortMonthLabel,
  totalsForMonth,
} from "../data/api";
import { formatCount, formatTimestamp, usd } from "../lib/format";

/**
 * COMMAND 01 — Platform overview.
 *
 * Every figure is a recorded aggregate: active businesses, bookings, merchant
 * volume (GMV), and Lumin's own platform revenue. Platform activity charts
 * show recorded monthly totals with text alternatives. The attention queue is
 * built from recorded observations only; anything the dataset does not track
 * (service uptime, incidents, support cases) is stated, never faked.
 */
export default function Overview() {
  const last = latestMonth();
  const current = totalsForMonth(last);
  const revenue = platformRevenueForMonth(last);
  const platformRevenueThisMonth =
    revenue.subscriptionRevenueMinorUnits + revenue.transactionRevenueMinorUnits;
  const totals = monthlyTotals();
  const labels = months().map(shortMonthLabel);
  const bookingsGrowth = bookingsMoMGrowthPct();
  const gmvGrowth = gmvMoMGrowthPct();
  const adapters = adapterHealthSnapshots();
  const latestApiFailureRate = apiFailureRateByMonth().slice(-1)[0]?.ratePct ?? null;
  const highSeverityEvents = recentFailures().filter((f) => f.severity === "high").length;
  const observedAt = adapters[0] ? formatTimestamp(adapters[0].checkedAt) : null;

  return (
    <section aria-labelledby="overview-heading">
      <header className="page-header">
        <h1 id="overview-heading">Platform overview</h1>
        <p className="page-subtitle">Cross-tenant aggregates · trailing 12 months · no customer data</p>
        <p className="page-actions">
          <Link className="btn btn-primary" to="/health">
            View health
          </Link>
        </p>
      </header>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Active businesses</h2>
          <p className="tile-value">{formatCount(activeTenantCount())}</p>
          <p className="tile-caption">on the platform</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Bookings this month</h2>
          <p className="tile-value">{formatCount(current.bookings)}</p>
          <p className={`tile-caption growth ${bookingsGrowth !== null && bookingsGrowth < 0 ? "down" : "up"}`}>
            {formatPct(bookingsGrowth)} vs last month
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">GMV this month</h2>
          <p className="tile-value">{usd(current.gmvMinorUnits)}</p>
          <p className="tile-caption">
            merchant volume — not Lumin revenue · {formatPct(gmvGrowth)} MoM
          </p>
        </article>
        <article className="tile tile-revenue">
          <h2 className="tile-label">Platform revenue this month</h2>
          <p className="tile-value">{usd(platformRevenueThisMonth)}</p>
          <p className="tile-caption">Lumin income (subscriptions + transaction fees)</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Service incidents</h2>
          <p className="tile-value">
            <span className="unavailable-marker" title="Incident records are not tracked in this dataset.">
              Not tracked
            </span>
          </p>
          <p className="tile-caption">no incident records exist in this dataset</p>
        </article>
      </div>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Platform activity — bookings per month</h2>
          <p className="panel-note">
            Recorded platform-wide bookings: {formatCount(current.bookings)} in {last},{" "}
            {formatPct(bookingsGrowth)} versus the previous recorded month.
          </p>
          <Chart
            variant="bar"
            labels={labels}
            series={[{ name: "Bookings", values: totals.map((t) => t.bookings), color: "#5b3df5" }]}
            ariaLabel={`Bar chart of platform-wide bookings per month for the last 12 months, latest ${current.bookings} bookings in ${last}`}
          />
        </article>
        <article className="panel">
          <h2 className="panel-title">GMV per month (merchant volume)</h2>
          <p className="panel-note">
            Merchant volume processed by businesses — never counted as Lumin revenue. Latest recorded
            month: {usd(current.gmvMinorUnits)}.
          </p>
          <Chart
            variant="line"
            labels={labels}
            padLeft={86}
            formatValue={(v) => usd(v)}
            series={[{ name: "GMV", values: totals.map((t) => t.gmvMinorUnits), color: "#0d9488" }]}
            ariaLabel={`Line chart of gross merchant volume per month for the last 12 months, latest ${usd(current.gmvMinorUnits)} in ${last}`}
          />
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Adapter health</h2>
        <p className="panel-note">
          Recorded observations {observedAt ? `at ${observedAt} UTC` : "from the dataset"} —
          platform-wide, not per business. A recorded state is a point-in-time check, not an uptime
          guarantee.
        </p>
        <div className="health-strip">
          {adapters.map((a) => (
            <span key={a.kind} className={`pill pill-${a.status}`}>
              <span className="pill-dot" aria-hidden="true" />
              {a.kind}: {a.status}
            </span>
          ))}
        </div>
      </article>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Recent platform bookings</h2>
          <p className="panel-note">
            Platform-wide bookings are recorded as monthly aggregates. Individual reservation
            references, offerings, and payment states are not part of this dataset, so no per-booking
            register can be shown here — see the{" "}
            <Link className="link" to="/bookings">
              bookings screen
            </Link>{" "}
            for the recorded aggregates.
          </p>
          <ul className="attention-list">
            {totals
              .slice(-3)
              .reverse()
              .map((t) => (
                <li key={t.month} className="attention-item">
                  <span className="attention-title">{t.month}</span>
                  <span className="attention-meta">
                    {formatCount(t.bookings)} bookings · {usd(t.gmvMinorUnits)} merchant volume
                  </span>
                  <Link className="link" to="/bookings">
                    Open
                  </Link>
                </li>
              ))}
          </ul>
        </article>
        <article className="panel">
          <h2 className="panel-title">Operational attention</h2>
          <p className="panel-note">
            Derived from recorded observations only. Items the dataset cannot support are labelled,
            never faked.
          </p>
          <ul className="attention-list">
            {adapters
              .filter((a) => a.status !== "ok")
              .map((a) => (
                <li key={a.kind} className={`attention-item attention-${a.status}`}>
                  <span className="attention-title">
                    Integration issue — {a.provider} ({a.kind}) is {a.status}
                  </span>
                  <span className="attention-meta">
                    {formatCount(a.errorCount24h)} errors in 24h · p95 {formatCount(a.p95LatencyMs)} ms
                  </span>
                  <Link className="link" to="/integrations">
                    Open
                  </Link>
                </li>
              ))}
            <li className="attention-item">
              <span className="attention-title">
                API health — {latestApiFailureRate === null ? "—" : `${latestApiFailureRate.toFixed(2)}%`}{" "}
                failure rate in {last}
              </span>
              <span className="attention-meta">recorded monthly API traffic</span>
              <Link className="link" to="/health">
                Open
              </Link>
            </li>
            <li className="attention-item">
              <span className="attention-title">
                Support requests — {formatCount(highSeverityEvents)} high-severity events recorded
              </span>
              <span className="attention-meta">
                No support case system is connected; recorded events are linked instead
              </span>
              <Link className="link" to="/audit">
                Open
              </Link>
            </li>
            <li className="attention-item attention-muted">
              <span className="attention-title">Service incidents</span>
              <span className="attention-meta">
                Incident records are not tracked in this dataset — nothing is reported here
              </span>
            </li>
          </ul>
        </article>
      </div>
    </section>
  );
}
