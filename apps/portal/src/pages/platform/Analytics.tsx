import { useState } from "react";
import { CalendarDate, formatMoney, money, type Money } from "@lumin/contracts";
import type { BookingState } from "@lumin/contracts";
import { BookingDrawer } from "../../components/BookingDrawer";
import { PortalIcon } from "../../components/icons";
import { usePortal } from "../../components/PortalProvider";
import { STATE_LABELS, StateBadge } from "../../components/ui";
import { getTenant, listBookings, listServices } from "../../data/api";
import { dateLabel, instantLabel, wallMinute } from "../../connected/calendar-time";
import { LxHeader, LxPill, LxStat, LxTable } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 24 — Analytics. Operating performance from defined, reconcilable
 * measures. Every figure is computed from this workspace's booking records
 * inside one scope: the slot-date range plus the offering dimension filter.
 *
 * Honest boundaries: booked value is the priced total of bookings whose slot
 * falls in scope. Collected money, resource utilization and contribution have
 * no connected source and are shown as unavailable, never as zero. Report
 * export needs an authorized reporting service, which is not connected, so it
 * is not offered. Figures re-read from the store on every change, so no stale
 * cached snapshot is displayed.
 */

/** Drafts never became bookings; cancellations released the slot. */
const NOT_BOOKED = new Set(["draft", "cancelled"]);

const STATE_ORDER: readonly BookingState[] = [
  "draft",
  "pending_payment",
  "confirmed",
  "completed",
  "cancelled",
  "refunded",
  "failed",
];

/** Named measures the chart can show. `unsupported` says why a measure has no source. */
const MEASURES = [
  { key: "booked_value", label: "Booked value", unsupported: null },
  { key: "completed", label: "Completed bookings", unsupported: null },
  {
    key: "collected",
    label: "Collected",
    unsupported: "Captured money needs payment provider records, and none are connected in this workspace.",
  },
  {
    key: "utilization",
    label: "Bay utilization",
    unsupported: "Bookings do not record which resource consumed a slot, so occupancy cannot be computed.",
  },
] as const;
type Measure = (typeof MEASURES)[number]["key"];

/** A selected data point. Its matching booking records are listed below the chart. */
type Drill = { kind: "month"; key: string } | { kind: "offering"; key: string };

interface ChartPoint {
  key: string;
  label: string;
  value: string;
  bar: number;
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function addTotal(current: Money | "mixed", next: Money): Money | "mixed" {
  if (current === "mixed" || current.currency !== next.currency) return "mixed";
  return { amount: current.amount + next.amount, currency: current.currency };
}

function moneyLabel(total: Money | "mixed") {
  return total === "mixed" ? "Unavailable (mixed currencies)" : formatMoney(total, "en-US", "code");
}

/** Decorative bars; the adjacent value list carries the accessible figures. */
function ChartBars({ points }: { points: ChartPoint[] }) {
  const max = Math.max(1, ...points.map(point => point.bar));
  return <div className="owp-chart" aria-hidden="true">
    {points.map(point => <div className="owp-chart-col" key={point.key}>
      <span className="owp-chart-bar" data-empty={point.bar === 0}
        style={{ height: `${Math.round((point.bar / max) * 100)}%` }} />
      <span className="owp-chart-label">{point.label}</span>
    </div>)}
  </div>;
}

export function AnalyticsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const timezone = tenant.timezone;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offeringId, setOfferingId] = useState("");
  const [measure, setMeasure] = useState<Measure>("booked_value");
  const [drill, setDrill] = useState<Drill | null>(null);
  const [openBookingId, setOpenBookingId] = useState<string | null>(null);

  const invalid = (!!from && !CalendarDate.safeParse(from).success)
    || (!!to && !CalendarDate.safeParse(to).success)
    || (!!from && !!to && from > to);
  const day = (iso: string) => wallMinute(iso, timezone).slice(0, 10);
  const monthOf = (iso: string) => day(iso).slice(0, 7);
  const snapshotDay = day(store.now);

  const inPeriod = invalid ? [] : listBookings(ctx, {}, store).filter(booking => {
    const bookingDay = day(booking.slotStart);
    return (!from || bookingDay >= from) && (!to || bookingDay <= to);
  });
  const catalog = [...listServices(ctx, store)].sort((a, b) => a.name.localeCompare(b.name));
  const serviceNames = new Map(catalog.map(service => [service.id, service.name]));
  /** One scope for the strip, the charts, the table and every drilldown. */
  const scope = inPeriod.filter(booking => !offeringId || booking.selection.serviceId === offeringId);
  const counted = scope.filter(booking => !NOT_BOOKED.has(booking.state));
  const zero = () => money(0, tenant.currency);

  const bookedTotal = counted.reduce<Money | "mixed" | null>(
    (total, booking) => total === null ? { ...booking.pricing.total } : addTotal(total, booking.pricing.total),
    null,
  );
  const completed = counted.filter(booking => booking.state === "completed").length;

  const months = [...new Set(counted.map(booking => monthOf(booking.slotStart)))].sort();
  const bookedByMonth = new Map<string, Money | "mixed">();
  const completedByMonth = new Map<string, number>();
  for (const booking of counted) {
    const key = monthOf(booking.slotStart);
    const current = bookedByMonth.get(key);
    bookedByMonth.set(key, current === undefined ? { ...booking.pricing.total } : addTotal(current, booking.pricing.total));
    if (booking.state === "completed") completedByMonth.set(key, (completedByMonth.get(key) ?? 0) + 1);
  }
  const chartMixed = bookedTotal === "mixed";
  const points: ChartPoint[] = months.map(key => {
    const total = bookedByMonth.get(key) ?? zero();
    if (measure === "completed") {
      const value = completedByMonth.get(key) ?? 0;
      return { key, label: monthLabel(key), value: `${value} completed`, bar: value };
    }
    return {
      key,
      label: monthLabel(key),
      value: total === "mixed" ? "Unavailable" : moneyLabel(total),
      bar: total === "mixed" ? 0 : total.amount,
    };
  });

  const stateRows = STATE_ORDER
    .map(state => ({ state, count: scope.filter(booking => booking.state === state).length }))
    .filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count);

  const byOffering = new Map<string, { id: string; name: string; count: number; total: Money | "mixed" }>();
  for (const booking of counted) {
    const key = booking.selection.serviceId;
    const current = byOffering.get(key);
    if (current) {
      current.count += 1;
      current.total = addTotal(current.total, booking.pricing.total);
    } else {
      byOffering.set(key, {
        id: key,
        name: serviceNames.get(key) ?? "Unrecognized service",
        count: 1,
        total: { ...booking.pricing.total },
      });
    }
  }
  const offeringRows = [...byOffering.values()].sort((a, b) =>
    a.total === "mixed" ? 1 : b.total === "mixed" ? -1 : b.total.amount - a.total.amount);
  const rowTotal = offeringRows.reduce<Money | "mixed" | null>((total, row) => {
    if (total === "mixed" || row.total === "mixed") return "mixed";
    return total === null ? { ...row.total } : addTotal(total, row.total);
  }, null);

  const selectedMonth = drill?.kind === "month" ? drill.key : null;
  const selectedOffering = drill?.kind === "offering" ? drill.key : null;
  /** A completed-bookings month drills to completed records only, matching its figure. */
  const drillCompletedOnly = measure === "completed" && drill?.kind === "month";
  const drillRows = drill === null ? []
    : drill.kind === "month"
      ? counted.filter(booking => monthOf(booking.slotStart) === drill.key
        && (!drillCompletedOnly || booking.state === "completed"))
      : counted.filter(booking => booking.selection.serviceId === drill.key);
  const drillLabel = (drill === null ? ""
    : drill.kind === "month" ? monthLabel(drill.key) : serviceNames.get(drill.key) ?? "Unrecognized service")
    + (drillCompletedOnly ? " (completed only)" : "");

  const active = MEASURES.find(item => item.key === measure)!;
  const filtered = !!(from || to || offeringId);
  const clearFilters = () => { setFrom(""); setTo(""); setOfferingId(""); setDrill(null); };

  return <div className="owp">
    <LxHeader title="Analytics" subtitle="Operating performance with defined, reconcilable measures." eyebrow="Management / Analytics" />
    <p className="owp-scope" role="note">Local demo · computed from this workspace&apos;s booking records. Collected money, utilization and report export have no connected source.</p>

    <div className="lx-stat-grid">
      <LxStat label="Booked value" value={bookedTotal ? moneyLabel(bookedTotal) : "No counted bookings"}
        hint="priced totals of counted bookings in scope" />
      <LxStat label="Collected" value="Unavailable" hint="no payment provider records are connected" />
      <LxStat label="Bay utilization" value="Unavailable" hint="resource occupancy is not recorded" />
      <LxStat label="Completed" value={String(completed)} hint="completed bookings in scope" />
    </div>
    <p className="owp-note" role="note" style={{ margin: "0 0 14px" }}>
      Demo workspace snapshot: {instantLabel(store.now, timezone)} · {counted.length} counted of {scope.length} booking records in scope.
    </p>

    <fieldset className="owp-filters">
      <legend>Filter bookings</legend>
      <label>Slot date from
        <input type="date" value={from} aria-invalid={invalid} aria-describedby="analytics-filter-help"
          onChange={event => { setFrom(event.target.value); setDrill(null); }} />
      </label>
      <label>Slot date to
        <input type="date" value={to} aria-invalid={invalid} aria-describedby="analytics-filter-help"
          onChange={event => { setTo(event.target.value); setDrill(null); }} />
      </label>
      <label>Offering
        <select value={offeringId} aria-describedby="analytics-filter-help"
          onChange={event => { setOfferingId(event.target.value); setDrill(null); }}>
          <option value="">All offerings</option>
          {catalog.map(service => <option key={service.id} value={service.id}>
            {service.active ? service.name : `${service.name} (inactive)`}
          </option>)}
        </select>
      </label>
    </fieldset>
    <p className="owp-note" id="analytics-filter-help" style={{ margin: "0 0 10px" }}>
      Scheduled slot dates in {timezone}, not payment dates. The offering filter applies to every figure, chart and table on this page.
      Resource is not an available dimension: bookings do not record which resource a slot consumed.
    </p>
    <p className="owp-results" role={invalid ? "alert" : "status"}>
      {invalid ? "Enter a valid date range with the end on or after the start."
        : !inPeriod.length ? "No booking records in this period."
        : `${scope.length} booking records in scope · ${counted.length} counted in booked value`}
      {!invalid && filtered ? <button type="button" className="owp-button" onClick={clearFilters}>Clear filters</button> : null}
    </p>
    {!invalid && !!to && to > snapshotDay
      ? <p className="owp-note" role="note">The selected end date is after the workspace snapshot ({snapshotDay}). Future scheduled bookings may appear, but this snapshot cannot report later changes or outcomes.</p>
      : null}

    <div className="owp-pair">
      <section className="lx-panel" aria-labelledby="analytics-chart-heading">
        <header className="owp-panel-head">
          <span className="owp-icon"><PortalIcon name="analytics" size={19} /></span>
          <div>
            <h2 id="analytics-chart-heading">{active.label} by month</h2>
            <p>{measure === "booked_value" ? "Booked value only; collected money is not shown here" : "One named measure at a time, in the same scope as every other figure"}</p>
          </div>
          <LxPill tone="violet">{counted.length} counted</LxPill>
        </header>
        <div className="owp-tabs" role="tablist" aria-label="Chart measure">
          {MEASURES.map((item, index) => <button key={item.key} type="button" id={`analytics-measure-${item.key}`}
            className="owp-tab" role="tab" aria-selected={measure === item.key} aria-controls="analytics-measure-panel"
            tabIndex={measure === item.key ? 0 : -1}
            onClick={() => { setMeasure(item.key); setDrill(null); }}
            onKeyDown={event => {
              const next = event.key === "ArrowRight" ? (index + 1) % MEASURES.length
                : event.key === "ArrowLeft" ? (index + MEASURES.length - 1) % MEASURES.length
                : event.key === "Home" ? 0 : event.key === "End" ? MEASURES.length - 1 : null;
              if (next === null) return;
              event.preventDefault();
              const key = MEASURES[next]!.key;
              setMeasure(key);
              setDrill(null);
              event.currentTarget.ownerDocument.getElementById(`analytics-measure-${key}`)?.focus();
            }}>
            {item.label}
            {item.unsupported ? <span className="owp-tab-flag">Unavailable</span> : null}
          </button>)}
        </div>
        <div id="analytics-measure-panel" role="tabpanel" aria-labelledby={`analytics-measure-${active.key}`}>
          {active.unsupported ? <div className="owp-empty" role="status">
            <strong>Unsupported metric · {active.label}</strong>
            <p>{active.unsupported} This measure is never reported as zero.</p>
            <button type="button" className="owp-button" onClick={() => { setMeasure("booked_value"); setDrill(null); }}>Show booked value</button>
          </div>
            : !points.length ? <div className="owp-empty" role="status">
              <strong>No booking records in scope</strong>
              <p>{measure === "completed" ? "Completed bookings appear once a booking in scope reaches the completed state." : "Booked value appears once counted bookings with slots in scope exist."}</p>
            </div>
            : chartMixed && measure === "booked_value" ? <div className="owp-empty" role="status">
              <strong>Chart unavailable</strong>
              <p>The period mixes currencies without a supported conversion, so no combined value is shown.</p>
            </div>
            : <>
              <ChartBars points={points} />
              <ul className="owp-legend" aria-label="Chart legend">
                <li><span><span className="owp-legend-swatch" aria-hidden="true" />{active.label}</span><span>shown</span></li>
                {measure === "booked_value"
                  ? <li><span><span className="owp-legend-swatch" data-empty="true" aria-hidden="true" />Collected</span><span>unavailable</span></li>
                  : null}
              </ul>
              <ul className="owp-points" aria-label={`${active.label} by month. Choose a month to list the booking records behind the figure.`}>
                {points.map(point => <li key={point.key}>
                  <button type="button" aria-pressed={selectedMonth === point.key}
                    onClick={() => setDrill(selectedMonth === point.key ? null : { kind: "month", key: point.key })}>
                    <span>{point.label}</span>
                    <strong>{point.value}</strong>
                  </button>
                </li>)}
              </ul>
              <p className="owp-note">Choose a month to list the booking records behind its figure. {measure === "completed" ? "Months without a completed booking read zero." : "Months are counted only when a booking in scope falls in them."}</p>
            </>}
        </div>
      </section>

      <section className="lx-panel" aria-labelledby="analytics-state-heading">
        <header className="owp-panel-head">
          <span className="owp-icon"><PortalIcon name="bookings" size={19} /></span>
          <div>
            <h2 id="analytics-state-heading">Bookings by state</h2>
            <p>Every record in scope, including drafts and cancellations</p>
          </div>
        </header>
        {!stateRows.length ? <div className="owp-empty" role="status">
          <strong>No booking records in scope</strong>
          <p>State counts appear when a booking record falls in the selected period and offering.</p>
        </div> : <>
          <ChartBars points={stateRows.map(row => ({ key: row.state, label: STATE_LABELS[row.state], value: String(row.count), bar: row.count }))} />
          <ul className="owp-legend" aria-label="Booking records by state">
            {stateRows.map(row => <li key={row.state}>
              <span><span className="owp-legend-swatch" aria-hidden="true" />{STATE_LABELS[row.state]}</span>
              <strong>{row.count}</strong>
            </li>)}
          </ul>
          <p className="owp-note">State counts, not money. Drafts and cancellations are listed here and excluded from booked value.</p>
        </>}
      </section>
    </div>

    <div className="owp-grid">
      <div>
        <section className="lx-panel" aria-labelledby="analytics-offering-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="services" size={19} /></span>
            <div>
              <h2 id="analytics-offering-heading">Performance by offering</h2>
              <p>Counted bookings in scope, grouped by offering</p>
            </div>
          </header>
          {offeringRows.length ? <>
            <LxTable columns={["Offering", "Bookings", "Booked value", "Collected", "Records"]}>
              {offeringRows.map(offering => <tr key={offering.id}>
                <th scope="row"><span className="lx-cell-main"><strong>{offering.name}</strong></span></th>
                <td className="num">{offering.count}</td>
                <td className="num">{moneyLabel(offering.total)}</td>
                <td>Unavailable</td>
                <td>
                  <button type="button" className="owp-open" aria-pressed={selectedOffering === offering.id}
                    aria-label={`Show ${offering.count} counted booking records for ${offering.name}`}
                    onClick={() => setDrill(selectedOffering === offering.id ? null : { kind: "offering", key: offering.id })}>
                    Records
                  </button>
                </td>
              </tr>)}
            </LxTable>
            <p className="owp-note">
              Rows reconcile to the metric strip: {rowTotal === null ? "no booked value" : moneyLabel(rowTotal)} across {offeringRows.reduce((sum, row) => sum + row.count, 0)} counted bookings in {offeringRows.length} offering{offeringRows.length === 1 ? "" : "s"}.
            </p>
          </> : <div className="owp-empty" role="status">
            <strong>No offerings in scope</strong>
            <p>Rows appear when a counted booking in scope references a service.</p>
          </div>}
        </section>

        <section className="lx-panel" aria-labelledby="analytics-drill-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="bookings" size={19} /></span>
            <div>
              <h2 id="analytics-drill-heading">Matching records</h2>
              <p>{drill === null ? "Choose a month or an offering row to list the records behind a figure" : `Counted booking records behind ${drillLabel}`}</p>
            </div>
            {drill === null ? null : <LxPill tone="violet">{drillRows.length}</LxPill>}
          </header>
          {drill === null ? <div className="owp-empty" role="status">
            <strong>No data point selected</strong>
            <p>Each figure on this page can list the exact booking records behind it, in the same period and offering scope.</p>
          </div>
            : !drillRows.length ? <div className="owp-empty" role="status">
              <strong>No matching records</strong>
              <p>No counted booking record in scope matches this data point. Drafts and cancellations are excluded because they carry no booked value.</p>
              <button type="button" className="owp-button" onClick={() => setDrill(null)}>Clear selection</button>
            </div>
            : <>
              <LxTable columns={["Reference", "Slot", "State", "Total", "Detail"]}>
                {drillRows.map(booking => <tr key={booking.id}>
                  <th scope="row"><code>{booking.reference}</code></th>
                  <td>{dateLabel(day(booking.slotStart))}</td>
                  <td><StateBadge state={booking.state} /></td>
                  <td className="num">{formatMoney(booking.pricing.total, "en-US", "code")}</td>
                  <td>
                    <button type="button" className="owp-open" aria-label={`Open booking ${booking.reference}`}
                      onClick={() => setOpenBookingId(booking.id)}>Open</button>
                  </td>
                </tr>)}
              </LxTable>
              <p className="owp-note">
                Drafts and cancellations are excluded because they carry no booked value. Records are read from the same scope as every figure on this page.
              </p>
              <button type="button" className="owp-button" onClick={() => setDrill(null)}>Clear selection</button>
            </>}
        </section>
        {openBookingId ? <BookingDrawer bookingId={openBookingId} onClose={() => setOpenBookingId(null)} /> : null}
      </div>
      <div>
        <section className="lx-panel" aria-labelledby="analytics-definitions-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="documents" size={19} /></span>
            <div>
              <h2 id="analytics-definitions-heading">Metric definitions</h2>
              <p>Exact semantics for every measure on this page</p>
            </div>
          </header>
          <dl className="owp-pairs">
            <div><dt>Booked value</dt><dd>Priced totals of bookings whose slot falls in scope, excluding drafts and cancellations. Booked value is not collected money.</dd></div>
            <div><dt>Collected</dt><dd>Money captured by a payment provider. Unavailable: no provider records are connected in this workspace.</dd></div>
            <div><dt>Utilization</dt><dd>Booked time as a share of resource capacity. Unavailable: bookings do not record the resource a slot consumed.</dd></div>
            <div><dt>Contribution</dt><dd>Booked value less direct cost. Unavailable: no cost or margin records are connected.</dd></div>
            <div><dt>Completed</dt><dd>Counted bookings in the completed state whose slot falls in scope.</dd></div>
            <div><dt>Records in scope</dt><dd>Every booking record whose slot falls in the period and offering filter, whatever its state.</dd></div>
          </dl>
          <p className="owp-note">Measures that cannot be verified are shown as unavailable, never as zero. Amounts are single-currency values in {tenant.currency}; mixed currencies are never combined without a supported conversion. The source is this workspace&apos;s booking records, so figures re-read on every change and are never a cached snapshot.</p>
        </section>
      </div>
    </div>
  </div>;
}
