import { useEffect, useMemo, useReducer, useRef } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarDate, formatMoney, type BookingState, type Money } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { STATE_LABELS, StateBadge } from "../../components/ui";
import { changeDay, dateLabel, instantLabel, wallMinute } from "../../connected/calendar-time";
import { LxHeader, LxPill, LxStat, LxTable } from "./shared";
import "./platform.css";
import "./owner-pages.css";
import "./analytics.css";

/**
 * Owner 24 — Analytics, presentation only. Operating performance from defined, reconcilable
 * measures, computed here from the booking facts a container passes in: the demo page maps the
 * local demo store, the connected page maps the owner operations snapshot. Every figure is read
 * inside one scope, the slot-date range plus the offering filter, and every figure can list the
 * booking records behind it.
 *
 * Collected money and resource utilization are never derived from these facts and are shown as
 * unavailable, never as zero; each container says why in words that are true for its source.
 * Report export needs an authorized reporting service, which is not connected, so it is not offered.
 */

/** One booking, reduced to the facts the measures are computed from. */
export type AnalyticsBooking = {
  id: string;
  reference: string;
  /** Scheduled start of the slot, an ISO instant. */
  start: string;
  state: BookingState;
  serviceId: string;
  /** The offering's name as it should be shown. */
  serviceName: string;
  /** The priced total of the booking. */
  total: Money;
};

/** An offering of the catalog, for the offering filter. */
export type AnalyticsOffering = { id: string; name: string; active: boolean };

/** How a record behind a figure is opened: in the page's own drawer, or on its booking page. */
export type AnalyticsOpen =
  | { kind: "drawer"; onOpen: (bookingId: string) => void }
  | { kind: "link"; href: (bookingId: string) => string };

/**
 * What the figures count.
 * - `booked`: the states whose priced total is booked value. Tile, chart, offering rows and every
 *   drill-down read this one set.
 * - `reversedRange`: what two whole dates with the end before the start do. "keep" leaves the
 *   figures of the last valid range on screen with one polite status; "withhold" empties every
 *   figure behind an alert. A date that is not whole yet (a year typed in part) always keeps them.
 */
export type AnalyticsRules = {
  booked: readonly BookingState[];
  reversedRange: "keep" | "withhold";
};

/** The rule for real records: only a booking that stands is booked value, and a typing slip never empties the page. */
export const STANDING_RULES: AnalyticsRules = { booked: ["confirmed", "completed"], reversedRange: "keep" };

/** Why a measure has no figure, in words that are true for the source of the records. */
export type AnalyticsUnavailable = { hint: string; unsupported: string; definition: string };

/** Every sentence that depends on where the records come from and what they count. */
export type AnalyticsWording = {
  /** The scope note under the title. */
  scope: string;
  /** Names the snapshot line: "Demo workspace snapshot". */
  snapshot: string;
  /** The snapshot inside a sentence: "workspace snapshot". */
  snapshotName: string;
  /** A sentence added to the filter help, if any. */
  filterHelp?: string;
  /** The hint under the booked value tile. */
  bookedHint: string;
  /** The definition of booked value. */
  booked: string;
  /** The records in scope that are listed but never booked value: "Drafts and cancellations". */
  excluded: string;
  /** The subtitle of the state panel. */
  states: string;
  /** The definition of the records in scope. */
  records: string;
  /** The definition of contribution. */
  contribution: string;
  collected: AnalyticsUnavailable;
  utilization: AnalyticsUnavailable;
  /** The last sentence under the definitions: where the figures come from. */
  source: string;
};

const STATE_ORDER: readonly BookingState[] = ["draft", "pending_payment", "confirmed", "completed", "cancelled", "refunded", "failed"];

type Measure = "booked_value" | "completed" | "collected" | "utilization";
/** Named measures the chart can show. Collected and utilization have no source and say why. */
const MEASURES: ReadonlyArray<{ key: Measure; label: string; unsupported?: "collected" | "utilization" }> = [
  { key: "booked_value", label: "Booked value" },
  { key: "completed", label: "Completed bookings" },
  { key: "collected", label: "Collected", unsupported: "collected" },
  { key: "utilization", label: "Bay utilization", unsupported: "utilization" },
];

/** A selected data point. Its matching booking records are listed under Matching records. */
type Drill = { kind: "month" | "offering"; key: string } | { kind: "state"; key: BookingState };
type Range = { from: string; to: string };
const ALL_DATES: Range = { from: "", to: "" };
const INVALID_RANGE = "Enter a valid date range with the end on or after the start.";

/** Empty, or a whole date between 1900 and 9998. A year typed in part ("0002-08-01") is not one yet. */
const readable = (day: string) => !day || CalendarDate.safeParse(day).success;
const inOrder = ({ from, to }: Range) => !from || !to || from <= to;
const valid = (range: Range) => readable(range.from) && readable(range.to) && inOrder(range);
/** Two whole dates with the end before the start. */
const reversed = (range: Range) => readable(range.from) && readable(range.to) && !inOrder(range);

type Filters = { entered: Range; applied: Range; offeringId: string; measure: Measure; drill: Drill | null };
type Action =
  | { type: "dates"; change: Partial<Range>; withhold: boolean }
  | { type: "offering"; offeringId: string }
  | { type: "clear" }
  | { type: "measure"; measure: Measure }
  | { type: "drill"; drill: Drill | null };

const INITIAL: Filters = { entered: ALL_DATES, applied: ALL_DATES, offeringId: "", measure: "booked_value", drill: null };

/** The inputs show what was typed; the figures follow the last range that was valid. */
function reduce(state: Filters, action: Action): Filters {
  switch (action.type) {
    case "dates": {
      const entered = { ...state.entered, ...action.change };
      const applied = valid(entered) ? entered : state.applied;
      // A selected data point belongs to the figures it was chosen from, and is let go when they change.
      const same = applied.from === state.applied.from && applied.to === state.applied.to
        && (!action.withhold || reversed(entered) === reversed(state.entered));
      return { ...state, entered, applied, drill: same ? state.drill : null };
    }
    case "offering": return { ...state, offeringId: action.offeringId, drill: null };
    case "clear": return { ...state, entered: ALL_DATES, applied: ALL_DATES, offeringId: "", drill: null };
    case "measure": return { ...state, measure: action.measure, drill: null };
    case "drill": return { ...state, drill: action.drill };
  }
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function dayLabel(day: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`));
}

function periodLabel({ from, to }: Range) {
  if (from && to) return from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`;
  if (from) return `dates from ${dayLabel(from)}`;
  if (to) return `dates up to ${dayLabel(to)}`;
  return "all dates";
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Amounts are added only within one currency. */
function addTotal(current: Money | "mixed", next: Money): Money | "mixed" {
  if (current === "mixed" || current.currency !== next.currency) return "mixed";
  return { amount: current.amount + next.amount, currency: current.currency };
}

function sum(amounts: readonly Money[]): Money | "mixed" | null {
  return amounts.reduce<Money | "mixed" | null>((total, next) => total === null ? { ...next } : addTotal(total, next), null);
}

function moneyLabel(total: Money | "mixed") {
  return total === "mixed" ? "Unavailable (mixed currencies)" : formatMoney(total, "en-US", "code");
}

interface ChartPoint {
  key: string;
  label: string;
  value: string;
  bar: number;
}

/** Decorative bars; the adjacent value list carries the accessible figures. Each bar stands in its own track, and
 * every track has the same height with the label below it, so a bar's drawn height is its share of the largest value. */
function ChartBars({ points }: { points: ChartPoint[] }) {
  const max = points.reduce((peak, point) => Math.max(peak, point.bar), 1);
  return <div className="owp-chart" aria-hidden="true">
    {points.map(point => <div className="owp-chart-col" key={point.key}>
      <span className="owp-chart-track">
        <span className="owp-chart-bar" data-empty={point.bar === 0}
          style={{ height: `${Math.round((point.bar / max) * 100)}%` }} />
      </span>
      <span className="owp-chart-label">{point.label}</span>
    </div>)}
  </div>;
}

/** One unit of arc length per booking. The adjacent controls name each state and its exact count. */
function StateRing({ rows, total }: { rows: { state: BookingState; count: number }[]; total: number }) {
  let offset = 0;
  return <div className="analytics-ring" aria-hidden="true">
    <svg viewBox="0 0 100 100" fill="none" strokeWidth="11">
      {rows.map(({ state, count }) => {
        const start = offset;
        offset += count;
        return <circle key={state} cx="50" cy="50" r="43" pathLength={total} data-state={state}
          stroke="currentColor" strokeDasharray={`${count} ${total - count}`} strokeDashoffset={-start} />;
      })}
    </svg>
    <div><strong>{total}</strong><span>{total === 1 ? "booking" : "bookings"}</span></div>
  </div>;
}

/** The page heading, shared by every state of the page so the title never differs between them. */
export function AnalyticsHeader({ children }: { children?: ReactNode }) {
  return <LxHeader title="Analytics">
    {children}
  </LxHeader>;
}

export function AnalyticsView({ bookings, catalog, timezone, now, rules, wording, open, headerActions, detail }: {
  bookings: readonly AnalyticsBooking[];
  /** The offerings the filter offers. An offering that only appears on bookings is added under its booking name. */
  catalog: readonly AnalyticsOffering[];
  /** IANA zone of the business: slot dates, months and the date filter are read in it. */
  timezone: string;
  /** The instant the records were read at, an ISO instant. */
  now: string;
  rules: AnalyticsRules;
  wording: AnalyticsWording;
  open: AnalyticsOpen;
  /** Controls beside the title, such as a refresh. */
  headerActions?: ReactNode;
  /** Shown under Matching records, such as the demo booking drawer. */
  detail?: ReactNode;
}) {
  const [{ entered, applied, offeringId, measure, drill }, dispatch] = useReducer(reduce, INITIAL);
  const fromField = useRef<HTMLInputElement>(null);
  const drillHeading = useRef<HTMLHeadingElement>(null);
  /** Return focus to the chosen month, state or offering when the records are dismissed. */
  const drillOrigin = useRef<HTMLElement | null>(null);
  useEffect(() => { if (drill) drillHeading.current?.focus(); }, [drill]);
  const withhold = rules.reversedRange === "withhold";

  const booked = useMemo(() => new Set<BookingState>(rules.booked), [rules.booked]);
  // The business-timezone day of each slot is read once per set of records, not on every keystroke.
  const dated = useMemo(
    () => bookings.map(booking => ({ booking, day: wallMinute(booking.start, timezone).slice(0, 10) })),
    [bookings, timezone],
  );
  const options = useMemo(() => {
    const list = new Map(catalog.map(offering => [offering.id, {
      id: offering.id, name: offering.name, label: offering.active ? offering.name : `${offering.name} (inactive)`,
    }]));
    for (const booking of bookings) {
      if (!list.has(booking.serviceId)) list.set(booking.serviceId, { id: booking.serviceId, name: booking.serviceName, label: booking.serviceName });
    }
    return [...list.values()].sort((a, b) => a.name.localeCompare(b.name, "en-US"));
  }, [catalog, bookings]);

  const isReversed = reversed(entered);
  /** Only a reversed range under the "withhold" rule empties the figures. */
  const withheld = withhold && isReversed;
  const invalid = !valid(entered);
  // A date that cannot be read is the field to correct; in a reversed range it is the one edited since the last valid range.
  const fromInvalid = !readable(entered.from) || (isReversed && entered.from !== applied.from);
  const toInvalid = !readable(entered.to) || (isReversed && entered.to !== applied.to);
  const describedBy = (marked: boolean) => marked ? "analytics-filter-help analytics-date-error" : "analytics-filter-help";

  /** One scope for the strip, the charts, the tables and every drill-down. */
  const inPeriod = withheld ? [] : dated.filter(({ day }) => (!applied.from || day >= applied.from) && (!applied.to || day <= applied.to));
  const scope = inPeriod.filter(({ booking }) => !offeringId || booking.serviceId === offeringId);
  const counted = scope.filter(({ booking }) => booked.has(booking.state));

  const bookedTotal = sum(counted.map(({ booking }) => booking.total));
  const completed = counted.filter(({ booking }) => booking.state === "completed").length;
  const currencies = new Set(counted.map(({ booking }) => booking.total.currency));
  /** The currency of every amount on the page, while there is exactly one. */
  const currency = currencies.size === 1 ? [...currencies][0] : undefined;

  const byMonth = new Map<string, typeof counted>();
  for (const record of counted) {
    const month = record.day.slice(0, 7);
    const records = byMonth.get(month);
    if (records) records.push(record); else byMonth.set(month, [record]);
  }
  const points: ChartPoint[] = [...byMonth.keys()].sort().map(key => {
    const records = byMonth.get(key) ?? [];
    if (measure === "completed") {
      const value = records.filter(({ booking }) => booking.state === "completed").length;
      return { key, label: monthLabel(key), value: `${value} completed`, bar: value };
    }
    const total = sum(records.map(({ booking }) => booking.total));
    return {
      key, label: monthLabel(key),
      value: total === null || total === "mixed" ? "Unavailable" : moneyLabel(total),
      bar: total === null || total === "mixed" ? 0 : total.amount,
    };
  });
  // Booked value shares one scale only while every counted amount is in one currency.
  const chartMixed = bookedTotal === "mixed";

  const stateRows = STATE_ORDER
    .map(state => ({ state, count: scope.filter(({ booking }) => booking.state === state).length }))
    .filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count);

  const byOffering = new Map<string, { id: string; name: string; count: number; total: Money | "mixed" }>();
  for (const { booking } of counted) {
    const current = byOffering.get(booking.serviceId);
    if (current) {
      current.count += 1;
      current.total = addTotal(current.total, booking.total);
    } else {
      byOffering.set(booking.serviceId, { id: booking.serviceId, name: booking.serviceName, count: 1, total: { ...booking.total } });
    }
  }
  // Booked value orders the rows only on one scale. A scope that mixes currencies is ordered by bookings, then name.
  const offeringRows = [...byOffering.values()].sort((a, b) =>
    (currency !== undefined && a.total !== "mixed" && b.total !== "mixed" ? b.total.amount - a.total.amount : 0)
    || b.count - a.count || a.name.localeCompare(b.name, "en-US"));
  /** The rows added up again, to show they reconcile to the tile. A row that mixes currencies cannot be added. */
  const rowTotal = offeringRows.reduce<Money | "mixed" | null>((total, row) =>
    total === "mixed" || row.total === "mixed" ? "mixed" : total === null ? { ...row.total } : addTotal(total, row.total), null);
  const rowCount = offeringRows.reduce((count, row) => count + row.count, 0);

  const selectedMonth = drill?.kind === "month" ? drill.key : null;
  const selectedOffering = drill?.kind === "offering" ? drill.key : null;
  /** A completed-bookings month drills to completed records only, matching its figure. */
  const drillCompletedOnly = measure === "completed" && drill?.kind === "month";
  const drillRows = drill === null ? []
    : drill.kind === "state" ? scope.filter(({ booking }) => booking.state === drill.key)
    : counted.filter(({ booking, day }) => drill.kind === "month"
      ? day.slice(0, 7) === drill.key && (!drillCompletedOnly || booking.state === "completed")
      : booking.serviceId === drill.key);
  const offeringName = (id: string) => byOffering.get(id)?.name ?? options.find(option => option.id === id)?.name ?? "Unrecognized service";
  const drillLabel = (drill === null ? "" : drill.kind === "state" ? STATE_LABELS[drill.key] : drill.kind === "month" ? monthLabel(drill.key) : offeringName(drill.key))
    + (drillCompletedOnly ? " (completed only)" : "");

  const active = MEASURES.find(item => item.key === measure) ?? MEASURES[0]!;
  const unavailable = active.unsupported ? wording[active.unsupported] : undefined;
  const filtered = !!(entered.from || entered.to || offeringId);
  const snapshotDay = wallMinute(now, timezone).slice(0, 10);
  // Inclusive calendar days in the snapshot's business timezone, even across DST or a local midnight.
  const ranges = [
    { label: "All dates", range: ALL_DATES },
    { label: "Last 7 days", range: { from: changeDay(snapshotDay, -6), to: snapshotDay } },
    { label: "Last 30 days", range: { from: changeDay(snapshotDay, -29), to: snapshotDay } },
  ];
  const summary = !inPeriod.length ? "No booking records in this period."
    : `${plural(scope.length, "booking record")} in scope · ${counted.length} counted in booked value`;

  const editDates = (change: Partial<Range>) => dispatch({ type: "dates", change, withhold });
  // The button leaves with the filters it clears; the keyboard carries on from the first filter instead of the page body.
  const clearFilters = () => { dispatch({ type: "clear" }); fromField.current?.focus(); };
  const choose = (event: MouseEvent<HTMLButtonElement>, next: Drill) => {
    const same = drill?.kind === next.kind && drill.key === next.key;
    drillOrigin.current = same ? null : event.currentTarget;
    dispatch({ type: "drill", drill: same ? null : next });
  };
  const clearSelection = () => {
    dispatch({ type: "drill", drill: null });
    const origin = drillOrigin.current;
    drillOrigin.current = null;
    if (origin?.isConnected) origin.focus(); else drillHeading.current?.focus();
  };
  const selectMeasure = (key: Measure, target: Document) => {
    dispatch({ type: "measure", measure: key });
    target.getElementById(`analytics-measure-${key}`)?.focus();
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? (index + 1) % MEASURES.length
      : event.key === "ArrowLeft" ? (index + MEASURES.length - 1) % MEASURES.length
      : event.key === "Home" ? 0 : event.key === "End" ? MEASURES.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    selectMeasure(MEASURES[next]!.key, event.currentTarget.ownerDocument);
  };

  return <div className="owp owp-analytics">
    <AnalyticsHeader>{headerActions}</AnalyticsHeader>
    {open.kind === "drawer" ? <p className="owp-scope" role="note">{wording.scope}</p> : null}
    <div className="analytics-toolbar">
      <div className="analytics-period" role="group" aria-label="Slot date presets">
        {ranges.map(({ label, range }) => <button key={label} type="button"
          aria-pressed={entered.from === range.from && entered.to === range.to}
          onClick={() => editDates(range)}>{label}</button>)}
      </div>
      <span>{open.kind === "link" ? "Website bookings · " : null}{timezone}</span>
    </div>

    <fieldset className="owp-filters">
      <legend className="owp-sr-only">Filter bookings</legend>
      <label>Slot date from
        <input ref={fromField} type="date" value={entered.from} aria-invalid={fromInvalid} aria-describedby={describedBy(fromInvalid)}
          onChange={event => editDates({ from: event.target.value })} />
      </label>
      <label>Slot date to
        <input type="date" value={entered.to} aria-invalid={toInvalid} aria-describedby={describedBy(toInvalid)}
          onChange={event => editDates({ to: event.target.value })} />
      </label>
      <label>Offering
        <select value={offeringId} aria-describedby="analytics-filter-help"
          onChange={event => dispatch({ type: "offering", offeringId: event.target.value })}>
          <option value="">All offerings</option>
          {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          {offeringId && !options.some(option => option.id === offeringId)
            ? <option value={offeringId}>Offering no longer listed</option> : null}
        </select>
      </label>
    </fieldset>
    <p className="owp-sr-only" id="analytics-filter-help">
      {`Scheduled slot dates in ${timezone}, not payment dates. The offering filter applies to every figure, chart and table on this page.`}
      {wording.filterHelp ? ` ${wording.filterHelp}` : null}
    </p>
    <div className="owp-results">
      {withheld
        ? <p key="alert" role="alert" id="analytics-date-error">{INVALID_RANGE}</p>
        // One polite live region. Its words stay the same for every keystroke of an invalid range, so it speaks once.
        : <p key="status" role="status">{invalid
          ? <><span id="analytics-date-error">{INVALID_RANGE}</span>{` Still showing ${periodLabel(applied)}: ${summary}`}</>
          : summary}</p>}
      {filtered ? <button type="button" className="owp-button" onClick={clearFilters}>Clear filters</button> : null}
    </div>
    {!withheld && applied.to && applied.to > snapshotDay
      ? <p className="owp-note" role="note">{`The selected end date is after the ${wording.snapshotName} (${snapshotDay}). Future scheduled bookings may appear, but this snapshot cannot report later changes or outcomes.`}</p>
      : null}

    <div className="owp-pair">
      <section className="lx-panel analytics-trend" aria-labelledby="analytics-chart-heading">
        <header className="owp-panel-head">
          <h2 id="analytics-chart-heading">{active.label} by month</h2>
          <LxPill tone="violet">{counted.length} counted</LxPill>
        </header>
        <div className="analytics-totals">
          <LxStat label="Booked value" value={bookedTotal === null ? "No counted bookings" : moneyLabel(bookedTotal)} hint={wording.bookedHint} />
          <LxStat label="Completed" value={String(completed)} />
        </div>
        <div className="owp-tabs" role="tablist" aria-label="Chart measure">
          {MEASURES.map((item, index) => <button key={item.key} type="button" id={`analytics-measure-${item.key}`}
            className="owp-tab" role="tab" aria-selected={measure === item.key} aria-controls="analytics-measure-panel"
            tabIndex={measure === item.key ? 0 : -1}
            onClick={() => dispatch({ type: "measure", measure: item.key })}
            onKeyDown={event => onTabKey(event, index)}>
            {item.label}
            {/* The space keeps the flag a separate word in the tab's name; the flex layout does not draw it. */}
            {item.unsupported ? <>{" "}<span className="owp-tab-flag" title="Unavailable"><span className="owp-sr-only">Unavailable</span></span></> : null}
          </button>)}
        </div>
        <div id="analytics-measure-panel" role="tabpanel" aria-labelledby={`analytics-measure-${active.key}`}>
          {unavailable ? <div className="owp-empty" role="status">
            <strong>Unsupported metric · {active.label}</strong>
            <p>{unavailable.unsupported} This measure is never reported as zero.</p>
            <button type="button" className="owp-button"
              onClick={event => selectMeasure("booked_value", event.currentTarget.ownerDocument)}>Show booked value</button>
          </div>
            : !points.length ? <div className="owp-empty" role="status">
              <strong>{scope.length ? "No counted bookings in scope" : "No booking records in scope"}</strong>
              <p>{measure === "completed" ? "Completed bookings appear once a booking in scope reaches the completed state." : "Booked value appears once counted bookings with slots in scope exist."}</p>
            </div>
            : chartMixed && measure === "booked_value" ? <div className="owp-empty" role="status">
              <strong>Chart unavailable</strong>
              <p>The period mixes currencies without a supported conversion, so no combined value is shown.</p>
            </div>
            : <>
              <div className="analytics-scroll">
                <div className="analytics-plot" style={{ minWidth: `${points.length * 6.25}rem` }}>
                  <ChartBars points={points} />
                  <ul className="owp-points" aria-label={`${active.label} by month. Choose a month to list the booking records behind the figure.`}>
                    {points.map(point => <li key={point.key}>
                      <button type="button" aria-pressed={selectedMonth === point.key}
                        onClick={event => choose(event, { kind: "month", key: point.key })}>
                        <span>{point.label}</span>{" "}<strong>{point.value}</strong>
                      </button>
                    </li>)}
                  </ul>
                </div>
              </div>
              <p className="owp-note">Select a month with counted bookings to see records.</p>
            </>}
        </div>
      </section>

      <section className="lx-panel" aria-labelledby="analytics-state-heading">
        <header className="owp-panel-head">
          <h2 id="analytics-state-heading">Bookings by state</h2>
        </header>
        {!stateRows.length ? <div className="owp-empty" role="status">
          <strong>No booking records in scope</strong>
          <p>State counts appear when a booking record falls in the selected period and offering.</p>
        </div> : <>
          <StateRing rows={stateRows} total={scope.length} />
          <ul className="owp-legend" aria-label="Booking records by state">
            {stateRows.map(row => <li key={row.state}>
              <button type="button" aria-pressed={drill?.kind === "state" && drill.key === row.state}
                onClick={event => choose(event, { kind: "state", key: row.state })}>
                <span className="owp-legend-swatch" aria-hidden="true" data-state={row.state} />
                {STATE_LABELS[row.state]}{" "}<strong>{row.count}</strong><PortalIcon name="arrowUpRight" size={15} />
              </button>
            </li>)}
          </ul>
        </>}
      </section>
    </div>

    <div className="analytics-detail">
        <section className="lx-panel" aria-labelledby="analytics-offering-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="services" size={19} /></span>
            <div>
              <h2 id="analytics-offering-heading">Performance by offering</h2>
            </div>
          </header>
          {offeringRows.length ? <>
            <LxTable columns={["Offering", "Bookings", "Booked value", "Collected", "Records"]}>
              {offeringRows.map(offering => <tr key={offering.id}>
                <th scope="row"><span className="lx-cell-main"><strong>{offering.name}</strong></span></th>
                <td className="num" data-label="Bookings">{offering.count}
                  <span aria-hidden="true" className="analytics-share">
                    <span style={{ width: `${100 * offering.count / counted.length}%` }} />
                  </span>
                </td>
                <td className="num" data-label="Booked value">{moneyLabel(offering.total)}</td>
                <td data-label="Collected">Unavailable</td>
                <td>
                  <button type="button" className="owp-open" aria-pressed={selectedOffering === offering.id}
                    aria-label={`Show ${plural(offering.count, "counted booking record")} for ${offering.name}`}
                    onClick={event => choose(event, { kind: "offering", key: offering.id })}>
                    Records
                  </button>
                </td>
              </tr>)}
            </LxTable>
          </> : <div className="owp-empty" role="status">
            <strong>No offerings in scope</strong>
            <p>Rows appear when a counted booking in scope references a service.</p>
          </div>}
        </section>

        <section className={drill ? "lx-panel analytics-records" : "owp-sr-only"} aria-labelledby="analytics-drill-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="bookings" size={19} /></span>
            <div>
              <h2 id="analytics-drill-heading" ref={drillHeading} tabIndex={-1}>Matching records</h2>
              <p>{drill === null ? "Select a month, state or offering" : drill.kind === "state" ? drillLabel : `Counted booking records behind ${drillLabel}`}</p>
            </div>
            {drill === null ? null : <LxPill tone="violet">{drillRows.length}</LxPill>}
          </header>
          {drill === null ? <div className="owp-empty" role="status">
            <strong>No data point selected</strong>
          </div>
            : !drillRows.length ? <div className="owp-empty" role="status">
              <strong>No matching records</strong>
              <button type="button" className="owp-button" onClick={clearSelection}>Clear selection</button>
            </div>
            : <>
              <LxTable columns={["Reference", "Slot", "State", "Total", "Detail"]}>
                {drillRows.map(({ booking, day }) => <tr key={booking.id}>
                  <th scope="row"><code>{booking.reference}</code></th>
                  <td data-label="Slot">{dateLabel(day)}</td>
                  <td data-label="State"><StateBadge state={booking.state} /></td>
                  <td className="num" data-label="Total">{formatMoney(booking.total, "en-US", "code")}</td>
                  <td>
                    {open.kind === "link"
                      ? <Link className="owp-open" to={open.href(booking.id)} aria-label={`Open booking ${booking.reference}`}>Open</Link>
                      : <button type="button" className="owp-open" aria-label={`Open booking ${booking.reference}`}
                        onClick={() => open.onOpen(booking.id)}>Open</button>}
                  </td>
                </tr>)}
              </LxTable>
              <p className="owp-note">
                {drill.kind === "state" ? "Original booking totals. Only counted bookings contribute to booked value." : `${wording.excluded} are excluded from booked value.`}
              </p>
              <button type="button" className="owp-button" onClick={clearSelection}>Clear selection</button>
            </>}
        </section>
        {detail}
        <details className="lx-panel analytics-definitions">
          <summary><h2>Metric definitions</h2></summary>
          {open.kind === "link" ? <p className="owp-scope" role="note">{wording.scope}</p> : null}
          <p className="owp-note owp-analytics-snapshot" role="note">
            {`${wording.snapshot}: ${instantLabel(now, timezone)} · ${counted.length} counted of ${plural(scope.length, "booking record")} in scope.`}
          </p>
          <div className="lx-stat-grid">
            <LxStat label="Collected" value="Unavailable" hint={wording.collected.hint} />
            <LxStat label="Bay utilization" value="Unavailable" hint={wording.utilization.hint} />
          </div>
          <dl className="owp-pairs">
            <div><dt>Booked value</dt><dd>{wording.booked}</dd></div>
            <div><dt>Collected</dt><dd>{wording.collected.definition}</dd></div>
            <div><dt>Utilization</dt><dd>{wording.utilization.definition}</dd></div>
            <div><dt>Contribution</dt><dd>{wording.contribution}</dd></div>
            <div><dt>Completed</dt><dd>Counted bookings in the completed state whose slot falls in scope.</dd></div>
            <div><dt>Records in scope</dt><dd>{wording.records}</dd></div>
            <div><dt>Bookings by state</dt><dd>{wording.states}</dd></div>
            <div><dt>Offering share</dt><dd>Counted bookings per offering as a share of all counted bookings in the current filters.</dd></div>
          </dl>
          <p className="owp-note">State counts, not money. {wording.excluded} are listed here and excluded from booked value.</p>
          {offeringRows.length ? <p className="owp-note">
            {`Rows reconcile to the metric strip: ${rowTotal === null ? "no booked value" : moneyLabel(rowTotal)} across ${plural(rowCount, "counted booking")} in ${plural(offeringRows.length, "offering")}.`}
          </p> : null}
          <p className="owp-note">
            {`Measures that cannot be verified are shown as unavailable, never as zero. ${currency === undefined
              ? "Mixed currencies are never combined without a supported conversion."
              : `Amounts are single-currency values in ${currency}; mixed currencies are never combined without a supported conversion.`} ${wording.source}`}
          </p>
        </details>
    </div>
  </div>;
}
