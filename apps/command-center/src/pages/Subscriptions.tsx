import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Chart } from "../components/Chart";
import { Unavailable } from "../components/PageKit";
import {
  months,
  platformRevenueByMonth,
  shortMonthLabel,
  subscriptionDirectory,
  type SubscriptionRow,
} from "../data/api";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 07 — Subscriptions & plans.
 *
 * The dataset records a plan assignment per business and the resulting
 * subscription revenue per month. It has no billing provider connection, no
 * renewal dates, and no entitlement definitions — those gaps are stated, not
 * faked. Plan changes are a billing action with no authorized workflow here,
 * so no change-plan controls are rendered.
 */

type StateFilter = "all" | "active" | "inactive";
type PlanFilter = "all" | string;

export default function Subscriptions() {
  const directory = subscriptionDirectory();
  const plans = useMemo(
    () =>
      Array.from(new Set(directory.map((r) => r.planMinorUnits))).sort((a, b) => a - b),
    [directory],
  );
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const revenue = platformRevenueByMonth();
  const labels = months().map(shortMonthLabel);
  const totalSubscriptionRevenue = revenue.reduce((s, r) => s + r.subscriptionRevenueMinorUnits, 0);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directory.filter((row: SubscriptionRow) => {
      if (stateFilter !== "all" && row.tenant.status !== stateFilter) return false;
      if (planFilter !== "all" && String(row.planMinorUnits) !== planFilter) return false;
      if (
        q &&
        !row.tenant.name.toLowerCase().includes(q) &&
        !row.tenant.slug.toLowerCase().includes(q)
      )
        return false;
      return true;
    });
  }, [directory, search, stateFilter, planFilter]);

  const filtersActive = search !== "" || stateFilter !== "all" || planFilter !== "all";

  function clearFilters() {
    setSearch("");
    setStateFilter("all");
    setPlanFilter("all");
  }

  return (
    <section aria-labelledby="subscriptions-heading">
      <header className="page-header">
        <h1 id="subscriptions-heading">Subscriptions &amp; plans</h1>
        <p className="page-subtitle">
          Recorded plan assignments and platform subscription revenue — billing is not connected.
        </p>
      </header>

      <div className="toolbar" role="search" aria-label="Filter subscriptions">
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
          <span>Plan</span>
          <select
            className="select-input"
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
          >
            <option value="all">All plans</option>
            {plans.map((p) => (
              <option key={p} value={String(p)}>
                {usd(p)} / month
              </option>
            ))}
          </select>
        </label>
        <label className="toolbar-field">
          <span>State</span>
          <select
            className="select-input"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as StateFilter)}
          >
            <option value="all">All states</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
        {filtersActive ? (
          <button type="button" className="btn btn-ghost" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
        <span className="toolbar-note">{rows.length} shown</span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Business</th>
              <th>Plan</th>
              <th>State</th>
              <th>Renewal</th>
              <th>Record</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.tenant.id}>
                <td>
                  <span className="tenant-name">{row.tenant.name}</span>
                  <span className="tenant-slug">{row.tenant.slug}</span>
                </td>
                <td className="num">{usd(row.planMinorUnits)} / month</td>
                <td>
                  <span className={`pill pill-${row.tenant.status === "active" ? "ok" : "muted"}`}>
                    <span className="pill-dot" aria-hidden="true" />
                    {row.tenant.status}
                  </span>
                </td>
                <td>
                  <Unavailable reason="Renewal dates are not recorded in this dataset." />
                </td>
                <td>
                  <Link className="link" to={`/businesses/${row.tenant.id}`}>
                    Open business record
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <p className="empty-state">No businesses match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Subscription revenue by month</h2>
          <p className="panel-note">
            Recorded platform income from plan assignments — {formatCount(directory.length)}{" "}
            businesses, trailing 12 months.
          </p>
          <Chart
            variant="bar"
            labels={labels}
            padLeft={86}
            formatValue={(v) => usd(v)}
            series={[
              {
                name: "Subscription revenue",
                values: revenue.map((r) => r.subscriptionRevenueMinorUnits),
                color: "#5b3df5",
              },
            ]}
            ariaLabel={`Bar chart of monthly platform subscription revenue for the last 12 months, totaling ${usd(totalSubscriptionRevenue)}`}
          />
        </article>
        <article className="panel">
          <h2 className="panel-title">Plan details</h2>
          <dl className="kv-list">
            <div className="kv-row">
              <dt>Plan definitions</dt>
              <dd>
                <Unavailable reason="Versioned plan and entitlement definitions are not part of this dataset." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Entitlements</dt>
              <dd>
                <Unavailable reason="No entitlement records exist for these plan assignments." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Usage limits</dt>
              <dd>
                <Unavailable reason="No meter or quota limits are defined in this dataset." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Billing source</dt>
              <dd>
                <Unavailable reason="No billing provider is connected; provider state cannot be claimed." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Change plan</dt>
              <dd>
                <Unavailable reason="No authorized billing workflow exists in this Command Center." />
              </dd>
            </div>
          </dl>
          <p className="panel-note">
            Subscription state shown here is the recorded assignment. Payment status, provider
            evidence, and expiry cannot be verified from this dataset and are never inferred.
          </p>
        </article>
      </div>
    </section>
  );
}
