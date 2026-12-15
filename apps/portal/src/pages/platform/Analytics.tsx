import { useState } from "react";
import { CalendarDate, formatMoney, type Money } from "@lumin/contracts";
import { PortalIcon } from "../../components/icons";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listBookings, listServices } from "../../data/api";
import { wallMinute } from "../../connected/calendar-time";
import { LxBars, LxHeader, LxPill, LxStat, LxTable } from "./shared";
import "./platform.css";
import "./owner-pages.css";

/**
 * Owner 24 — Analytics. Operating performance from defined, reconcilable
 * measures. Values come from the demo booking records only: booked value is the
 * priced total of bookings whose slot falls in the selected period. Collected
 * money and resource utilization have no connected source and are shown as
 * unavailable, never as zero. Report export needs an authorized reporting
 * service, which is not connected, so it is not offered.
 */

/** Drafts never became bookings; cancellations released the slot. */
const NOT_BOOKED = new Set(["draft", "cancelled"]);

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

export function AnalyticsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const timezone = tenant.timezone;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const invalid = (!!from && !CalendarDate.safeParse(from).success)
    || (!!to && !CalendarDate.safeParse(to).success)
    || (!!from && !!to && from > to);
  const day = (iso: string) => wallMinute(iso, timezone).slice(0, 10);
  const filtered = invalid ? [] : listBookings(ctx, {}, store).filter(booking => {
    const bookingDay = day(booking.slotStart);
    return (!from || bookingDay >= from) && (!to || bookingDay <= to);
  });
  const booked = filtered.filter(booking => !NOT_BOOKED.has(booking.state));
  const serviceNames = new Map(listServices(ctx, store).map(service => [service.id, service.name]));

  const bookedTotal = booked.reduce<Money | "mixed" | null>(
    (total, booking) => total === null ? { ...booking.pricing.total } : addTotal(total, booking.pricing.total),
    null,
  );
  const completed = filtered.filter(booking => booking.state === "completed").length;

  const monthly = new Map<string, Money | "mixed">();
  for (const booking of booked) {
    const month = day(booking.slotStart).slice(0, 7);
    const current = monthly.get(month);
    monthly.set(month, current === undefined ? { ...booking.pricing.total } : addTotal(current, booking.pricing.total));
  }
  const series = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([month, total]) => ({ label: monthLabel(month), total }));
  const chartUnavailable = series.some(item => item.total === "mixed");

  const byOffering = new Map<string, { name: string; count: number; total: Money | "mixed" }>();
  for (const booking of booked) {
    const key = booking.selection.serviceId;
    const current = byOffering.get(key);
    if (current) {
      current.count += 1;
      current.total = addTotal(current.total, booking.pricing.total);
    } else {
      byOffering.set(key, {
        name: serviceNames.get(key) ?? "Unrecognized service",
        count: 1,
        total: { ...booking.pricing.total },
      });
    }
  }
  const offerings = [...byOffering.values()].sort((a, b) =>
    a.total === "mixed" ? 1 : b.total === "mixed" ? -1 : b.total.amount - a.total.amount);

  return <div className="owp">
    <LxHeader title="Analytics" subtitle="Operating performance with defined, reconcilable measures." eyebrow="Management / Analytics" />
    <p className="owp-scope" role="note">Local demo · computed from this workspace&apos;s booking records. Collected money, utilization and report export have no connected source.</p>

    <div className="lx-stat-grid">
      <LxStat label="Booked value" value={bookedTotal ? moneyLabel(bookedTotal) : "No bookings"} hint="priced totals of bookings in the period" />
      <LxStat label="Collected" value="Unavailable" hint="no payment provider records are connected" />
      <LxStat label="Bay utilization" value="Unavailable" hint="resource occupancy is not recorded" />
      <LxStat label="Completed" value={String(completed)} hint="bookings in the completed state" />
    </div>

    <fieldset className="owp-filters">
      <legend>Filter by booking slot date</legend>
      <label>Slot date from
        <input type="date" value={from} aria-invalid={invalid} aria-describedby="analytics-date-help"
          onChange={event => setFrom(event.target.value)} />
      </label>
      <label>Slot date to
        <input type="date" value={to} aria-invalid={invalid} aria-describedby="analytics-date-help"
          onChange={event => setTo(event.target.value)} />
      </label>
    </fieldset>
    <p className="owp-note" id="analytics-date-help" style={{ margin: "0 0 14px" }}>Scheduled slot dates in {timezone}, not payment dates.</p>
    <p className="owp-results" role={invalid ? "alert" : "status"}>
      {invalid ? "Enter a valid date range with the end on or after the start."
        : !filtered.length ? "No booking records in this period."
        : `${filtered.length} booking records in this period · ${booked.length} counted in booked value`}
      {!invalid && (from || to) ? <button type="button" onClick={() => { setFrom(""); setTo(""); }}>Clear dates</button> : null}
    </p>

    <div className="owp-grid">
      <div>
        <section className="lx-panel" aria-labelledby="analytics-booked-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="analytics" size={19} /></span>
            <div>
              <h2 id="analytics-booked-heading">Booked value by month</h2>
              <p>Booked value only; collected money is not shown here</p>
            </div>
            <LxPill tone="violet">{booked.length} bookings</LxPill>
          </header>
          {!series.length ? <div className="owp-empty" role="status"><strong>No bookings in this period</strong><p>Booked value appears once bookings with slots in this period exist.</p></div>
            : chartUnavailable ? <div className="owp-empty" role="status"><strong>Chart unavailable</strong><p>The period mixes currencies without a supported conversion, so no combined value is shown.</p></div>
            : <>
              <LxBars data={series.map(item => ({ label: item.label, value: item.total === "mixed" ? 0 : item.total.amount }))} />
              <table className="owp-sr-only">
                <caption>Booked value by month</caption>
                <thead><tr><th scope="col">Month</th><th scope="col">Booked value</th></tr></thead>
                <tbody>{series.map(item => <tr key={item.label}><th scope="row">{item.label}</th><td>{moneyLabel(item.total)}</td></tr>)}</tbody>
              </table>
            </>}
        </section>
        <section className="lx-panel" aria-labelledby="analytics-offering-heading">
          <header className="owp-panel-head">
            <span className="owp-icon"><PortalIcon name="services" size={19} /></span>
            <div>
              <h2 id="analytics-offering-heading">Performance by offering</h2>
              <p>Offerings with bookings in this period</p>
            </div>
          </header>
          {offerings.length ? <LxTable columns={["Offering", "Bookings", "Booked value", "Collected"]}>
            {offerings.map(offering => <tr key={offering.name}>
              <th scope="row"><span className="lx-cell-main"><strong>{offering.name}</strong></span></th>
              <td className="num">{offering.count}</td>
              <td className="num">{moneyLabel(offering.total)}</td>
              <td>Unavailable</td>
            </tr>)}
          </LxTable> : <div className="owp-empty" role="status"><strong>No offerings in this period</strong><p>Rows appear when a booking in this period references a service.</p></div>}
        </section>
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
            <div><dt>Booked value</dt><dd>Priced totals of bookings whose slot falls in the period, excluding drafts and cancellations. Booked value is not collected money.</dd></div>
            <div><dt>Collected</dt><dd>Money captured by a payment provider. Unavailable: no provider records are connected in this workspace.</dd></div>
            <div><dt>Utilization</dt><dd>Booked time as a share of resource capacity. Unavailable: resource occupancy is not recorded.</dd></div>
            <div><dt>Completed</dt><dd>Bookings in the completed state whose slot falls in the period.</dd></div>
          </dl>
          <p className="owp-note">Measures that cannot be verified are shown as unavailable, never as zero. Amounts are single-currency values in {tenant.currency}; mixed currencies are never combined without a supported conversion.</p>
        </section>
      </div>
    </div>
  </div>;
}
