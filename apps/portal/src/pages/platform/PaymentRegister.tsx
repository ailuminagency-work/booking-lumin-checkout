import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDate, addMoney, formatMoney, type BookingState, type Money } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { STATE_LABELS, StateBadge } from "../../components/ui";
import { dateLabel, wallMinute } from "../../connected/calendar-time";
import { processorName } from "../../connected/processor-labels";
import { LxHeader, LxPill, LxTable, useDateDraft, useOwnUrlWrites } from "./shared";
import "./platform.css";
import "./payments.css";

export type PaymentRow = {
  id: string; bookingReference: string; start: string; href: string;
  amount?: Money; provider?: string; state?: string;
  bookingHref?: string; serviceName?: string; bookingState?: BookingState;
};
const states = new Map([
  ["requires_payment", ["Pending", "grey"]], ["processing", ["Processing", "blue"]],
  ["succeeded", ["Succeeded", "green"]], ["failed", ["Failed", "red"]],
  ["refunded", ["Refunded", "violet"]], ["partially_refunded", ["Partially refunded", "violet"]],
  ["unknown", ["Unknown", "amber"]], ["unavailable", ["Unavailable", "grey"]],
]);
export function stateKey(state?: string) {
  return state === undefined ? "unavailable" : states.has(state) ? state : "unknown";
}
export function describePayment(state?: string) {
  return states.get(stateKey(state))!;
}
export function paymentProviderLabel(provider?: string) {
  // The snapshot supplies an opaque string. Do not render arbitrary account or
  // staff names, or substitute today's default processor for the original one.
  const id = provider?.trim().toLowerCase();
  if (!id) return undefined;
  return id === "mock" || id === "staging_mock" ? "Simulated provider" : processorName(id) ?? "Unrecognized processor";
}
/** An empty date filter means "no bound"; anything else has to be a complete calendar date. */
const acceptsDate = (value: string) => !value || CalendarDate.safeParse(value).success;

/**
 * Snapshot groups derived from the loaded booking-linked records only. There is
 * no tenant-wide payment ledger or provider-time query behind this screen, so a
 * group is a count of records in the current snapshot — never a revenue claim.
 * Every recorded provider state belongs to exactly one group, so the cards add up
 * to the records that have a provider state.
 *
 * `totals`: whether the recorded amounts of the group are added up. A record only
 * says that it was refunded, not how much: its recorded amount is the original
 * charge, so the refund group shows a count and never a total.
 */
const groups = [
  { key: "collected", label: "Collected", records: "succeeded records", states: ["succeeded"], totals: true,
    definition: "Provider state succeeded. Recorded amount only, never net of refunds; partially refunded payments are counted under Refunds observed instead." },
  { key: "pending", label: "Pending", records: "pending records", states: ["requires_payment", "processing"], totals: true,
    definition: "Awaiting payment, or still processing at the provider." },
  { key: "failed", label: "Failed", records: "failed records", states: ["failed"], totals: true,
    definition: "Provider state failed. Recorded amount only; no charge is retried from this screen." },
  { key: "unknown", label: "Unknown", records: "unknown-outcome records", states: ["unknown"], totals: true,
    definition: "No verified provider outcome was recorded. Refresh before any further action." },
  { key: "refunds", label: "Refunds observed", records: "refunded records", states: ["refunded", "partially_refunded"], totals: false,
    definition: "Provider-recorded refund state. Refunded amounts are not in this snapshot, so no total is shown. No refund is ever initiated from this screen." },
] as const;
// A local booking state cannot establish a payment outcome. Demo filters use separate keys.
const bookingGroups = (Object.keys(STATE_LABELS) as BookingState[]).map(bookingState => ({
  key: `booking-${bookingState}`, bookingState, label: `${STATE_LABELS[bookingState]} bookings`,
  records: `${STATE_LABELS[bookingState].toLowerCase()} bookings`, totals: false,
  definition: "Linked payment references",
}));
type Group = (typeof groups)[number] | (typeof bookingGroups)[number];
const inGroup = (group: Group, row: PaymentRow) => "bookingState" in group
  ? group.bookingState === row.bookingState
  : (group.states as readonly string[]).includes(stateKey(row.state));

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
const records = (count: number) => `${count} record${count === 1 ? "" : "s"}`;

export function PaymentRegister({ rows, scope, timezone, status, refresh, loading, attention, canReview, providerSettings, demoReferences = false, embedded = false }: {
  rows?: PaymentRow[]; scope: string; timezone?: string; status?: string;
  refresh?: () => void; loading?: boolean; attention?: ReactNode; canReview?: boolean; providerSettings?: boolean; demoReferences?: boolean; embedded?: boolean;
}) {
  // The URL holds the applied filters: the list, the counts, the row links and Back/Forward all read it. Each
  // control shows a local draft, so a URL update that arrives late never rewrites what is being typed.
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "", state = demoReferences ? "" : params.get("state") ?? "";
  const from = params.get("from") ?? "", to = params.get("to") ?? "";
  const [searchDraft, setSearchDraft] = useState(search), [stateDraft, setStateDraft] = useState(state);
  const searchInput = useRef<HTMLInputElement>(null);
  /**
   * The URL as last written here or last taken from a navigation; the rendered one can be a step behind.
   * Writes read the ref, which is current at once; the snapshot links render from the state copy.
   */
  const url = useRef(params);
  const [latest, setLatest] = useState(params);
  function remember(query: URLSearchParams) {
    url.current = query;
    setLatest(query);
  }
  /** `base` with `change` applied: "" removes a parameter; order and other parameters stay. */
  function next(change: Record<string, string>, base = url.current) {
    const query = new URLSearchParams(base);
    for (const [name, value] of Object.entries(change)) if (value) query.set(name, value); else query.delete(name);
    return query;
  }
  function write(change: Record<string, string>) {
    const query = next(change);
    if (query.toString() === url.current.toString()) return;
    remember(query);
    setParams(query, ownWrite);
  }
  // A date is written once it is complete and valid, or cleared; a half-typed one stays in the field.
  const fromDraft = useDateDraft(from, acceptsDate, value => write({ from: value }));
  const toDraft = useDateDraft(to, acceptsDate, value => write({ to: value }));
  // Every navigation that is not one of the writes above (Back/Forward, a snapshot link, a link from elsewhere)
  // changes the applied filters underneath the drafts, and they follow it.
  const ownWrite = useOwnUrlWrites(() => {
    remember(params);
    setSearchDraft(search); setStateDraft(state); fromDraft.reset(from); toDraft.reset(to);
  });
  const recorded = rows?.filter(row => stateKey(row.state) !== "unavailable").length ?? 0;
  const [definitions, setDefinitions] = useState(false);
  const bucket = params.get("bucket");
  const metrics: readonly Group[] = demoReferences
    ? bookingGroups.filter(item => item.key === bucket || rows?.some(row => inGroup(item, row)))
    : recorded ? groups : [];
  const group = metrics.find(item => item.key === bucket);
  const invalid = !acceptsDate(from) || !acceptsDate(to) || (!!from && !!to && from > to) || fromDraft.rejected || toDraft.rejected;
  const filtered = !!(search || state || from || to || group || searchDraft || stateDraft || fromDraft.value || toDraft.value);
  const query = search.trim().toLowerCase();
  const options = new Set(rows?.map(row => stateKey(row.state)));
  const unknownCount = rows?.filter(row => stateKey(row.state) === "unknown").length ?? 0;
  function clear() {
    setSearchDraft(""); setStateDraft(""); fromDraft.reset(""); toDraft.reset("");
    write({ search: "", state: "", bucket: "", from: "", to: "" });
    // The button goes away with the filters, so hand focus to the first filter instead of losing it.
    searchInput.current?.focus();
  }
  // A group without records has a link only while it is the active filter ("Stop filtering …"), so the link goes
  // when that filter goes: activated, or Back/Forward. If it had focus, focus moves to the group's label rather than
  // dropping to the page body. The label takes focus only this way and stays out of the tab order.
  const focusedGroupLink = useRef<{ group: string; link: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const last = focusedGroupLink.current;
    if (!last || last.link.isConnected) return;
    focusedGroupLink.current = null;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    (document.getElementById(`payments-metric-${last.group}`) ?? searchInput.current)?.focus();
  });
  // At narrow widths the register can be several screens below a card. A regular click or Enter
  // moves focus to its filters. Opening the same link in a new tab leaves this page undisturbed.
  function focusRegister(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      const heading = document.getElementById("payments-register-heading");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ block: "start" });
    }
  }
  // Snapshot links are navigations: they replace the history entry like every other filter change.
  // A group drilldown replaces the provider-state filter so the two cannot contradict.
  const groupTarget = (key: string) => ({ search: next({ state: "", bucket: key === group?.key ? "" : key }, latest).toString() });
  // Review shows exactly the records it counts, so it leaves no other filter behind that could hide them.
  const unknownTarget = () => ({ search: next({ bucket: "unknown", state: "", search: "", from: "", to: "" }, latest).toString() });
  const visible = invalid ? [] : rows?.map(row => ({ ...row, day: wallMinute(row.start, timezone!).slice(0, 10) })).filter(row =>
    (!state || stateKey(row.state) === state) && (!group || inGroup(group, row)) &&
    (!from || row.day >= from) && (!to || row.day <= to) &&
    (!query || [row.id, row.bookingReference].some(value => value.toLowerCase().includes(query))),
  );
  const rowKey = (row: PaymentRow) => `${row.id}:${row.bookingHref ?? row.bookingReference}`;
  function open(row: PaymentRow) {
    return <Link className="payments-open" to={row.href} aria-label={`Open payment information for ${row.bookingReference}`}>Open <span aria-hidden="true">›</span></Link>;
  }
  function booking(row: PaymentRow) {
    return row.bookingHref ? <Link className="payments-booking" to={row.bookingHref}
      aria-label={`Open booking ${row.bookingReference}`}>{row.bookingReference}</Link> : <strong>{row.bookingReference}</strong>;
  }
  function displayedState(row: PaymentRow) {
    if (demoReferences && row.bookingState) return <StateBadge state={row.bookingState} />;
    const [label, tone] = describePayment(row.state);
    return <><LxPill tone={tone}>{label}</LxPill>{row.provider && <small>{paymentProviderLabel(row.provider)}</small>}</>;
  }
  const value = (row: PaymentRow) => demoReferences ? row.serviceName ?? "Unavailable"
    : row.amount ? formatMoney(row.amount, "en-US", "code") : "Unavailable";
  const unrecorded = (rows?.length ?? 0) - recorded;
  const actions = <>
    {refresh && <button type="button" disabled={loading} onClick={refresh}>Refresh records</button>}
    {canReview && <button type="button" onClick={() => {
      document.getElementById("payments-attention-heading")?.focus();
    }}>Review attention</button>}
    {providerSettings && !demoReferences && <Link className="payments-add-processor lx-primary" to="/settings/payments?add=processor">
      <span aria-hidden="true">+</span> Add payment processor
    </Link>}
  </>;
  return <div className="owner-payments">
    {embedded
      ? (refresh || canReview || (providerSettings && !demoReferences)) && <header className="lx-header"><div className="lx-header-actions">{actions}</div></header>
      : <LxHeader title="Payments" eyebrow="Management">{actions}</LxHeader>}
    {rows && metrics.length > 0 && <section className="payments-summary" aria-labelledby="payments-summary-heading">
      <div className="payments-summary-head">
        <div className="payments-summary-title">
          <h2 id="payments-summary-heading">{demoReferences ? "References by booking state" : "Payment snapshot"}</h2>
          {!demoReferences && <button className="payments-definitions" type="button"
            aria-label="Payment metric definitions" aria-expanded={definitions} aria-controls="payment-metrics"
            onClick={()=>setDefinitions(value=>!value)}>{definitions ? "Hide details" : "Details"}</button>}
        </div>
        <p>{demoReferences ? "These counts use booking status only. The demo has no provider outcomes or payment amounts." : `Counts and recorded amounts across the ${rows.length} booking-linked record${rows.length === 1 ? "" : "s"} in this snapshot${unrecorded ? `, ${unrecorded} without a recorded provider state` : ""}. Not a complete ledger, and never net revenue.`}</p>
      </div>
      <ul id="payment-metrics" className={demoReferences ? "payments-metrics payments-reference-metrics" : "payments-metrics"}>
        {metrics.map(metric => {
          const members = rows.filter(row => inGroup(metric, row));
          const { totals, unavailable } = demoReferences ? { totals: [], unavailable: 0 } : recordedTotals(members);
          const active = metric === group, actionable = members.length > 0 || active;
          const id = `payments-metric-${metric.key}`;
          const showAmount = !demoReferences && members.length > 0;
          const description = `${id}-count ${showAmount ? `${id}-amount ` : ""}${id}-hint${unavailable ? ` ${id}-missing` : ""}`;
          const action = active ? `Stop filtering ${metric.records}` : `Filter to ${metric.records}`;
          const content = <>
            <span className="payments-metric-label" id={id} tabIndex={actionable ? undefined : -1}
              aria-describedby={actionable ? undefined : description}>{metric.label}</span>
            <strong className="payments-metric-value" id={`${id}-count`}>{members.length}</strong>
            {showAmount && <span className="payments-metric-amount" id={`${id}-amount`}>
              {metric.totals && totals.length ? totals.map(total => formatMoney(total, "en-US", "code")).join(" · ") : "Amounts unavailable"}
            </span>}
            <span className="payments-metric-hint" id={`${id}-hint`}
              hidden={!demoReferences && !definitions && !(metric.key === "unknown" && members.length)}>
              {members.length ? metric.definition : `No ${metric.records} in this snapshot.`}
            </span>
            {!!unavailable && <span className="payments-metric-hint" id={`${id}-missing`}>{records(unavailable)} without a recorded amount.</span>}
          </>;
          return <li className="payments-metric" key={metric.key} data-active={active ? "true" : undefined}>
            {actionable ? <Link className="payments-metric-link" to={groupTarget(metric.key)} replace
              aria-label={action} aria-describedby={description} aria-current={active ? "true" : undefined}
              onClick={active ? undefined : focusRegister}
              onFocus={event => { focusedGroupLink.current = { group: metric.key, link: event.currentTarget }; }}>
              {content}<span className="payments-metric-action" aria-hidden="true">{active ? "Clear ×" : <PortalIcon name="arrowUpRight" size={17} />}</span>
            </Link> : <div className="payments-metric-empty">{content}</div>}
          </li>;
        })}
      </ul>
    </section>}
    <div className="payments-layout">
      <section className="lx-panel payments-register" aria-labelledby="payments-register-heading">
        <header className="payments-panel-heading"><span className="payments-icon"><PortalIcon name="payments" size={19} /></span><div>
          <h2 id="payments-register-heading" tabIndex={-1}>{demoReferences ? "Payment references" : "Transactions"}</h2><p>{scope}</p>
        </div></header>
        {status && <p className="payments-message" role={loading ? "status" : "alert"}>{status}</p>}
        {rows && <>
          <fieldset className="payments-filters"><legend>{demoReferences ? "Filter references" : "Filter transactions"}</legend>
            <label>Search payments<input ref={searchInput} type="search" placeholder="Payment ID or booking reference" value={searchDraft}
              onChange={e => { setSearchDraft(e.target.value); write({ search: e.target.value }); }} /></label>
            {/* An explicit provider state replaces a snapshot-group filter, so the two can never contradict each other and hide every record. */}
            {demoReferences ? <label>Booking state<select value={group?.key ?? ""} onChange={e => write({ bucket: e.target.value, state: "" })}>
              <option value="">All booking states</option>
              {metrics.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select></label> : <label>Provider state<select value={stateDraft} onChange={e => {
              const value = e.target.value;
              setStateDraft(value); write(value ? { state: value, bucket: "" } : { state: "" });
            }}>
              <option value="">All states</option>{[...states].filter(([value]) => options.has(value) || state === value || stateDraft === value).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
            </select></label>}
            <label>Booking date from<input type="date" {...fromDraft.bind} aria-invalid={invalid} aria-describedby="payments-date-help" /></label>
            <label>Booking date to<input type="date" {...toDraft.bind} aria-invalid={invalid} aria-describedby="payments-date-help" /></label>
          </fieldset>
          <p className="payments-hint" id="payments-date-help">Scheduled booking dates in {timezone}, not provider transaction dates.</p>
          <div className="payments-results"><p role={invalid ? "alert" : "status"}>{invalid ? "Enter a valid date range with the end on or after the start." : !rows.length ? "No payment records in this snapshot." : !visible?.length ? "No payments match these filters." : `${visible.length} of ${rows.length} payment records`}</p>
            {group && <LxPill tone="violet">Filtered to {group.records}</LxPill>}
            {filtered && <button type="button" onClick={clear}>Clear filters</button>}
          </div>
          {!!visible?.length && <>
            <div className="payments-table"><LxTable columns={["Payment", "Booking", demoReferences ? "Service" : "Recorded amount", demoReferences ? "Booking state" : "Provider state", "Action"]}>
              {visible.map(row => <tr key={rowKey(row)}><th scope="row"><code>{row.id}</code></th><td>{booking(row)}<small>{dateLabel(row.day)}</small></td>
                <td>{value(row)}</td><td>{displayedState(row)}</td><td>{open(row)}</td></tr>)}
            </LxTable></div>
            <ul className="payments-mobile-list" aria-label={demoReferences ? "Payment references" : "Transactions"}>{visible.map(row => <li key={rowKey(row)}>
              <div>{booking(row)}<small>{dateLabel(row.day)}</small></div><div>{displayedState(row)}</div>
              <code>{row.id}</code><div><small>{demoReferences ? "Service" : "Recorded amount"}</small><strong>{value(row)}</strong></div>{open(row)}
            </li>)}</ul>
          </>}
        </>}
      </section>
      <aside className="lx-panel payments-attention" aria-labelledby="payments-attention-heading">
        <header className="payments-panel-heading"><span className="payments-icon payments-icon-alert"><PortalIcon name="form" size={19} /></span><div>
          <h2 id="payments-attention-heading" tabIndex={-1}>{demoReferences ? "Related records" : "Payment attention"}</h2>
          <p>{demoReferences ? "Explore the local demo workspace." : "Review observations separately from booking status."}</p>
        </div></header>
        <ul className="payments-attention-rows">
          {demoReferences ? <>
            <li><div><strong>Bookings</strong><small>Find a booking even if it has no payment reference.</small></div>
              <Link className="payments-open" to="/bookings">View all bookings</Link></li>
            <li><div><strong>Provider connections</strong><small>Inspect the simulated payment integrations.</small></div>
              <Link className="payments-open" to="/integrations">View demo integrations</Link></li>
          </> : <>
          {!rows && <li><small>Unknown provider outcomes cannot be assessed until payment records are available.</small></li>}
          {rows && <li>
            <div><strong>Unknown provider outcome</strong>
              <small>{rows.length && !recorded
                ? "No provider state is recorded for these records, so an unknown outcome cannot be identified here."
                : unknownCount ? `${records(unknownCount)} in this snapshot ${unknownCount === 1 ? "has" : "have"} no verified provider outcome.`
                : "No unknown provider outcome is recorded in this snapshot."}</small>
            </div>
            {unknownCount > 0 && <Link className="payments-open" to={unknownTarget()} replace onClick={focusRegister} aria-label={`Review ${unknownCount} unknown provider outcome record${unknownCount === 1 ? "" : "s"}`}>Review</Link>}
          </li>}
          <li>
            <div><strong>Provider connection</strong>
              <small>{embedded ? "Booking records cannot verify current provider connection health." : "Current provider connection health is not reported on this screen."}</small>
            </div>
            {providerSettings && <Link className="payments-open" to="/settings/payments">Manage processors</Link>}
          </li>
          </>}
        </ul>
        {!demoReferences && (attention ?? <p className="payments-message">Historical payment attention is unavailable in this workspace.</p>)}
      </aside>
    </div>
  </div>;
}
