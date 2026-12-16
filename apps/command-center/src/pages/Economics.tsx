import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Chart } from "../components/Chart";
import { DataTable, DataViewNote, SampleOnlyNote, Unavailable, focusFirstControl } from "../components/PageKit";
import {
  averageBookingValueMinorUnits,
  latestMonth,
  months,
  platformRevenueByMonth,
  platformRevenueForMonth,
  shortMonthLabel,
  tenantBreakdown,
  tenantDetail,
  totalsForMonth,
  type TenantMonthlyPoint,
} from "../data/api";
import type { MonthKey } from "../data/platformData";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 05 — Economics (demo only).
 *
 * Merchant volume (GMV) and Lumin's platform revenue are kept separate and are
 * never summed or conflated. The period filter re-scopes the sample totals;
 * the business filter re-scopes merchant volume only, because platform
 * revenue is platform-wide and has no per-business attribution — that gap is
 * marked unavailable rather than apportioned. Per-business merchant volume
 * exists only in the sample (staff read aggregate views only: D-010, SI-15).
 * Charts are paired with a table alternative, and every value the sample does
 * not hold (operating cost, multicurrency, live re-query, export) states why it
 * cannot be shown.
 */

type Period = "all" | MonthKey;

interface BusinessScope {
  id: string;
  name: string;
  /** Aggregates for the selected period. */
  bookings: number;
  refunds: number;
  gmvMinorUnits: number;
  /** All twelve recorded months, kept for chart context. */
  allMonthly: TenantMonthlyPoint[];
}

const REVENUE_SCOPE_REASON =
  "Platform revenue is platform-wide only; this dataset has no per-business revenue attribution, so it cannot be scoped to one business.";

const periodText = (period: Period): string =>
  period === "all" ? "trailing 12 sample months" : `sample month ${period}`;

export default function Economics() {
  const recordedMonths = months();
  const [params, setParams] = useSearchParams();
  const period: Period = recordedMonths.find(m => m === params.get("month")) ?? "all";
  const setPeriod = (value: Period) => setParams(value === "all" ? {} : { month: value }, { replace: true });
  const [businessId, setBusinessId] = useState<string>("all");
  const labels = recordedMonths.map(shortMonthLabel);
  const breakdown = useMemo(() => tenantBreakdown(), []);
  const periodMonths: MonthKey[] = period === "all" ? [...recordedMonths] : [period];

  const perBusiness = useMemo<BusinessScope[]>(
    () =>
      breakdown.flatMap((row) => {
        const detail = tenantDetail(row.tenant.id);
        if (!detail) return [];
        const monthly =
          period === "all" ? detail.monthly : detail.monthly.filter((p) => p.month === period);
        return [
          {
            id: row.tenant.id,
            name: row.tenant.name,
            bookings: monthly.reduce((s, p) => s + p.bookings, 0),
            refunds: monthly.reduce((s, p) => s + p.refunds, 0),
            gmvMinorUnits: monthly.reduce((s, p) => s + p.gmvMinorUnits, 0),
            allMonthly: detail.monthly,
          },
        ];
      }),
    [breakdown, period],
  );

  const selectedBusiness =
    businessId === "all" ? null : (perBusiness.find((b) => b.id === businessId) ?? null);
  const scoped = selectedBusiness ? [selectedBusiness] : perBusiness;
  const merchantVolume = scoped.reduce((s, b) => s + b.gmvMinorUnits, 0);
  const bookingsCount = scoped.reduce((s, b) => s + b.bookings, 0);
  const refundsCount = scoped.reduce((s, b) => s + b.refunds, 0);
  const businessesWithActivity = perBusiness.filter((b) => b.bookings > 0).length;

  const revenueRows = platformRevenueByMonth().filter(
    (r) => period === "all" || r.month === period,
  );
  const subscriptionRevenue = revenueRows.reduce((s, r) => s + r.subscriptionRevenueMinorUnits, 0);
  const transactionRevenue = revenueRows.reduce((s, r) => s + r.transactionRevenueMinorUnits, 0);
  const platformRevenue = subscriptionRevenue + transactionRevenue;
  /** Platform revenue has no per-business attribution in this dataset. */
  const revenueScoped = selectedBusiness === null;
  const subSharePct =
    platformRevenue === 0 ? null : (subscriptionRevenue / platformRevenue) * 100;
  const transactionSharePct = subSharePct === null ? null : 100 - subSharePct;

  const unfiltered = period === "all" && businessId === "all";
  const avgBooking = unfiltered
    ? averageBookingValueMinorUnits()
    : bookingsCount === 0
      ? null
      : Math.round(merchantVolume / bookingsCount);

  const gmvValues = selectedBusiness
    ? selectedBusiness.allMonthly.map((p) => p.gmvMinorUnits)
    : recordedMonths.map((m) => totalsForMonth(m).gmvMinorUnits);
  const revenue = platformRevenueByMonth();
  const periodLabel = period === "all" ? "12mo" : period;
  const filtersActive = period !== "all" || businessId !== "all";
  const toolbar = useRef<HTMLDivElement>(null);

  function clearFilters() {
    focusFirstControl(toolbar.current);
    setPeriod("all");
    setBusinessId("all");
  }

  return (
    <section aria-labelledby="economics-heading">
      <header className="page-header">
        <h1 id="economics-heading">Economics</h1>
        <p className="page-subtitle">Merchant volume and Lumin revenue, tracked separately</p>
        <p className="page-actions">
          <span className="observed-at">
            Sample figures · USD · {periodText(period)} · static, no live re-query
          </span>
        </p>
      </header>

      <DataViewNote>
        Merchant volume (GMV) is money that belongs to businesses; platform revenue is Lumin’s own
        income. They are kept separately and are never added together. The period filter re-scopes
        both; the business filter re-scopes merchant volume only, because platform revenue has no
        per-business attribution in this dataset. The connected console shows platform revenue as
        not connected until billing exists.
      </DataViewNote>

      <div className="toolbar" role="group" aria-label="Filter sample economics" ref={toolbar}>
        <label className="toolbar-field">
          <span>Period</span>
          <select
            className="select-input"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
          >
            <option value="all">All 12 sample months</option>
            {recordedMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="toolbar-field">
          <span>Business</span>
          <select
            className="select-input"
            value={businessId}
            onChange={(e) => setBusinessId(e.target.value)}
          >
            <option value="all">All businesses</option>
            {perBusiness.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        {filtersActive ? (
          <button type="button" className="btn btn-ghost" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
        <span className="toolbar-note">
          {selectedBusiness ? selectedBusiness.name : "All businesses"} · {periodText(period)}
        </span>
      </div>

      <SampleOnlyNote>
        The business filter scopes merchant volume, bookings and refunds to one named business; that
        per-business detail exists only in the demo&rsquo;s sample dataset.
      </SampleOnlyNote>
      {selectedBusiness ? (
        <p className="panel-note">
          Merchant volume, bookings, and refunds are scoped to {selectedBusiness.name}. Platform
          revenue stays platform-wide and is marked unavailable for a single business rather than
          apportioned.
        </p>
      ) : null}

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Merchant volume ({periodLabel})</h2>
          <p className="tile-value">{usd(merchantVolume)}</p>
          <p className="tile-caption">
            GMV processed by {selectedBusiness ? selectedBusiness.name : "businesses"} — not Lumin
            revenue
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Platform revenue ({periodLabel})</h2>
          <p className="tile-value">
            {revenueScoped ? (
              usd(platformRevenue)
            ) : (
              <Unavailable reason={REVENUE_SCOPE_REASON} />
            )}
          </p>
          <p className="tile-caption">
            {revenueScoped
              ? "sample Lumin income — subscriptions plus transaction fees"
              : "platform-wide only; not attributable to one business"}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">External refunds</h2>
          <p className="tile-value">{formatCount(refundsCount)}</p>
          <p className="tile-caption">
            refunded bookings (count) in {periodText(period)}. Refund amounts are not recorded, so no
            refund value is shown.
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
        <p className="panel-note">
          Twelve sample months for {selectedBusiness ? selectedBusiness.name : "all businesses"}.
          {revenueScoped
            ? " The platform revenue chart is platform-wide."
            : " Platform revenue is platform-wide only and is not scoped to the selected business."}
        </p>
        <div className="chart-pair">
          <div>
            <h3 className="chart-caption">
              GMV (merchant volume)
              {selectedBusiness ? ` — ${selectedBusiness.name}` : ""}
            </h3>
            <Chart
              variant="bar"
              labels={labels}
              padLeft={92}
              formatValue={(v) => usd(v)}
              series={[{ name: "GMV", values: gmvValues, color: "#0d9488" }]}
              ariaLabel={`Bar chart of monthly sample gross merchant volume for ${selectedBusiness ? selectedBusiness.name : "all businesses"} over the last 12 months`}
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
              ariaLabel="Bar chart of monthly sample Lumin platform revenue split into subscription and transaction revenue for the last 12 months, platform-wide"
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
        <p className="panel-note">
          Related sample figures:{" "}
          <Link
            className="link"
            to={`/bookings?month=${period === "all" ? latestMonth() : period}`}
          >
            booking aggregates for {period === "all" ? latestMonth() : period}
          </Link>
          {period === "all" ? (
            <>
              {" · "}
              <Link className="link" to="/bookings">
                all 12 sample months
              </Link>
            </>
          ) : null}
        </p>
      </article>

      <article className="panel">
        <h2 className="panel-title">
          Monthly recorded values (sample) — {period === "all" ? "12 months" : period}
        </h2>
        <p className="panel-note">
          The same sample figures as the charts above, as a table for screen readers and zoomed
          layouts. Merchant volume and platform revenue stay in separate columns and are never added
          together.
        </p>
        <DataTable label={`Sample monthly economics, ${period === "all" ? "12 months" : period}`}>
            <thead>
              {revenueScoped ? (
                <tr>
                  <th>Month</th>
                  <th className="num">GMV (merchant volume)</th>
                  <th className="num">Subscription revenue</th>
                  <th className="num">Transaction revenue</th>
                </tr>
              ) : (
                <tr>
                  <th>Month</th>
                  <th className="num">Bookings</th>
                  <th className="num">GMV (merchant volume)</th>
                  <th className="num">Refunded bookings</th>
                </tr>
              )}
            </thead>
            <tbody>
              {periodMonths.map((month) => {
                if (revenueScoped) {
                  const revenueMonth = platformRevenueForMonth(month);
                  return (
                    <tr key={month}>
                      <td>{month}</td>
                      <td className="num">{usd(totalsForMonth(month).gmvMinorUnits)}</td>
                      <td className="num">{usd(revenueMonth.subscriptionRevenueMinorUnits)}</td>
                      <td className="num">{usd(revenueMonth.transactionRevenueMinorUnits)}</td>
                    </tr>
                  );
                }
                const point = selectedBusiness?.allMonthly.find((p) => p.month === month);
                return (
                  <tr key={month}>
                    <td>{month}</td>
                    <td className="num">{point ? formatCount(point.bookings) : "—"}</td>
                    <td className="num">{point ? usd(point.gmvMinorUnits) : "—"}</td>
                    <td className="num">{point ? formatCount(point.refunds) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
        </DataTable>
        {revenueScoped ? null : (
          <p className="panel-note">
            <Unavailable reason={REVENUE_SCOPE_REASON} label="Platform revenue columns" />
          </p>
        )}
      </article>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Average booking value</h2>
          <p className="tile-value">{avgBooking === null ? "—" : usd(avgBooking)}</p>
          <p className="tile-caption">
            GMV / bookings, {periodText(period)}
            {selectedBusiness ? ` · ${selectedBusiness.name}` : ""}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Subscription revenue ({periodLabel})</h2>
          <p className="tile-value">
            {revenueScoped ? (
              usd(subscriptionRevenue)
            ) : (
              <Unavailable reason={REVENUE_SCOPE_REASON} />
            )}
          </p>
          <p className="tile-caption">
            {revenueScoped
              ? subSharePct === null
                ? "—"
                : `${subSharePct.toFixed(1)}% of platform revenue`
              : "platform-wide only"}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Transaction revenue ({periodLabel})</h2>
          <p className="tile-value">
            {revenueScoped ? (
              usd(transactionRevenue)
            ) : (
              <Unavailable reason={REVENUE_SCOPE_REASON} />
            )}
          </p>
          <p className="tile-caption">
            {revenueScoped
              ? transactionSharePct === null
                ? "—"
                : `${transactionSharePct.toFixed(1)}% of platform revenue`
              : "platform-wide only"}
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
              Lumin&rsquo;s own income: in this sample, subscription fees plus transaction fees on
              processed volume, per month in integer minor units, USD only — no currency conversion
              is applied. Billing is not connected yet, so the connected console shows platform
              revenue as not connected.
            </dd>
          </div>
          <div className="kv-row">
            <dt>Contribution / profit</dt>
            <dd>
              <Unavailable reason="Requires operating cost records, which are not part of this dataset." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Currency &amp; multicurrency</dt>
            <dd>
              Every sample amount is USD in integer minor units.
              <Unavailable reason="No non-USD amounts or exchange rates are recorded, so no multicurrency view or converted total can be shown." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Coverage &amp; partial observation</dt>
            <dd>
              {businessesWithActivity} of {perBusiness.length} recorded businesses have bookings in{" "}
              {periodText(period)}. A zero means the sample has no bookings for that business in that
              month; no figure is estimated to fill a gap.
            </dd>
          </div>
          <div className="kv-row">
            <dt>Refresh</dt>
            <dd>
              <Unavailable reason="This demo renders a static sample snapshot; re-querying cannot produce new figures." />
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
