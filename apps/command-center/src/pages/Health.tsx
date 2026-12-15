import { Chart } from "../components/Chart";
import {
  adapterHealthSnapshots,
  apiFailureRateByMonth,
  months,
  recentFailures,
  shortMonthLabel,
} from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

export default function Health() {
  const adapters = adapterHealthSnapshots();
  const failureRates = apiFailureRateByMonth();
  const labels = months().map(shortMonthLabel);
  const failures = recentFailures();
  const latestRate = failureRates[failureRates.length - 1];
  const checkedAt = adapters[0]?.checkedAt;

  return (
    <section aria-labelledby="health-heading">
      <header className="page-header">
        <h1 id="health-heading">System health</h1>
        <p className="page-subtitle">Integration adapters, API reliability, and recent failures</p>
        <p className="page-actions">
          <span className="observed-at">Observed {checkedAt ? formatTimestamp(checkedAt) : "—"} UTC · demo snapshot</span>
        </p>
      </header>

      <p className="panel-note data-view-note">
        Statuses derive from recorded adapter observations and API counters only. Service revisions,
        environment identity (staging/production), live uptime, and dependency telemetry are not
        recorded in this dataset — they are never fabricated here. This is a static demo snapshot:
        there is no refresh action because re-querying the snapshot cannot produce new observations.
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
        <h2 className="panel-title">API failure rate by month</h2>
        <Chart
          variant="line"
          labels={labels}
          formatValue={(v) => `${v.toFixed(2)}%`}
          padLeft={56}
          series={[
            {
              name: "API failure rate",
              values: failureRates.map((r) => r.ratePct),
              color: "#dc2626",
            },
          ]}
          ariaLabel={`Line chart of monthly API failure rate in percent over 12 months, latest ${latestRate ? latestRate.ratePct.toFixed(2) : "0"} percent`}
        />
      </article>

      <div className="panel-grid">
        <article className="panel">
          <h2 className="panel-title">Service inventory</h2>
          <p className="panel-note">
            Recorded adapter observations with status and check time. Deployed revisions and
            environment identity are not part of this dataset.
          </p>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Environment</th>
                  <th>Status</th>
                  <th>Revision</th>
                </tr>
              </thead>
              <tbody>
                {adapters.map((a) => (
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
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
        </article>
      </div>

      <article className="panel">
        <h2 className="panel-title">Recent failures</h2>
        <p className="panel-note">
          Last {failures.length} platform failures. Booking references only — customer identity is
          never surfaced here.
        </p>
        <div className="table-wrap">
          <table className="data-table">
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
          </table>
        </div>
      </article>
    </section>
  );
}
