import { Chart } from "../components/Chart";
import { Unavailable } from "../components/PageKit";
import {
  averageBookingValueMinorUnits,
  bookingStateTotals,
  monthlyTotals,
  months,
  platformRevenueByMonth,
  revenueTotals,
  shortMonthLabel,
} from "../data/api";
import { formatCount, usd } from "../lib/format";

export default function Economics() {
  const totals = monthlyTotals();
  const revenue = platformRevenueByMonth();
  const labels = months().map(shortMonthLabel);
  const avgBooking = averageBookingValueMinorUnits();
  const split = revenueTotals();
  const splitTotal =
    split.subscriptionRevenueMinorUnits + split.transactionRevenueMinorUnits;
  const subSharePct =
    splitTotal === 0 ? null : (split.subscriptionRevenueMinorUnits / splitTotal) * 100;
  const merchantVolume12mo = totals.reduce((s, t) => s + t.gmvMinorUnits, 0);
  const platformRevenue12mo = splitTotal;
  const refundedCount = bookingStateTotals().refunded;

  return (
    <section aria-labelledby="economics-heading">
      <header className="page-header">
        <h1 id="economics-heading">Economics</h1>
        <p className="page-subtitle">Merchant volume and Lumin revenue, tracked separately</p>
        <p className="page-actions">
          <span className="observed-at">
            All figures USD, trailing 12 recorded months · recorded totals, no live re-query
          </span>
        </p>
      </header>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Merchant volume (12mo)</h2>
          <p className="tile-value">{usd(merchantVolume12mo)}</p>
          <p className="tile-caption">GMV processed by businesses — not Lumin revenue</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Platform revenue (12mo)</h2>
          <p className="tile-value">{usd(platformRevenue12mo)}</p>
          <p className="tile-caption">Lumin income — subscriptions plus transaction fees</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">External refunds</h2>
          <p className="tile-value">{formatCount(refundedCount)}</p>
          <p className="tile-caption">
            refunded bookings (count). Refund amounts are not recorded, so no refund value is shown.
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Operating cost</h2>
          <p className="tile-value">
            <Unavailable reason="Operating costs are not recorded; profit and contribution cannot be computed." />
          </p>
          <p className="tile-caption">not recorded — no profit figure is inferred</p>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">GMV vs platform revenue by month</h2>
        <div className="legend">
          <span className="legend-item">
            <span className="swatch" style={{ background: "#0d9488" }} aria-hidden="true" /> GMV (merchant volume)
          </span>
          <span className="legend-item">
            <span className="swatch" style={{ background: "#2563eb" }} aria-hidden="true" /> Platform revenue (Lumin)
          </span>
          <span className="legend-note">GMV is merchant volume, not Lumin revenue — the two are never combined.</span>
        </div>
        <div className="chart-pair">
          <div>
            <h3 className="chart-caption">GMV (merchant volume)</h3>
            <Chart
              variant="bar"
              labels={labels}
              padLeft={92}
              formatValue={(v) => usd(v)}
              series={[{ name: "GMV", values: totals.map((t) => t.gmvMinorUnits), color: "#0d9488" }]}
              ariaLabel="Bar chart of monthly gross merchant volume across all businesses for the last 12 months"
            />
          </div>
          <div>
            <h3 className="chart-caption">Platform revenue (Lumin)</h3>
            <Chart
              variant="bar"
              labels={labels}
              padLeft={92}
              formatValue={(v) => usd(v)}
              series={[
                {
                  name: "Subscription revenue",
                  values: revenue.map((r) => r.subscriptionRevenueMinorUnits),
                  color: "#2563eb",
                },
                {
                  name: "Transaction revenue",
                  values: revenue.map((r) => r.transactionRevenueMinorUnits),
                  color: "#7c3aed",
                },
              ]}
              ariaLabel="Bar chart of monthly Lumin platform revenue split into subscription and transaction revenue for the last 12 months"
            />
            <div className="legend">
              <span className="legend-item">
                <span className="swatch" style={{ background: "#2563eb" }} aria-hidden="true" /> Subscription
              </span>
              <span className="legend-item">
                <span className="swatch" style={{ background: "#7c3aed" }} aria-hidden="true" /> Transaction
              </span>
            </div>
          </div>
        </div>
      </article>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Average booking value</h2>
          <p className="tile-value">{avgBooking === null ? "—" : usd(avgBooking)}</p>
          <p className="tile-caption">GMV / bookings, trailing 12 months</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Subscription revenue (12mo)</h2>
          <p className="tile-value">{usd(split.subscriptionRevenueMinorUnits)}</p>
          <p className="tile-caption">
            {subSharePct === null ? "—" : `${subSharePct.toFixed(1)}% of platform revenue`}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Transaction revenue (12mo)</h2>
          <p className="tile-value">{usd(split.transactionRevenueMinorUnits)}</p>
          <p className="tile-caption">
            {subSharePct === null ? "—" : `${(100 - subSharePct).toFixed(1)}% of platform revenue`}
          </p>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Definitions</h2>
        <dl className="kv-list">
          <div className="kv-row">
            <dt>Merchant volume</dt>
            <dd>
              Gross booking value processed by businesses (GMV). Money that belongs to merchants —
              never counted toward Lumin revenue anywhere in this product.
            </dd>
          </div>
          <div className="kv-row">
            <dt>Platform revenue</dt>
            <dd>
              Lumin's recorded income: subscription fees plus transaction fees on processed volume.
              Reported per month in integer minor units, USD only — no currency conversion is
              applied.
            </dd>
          </div>
          <div className="kv-row">
            <dt>Contribution / profit</dt>
            <dd>
              <Unavailable reason="Requires operating cost records, which are not part of this dataset." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Export report</dt>
            <dd>
              <Unavailable reason="No authorized export workflow exists in this Command Center." />
            </dd>
          </div>
        </dl>
      </article>
    </section>
  );
}
