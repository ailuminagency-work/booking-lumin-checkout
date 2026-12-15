import { Fragment, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Chart } from "../components/Chart";
import { DataTable, DataViewNote, SampleOnlyNote, Unavailable, focusFirstControl } from "../components/PageKit";
import {
  bookingStateTotals,
  cancellationRateByMonth,
  months,
  refundRateByMonth,
  shortMonthLabel,
  tenantBreakdown,
  tenantDetail,
  totalsForMonth,
  type TenantMonthlyPoint,
} from "../data/api";
import type { MonthKey, TenantInfo } from "../data/platformData";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 04 — Platform bookings (demo only).
 *
 * The sample dataset holds reservations only as monthly counts per business
 * (bookings, cancellations, refunds, merchant volume). This screen offers
 * exactly the filters those figures can honour — period (`?month=YYYY-MM`, the
 * target of the overview links) and business — and states plainly that a
 * per-reservation register (reference, offering, payment state) is not
 * available to platform staff. The per-business breakdown exists only in the
 * sample: staff read the aggregate views, which carry no business identity
 * (D-010, SI-15). Staff scope is read-only: no booking, payment or refund
 * override is rendered, and cross-tenant export is unauthorized.
 */

type Period = "all" | MonthKey;

interface ScopedBusinessRow {
  tenant: TenantInfo;
  /** Aggregates for the selected period only. */
  bookings: number;
  cancellations: number;
  refunds: number;
  completed: number;
  gmvMinorUnits: number;
  cancellationRatePct: number | null;
  refundRatePct: number | null;
  /** Points for the selected period. */
  monthly: TenantMonthlyPoint[];
  /** All twelve recorded months, kept for chart context. */
  allMonthly: TenantMonthlyPoint[];
}

const pct = (numerator: number, denominator: number): number | null =>
  denominator === 0 ? null : (numerator / denominator) * 100;

const pctText = (value: number | null): string => (value === null ? "—" : `${value.toFixed(1)}%`);

const periodText = (period: Period): string =>
  period === "all" ? "trailing 12 sample months" : `sample month ${period}`;

export default function Bookings() {
  const [searchParams, setSearchParams] = useSearchParams();
  const recordedMonths = months();
  const monthParam = searchParams.get("month");
  const period: Period =
    monthParam !== null && (recordedMonths as readonly string[]).includes(monthParam)
      ? (monthParam as MonthKey)
      : "all";
  /** A `?month=` value that no recorded month matches — never silently invented. */
  const unknownMonth = monthParam !== null && period === "all";
  const [businessFilter, setBusinessFilter] = useState<string>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const labels = recordedMonths.map(shortMonthLabel);
  const breakdown = useMemo(() => tenantBreakdown(), []);

  function selectPeriod(value: string) {
    const next = new URLSearchParams(searchParams);
    if (value === "all") next.delete("month");
    else next.set("month", value);
    setSearchParams(next, { replace: true });
  }

  const scopedRows = useMemo<ScopedBusinessRow[]>(
    () =>
      breakdown.flatMap((row) => {
        const detail = tenantDetail(row.tenant.id);
        if (!detail) return [];
        const monthly =
          period === "all" ? detail.monthly : detail.monthly.filter((p) => p.month === period);
        const bookings = monthly.reduce((s, p) => s + p.bookings, 0);
        const cancellations = monthly.reduce((s, p) => s + p.cancellations, 0);
        const refunds = monthly.reduce((s, p) => s + p.refunds, 0);
        return [
          {
            tenant: row.tenant,
            bookings,
            cancellations,
            refunds,
            completed: bookings - cancellations - refunds,
            gmvMinorUnits: monthly.reduce((s, p) => s + p.gmvMinorUnits, 0),
            cancellationRatePct: pct(cancellations, bookings),
            refundRatePct: pct(refunds, bookings),
            monthly,
            allMonthly: detail.monthly,
          },
        ];
      }),
    [breakdown, period],
  );

  const rows = useMemo(
    () =>
      scopedRows
        .filter((r) => businessFilter === "all" || r.tenant.id === businessFilter)
        .sort((a, b) => b.bookings - a.bookings),
    [scopedRows, businessFilter],
  );

  const platformScope = useMemo(() => {
    if (period === "all") return bookingStateTotals();
    const t = totalsForMonth(period);
    return {
      total: t.bookings,
      completed: t.bookings - t.cancellations - t.refunds,
      cancelled: t.cancellations,
      refunded: t.refunds,
    };
  }, [period]);

  const selectedRow = businessFilter === "all" ? null : (rows.find((r) => r.tenant.id === businessFilter) ?? null);
  const totals = selectedRow
    ? {
        total: selectedRow.bookings,
        completed: selectedRow.completed,
        cancelled: selectedRow.cancellations,
        refunded: selectedRow.refunds,
      }
    : platformScope;
  const scopeName = selectedRow ? selectedRow.tenant.name : "all businesses";

  const cancelRates = selectedRow
    ? selectedRow.allMonthly.map((p) => ({
        month: p.month,
        ratePct: pct(p.cancellations, p.bookings) ?? 0,
      }))
    : cancellationRateByMonth();
  const refundRates = selectedRow
    ? selectedRow.allMonthly.map((p) => ({
        month: p.month,
        ratePct: pct(p.refunds, p.bookings) ?? 0,
      }))
    : refundRateByMonth();

  const filtersActive = period !== "all" || businessFilter !== "all" || unknownMonth;
  const toolbar = useRef<HTMLDivElement>(null);
  function clearFilters() {
    focusFirstControl(toolbar.current);
    setBusinessFilter("all");
    setExpanded(null);
    selectPeriod("all");
  }

  return (
    <section aria-labelledby="bookings-heading">
      <header className="page-header">
        <h1 id="bookings-heading">Bookings</h1>
        <p className="page-subtitle">
          Platform-wide aggregates over 12 months — no individual customer data
        </p>
        <p className="page-actions">
          <span className="observed-at">
            Sample monthly figures per business · USD · demo only
          </span>
        </p>
      </header>

      <DataViewNote>
        In this sample, reservations appear only as monthly figures per business. The period and
        business filters below re-scope those sample figures only — they never query individual
        reservations. A per-reservation register (reference, offering, payment state) is not
        available to platform staff, so no reference search or status filter is offered, and no
        export is available.
      </DataViewNote>

      {unknownMonth ? (
        <p className="panel-note" role="status">
          No recorded month matches “{monthParam}”. The sample covers{" "}
          {recordedMonths[0] ?? "—"} through {recordedMonths[recordedMonths.length - 1] ?? "—"}, so
          all 12 sample months are shown instead. Nothing is extrapolated for the requested month.
        </p>
      ) : null}

      <div className="toolbar" role="search" aria-label="Filter sample booking figures" ref={toolbar}>
        <label className="toolbar-field">
          <span>Period</span>
          <select
            className="select-input"
            value={period}
            onChange={(e) => selectPeriod(e.target.value)}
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
            value={businessFilter}
            onChange={(e) => setBusinessFilter(e.target.value)}
          >
            <option value="all">All businesses</option>
            {breakdown.map((row) => (
              <option key={row.tenant.id} value={row.tenant.id}>
                {row.tenant.name}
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
          {rows.length} of {scopedRows.length} businesses shown · {periodText(period)}
        </span>
      </div>

      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">Total bookings</h2>
          <p className="tile-value">{formatCount(totals.total)}</p>
          <p className="tile-caption">
            {scopeName} · {periodText(period)}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Completed</h2>
          <p className="tile-value">{formatCount(totals.completed)}</p>
          <p className="tile-caption">delivered without cancellation or refund</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Cancelled</h2>
          <p className="tile-value">{formatCount(totals.cancelled)}</p>
          <p className="tile-caption">
            {pctText(pct(totals.cancelled, totals.total))} of sample bookings
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Refunded</h2>
          <p className="tile-value">{formatCount(totals.refunded)}</p>
          <p className="tile-caption">
            {pctText(pct(totals.refunded, totals.total))} of sample bookings
          </p>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Cancellation &amp; refund rates by month</h2>
        <p className="panel-note">
          Twelve sample months for {scopeName}. Tiles and the table below are scoped to{" "}
          {periodText(period)}; this chart keeps the full 12 months for context.
        </p>
        <div className="legend">
          <span className="legend-item">
            <span className="swatch" style={{ background: "#d97706" }} aria-hidden="true" /> Cancellation rate
          </span>
          <span className="legend-item">
            <span className="swatch" style={{ background: "#dc2626" }} aria-hidden="true" /> Refund rate
          </span>
        </div>
        <Chart
          variant="line"
          labels={labels}
          formatValue={(v, digits) => `${v.toFixed(Math.max(1, digits))}%`}
          padLeft={56}
          series={[
            { name: "Cancellation rate", values: cancelRates.map((r) => r.ratePct), color: "#d97706" },
            { name: "Refund rate", values: refundRates.map((r) => r.ratePct), color: "#dc2626" },
          ]}
          ariaLabel={`Line chart of monthly cancellation and refund rates in percent over 12 sample months for ${scopeName}, latest cancellation rate ${pctText(cancelRates[cancelRates.length - 1]?.ratePct ?? null)} and refund rate ${pctText(refundRates[refundRates.length - 1]?.ratePct ?? null)}`}
        />
      </article>

      <article className="panel">
        <h2 className="panel-title">
          Per-business breakdown — {period === "all" ? "12 sample months" : period}
        </h2>
        <SampleOnlyNote>
          This per-business breakdown — bookings, cancellations, refunds and GMV for named
          businesses — exists only in the demo&rsquo;s sample dataset.
        </SampleOnlyNote>
        <p className="panel-note">
          {selectedRow ? `Scoped to ${selectedRow.tenant.name}` : "All sample businesses"} · figures
          per business. GMV is merchant volume, not Lumin revenue. Select a row’s details for the
          sample figures behind it.
        </p>
        <DataTable label={`Sample per-business booking figures, ${periodText(period)}`}>
            <thead>
              <tr>
                <th>Business</th>
                <th className="num">Bookings</th>
                <th className="num">Cancellations</th>
                <th className="num">Refunds</th>
                <th className="num">Cancel rate</th>
                <th className="num">GMV</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const panelId = `booking-scope-${row.tenant.id}`;
                const isOpen = expanded === row.tenant.id;
                return (
                  <Fragment key={row.tenant.id}>
                    <tr>
                      <td>
                        <span className="tenant-name">{row.tenant.name}</span>
                        <span className="tenant-slug">{row.tenant.slug}</span>
                      </td>
                      <td className="num">{formatCount(row.bookings)}</td>
                      <td className="num">{formatCount(row.cancellations)}</td>
                      <td className="num">{formatCount(row.refunds)}</td>
                      <td className="num">{pctText(row.cancellationRatePct)}</td>
                      <td className="num">{usd(row.gmvMinorUnits)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          aria-expanded={isOpen}
                          aria-controls={panelId}
                          aria-label={`${isOpen ? "Hide" : "Show"} details for ${row.tenant.name}`}
                          onClick={() => setExpanded(isOpen ? null : row.tenant.id)}
                        >
                          {isOpen ? "Hide details" : "Details"}
                        </button>
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr>
                        <td colSpan={7}>
                          <div
                            id={panelId}
                            role="region"
                            aria-label={`Recorded booking aggregates for ${row.tenant.name}, ${periodText(period)}`}
                          >
                            <dl className="kv-list">
                              <div className="kv-row">
                                <dt>Business</dt>
                                <dd>
                                  {row.tenant.name} · {row.tenant.slug} · {row.tenant.status}
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Bookings</dt>
                                <dd>
                                  {formatCount(row.bookings)} in {periodText(period)}
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Completed</dt>
                                <dd>
                                  {formatCount(row.completed)} — sample bookings without a
                                  cancellation or refund
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Cancellations</dt>
                                <dd>
                                  {formatCount(row.cancellations)} ({pctText(row.cancellationRatePct)}{" "}
                                  of bookings)
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Refunds</dt>
                                <dd>
                                  {formatCount(row.refunds)} ({pctText(row.refundRatePct)} of
                                  bookings)
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Merchant volume (GMV)</dt>
                                <dd>
                                  {usd(row.gmvMinorUnits)} — merchant volume, not Lumin revenue
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Reservation reference</dt>
                                <dd>
                                  <Unavailable reason="Individual reservations are not recorded in this sample dataset, and platform staff cannot read individual reservations in the connected console (aggregate views only, D-010), so no reference can be resolved." />
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Payment state</dt>
                                <dd>
                                  <Unavailable reason="Payment state is not recorded per reservation in this sample, and platform staff cannot read payment records, so an unknown payment cannot be distinguished from a settled one." />
                                </dd>
                              </div>
                              <div className="kv-row">
                                <dt>Customer details</dt>
                                <dd>
                                  <Unavailable reason="Customer identity is never part of the Command Center dataset." />
                                </dd>
                              </div>
                            </dl>
                            <p className="panel-note">
                              <Link className="link" to={`/businesses/${row.tenant.id}`}>
                                Open business record for {row.tenant.name}
                              </Link>
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <p className="empty-state">
                      No sample businesses match the current filters.
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
        </DataTable>
      </article>

      <article className="panel">
        <h2 className="panel-title">Register limitations and scoped actions</h2>
        <p className="panel-note">
          Every control this screen does not render is listed with the reason it cannot exist here,
          rather than shown as an inert button.
        </p>
        <dl className="kv-list">
          <div className="kv-row">
            <dt>Reference search</dt>
            <dd>
              <Unavailable reason="Platform staff read aggregate views only (D-010), so no booking reference can be searched or resolved." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Status filter</dt>
            <dd>
              <Unavailable reason="Booking status is available only as monthly counts; rows cannot be filtered by a per-booking state." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Offering column</dt>
            <dd>
              <Unavailable reason="Offering and service records are not available to platform staff." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Unknown payment</dt>
            <dd>
              <Unavailable reason="Payment state per reservation is not available to platform staff, so an unknown payment is indistinguishable from a settled one and is never reported as either." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Export</dt>
            <dd>
              <Unavailable reason="Cross-tenant export is unauthorized in this Command Center; no export control is rendered." />
            </dd>
          </div>
          <div className="kv-row">
            <dt>Booking or payment override</dt>
            <dd>
              <Unavailable reason="Staff scope here is read-only: no cancel, refund, or payment override action exists." />
            </dd>
          </div>
        </dl>
        <p className="panel-note">
          Every business, id and slug on this screen is fictitious sample data. Each row&rsquo;s
          details are scoped to that row&rsquo;s own sample business.
        </p>
      </article>
    </section>
  );
}
