import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
 * COMMAND 09 — Integration monitoring.
 *
 * Provider health is recorded platform-wide from the sample dataset: kind,
 * provider, status, 24-hour error count, p95 latency, and check time. There
 * are no per-business connection records, no credentials anywhere (none
 * exist in the dataset), and no reconnect/retry workflow — recovery actions
 * belong to the business owner, so no such buttons are rendered.
 *
 * The provider filter is URL-driven (`/integrations?provider=<name>`), so a
 * scoped drilldown from Overview or from the health inventory lands on the
 * same recorded observation. An unknown provider never silently broadens the
 * view: it is stated, and all recorded providers are listed.
 */

type StatusFilter = "all" | AdapterHealthSnapshot["status"];

export default function Integrations() {
  // The snapshot selector returns a fresh array; memoise it so the
  // investigation effect only re-runs when the recorded scope changes.
  const adapters = useMemo(() => adapterHealthSnapshots(), []);
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);

  const providers = useMemo(
    () => Array.from(new Set(adapters.map((a) => a.provider))),
    [adapters],
  );

  const providerParam = (searchParams.get("provider") ?? "").trim();
  const providerFilter =
    providers.find((p) => p.toLowerCase() === providerParam.toLowerCase()) ?? "all";
  const unmatchedProvider = providerParam !== "" && providerFilter === "all" ? providerParam : null;

  const rows = useMemo(
    () =>
      adapters.filter(
        (a) =>
          (providerFilter === "all" || a.provider === providerFilter) &&
          (statusFilter === "all" || a.status === statusFilter),
      ),
    [adapters, providerFilter, statusFilter],
  );

  // The investigation follows the filtered scope: when the current selection
  // is filtered out, the first visible provider is investigated instead.
  useEffect(() => {
    setSelected((current) =>
      current && rows.some((r) => r.kind === current) ? current : rows[0]?.kind ?? null,
    );
  }, [rows]);

  const selectedAdapter = adapters.find((a) => a.kind === selected) ?? null;
  const failures = recentFailures();
  // The latest check time across providers, never just the first provider's.
  const observedAt = adapters.map((a) => a.checkedAt).sort().at(-1);
  const failureRates = apiFailureRateByMonth();
  const labels = months().map(shortMonthLabel);
  const filtersActive = providerFilter !== "all" || statusFilter !== "all" || unmatchedProvider !== null;

  function applyProvider(next: string) {
    const params = new URLSearchParams(searchParams);
    if (next === "all") {
      params.delete("provider");
    } else {
      params.set("provider", next);
    }
    setSearchParams(params, { replace: true });
  }

  const toolbar = useRef<HTMLDivElement>(null);

  function clearFilters() {
    focusFirstControl(toolbar.current);
    setStatusFilter("all");
    setSearchParams(new URLSearchParams(), { replace: true });
  }

  return (
    <section aria-labelledby="integrations-heading">
      <header className="page-header">
        <h1 id="integrations-heading">Integration monitoring</h1>
        <p className="page-subtitle">
          Sample provider observations, platform-wide. Connection status does not confirm delivery.
        </p>
        <p className="page-actions">
          <span className="observed-at">
            Observed {observedAt ? formatTimestamp(observedAt) : "—"} UTC · sample snapshot
          </span>
          <Link className="btn btn-ghost" to="/health">
            Open system health
          </Link>
        </p>
      </header>

      <div className="toolbar" role="group" aria-label="Filter provider health" ref={toolbar}>
        <label className="toolbar-field">
          <span>Provider</span>
          <select
            className="select-input"
            value={providerFilter}
            onChange={(e) => applyProvider(e.target.value)}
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
        {filtersActive ? (
          <button type="button" className="btn btn-ghost" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
        <span className="toolbar-note">{rows.length} shown</span>
      </div>
      <p className="panel-note data-view-note">
        Provider observations apply to the whole platform. Per-business connection records are not
        part of this dataset, so a business filter cannot be applied honestly.
      </p>
      {unmatchedProvider ? (
        <p className="panel-note data-view-note" role="status">
          No recorded provider matches “{unmatchedProvider}”, so every recorded provider is shown.
          Recorded providers: {providers.join(", ")}.
        </p>
      ) : null}

      <DataTable label="Sample provider observations">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Business</th>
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
                <td id={`provider-${a.kind}`}>{a.provider}</td>
                <td>
                  <span
                    className="unavailable-marker"
                    title="Connection records are recorded platform-wide; no per-business connection exists in this dataset."
                  >
                    Not recorded
                  </span>
                </td>
                <td>{a.kind}</td>
                <td>
                  <span className={`pill pill-${a.status}`}>
                    <span className="pill-dot" aria-hidden="true" />
                    {a.status}
                  </span>
                </td>
                <td className="num">{formatCount(a.errorCount24h)}</td>
                <td className="num">{formatCount(a.p95LatencyMs)} ms</td>
                <td>{formatTimestamp(a.checkedAt)}</td>
                <td>
                  {/* Named "Open" like the other row actions; the provider is its description. */}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-pressed={selected === a.kind}
                    aria-describedby={`provider-${a.kind}`}
                    onClick={() => setSelected(a.kind)}
                  >
                    {selected === a.kind ? "Viewing" : "Open"}
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8}>
                  <p className="empty-state">No providers match the current filters.</p>
                </td>
              </tr>
            ) : null}
          </tbody>
      </DataTable>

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
              <dt>Errors (24h)</dt>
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
              <dt>Business scope</dt>
              <dd>
                <Unavailable reason="This observation is platform-wide; per-business connection records are not part of this dataset." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Revoked token</dt>
              <dd>
                <Unavailable reason="An aggregate adapter state cannot distinguish a revoked credential from any other outage." />
              </dd>
            </div>
            <div className="kv-row">
              <dt>Scope loss</dt>
              <dd>
                <Unavailable reason="Granted scopes are not recorded for this connection, so scope loss cannot be observed here." />
              </dd>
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
            A connection status is an observation at check time — it does not confirm that provider
            delivery is currently succeeding. Sample failure events are in{" "}
            <Link className="link" to="/audit">
              audit &amp; incidents
            </Link>
            ; adapter-level status for every capability is on{" "}
            <Link className="link" to="/health">
              system health
            </Link>
            .
          </p>
        </article>
      ) : (
        <p className="panel-note">
          No investigation panel is shown because the current filters match no recorded provider.
        </p>
      )}

      <div className="panel-grid">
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
                color: "#d946ef",
              },
            ]}
            ariaLabel="Line chart of monthly sample platform API failure rate in percent over the last 12 months"
          />
        </article>
        <article className="panel">
          <h2 className="panel-title">Latest platform failures</h2>
          <p className="panel-note">
            The {Math.min(failures.length, 5)} most recent events in the sample failure feed,
            platform-wide. Events do not name a provider, so they are not specific to the provider
            under investigation. Booking references only, never customer identity.
          </p>
          <SampleOnlyNote>
            These per-business failure events and their booking references exist only in the
            demo&rsquo;s sample dataset.
          </SampleOnlyNote>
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
