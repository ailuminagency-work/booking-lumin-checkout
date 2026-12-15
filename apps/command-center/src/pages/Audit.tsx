import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { recentFailures, tenantDirectory, type FailureEvent } from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

/**
 * COMMAND 12 — Audit & incident records.
 *
 * The only recorded evidence this dataset holds is the operational event feed
 * (platform API failures, webhook rejections, function errors). It is
 * presented honestly as that feed — NOT as an administrative audit log of
 * staff actions, which does not exist here. Events are immutable from this
 * screen: no edit or delete controls are rendered, and there is no export
 * because no authorized export workflow exists.
 */

type KindFilter = "all" | FailureEvent["kind"];
type SeverityFilter = "all" | FailureEvent["severity"];
type BusinessFilter = "all" | string;

export default function Audit() {
  const failures = recentFailures();
  const tenants = tenantDirectory();
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [params, setParams] = useSearchParams();
  const businessId = params.get('business');
  const businessFilter: BusinessFilter = businessId === null ? 'all' :
    tenants.find(t => t.tenant.id === businessId)?.tenant.name ?? '';
  function setBusinessFilter(name: string) {
    const selected = tenants.find(t => t.tenant.name === name);
    setParams(selected ? { business: selected.tenant.id } : {}, { replace: true });
  }

  const rows = useMemo(
    () =>
      failures.filter(
        (f) =>
          (kindFilter === "all" || f.kind === kindFilter) &&
          (severityFilter === "all" || f.severity === severityFilter) &&
          (businessFilter === "all" || f.tenantName === businessFilter),
      ),
    [failures, kindFilter, severityFilter, businessFilter],
  );

  const filtersActive =
    kindFilter !== "all" || severityFilter !== "all" || businessFilter !== "all";

  function clearFilters() {
    setKindFilter("all");
    setSeverityFilter("all");
    setBusinessFilter("all");
  }

  return (
    <section aria-labelledby="audit-heading">
      <header className="page-header">
        <h1 id="audit-heading">Audit &amp; incident records</h1>
        <p className="page-subtitle">
          Recorded operational event feed — read-only, immutable from this screen.
        </p>
      </header>

      <p className="panel-note data-view-note">
        This screen shows the recorded operational event feed: booking attempts, webhook receipts,
        and function errors observed by the platform. It is not an administrative audit log of staff
        actions — administrative audit records are not part of this dataset. Events reference
        businesses by name and bookings by public reference only; customer identity is never present.
      </p>

      <div className="toolbar" aria-label="Filter event records">
        <label className="toolbar-field">
          <span>Event</span>
          <select
            className="select-input"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as KindFilter)}
          >
            <option value="all">All events</option>
            <option value="booking_failed">Booking failed</option>
            <option value="webhook_rejected">Webhook rejected</option>
            <option value="function_error">Function error</option>
          </select>
        </label>
        <label className="toolbar-field">
          <span>Outcome</span>
          <select
            className="select-input"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as SeverityFilter)}
          >
            <option value="all">All severities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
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
            {!businessFilter && <option value="">Business not found</option>}
            {tenants.map((t) => (
              <option key={t.tenant.id} value={t.tenant.name}>
                {t.tenant.name}
              </option>
            ))}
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
              <th>Time (UTC)</th>
              <th>Actor</th>
              <th>Event</th>
              <th>Code</th>
              <th>Booking ref</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className={`sev-row-${f.severity}`}>
                <td>{formatTimestamp(f.timestamp)}</td>
                <td>{f.tenantName}</td>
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
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <p className="empty-state">No recorded events match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <article className="panel">
        <h2 className="panel-title">Incident timeline</h2>
        <p className="panel-note">
          The same recorded events, in observation order. Each entry is an observed platform event —
          interpretation (root cause, incident status) is not part of the record.
        </p>
        {rows.length === 0 ? (
          <p className="empty-state">No events match the current filters.</p>
        ) : (
          <ol className="timeline">
            {rows.map((f) => (
              <li key={f.id} className={`timeline-item sev-${f.severity}`}>
                <span className="timeline-time">{formatTimestamp(f.timestamp)} UTC</span>
                <span className="timeline-body">
                  {f.kind.replace(/_/g, " ")} · <code className="code-chip">{f.code}</code> ·{" "}
                  {f.tenantName}
                  {f.bookingReference ? ` · ${f.bookingReference}` : ""}
                </span>
                <span className={`pill sev-${f.severity}`}>
                  <span className="pill-dot" aria-hidden="true" />
                  {f.severity}
                </span>
              </li>
            ))}
          </ol>
        )}
      </article>

      <p className="panel-note">
        {formatCount(failures.length)} events are recorded in total. No event can be edited, deleted,
        or exported from this screen: mutation would destroy the integrity of an event record, and no
        authorized export workflow exists in this Command Center.{" "}
        <Link className="link" to="/businesses">
          Business records
        </Link>{" "}
        link each event context to its recorded directory entry.
      </p>
    </section>
  );
}
