import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable, SampleOnlyNote, focusFirstControl } from "../components/PageKit";
import { recentFailures, tenantDirectory, type FailureEvent } from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

/**
 * COMMAND 12 — Audit & incident records (demo only).
 *
 * The only evidence the sample dataset holds is its failure event feed
 * (booking failures and function errors). It is presented as that feed — NOT
 * as an administrative audit log of staff actions or as incident records,
 * neither of which exists here. Each event names a business, never an actor,
 * and carries a severity, never an outcome. Events are immutable from this
 * screen: no edit or delete controls are rendered, and there is no export
 * because no authorized export workflow exists. Per-business events exist only
 * in the sample: staff read aggregate views only (D-010, SI-15).
 */

const KIND_LABELS: Record<FailureEvent["kind"], string> = {
  booking_failed: "Booking failed",
  webhook_rejected: "Webhook rejected",
  function_error: "Function error",
};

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

  // Events in the current business and severity scope, before the kind filter.
  const scoped = useMemo(
    () =>
      failures.filter(
        (f) =>
          (severityFilter === "all" || f.severity === severityFilter) &&
          (businessFilter === "all" || f.tenantName === businessFilter),
      ),
    [failures, severityFilter, businessFilter],
  );
  const rows = useMemo(
    () => scoped.filter((f) => kindFilter === "all" || f.kind === kindFilter),
    [scoped, kindFilter],
  );

  // Every known event kind, each with the number of rows choosing it would show
  // under the other filters. A kind with no events in that scope reads "(0)"
  // rather than disappearing, so a chosen kind always stays visible and choosing
  // it shows exactly the count its option promised.
  const kinds = useMemo(
    () =>
      (Object.keys(KIND_LABELS) as FailureEvent["kind"][]).map((kind) => ({
        kind,
        count: scoped.filter((f) => f.kind === kind).length,
      })),
    [scoped],
  );

  const filtersActive =
    kindFilter !== "all" || severityFilter !== "all" || businessFilter !== "all";

  const toolbar = useRef<HTMLDivElement>(null);

  function clearFilters() {
    focusFirstControl(toolbar.current);
    setKindFilter("all");
    setSeverityFilter("all");
    setBusinessFilter("all");
  }

  return (
    <section aria-labelledby="audit-heading">
      <header className="page-header">
        <h1 id="audit-heading">Audit &amp; incident records</h1>
        <p className="page-subtitle">
          Sample operational events, not audit or incident records — read-only, immutable from this
          screen.
        </p>
      </header>

      <p className="panel-note data-view-note">
        <span className="note-tag">Sample data</span>
        This screen shows the demo&rsquo;s sample failure event feed: booking failures and function
        errors.
        It is not an administrative audit log of staff actions, and no event here is an incident
        record — administrative audit and incident records are not part of this dataset. Events name
        businesses and booking references only; customer identity is never present.
      </p>
      <SampleOnlyNote>
        These per-business events, the business filter and the booking references exist only in the
        demo&rsquo;s sample dataset.
      </SampleOnlyNote>

      <div className="toolbar" role="group" aria-label="Filter event records" ref={toolbar}>
        <label className="toolbar-field">
          <span>Event</span>
          <select
            className="select-input"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as KindFilter)}
          >
            <option value="all">All events</option>
            {kinds.map(({ kind, count }) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]} ({count})
              </option>
            ))}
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
            <option value="high">High severity</option>
            <option value="medium">Medium severity</option>
            <option value="low">Low severity</option>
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

      <DataTable label="Sample operational events">
          <thead>
            <tr>
              <th>Time (UTC)</th>
              <th>Business</th>
              <th>Event</th>
              <th>Code</th>
              <th>Booking ref</th>
              <th>Severity</th>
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
                  <p className="empty-state">No sample events match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
      </DataTable>

      <article className="panel">
        <h2 className="panel-title">Event timeline</h2>
        <p className="panel-note">
          The same sample events, newest first. Each entry is a sample failure event, not an
          incident — interpretation (root cause, incident status) is not part of the event.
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
        {formatCount(failures.length)} sample events in total. No event can be edited, deleted, or
        exported from this screen: mutation would destroy the integrity of an event record, and no
        authorized export workflow exists in this Command Center. The{" "}
        <Link className="link" to="/businesses">
          business directory
        </Link>{" "}
        lists the sample businesses these events name.
      </p>
    </section>
  );
}
