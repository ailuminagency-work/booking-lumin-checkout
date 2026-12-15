import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataViewNote, Unavailable } from "../components/PageKit";
import {
  activeTenantCount,
  apiUsageTotals,
  latestMonth,
  months,
  shortMonthLabel,
  tenantBreakdown,
  tenantDetail,
} from "../data/api";
import type { MonthKey } from "../data/platformData";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 08 — Usage & limits.
 *
 * Recorded usage: platform-wide API traffic and per-business booking volume,
 * both recorded as monthly totals. Limits, quotas, and per-business API
 * counters do not exist in this dataset — unknown counters are shown as
 * unavailable, never as zero. No quota change controls exist because no limit
 * definitions exist.
 *
 * Scope: `?business=<id>` focuses the counters and the table on one recorded
 * business, so links from the directory, the business record and the
 * subscription detail carry the exact record id. `?month=<YYYY-MM>` selects one
 * recorded month; an unrecognised month is reported, never substituted.
 */

type Period = "12mo" | MonthKey;

interface UsageRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  planMinorUnits: number;
  bookings: number;
  cancellations: number;
  refunds: number;
  gmvMinorUnits: number;
}

export default function Usage() {
  const [params, setParams] = useSearchParams();
  const recordedMonths = months();
  const businessParam = params.get("business");
  const monthParam = params.get("month");
  // Period lives in the URL so a period view is linkable and shareable, and an
  // unknown month is stated rather than silently replaced by another period.
  const period: Period =
    monthParam !== null && (recordedMonths as readonly string[]).includes(monthParam)
      ? (monthParam as MonthKey)
      : "12mo";
  const unknownMonth = monthParam !== null && period === "12mo";
  const [search, setSearch] = useState("");

  function writeParam(key: "month" | "business", value: string | null) {
    const next = new URLSearchParams(params);
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  }

  const api = apiUsageTotals();
  const latest = latestMonth();
  const periodLabel =
    period === "12mo" ? "trailing 12 months" : `${shortMonthLabel(period)} ${period.slice(0, 4)}`;

  const rows = useMemo<UsageRow[]>(
    () =>
      tenantBreakdown().map((row) => {
        if (period === "12mo") {
          return {
            id: row.tenant.id,
            name: row.tenant.name,
            slug: row.tenant.slug,
            status: row.tenant.status,
            planMinorUnits: row.tenant.planMinorUnits,
            bookings: row.bookings12mo,
            cancellations: row.cancellations12mo,
            refunds: row.refunds12mo,
            gmvMinorUnits: row.gmv12moMinorUnits,
          };
        }
        const point = tenantDetail(row.tenant.id)?.monthly.find((m) => m.month === period);
        return {
          id: row.tenant.id,
          name: row.tenant.name,
          slug: row.tenant.slug,
          status: row.tenant.status,
          planMinorUnits: row.tenant.planMinorUnits,
          bookings: point?.bookings ?? 0,
          cancellations: point?.cancellations ?? 0,
          refunds: point?.refunds ?? 0,
          gmvMinorUnits: point?.gmvMinorUnits ?? 0,
        };
      }),
    [period],
  );

  // Period totals are the sum of the recorded per-business counters for the
  // selected period — never a mix of a month and a 12-month figure.
  const periodTotals = useMemo(
    () => ({
      bookings: rows.reduce((s, r) => s + r.bookings, 0),
      cancellations: rows.reduce((s, r) => s + r.cancellations, 0),
      refunds: rows.reduce((s, r) => s + r.refunds, 0),
      gmvMinorUnits: rows.reduce((s, r) => s + r.gmvMinorUnits, 0),
    }),
    [rows],
  );

  const scoped = businessParam ? (rows.find((r) => r.id === businessParam) ?? null) : null;
  const scopeUnknown = Boolean(businessParam) && !scoped;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (businessParam && row.id !== businessParam) return false;
      if (q && !row.name.toLowerCase().includes(q) && !row.slug.toLowerCase().includes(q))
        return false;
      return true;
    });
    return [...filtered].sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name));
  }, [rows, businessParam, search]);

  function clearScope() {
    writeParam("business", null);
  }

  function clearFilters() {
    setSearch("");
    const next = new URLSearchParams(params);
    next.delete("business");
    next.delete("month");
    setParams(next, { replace: true });
  }

  const filtersActive = search !== "" || Boolean(businessParam) || monthParam !== null;
  const bookingsHeader = `Bookings (${period === "12mo" ? "12mo" : shortMonthLabel(period)})`;

  return (
    <section aria-labelledby="usage-heading">
      <header className="page-header">
        <h1 id="usage-heading">Usage &amp; limits</h1>
        <p className="page-subtitle">
          Recorded usage counters, monthly — capability limits are not defined in this dataset.
        </p>
      </header>

      <DataViewNote>
        Counters are recorded monthly totals per business (bookings, cancellations, refunds,
        merchant volume) plus platform-wide API traffic. They are not live figures: the recorded
        range ends {shortMonthLabel(latest)} {latest.slice(0, 4)}. Unknown counters are never shown
        as zero.
      </DataViewNote>

      {businessParam ? (
        <div className="scope-bar">
          <span role="status">
            {scoped ? (
              <>
                Scoped to <strong>{scoped.name}</strong>
              </>
            ) : (
              <>No recorded usage matches the business reference in this link.</>
            )}
          </span>
          <button type="button" className="btn btn-ghost" onClick={clearScope}>
            Show all businesses
          </button>
        </div>
      ) : null}

      {unknownMonth ? (
        <p className="panel-note" role="status">
          No recorded month matches “{monthParam}”. This dataset records{" "}
          {recordedMonths[0] ?? "—"} through {recordedMonths[recordedMonths.length - 1] ?? "—"}, so
          the trailing 12-month view is shown instead. Nothing is extrapolated for the requested
          month.
        </p>
      ) : null}

      <div className="toolbar" role="search" aria-label="Filter usage">
        <label className="toolbar-field">
          <span>Search businesses</span>
          <input
            type="search"
            className="search-input"
            placeholder="Name or slug"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label className="toolbar-field">
          <span>Period</span>
          <select
            className="select-input"
            value={period}
            onChange={(e) =>
              writeParam("month", e.target.value === "12mo" ? null : e.target.value)
            }
          >
            <option value="12mo">Trailing 12 months</option>
            {recordedMonths.map((m) => (
              <option key={m} value={m}>
                {shortMonthLabel(m)} {m.slice(0, 4)}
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
          {visible.length} shown · {periodLabel}
        </span>
      </div>

      <h2 className="panel-title">Platform totals · All businesses</h2>
      <div className="tile-grid">
        <article className="tile">
          <h2 className="tile-label">
            {period === "12mo" ? "API requests (12mo)" : "API requests"}
          </h2>
          <p className="tile-value">
            {period === "12mo" ? (
              formatCount(api.requests)
            ) : (
              <Unavailable reason="API counters are recorded only as platform-wide 12-month totals, so a single-month count cannot be shown." />
            )}
          </p>
          <p className="tile-caption">platform-wide recorded traffic</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">API errors (12mo)</h2>
          <p className="tile-value">{formatCount(api.errors)}</p>
          <p className="tile-caption">
            {api.requests === 0
              ? "—"
              : `${((api.errors / api.requests) * 100).toFixed(2)}% of requests`}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Active businesses</h2>
          <p className="tile-value">{formatCount(activeTenantCount())}</p>
          <p className="tile-caption">recorded status — not period-scoped</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Bookings ({period === "12mo" ? "12mo" : shortMonthLabel(period)})</h2>
          <p className="tile-value">{formatCount(periodTotals.bookings)}</p>
          <p className="tile-caption">
            {formatCount(periodTotals.cancellations)} cancelled ·{" "}
            {formatCount(periodTotals.refunds)} refunded · {periodLabel}
          </p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Merchant volume</h2>
          <p className="tile-value">{usd(periodTotals.gmvMinorUnits)}</p>
          <p className="tile-caption">GMV — not Lumin revenue · {periodLabel}</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Limit warnings</h2>
          <p className="tile-value">
            <Unavailable reason="No meter limits or quota definitions are recorded, so no warning can be raised." />
          </p>
          <p className="tile-caption">not tracked in this dataset</p>
        </article>
      </div>

      {businessParam ? (
        <article className="panel">
          <h2 className="panel-title">
            Scoped usage{scoped ? ` — ${scoped.name}` : ""} ({periodLabel})
          </h2>
          {scoped ? (
            <>
              <dl className="kv-list">
                <div className="kv-row">
                  <dt>Business</dt>
                  <dd>
                    <Link className="link" to={`/businesses/${scoped.id}`}>
                      {scoped.name}
                    </Link>{" "}
                    <code className="code-chip">{scoped.slug}</code>
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Plan</dt>
                  <dd>
                    {usd(scoped.planMinorUnits)} / month ·{" "}
                    <Link
                      className="link"
                      to={`/subscriptions?business=${encodeURIComponent(scoped.id)}`}
                      aria-label={`Subscription record for ${scoped.name}`}
                    >
                      Open subscription
                    </Link>
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Bookings</dt>
                  <dd>
                    {formatCount(scoped.bookings)}{" "}
                    <span className="tile-caption">({periodLabel})</span>
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Cancellations</dt>
                  <dd>{formatCount(scoped.cancellations)}</dd>
                </div>
                <div className="kv-row">
                  <dt>Refunds</dt>
                  <dd>{formatCount(scoped.refunds)}</dd>
                </div>
                <div className="kv-row">
                  <dt>Merchant volume</dt>
                  <dd>{usd(scoped.gmvMinorUnits)}</dd>
                </div>
                <div className="kv-row">
                  <dt>API usage</dt>
                  <dd>
                    <Unavailable reason="API counters are recorded platform-wide, not per business." />
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Quota</dt>
                  <dd>
                    <Unavailable reason="No quota or meter limit is recorded for any business." />
                  </dd>
                </div>
              </dl>
              <p className="panel-note">
                Business-scoped figures are the recorded monthly aggregates for this business.
                Selecting a different period re-reads the same recorded series; it does not query a
                live meter.
              </p>
            </>
          ) : (
            <p className="empty-state">
              No recorded usage matches the business reference in this link. It may have been
              removed, or the identifier is invalid.
            </p>
          )}
        </article>
      ) : null}

      <article className="panel">
        <h2 className="panel-title">Usage by business</h2>
        <p className="panel-note">
          Booking volume is recorded per business for each month. API usage is recorded only
          platform-wide, so per-business API counters are marked unavailable rather than shown as
          zero.
        </p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Business</th>
                <th className="num">{bookingsHeader}</th>
                <th className="num">Cancellations</th>
                <th className="num">Refunds</th>
                <th className="num">Merchant volume</th>
                <th className="num">API usage</th>
                <th>State</th>
                <th>Record</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span className="tenant-name">{row.name}</span>
                    <span className="tenant-slug">{row.slug}</span>
                  </td>
                  <td className="num">{formatCount(row.bookings)}</td>
                  <td className="num">{formatCount(row.cancellations)}</td>
                  <td className="num">{formatCount(row.refunds)}</td>
                  <td className="num">{usd(row.gmvMinorUnits)}</td>
                  <td className="num">
                    <Unavailable reason="API counters are recorded platform-wide, not per business." />
                  </td>
                  <td>
                    <span className={`pill pill-${row.status === "active" ? "ok" : "muted"}`}>
                      <span className="pill-dot" aria-hidden="true" />
                      {row.status}
                    </span>
                  </td>
                  <td>
                    <Link className="link" to={`/businesses/${row.id}`}>
                      Open
                    </Link>{" "}
                    <Link
                      className="link"
                      to={`/usage?business=${encodeURIComponent(row.id)}`}
                      aria-label={`Scoped usage for ${row.name}`}
                    >
                      Focus usage
                    </Link>
                  </td>
                </tr>
              ))}
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <p className="empty-state">
                      {scopeUnknown
                        ? "No recorded usage matches this business reference."
                        : "No businesses match the current filters."}
                    </p>
                  </td>
                </tr>
              ) : null}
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
          <li>
            <span>Reset period</span>
            <span className="context-value">
              <Unavailable reason="No meter definitions exist, so no reset period is recorded." />
            </span>
          </li>
        </ul>
      </article>
    </section>
  );
}
