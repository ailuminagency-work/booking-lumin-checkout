import { useMemo, useState } from "react";
import { Chart } from "../components/Chart";
import { Unavailable } from "../components/PageKit";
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
 * COMMAND 09 — Integration monitoring.
 *
 * Provider health is recorded platform-wide from the sample dataset: kind,
 * provider, status, 24-hour error count, p95 latency, and check time. There
 * are no per-business connection records, no credentials anywhere (none
 * exist in the dataset), and no reconnect/retry workflow — recovery actions
 * belong to the business owner, so no such buttons are rendered.
 */

type StatusFilter = "all" | AdapterHealthSnapshot["status"];
type ProviderFilter = "all" | string;

export default function Integrations() {
  const adapters = adapterHealthSnapshots();
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selected, setSelected] = useState<string>(adapters[0]?.kind ?? "");

  const providers = useMemo(
    () => Array.from(new Set(adapters.map((a) => a.provider))),
    [adapters],
  );

  const rows = useMemo(
    () =>
      adapters.filter(
        (a) =>
          (providerFilter === "all" || a.provider === providerFilter) &&
          (statusFilter === "all" || a.status === statusFilter),
      ),
    [adapters, providerFilter, statusFilter],
  );

  const selectedAdapter = adapters.find((a) => a.kind === selected) ?? null;
  const failures = recentFailures();
  const failureRates = apiFailureRateByMonth();
  const labels = months().map(shortMonthLabel);
  const checkedAt = adapters[0]?.checkedAt;

  return (
    <section aria-labelledby="integrations-heading">
      <header className="page-header">
        <h1 id="integrations-heading">Integration monitoring</h1>
        <p className="page-subtitle">
          Recorded provider observations, platform-wide. Connection status does not confirm delivery.
        </p>
      </header>

      <div className="toolbar" aria-label="Filter provider health">
        <label className="toolbar-field">
          <span>Provider</span>
          <select
            className="select-input"
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
          >
            <option value="all">All providers</option>
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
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
          <span>Business</span>
          <select className="select-input" value="all" disabled aria-disabled="true">
            <option value="all">Not recorded per business</option>
          </select>
        </label>
        <span className="toolbar-note">{rows.length} shown</span>
      </div>
      <p className="panel-note data-view-note">
        Provider observations apply to the whole platform. Per-business connection records are not
        part of this dataset, so a business filter cannot be applied honestly.
      </p>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Capability</th>
              <th>State</th>
              <th className="num">Errors (24h)</th>
              <th className="num">p95 latency</th>
              <th>Checked at (UTC)</th>
              <th>Investigate</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.kind}>
                <td>{a.provider}</td>
                <td>{a.kind}</td>
                <td>
                  <span className={`pill pill-${a.status}`}>
                    <span className="pill-dot" aria-hidden="true" />
                    {a.status}
                  </span>
                </td>
                <td className="num">{formatCount(a.errorCount24h)}</td>
                <td className="num">{formatCount(a.p95LatencyMs)} ms</td>
                <td>{checkedAt ? formatTimestamp(checkedAt) : "—"}</td>
                <td>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-pressed={selected === a.kind}
                    onClick={() => setSelected(a.kind)}
                  >
                    {selected === a.kind ? "Viewing" : "Open"}
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <p className="empty-state">No providers match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {selectedAdapter ? (
        <article className="panel" aria-live="polite">
          <h2 className="panel-title">
            Investigation — {selectedAdapter.provider} ({selectedAdapter.kind})
          </h2>
          <dl className="kv-list">
            <div className="kv-row">
              <dt>Connection state</dt>
              <dd>
                <span className={`pill pill-${selectedAdapter.status}`}>
                  <span className="pill-dot" aria-hidden="true" />
                  {selectedAdapter.status}
                </span>
              </dd>
            </div>
            <div className="kv-row">
              <dt>Delivery state</dt>
              <dd>{formatCount(selectedAdapter.errorCount24h)} errors in the last 24 hours</dd>
            </div>
            <div className="kv-row">
              <dt>Latency (p95)</dt>
              <dd>{formatCount(selectedAdapter.p95LatencyMs)} ms</dd>
            </div>
            <div className="kv-row">
              <dt>Observed at</dt>
              <dd>{formatTimestamp(selectedAdapter.checkedAt)} UTC</dd>
            </div>
            <div className="kv-row">
              <dt>Credentials</dt>
              <dd>
                <Unavailable reason="No credentials or secrets exist in this dataset, and none would be displayed." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Recovery</dt>
              <dd>
                <Unavailable reason="Reconnect and retry are owner workflows; no administrative recovery action is supported here." />
              </dd>
            </div>
          </dl>
          <p className="panel-note">
            A recorded connection status is an observation at check time — it does not confirm that
            provider delivery is currently succeeding.
          </p>
        </article>
      ) : null}

      <div className="panel-grid">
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
                color: "#d946ef",
              },
            ]}
            ariaLabel="Line chart of monthly platform API failure rate in percent over the last 12 recorded months"
          />
        </article>
        <article className="panel">
          <h2 className="panel-title">Latest recorded delivery issues</h2>
          <p className="panel-note">
            Most recent {Math.min(failures.length, 5)} events from the operational feed — booking
            references only, never customer identity.
          </p>
          <ul className="timeline">
            {failures.slice(0, 5).map((f) => (
              <li key={f.id} className={`timeline-item sev-${f.severity}`}>
                <span className="timeline-time">{formatTimestamp(f.timestamp)} UTC</span>
                <span className="timeline-body">
                  {f.kind.replace(/_/g, " ")} · <code className="code-chip">{f.code}</code>
                  {f.tenantName ? ` · ${f.tenantName}` : ""}
                  {f.bookingReference ? ` · ${f.bookingReference}` : ""}
                </span>
                <span className={`pill sev-${f.severity}`}>
                  <span className="pill-dot" aria-hidden="true" />
                  {f.severity}
                </span>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}
