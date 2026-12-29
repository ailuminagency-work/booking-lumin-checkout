import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Chart } from "../components/Chart";
import { DataTable, DataViewNote, SampleOnlyNote, Unavailable, focusFirstControl } from "../components/PageKit";
import {
  latestMonth,
  months,
  platformRevenueByMonth,
  platformRevenueForMonth,
  shortMonthLabel,
  subscriptionDirectory,
  tenantDirectory,
  type SubscriptionRow,
} from "../data/api";
import { formatCount, usd } from "../lib/format";

/**
 * COMMAND 07 — Subscriptions & plans (demo only).
 *
 * The sample dataset assigns a plan to each fictitious business and derives
 * subscription revenue per month from those same plans. It has no billing
 * provider connection, no renewal dates, and no entitlement definitions —
 * those gaps are stated, not faked. Plan changes are a billing action with no
 * authorized workflow here, so no change-plan controls are rendered.
 *
 * Scope: `?business=<id>` scopes the directory and the plan detail panel to
 * one sample business, so the deep link from the directory and the business
 * record carries the exact id — never a hardcoded one.
 */

type StateFilter = "all" | "active" | "inactive";
type PlanFilter = "all" | string;

export default function Subscriptions() {
  const directory = useMemo(() => subscriptionDirectory(), []);
  const plans = useMemo(
    () => Array.from(new Set(directory.map((r) => r.planMinorUnits))).sort((a, b) => a - b),
    [directory],
  );
  const [params, setParams] = useSearchParams();
  const businessParam = params.get("business");
  const scopedRow = businessParam
    ? (directory.find((r) => r.tenant.id === businessParam) ?? null)
    : null;
  const scopeUnknown = Boolean(businessParam) && !scopedRow;

  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const revenue = platformRevenueByMonth();
  const labels = months().map(shortMonthLabel);
  const totalSubscriptionRevenue = revenue.reduce((s, r) => s + r.subscriptionRevenueMinorUnits, 0);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directory.filter((row: SubscriptionRow) => {
      if (businessParam && row.tenant.id !== businessParam) return false;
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
  }, [directory, businessParam, search, stateFilter, planFilter]);

  const filtersActive =
    search !== "" || stateFilter !== "all" || planFilter !== "all" || Boolean(businessParam);

  const toolbar = useRef<HTMLDivElement>(null);

  function clearScope() {
    // "Show all businesses" and "Clear filters" remove themselves; keep focus in the filter bar.
    focusFirstControl(toolbar.current);
    const next = new URLSearchParams(params);
    next.delete("business");
    setParams(next, { replace: true });
  }

  function clearFilters() {
    focusFirstControl(toolbar.current);
    setSearch("");
    setStateFilter("all");
    setPlanFilter("all");
    if (businessParam) clearScope();
  }

  // Recorded plan tiers: assignments and the monthly value those recorded
  // assignments imply. No entitlement or quota data exists to pair with them.
  const tiers = useMemo(() => {
    const counts = new Map<number, number>();
    for (const row of directory) {
      counts.set(row.planMinorUnits, (counts.get(row.planMinorUnits) ?? 0) + 1);
    }
    return plans.map((plan) => ({
      plan,
      assigned: counts.get(plan) ?? 0,
      recordedMonthlyMinorUnits: plan * (counts.get(plan) ?? 0),
    }));
  }, [directory, plans]);

  // Sample-data consistency check, not a provider reconciliation: the sample
  // generator derives subscription revenue from these same plan assignments,
  // so the two figures agree by construction.
  const latest = latestMonth();
  const livePlansMinorUnits = tenantDirectory()
    .filter((r) => r.bookings30d > 0)
    .reduce((sum, r) => sum + r.tenant.planMinorUnits, 0);
  const recordedSubscriptionRevenue = platformRevenueForMonth(latest).subscriptionRevenueMinorUnits;
  const reconciles = livePlansMinorUnits === recordedSubscriptionRevenue;

  return (
    <section aria-labelledby="subscriptions-heading">
      <header className="page-header">
        <h1 id="subscriptions-heading">Subscriptions &amp; plans</h1>
        <p className="page-subtitle">
          Sample plan assignments and subscription revenue — billing is not connected.
        </p>
        <p className="page-actions">
          <a className="btn btn-ghost" href="#plan-details">
            Review plans
          </a>
        </p>
      </header>

      {businessParam ? (
        <div className="scope-bar">
          <span role="status">
            {scopedRow ? (
              <>
                Scoped to <strong>{scopedRow.tenant.name}</strong>
              </>
            ) : (
              <>No recorded subscription matches the business reference in this link.</>
            )}
          </span>
          <button type="button" className="btn btn-ghost" onClick={clearScope}>
            Show all businesses
          </button>
        </div>
      ) : (
        <DataViewNote>
          In this sample, each business has a plan assignment. Renewal dates, payment state and
          provider evidence are not part of the sample, so they are shown as not available and never
          inferred.
        </DataViewNote>
      )}
      <SampleOnlyNote>
        Plan assignments for named businesses exist only in the demo&rsquo;s sample dataset.
      </SampleOnlyNote>

      <div className="toolbar" role="search" aria-label="Filter subscriptions" ref={toolbar}>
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

      <DataTable label="Sample subscription directory">
          <thead>
            <tr>
              <th>Business</th>
              <th className="num">Plan</th>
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
                  <Unavailable compact reason="Renewal dates are not recorded in this dataset." />
                </td>
                <td>
                  <Link
                    className="link"
                    to={`/subscriptions?business=${encodeURIComponent(row.tenant.id)}`}
                    aria-label={`Plan details for ${row.tenant.name}`}
                  >
                    Plan details
                  </Link>{" "}
                  <Link
                    className="link"
                    to={`/businesses/${row.tenant.id}`}
                    aria-label={`Business record for ${row.tenant.name}`}
                  >
                    Open business record
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <p className="empty-state">
                    {scopeUnknown
                      ? "No recorded subscription matches this business reference."
                      : "No businesses match the current filters."}
                  </p>
                </td>
              </tr>
            ) : null}
          </tbody>
      </DataTable>
      <p className="panel-note">
        Renewal: not available for any business — the sample holds no renewal dates and no billing
        provider is connected.
      </p>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Subscription revenue by month</h2>
          <p className="panel-note">
            Sample platform income from plan assignments — {formatCount(directory.length)}{" "}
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
            ariaLabel={`Bar chart of monthly sample subscription revenue for the last 12 months, totaling ${usd(totalSubscriptionRevenue)}`}
          />
        </article>

        <article className="panel" id="plan-details">
          <h2 className="panel-title">
            {scopedRow ? `Plan details — ${scopedRow.tenant.name}` : "Plan details"}
          </h2>

          {scopedRow ? (
            <>
              <dl className="kv-list">
                <div className="kv-row">
                  <dt>Business</dt>
                  <dd>
                    <Link className="link" to={`/businesses/${scopedRow.tenant.id}`}>
                      {scopedRow.tenant.name}
                    </Link>{" "}
                    <code className="code-chip">{scopedRow.tenant.slug}</code>
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Sample plan</dt>
                  <dd>{usd(scopedRow.planMinorUnits)} / month</dd>
                </div>
                <div className="kv-row">
                  <dt>State</dt>
                  <dd>
                    <span
                      className={`pill pill-${scopedRow.tenant.status === "active" ? "ok" : "muted"}`}
                    >
                      <span className="pill-dot" aria-hidden="true" />
                      {scopedRow.tenant.status}
                    </span>
                  </dd>
                </div>
                <div className="kv-row">
                  <dt>Renewal</dt>
                  <dd>
                    <Unavailable reason="Renewal dates are not recorded in this dataset." />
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
                    <Unavailable reason="No meter or quota limits are defined in this dataset." />{" "}
                    <Link
                      className="link"
                      to={`/usage?business=${encodeURIComponent(scopedRow.tenant.id)}`}
                      aria-label={`Recorded usage for ${scopedRow.tenant.name}`}
                    >
                      Recorded usage
                    </Link>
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
                Subscription state shown here is the sample assignment. Payment status, provider
                evidence, and expiry cannot be verified from this dataset and are never inferred.
              </p>
            </>
          ) : (
            <>
              <DataTable label="Sample plan tiers" compact>
                  <thead>
                    <tr>
                      <th className="num">Plan</th>
                      <th className="num">Businesses assigned</th>
                      <th className="num">Monthly value (sample)</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tiers.map((tier) => (
                      <tr key={tier.plan}>
                        <td className="num">{usd(tier.plan)} / month</td>
                        <td className="num">{formatCount(tier.assigned)}</td>
                        <td className="num">{usd(tier.recordedMonthlyMinorUnits)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setPlanFilter(String(tier.plan))}
                            aria-label={`Show businesses on the ${usd(tier.plan)} plan`}
                          >
                            Show
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
              </DataTable>
              <dl className="kv-list">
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
                Sample-data consistency check for {shortMonthLabel(latest)} {latest.slice(0, 4)} (not
                a provider reconciliation): plan assignments of businesses that recorded activity
                total <strong>{usd(livePlansMinorUnits)}</strong>; the sample subscription revenue for
                that month is <strong>{usd(recordedSubscriptionRevenue)}</strong>.{" "}
                {reconciles
                  ? "These agree, so no provider mismatch is indicated by the recorded data."
                  : "These do not agree, so the sample generator is out of step with its own plan list."}{" "}
                The sample generator derives subscription revenue from these same plan assignments,
                so this check cannot detect a billing problem, and no billing provider is connected
                to confirm either figure.
              </p>
            </>
          )}
        </article>
      </div>
    </section>
  );
}
