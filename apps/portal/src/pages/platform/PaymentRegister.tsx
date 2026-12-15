import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDate, formatMoney, type Money } from "@lumin/contracts";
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

export function PaymentRegister({ rows, scope, timezone, status, refresh, loading, attention, canReview, providerSettings }: {
  rows?: PaymentRow[]; scope: string; timezone?: string; status?: string;
  refresh?: () => void; loading?: boolean; attention?: ReactNode; canReview?: boolean; providerSettings?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "", state = params.get("state") ?? "";
  const from = params.get("from") ?? "", to = params.get("to") ?? "";
  const invalid = (!!from && !CalendarDate.safeParse(from).success) || (!!to && !CalendarDate.safeParse(to).success) || (!!from && !!to && from > to);
  const filtered = !!(search || state || from || to);
  const query = search.trim().toLowerCase();
  const options = new Set(rows?.map(row => stateKey(row.state)));
  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value); else next.delete(name);
    setParams(next, { replace: true });
  }
  const visible = invalid ? [] : rows?.map(row => ({ ...row, day: wallMinute(row.start, timezone!).slice(0, 10) })).filter(row =>
    (!state || stateKey(row.state) === state) && (!from || row.day >= from) && (!to || row.day <= to) &&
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
            <div className="payments-table"><LxTable columns={["Payment", "Booking", "Amount", "Provider state", "Action"]}>
              {visible.map(row => <tr key={row.id}><th scope="row"><code>{row.id}</code></th><td><strong>{row.bookingReference}</strong><small>{dateLabel(row.day)}</small></td>
                <td>{amount(row)}</td><td>{providerState(row)}</td><td>{open(row)}</td></tr>)}
            </LxTable></div>
            <ul className="payments-mobile-list" aria-label="Transactions">{visible.map(row => <li key={row.id}>
              <div><strong>{row.bookingReference}</strong><small>{dateLabel(row.day)}</small></div><div>{providerState(row)}</div>
              <code>{row.id}</code><div><small>Amount</small><strong>{amount(row)}</strong></div>{open(row)}
            </li>)}</ul>
          </>}
        </>}
      </section>
      <aside className="lx-panel payments-attention" aria-labelledby="payments-attention-heading">
        <header className="payments-panel-heading"><span className="payments-icon payments-icon-alert"><PortalIcon name="form" size={19} /></span><div>
          <h2 id="payments-attention-heading" tabIndex={-1}>Payment attention</h2><p>Review observations separately from booking status.</p>
        </div></header>
        {attention ?? <p className="payments-message">Historical payment attention is unavailable in this workspace.</p>}
        <p className="payments-hint">Current provider connection health is not reported here.</p>
        {providerSettings && <Link className="payments-open" to="/settings/payments">View test provider settings</Link>}
      </aside>
    </div>
  </div>;
}
