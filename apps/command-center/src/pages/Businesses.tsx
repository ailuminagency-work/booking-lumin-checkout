import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Chart } from "../components/Chart";
import { DataTable, DataViewNote, SampleOnlyNote, focusFirstControl } from "../components/PageKit";
import { tenantDirectory, type TenantDirectoryRow } from "../data/api";
import { formatCount, formatDate, usd } from "../lib/format";

/**
 * COMMAND 02 — Business directory (demo only).
 *
 * Search, status and plan filters query the sample directory only. The
 * directory carries the profile identifier (slug), plan assignment, status,
 * join date and monthly figures of the fictitious sample businesses — nothing
 * else, so no additional profile dimension is invented. Each row opens its
 * exact sample business record, and the plan/usage cells carry the business
 * id into the scoped subscription and usage views (never a hardcoded id).
 *
 * Per-business figures exist only in the sample: platform staff read the four
 * aggregate views, which carry no business identity (D-010, SI-15).
 */

type SortKey = "name" | "status" | "plan" | "bookings30d" | "gmv30d" | "joined";
type StatusFilter = "all" | "active" | "inactive";
type PlanFilter = "all" | string;

/** Bounded page size — the directory never renders an unbounded table. */
const PAGE_SIZE = 10;

const sortValue = (row: TenantDirectoryRow, key: SortKey): string | number => {
  switch (key) {
    case "name":
      return row.tenant.name.toLowerCase();
    case "status":
      return row.tenant.status;
    case "plan":
      return row.tenant.planMinorUnits;
    case "bookings30d":
      return row.bookings30d;
    case "gmv30d":
      return row.gmv30dMinorUnits;
    case "joined":
      return row.tenant.joinedAt;
  }
};

export default function Businesses() {
  const directory = useMemo(() => tenantDirectory(), []);
  const plans = useMemo(
    () =>
      Array.from(new Set(directory.map((r) => r.tenant.planMinorUnits))).sort((a, b) => a - b),
    [directory],
  );

  const [sortKey, setSortKey] = useState<SortKey>("gmv30d");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [params, setParams] = useSearchParams();
  const status = params.get("status");
  const filter: StatusFilter = status === "active" || status === "inactive" ? status : "all";
  const setFilter = (value: StatusFilter) => setParams(value === "all" ? {} : { status: value }, { replace: true });
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = directory.filter((r) => {
      if (filter !== "all" && r.tenant.status !== filter) return false;
      if (planFilter !== "all" && String(r.tenant.planMinorUnits) !== planFilter) return false;
      if (
        q &&
        !r.tenant.name.toLowerCase().includes(q) &&
        !r.tenant.slug.toLowerCase().includes(q)
      )
        return false;
      return true;
    });
    return [...all].sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [directory, sortKey, sortDir, filter, planFilter, search]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const sortIndicator = (key: SortKey) =>
    key === sortKey ? (sortDir === "asc" ? " ▲" : " ▼") : "";

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  // Clamp instead of resetting in an effect: filters that shrink the result
  // set can never leave the pager on a page that no longer exists.
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * PAGE_SIZE;
  const visible = rows.slice(firstIndex, firstIndex + PAGE_SIZE);

  const filtersActive = filter !== "all" || planFilter !== "all" || search !== "";
  const toolbar = useRef<HTMLDivElement>(null);
  function clearFilters() {
    focusFirstControl(toolbar.current);
    setFilter("all");
    setPlanFilter("all");
    setSearch("");
    setPage(1);
  }

  const headers: Array<{ key: SortKey; label: string; numeric?: boolean }> = [
    { key: "name", label: "Business" },
    { key: "status", label: "Status" },
    { key: "plan", label: "Plan", numeric: true },
    // The figure is the latest sample month, not a rolling 30 days (same
    // label as the business record).
    { key: "bookings30d", label: "Bookings (latest month)", numeric: true },
    { key: "gmv30d", label: "GMV (latest month)", numeric: true },
    { key: "joined", label: "Joined" },
  ];

  return (
    <section aria-labelledby="businesses-heading">
      <header className="page-header">
        <h1 id="businesses-heading">Businesses</h1>
        <p className="page-subtitle">
          Sample tenant directory — profile, plan and monthly figures from the demo dataset
        </p>
      </header>

      <DataViewNote>
        Sample tenant directory: profile identifier (slug), status, plan assignment, join date and
        monthly booking/GMV figures for fictitious businesses. Customer records and contact details
        are not part of this dataset.
      </DataViewNote>
      <SampleOnlyNote>
        This directory of named businesses and their monthly bookings and merchant volume exists only
        in the demo&rsquo;s sample dataset.
      </SampleOnlyNote>

      <div className="toolbar" role="group" aria-label="Filter businesses" ref={toolbar}>
        <label className="toolbar-field">
          <span>Search businesses</span>
          <input
            type="search"
            className="search-input"
            placeholder="Name or slug"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        {(["all", "active", "inactive"] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={`filter-btn ${filter === f ? "is-active" : ""}`}
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setPage(1);
            }}
          >
            {f === "all" ? "All statuses" : f === "active" ? "Active" : "Inactive"}
          </button>
        ))}
        <label className="toolbar-field">
          <span>Plan</span>
          <select
            className="select-input"
            value={planFilter}
            onChange={(e) => {
              setPlanFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All plans</option>
            {plans.map((p) => (
              <option key={p} value={String(p)}>
                {usd(p)} / month
              </option>
            ))}
          </select>
        </label>
        {filtersActive ? (
          <button type="button" className="btn btn-ghost" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
        <span className="toolbar-note" role="status" aria-live="polite">
          {rows.length} shown
        </span>
      </div>

      <DataTable label="Sample business directory">
          <thead>
            <tr>
              {headers.map((h) => (
                <th
                  key={h.key}
                  className={h.numeric ? "num" : undefined}
                  aria-sort={
                    h.key === sortKey ? (sortDir === "asc" ? "ascending" : "descending") : "none"
                  }
                >
                  <button type="button" className="th-sort" onClick={() => toggleSort(h.key)}>
                    {h.label}
                    {sortIndicator(h.key)}
                  </button>
                </th>
              ))}
              <th>12-month trend</th>
              <th>Record</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.tenant.id}>
                <td>
                  <span className="tenant-name" id={`business-name-${r.tenant.id}`}>{r.tenant.name}</span>
                  <code className="tenant-slug">{r.tenant.slug}</code>
                </td>
                <td>
                  <span className={`pill pill-${r.tenant.status === "active" ? "ok" : "muted"}`}>
                    <span className="pill-dot" aria-hidden="true" />
                    {r.tenant.status}
                  </span>
                </td>
                <td className="num">
                  <Link
                    className="link"
                    to={`/subscriptions?business=${encodeURIComponent(r.tenant.id)}`}
                    aria-label={`Plan for ${r.tenant.name}: ${usd(r.tenant.planMinorUnits)} per month`}
                  >
                    {usd(r.tenant.planMinorUnits)} / month
                  </Link>
                </td>
                <td className="num">{formatCount(r.bookings30d)}</td>
                <td className="num">{usd(r.gmv30dMinorUnits)}</td>
                <td>{formatDate(r.tenant.joinedAt)}</td>
                <td>
                  <Chart
                    variant="sparkline"
                    series={[{ name: "Bookings", values: r.bookingsSeries, color: "#5b3df5" }]}
                    ariaLabel={`Sparkline of monthly bookings for ${r.tenant.name} over 12 months, latest ${r.bookings30d}`}
                  />
                </td>
                <td className="row-actions">
                  {/* Named "Open" like the other row actions; the business name is its description. */}
                  <Link className="link" to={`/businesses/${r.tenant.id}`} aria-describedby={`business-name-${r.tenant.id}`}>
                    Open
                  </Link>{" "}
                  <Link
                    className="link"
                    to={`/usage?business=${encodeURIComponent(r.tenant.id)}`}
                    aria-label={`Usage for ${r.tenant.name}`}
                  >
                    Usage
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8}>
                  <p className="empty-state">No businesses match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
      </DataTable>

      {rows.length > PAGE_SIZE ? (
        <nav className="pagination" aria-label="Business directory pages">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPage(currentPage - 1)}
            disabled={currentPage === 1}
          >
            Previous
          </button>
          <span className="pagination-status" role="status" aria-live="polite">
            Showing {firstIndex + 1}–{Math.min(firstIndex + PAGE_SIZE, rows.length)} of{" "}
            {rows.length} · page {currentPage} of {pageCount}
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setPage(currentPage + 1)}
            disabled={currentPage === pageCount}
          >
            Next
          </button>
        </nav>
      ) : null}
    </section>
  );
}
