import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Chart } from "../components/Chart";
import { DataTable, SampleOnlyNote, Unavailable, focusFirstControl } from "../components/PageKit";
import {
  adapterHealthSnapshots,
  apiFailureRateByMonth,
  months,
  recentFailures,
  shortMonthLabel,
  type AdapterHealthSnapshot,
} from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

/**
 * COMMAND 06 — System health (demo only).
 *
 * Every status here comes from a sample adapter observation (kind, provider,
 * status, 24h error count, p95 latency, check time). The sample holds no
 * environment identity, no deployed revisions, no liveness or readiness
 * probes, and no release-gate evidence, so those are labelled unavailable
 * rather than inferred. The snapshot is static: there is no refresh action,
 * because re-reading it cannot produce a new observation, and no
 * restart/deploy control, because no approved operational workflow exists in
 * this Command Center.
 */

type StatusFilter = "all" | AdapterHealthSnapshot["status"];

export default function Health() {
  const adapters = adapterHealthSnapshots();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const failureRates = apiFailureRateByMonth();
  const labels = months().map(shortMonthLabel);
  const failures = recentFailures();
  const latestRate = failureRates[failureRates.length - 1];
  // The latest check time across adapters, never just the first adapter's.
  const checkedAt = adapters.map((a) => a.checkedAt).sort().at(-1);
  const observationInstants = Array.from(new Set(adapters.map((a) => a.checkedAt)));
  const degradedCount = adapters.filter((a) => a.status === "degraded").length;
  const notOkCount = adapters.filter((a) => a.status !== "ok").length;
  const rows = adapters.filter((a) => statusFilter === "all" || a.status === statusFilter);
  const toolbar = useRef<HTMLDivElement>(null);

  return (
    <section aria-labelledby="health-heading">
      <header className="page-header">
        <h1 id="health-heading">System health</h1>
        <p className="page-subtitle">Integration adapters, API reliability, and recent failures</p>
        <p className="page-actions">
          <span className="observed-at">
            Observed {checkedAt ? formatTimestamp(checkedAt) : "—"} UTC · sample snapshot
          </span>
          <Link className="btn btn-ghost" to="/integrations">
            Investigate providers
          </Link>
        </p>
      </header>

      <p className="panel-note data-view-note">
        <span className="note-tag">Sample data</span>
        Statuses come from the sample&rsquo;s adapter observations and API counters only. Service
        revisions, environment identity (staging/production), live uptime and dependency telemetry
        are not part of the sample, so none is shown. This is a static sample snapshot: there is no
        refresh action because re-querying the snapshot cannot produce new observations.
      </p>

      <div className="tile-grid">
        {adapters.map((a) => (
          <article key={a.kind} className={`tile adapter-card adapter-${a.status}`}>
            <h2 className="tile-label">{a.kind} adapter</h2>
            <p className="tile-value">
              <span className={`pill pill-${a.status}`}>
                <span className="pill-dot" aria-hidden="true" />
                {a.status}
              </span>
            </p>
            <p className="tile-caption">
              {a.provider} · {formatCount(a.errorCount24h)} errors (24h) · p95{" "}
              {formatCount(a.p95LatencyMs)} ms
            </p>
          </article>
        ))}
        <article className="tile">
          <h2 className="tile-label">Database</h2>
          <p className="tile-value">
            <span className="unavailable-marker" title="Database health is not recorded in this dataset.">
              Not tracked
            </span>
          </p>
          <p className="tile-caption">no database telemetry exists in this dataset</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Queues</h2>
          <p className="tile-value">
            <span className="unavailable-marker" title="Queue health is not recorded in this dataset.">
              Not tracked
            </span>
          </p>
          <p className="tile-caption">no queue telemetry exists in this dataset</p>
        </article>
        <article className="tile">
          <h2 className="tile-label">Release</h2>
          <p className="tile-value">
            <span className="unavailable-marker" title="Release identity is not recorded in this dataset.">
              Not tracked
            </span>
          </p>
          <p className="tile-caption">no release or deployment records exist in this dataset</p>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Service inventory</h2>
        <p className="panel-note">
          Sample adapter observations with their status; check times are listed under the sample
          observations below. Deployed revisions and environment identity are not part of this
          dataset.
        </p>
        <div className="toolbar" role="group" aria-label="Filter service inventory" ref={toolbar}>
          <label className="toolbar-field">
            <span>State</span>
            <select
              className="select-input"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="all">All states</option>
              <option value="ok">OK</option>
              <option value="degraded">Degraded</option>
              <option value="down">Down</option>
            </select>
          </label>
          <label className="toolbar-field">
            <span>Environment</span>
            <select className="select-input" value="all" disabled aria-disabled="true">
              <option value="all">Not recorded</option>
            </select>
          </label>
          {statusFilter !== "all" ? (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                // The button removes itself; keep focus in the filter bar.
                focusFirstControl(toolbar.current);
                setStatusFilter("all");
              }}
            >
              Clear filter
            </button>
          ) : null}
          <span className="toolbar-note">
            {rows.length} of {adapters.length} shown
          </span>
        </div>
        <p className="panel-note">
          An environment filter cannot be applied: this dataset records no staging/production
          identity for any observation, so no environment can be claimed for a row.
        </p>
        <DataTable label="Sample service inventory">
            <thead>
              <tr>
                <th>Service</th>
                <th>Environment</th>
                <th>Status</th>
                <th>Revision</th>
                <th>Investigate</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.kind}>
                  <td>
                    <span className="tenant-name">{a.kind} adapter</span>
                    <span className="tenant-slug">{a.provider}</span>
                  </td>
                  <td>
                    <span className="unavailable-marker" title="Environment identity is not recorded in this dataset.">
                      Not recorded
                    </span>
                  </td>
                  <td>
                    <span className={`pill pill-${a.status}`}>
                      <span className="pill-dot" aria-hidden="true" />
                      {a.status}
                    </span>
                  </td>
                  <td>
                    <span className="unavailable-marker" title="Deployed revision is not recorded in this dataset.">
                      Not recorded
                    </span>
                  </td>
                  <td>
                    <Link
                      className="link"
                      to={`/integrations?provider=${encodeURIComponent(a.provider)}`}
                      aria-label={`Investigate ${a.provider} ${a.kind} adapter`}
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <p className="empty-state">No sample service matches the current state filter.</p>
                  </td>
                </tr>
              ) : null}
            </tbody>
        </DataTable>
      </article>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Sample observations</h2>
          <dl className="kv-list">
            <div className="kv-row">
              <dt>Observed at</dt>
              <dd>{checkedAt ? `${formatTimestamp(checkedAt)} UTC` : "—"}</dd>
            </div>
            <div className="kv-row">
              <dt>Observation instants</dt>
              <dd>
                {observationInstants.length} distinct check time
                {observationInstants.length === 1 ? "" : "s"} across {adapters.length} sample
                adapter observation{adapters.length === 1 ? "" : "s"}
              </dd>
            </div>
            <div className="kv-row">
              <dt>Liveness (process up)</dt>
              <dd>
                <Unavailable reason="The dataset records one aggregate adapter status per capability; a separate liveness probe result is not recorded, so ready and live can never be collapsed into one claim." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Readiness (dependencies usable)</dt>
              <dd>
                <Unavailable reason="Readiness requires dependency probes, which are not recorded in this dataset." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Environment identity</dt>
              <dd>
                <Unavailable reason="No staging or production identity is recorded for any observation." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Deployed revision</dt>
              <dd>
                <Unavailable reason="Deployed source revisions are not recorded in this dataset; see the release screen." />
              </dd>
            </div>
          </dl>
          <p className="panel-note">
            Provider-level investigation lives in{" "}
            <Link className="link" to="/integrations">
              integration monitoring
            </Link>
            ; source and schema review is on the{" "}
            <Link className="link" to="/release">
              release screen
            </Link>
            .
          </p>
        </article>

        <article className="panel">
          <h2 className="panel-title">Dependency and telemetry states</h2>
          <p className="panel-note">
            States the reference screen distinguishes. Only the ones the sample can measure carry a
            value; the rest are labelled, never inferred.
          </p>
          <ul className="context-list">
            <li>
              <span>Degraded dependency</span>
              <span className="context-value">
                {degradedCount} of {adapters.length} sample adapters degraded
              </span>
            </li>
            <li>
              <span>Failing observations</span>
              <span className="context-value">
                {notOkCount} of {adapters.length} sample adapters not OK
              </span>
            </li>
            <li>
              <span>Timeout</span>
              <span className="context-value">
                <span className="unavailable-marker" title="Request-level timeouts are not recorded; only a 24-hour error count exists.">
                  Not available
                </span>
              </span>
            </li>
            <li>
              <span>Version mismatch</span>
              <span className="context-value">
                <span className="unavailable-marker" title="No revision or schema identity is recorded, so a mismatch cannot be detected.">
                  Not available
                </span>
              </span>
            </li>
            <li>
              <span>Stale telemetry</span>
              <span className="context-value">
                <span className="unavailable-marker" title="The dataset is a single static observation with no refresh loop, so telemetry age cannot be evaluated here.">
                  Not available
                </span>
              </span>
            </li>
          </ul>
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Release gates</h2>
        <p className="panel-note">
          Gate results would require CI, schema-parity, and acceptance evidence from the release
          pipeline. None of that is recorded in this dataset, so every gate is marked unavailable —
          never shown as passing.
        </p>
        <ul className="context-list">
          {["Schema parity", "Runtime health", "Operational acceptance"].map((gate) => (
            <li key={gate}>
              <span>{gate}</span>
              <span className="context-value">
                <span className="unavailable-marker" title="No release evidence is recorded in this dataset.">
                  Not available
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="panel-note">
          No restart, deploy, or remediation controls are offered: those require an approved
          operational workflow that does not exist in this Command Center.
        </p>
        <p className="page-actions">
          <Link className="btn btn-ghost" to="/release">
            Open release
          </Link>
        </p>
      </article>

      <article className="panel">
        <h2 className="panel-title">API failure rate by month</h2>
        <Chart
          variant="line"
          labels={labels}
          formatValue={(v, digits) => `${v.toFixed(Math.max(2, digits))}%`}
          padLeft={56}
          series={[
            {
              name: "API failure rate",
              values: failureRates.map((r) => r.ratePct),
              color: "#dc2626",
            },
          ]}
          ariaLabel={`Line chart of monthly sample API failure rate in percent over 12 months, latest ${latestRate ? latestRate.ratePct.toFixed(2) : "0"} percent`}
        />
      </article>

      <article className="panel">
        <h2 className="panel-title">Recent failures</h2>
        <p className="panel-note">
          Last {failures.length} platform failures in the sample feed. Booking references only —
          customer identity is never surfaced here.
        </p>
        <SampleOnlyNote>
          These per-business failure events and their booking references exist only in the
          demo&rsquo;s sample dataset.
        </SampleOnlyNote>
        <DataTable label="Recent sample platform failures">
            <thead>
              <tr>
                <th>Time (UTC)</th>
                <th>Business</th>
                <th>Type</th>
                <th>Code</th>
                <th>Booking ref</th>
                <th>Severity</th>
              </tr>
            </thead>
            <tbody>
              {failures.map((f) => (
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
            </tbody>
        </DataTable>
        <p className="panel-note">
          These are sample operational events — read-only and immutable.{" "}
          <Link className="link" to="/audit">
            Audit &amp; incidents
          </Link>{" "}
          shows the same events with filters and a timeline.
        </p>
      </article>
    </section>
  );
}
