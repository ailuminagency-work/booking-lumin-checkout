import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDate, addMoney, formatMoney, type Money } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { dateLabel, wallMinute } from "../../connected/calendar-time";
import { LxHeader, LxPill, LxTable } from "./shared";
import "./platform.css";
import "./payments.css";

export type PaymentRow = {
  id: string; bookingReference: string; start: string; href: string;
  amount?: Money; provider?: string; state?: string;
};
const states = new Map([
  ["requires_payment", ["Pending", "grey"]], ["processing", ["Processing", "blue"]],
  ["succeeded", ["Succeeded", "green"]], ["failed", ["Failed", "red"]],
  ["refunded", ["Refunded", "violet"]], ["partially_refunded", ["Partially refunded", "violet"]],
  ["unknown", ["Unknown", "amber"]], ["unavailable", ["Unavailable", "grey"]],
]);
function stateKey(state?: string) {
  return state === undefined ? "unavailable" : states.has(state) ? state : "unknown";
}
export function describePayment(state?: string) {
  return states.get(stateKey(state))!;
}
export function paymentProviderLabel(provider?: string) {
  return provider === "mock" || provider === "staging_mock" ? "Simulated provider" : provider;
}

/**
 * Snapshot groups derived from the loaded booking-linked records only. There is
 * no tenant-wide payment ledger or provider-time query behind this screen, so a
 * group is a count of records in the current snapshot — never a revenue claim.
 */
const groups = [
  { key: "collected", label: "Succeeded", records: "succeeded records", states: ["succeeded"],
    definition: "Recorded provider state succeeded. Simulated provider records are not funds; not net of refunds." },
  { key: "pending", label: "Pending", records: "pending records", states: ["requires_payment", "processing"],
    definition: "Awaiting payment, or still processing at the provider." },
  { key: "unknown", label: "Unknown", records: "unknown-outcome records", states: ["unknown"],
    definition: "No verified provider outcome was recorded. Refresh before any further action." },
  { key: "refunds", label: "Refunds observed", records: "refunded records", states: ["refunded", "partially_refunded"],
    definition: "Provider-recorded refund state. No refund is ever initiated from this screen." },
] as const;

// Currencies are totalled separately; mixed currencies are never added together.
function recordedTotals(rows: PaymentRow[]) {
  const byCurrency = new Map<string, Money>();
  let unavailable = 0;
  for (const row of rows) {
    if (!row.amount) { unavailable += 1; continue; }
    const current = byCurrency.get(row.amount.currency);
    byCurrency.set(row.amount.currency, current ? addMoney(current, row.amount) : row.amount);
  }
  return { totals: [...byCurrency.values()], unavailable };
}

export function PaymentRegister({ rows, scope, timezone, status, refresh, loading, attention, canReview, providerSettings }: {
  rows?: PaymentRow[]; scope: string; timezone?: string; status?: string;
  refresh?: () => void; loading?: boolean; attention?: ReactNode; canReview?: boolean; providerSettings?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "", state = params.get("state") ?? "";
  const from = params.get("from") ?? "", to = params.get("to") ?? "";
  const bucket = params.get("bucket") ?? "";
  const group = groups.find(item => item.key === bucket);
  const invalid = (!!from && !CalendarDate.safeParse(from).success) || (!!to && !CalendarDate.safeParse(to).success) || (!!from && !!to && from > to);
  const filtered = !!(search || state || from || to || bucket);
  const query = search.trim().toLowerCase();
  const options = new Set(rows?.map(row => stateKey(row.state)));
  const unknownCount = rows?.filter(row => stateKey(row.state) === "unknown").length ?? 0;
  const unrecorded = rows?.filter(row => row.state === undefined).length ?? 0;
  const failed = rows?.filter(row => stateKey(row.state) === "failed").length ?? 0;
  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value); else next.delete(name);
    // An explicit provider state replaces a snapshot-group filter, so the two
    // can never contradict each other and hide every record.
    if (name === "state" && value) next.delete("bucket");
    setParams(next, { replace: true });
  }
  // A group drilldown replaces the provider-state filter so the two cannot contradict.
  function groupTarget(key: string) {
    const next = new URLSearchParams(params);
    next.delete("state");
    if (key === bucket) next.delete("bucket"); else next.set("bucket", key);
    return { search: next.toString() };
  }
  function unknownTarget() {
    const next = new URLSearchParams(params);
    next.delete("state");
    next.set("bucket", "unknown");
    return { search: next.toString() };
  }
  const visible = invalid ? [] : rows?.map(row => ({ ...row, day: wallMinute(row.start, timezone!).slice(0, 10) })).filter(row =>
    (!state || stateKey(row.state) === state) && (!group || (group.states as readonly string[]).includes(stateKey(row.state))) &&
    (!from || row.day >= from) && (!to || row.day <= to) &&
    (!query || [row.id, row.bookingReference].some(value => value.toLowerCase().includes(query))),
  );
  function open(row: PaymentRow) {
    return <Link className="payments-open" to={row.href} aria-label={`Open payment information for ${row.bookingReference}`}>Open <span aria-hidden="true">›</span></Link>;
  }
  function providerState(row: PaymentRow) {
    const [label, tone] = describePayment(row.state);
    return <><LxPill tone={tone}>{label}</LxPill>{row.provider && <small>{paymentProviderLabel(row.provider)}</small>}</>;
  }
  const amount = (row: PaymentRow) => row.amount ? formatMoney(row.amount, "en-US", "code") : "Unavailable";
  return <div className="owner-payments">
    <LxHeader title="Payments" subtitle="Review payment records and provider observations for your bookings." eyebrow="Management / Payments">
      {refresh && <button type="button" disabled={loading} onClick={refresh}>Refresh records</button>}
      {canReview && <button type="button" className="lx-primary" onClick={() => {
        document.getElementById("payments-attention-heading")?.focus();
      }}>Review attention</button>}
    </LxHeader>
    {rows?.some(row => row.state !== undefined) && <section className="payments-summary" aria-labelledby="payments-summary-heading">
      <div className="payments-summary-head">
        <h2 id="payments-summary-heading">Payment snapshot</h2>
        <p>{rows.length
          ? `Counts and recorded amounts across the ${rows.length} booking-linked record${rows.length === 1 ? "" : "s"} in this snapshot${unrecorded ? `, ${unrecorded} without a recorded provider state` : ""}${failed ? `, ${failed} failed` : ""}. Not a complete ledger, and never net revenue.`
          : "No payment record is loaded in this snapshot."}</p>
      </div>
      <ul className="payments-metrics">
        {groups.map(metric => {
          const members = rows.filter(row => (metric.states as readonly string[]).includes(stateKey(row.state)));
          const { totals, unavailable } = recordedTotals(members);
          const active = metric.key === bucket;
          return <li className="payments-metric" key={metric.key} data-active={active ? "true" : undefined}>
            <span className="payments-metric-label">{metric.label}</span>
            <strong className="payments-metric-value">{members.length}</strong>
            <span className="payments-metric-amount">{totals.length ? totals.map(total => formatMoney(total, "en-US", "code")).join(" · ") : "Amounts unavailable"}</span>
            <span className="payments-metric-hint">{metric.definition}{unavailable ? ` ${unavailable} record${unavailable === 1 ? "" : "s"} without a recorded amount.` : ""}</span>
            <Link className="payments-metric-link" to={groupTarget(metric.key)} aria-current={active ? "true" : undefined}>
              {active ? `Stop filtering ${metric.records}` : `Filter to ${metric.records}`}
            </Link>
          </li>;
        })}
      </ul>
    </section>}
    <div className="payments-layout">
      <section className="lx-panel payments-register" aria-labelledby="payments-register-heading">
        <header className="payments-panel-heading"><span className="payments-icon"><PortalIcon name="payments" size={19} /></span><div>
          <h2 id="payments-register-heading">Transactions</h2><p>{scope}</p>
        </div></header>
        {status && <p className="payments-message" role={loading ? "status" : "alert"}>{status}</p>}
        {rows && <>
          <fieldset className="payments-filters"><legend>Filter transactions</legend>
            <label>Search payments<input type="search" placeholder="Payment ID or booking reference" value={search} onChange={e => set("search", e.target.value)} /></label>
            <label>Provider state<select value={state} onChange={e => set("state", e.target.value)}>
              <option value="">All states</option>{[...states].filter(([value]) => options.has(value) || state === value).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Booking date from<input type="date" value={from} aria-invalid={invalid} aria-describedby="payments-date-help" onChange={e => set("from", e.target.value)} /></label>
            <label>Booking date to<input type="date" value={to} aria-invalid={invalid} aria-describedby="payments-date-help" onChange={e => set("to", e.target.value)} /></label>
          </fieldset>
          <p className="payments-hint" id="payments-date-help">Scheduled booking dates in {timezone}, not provider transaction dates.</p>
          <div className="payments-results"><p role={invalid ? "alert" : "status"}>{invalid ? "Enter a valid date range with the end on or after the start." : !rows.length ? "No payment records in this snapshot." : !visible?.length ? "No payments match these filters." : `${visible.length} of ${rows.length} payment records`}</p>
            {filtered && <button type="button" onClick={() => setParams({}, { replace: true })}>Clear filters</button>}
          </div>
          {!!visible?.length && <>
            <div className="payments-table"><LxTable columns={["Payment", "Booking", "Recorded amount", "Provider state", "Action"]}>
              {visible.map(row => <tr key={row.id}><th scope="row"><code>{row.id}</code></th><td><strong>{row.bookingReference}</strong><small>{dateLabel(row.day)}</small></td>
                <td>{amount(row)}</td><td>{providerState(row)}</td><td>{open(row)}</td></tr>)}
            </LxTable></div>
            <ul className="payments-mobile-list" aria-label="Transactions">{visible.map(row => <li key={row.id}>
              <div><strong>{row.bookingReference}</strong><small>{dateLabel(row.day)}</small></div><div>{providerState(row)}</div>
              <code>{row.id}</code><div><small>Recorded amount</small><strong>{amount(row)}</strong></div>{open(row)}
            </li>)}</ul>
          </>}
        </>}
      </section>
      <aside className="lx-panel payments-attention" aria-labelledby="payments-attention-heading">
        <header className="payments-panel-heading"><span className="payments-icon payments-icon-alert"><PortalIcon name="form" size={19} /></span><div>
          <h2 id="payments-attention-heading" tabIndex={-1}>Payment attention</h2><p>Review observations separately from booking status.</p>
        </div></header>
        <ul className="payments-attention-rows">
          <li>
            <div><strong>Unknown provider outcome</strong>
              <small>{unknownCount ? `${unknownCount} record${unknownCount === 1 ? "" : "s"} in this snapshot ${unknownCount === 1 ? "has" : "have"} no verified provider outcome.` : !rows ? "Unknown provider outcomes cannot be assessed until payment records are available." : unrecorded ? "Some records have no provider state; unknown outcomes cannot be ruled out." : "No unknown provider outcome is recorded in this snapshot."}</small>
            </div>
            {unknownCount > 0 && <Link className="payments-open" to={unknownTarget()} aria-label={`Review ${unknownCount} unknown provider outcome record${unknownCount === 1 ? "" : "s"}`}>Review</Link>}
          </li>
          <li>
            <div><strong>Provider connection</strong>
              <small>Current provider connection health is not reported on this screen.</small>
            </div>
            {providerSettings && <Link className="payments-open" to="/settings/payments">View test provider settings</Link>}
          </li>
        </ul>
        {attention ?? <p className="payments-message">Historical payment attention is unavailable in this workspace.</p>}
      </aside>
    </div>
  </div>;
}
