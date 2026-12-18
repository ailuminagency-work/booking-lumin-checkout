import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDate } from "@lumin/contracts";
import { usePortal } from "../../components/PortalProvider";
import { StateBadge } from "../../components/ui";
import { changeDay, dateLabel, wallMinute } from "../../connected/calendar-time";
import { getService, getTenant, listBookings } from "../../data/api";
import { fmtSlot } from "../../data/i18n";
import { LxHeader, useDateDraft, useOwnUrlWrites } from "./shared";
import "./platform.css";
import "./records.css";
import "./demo-calendar.css";

const isDate = (value: string) => CalendarDate.safeParse(value).success;

export function DemoCalendarPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<{id: string; scope: string}>();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const today = wallMinute(store.now, tenant.timezone).slice(0, 10);
  const requested = CalendarDate.safeParse(params.get("date"));
  const date = requested.success ? requested.data : today;
  const week = params.get("view") === "week";
  const days = Array.from({ length: week ? 7 : 1 }, (_, index) => changeDay(date, index));
  const scope = `${date}:${week}`;
  const bookings = listBookings(ctx, {}, store).map(booking => ({ booking,
    startDay: wallMinute(booking.slotStart, tenant.timezone).slice(0, 10),
    endDay: wallMinute(new Date(Date.parse(booking.slotEnd) - 1).toISOString(), tenant.timezone).slice(0, 10),
  })).sort((a, b) => Date.parse(a.booking.slotStart) - Date.parse(b.booking.slotStart));
  const booking = selected?.scope === scope ? bookings.find(row => row.booking.id === selected.id)?.booking : undefined;
  const previous = changeDay(date, -days.length), next = changeDay(date, days.length);
  useEffect(() => { if (booking) heading.current?.focus(); }, [booking?.id]);
  // What is typed into "Calendar date" stays in the field until it is a complete date the user has finished
  // with. Only then does the calendar move, once, replacing the history entry instead of adding one per step.
  const dateDraft = useDateDraft(date, isDate, value => move(value, week, ownWrite), true);
  const ownWrite = useOwnUrlWrites(() => dateDraft.reset(date));

  function move(nextDate: string, nextWeek = week, options?: typeof ownWrite) {
    if (isDate(nextDate)) {
      setSelected(undefined);
      setParams({ date: nextDate, ...(nextWeek ? { view: "week" } : {}) }, options);
    }
  }
  function close() { setSelected(undefined); trigger.current?.focus(); }

  return <div className="owner-records demo-calendar">
    <LxHeader title="Calendar" eyebrow="Workspace / Calendar" subtitle="Review scheduled bookings in the demo workspace.">
      <Link className="record-link" to="/calendar/availability">Availability settings</Link>
    </LxHeader>
    <section className="lx-panel" aria-labelledby="demo-calendar-heading">
      <header className="record-heading"><div><h2 id="demo-calendar-heading">{week ? "7 days from " : ""}{dateLabel(date)}</h2><p>{tenant.timezone} · Showing existing bookings, not live availability</p></div></header>
      <div className="demo-calendar-toolbar">
        <div role="group" aria-label="Date navigation">
          <button type="button" onClick={() => move(previous)} disabled={!isDate(previous)}>Previous</button>
          <button type="button" onClick={() => move(today)}>Today</button>
          <button type="button" onClick={() => move(next)} disabled={!isDate(next)}>Next</button>
        </div>
        <label>Calendar date<input type="date" min="1900-01-01" max="9998-12-31" {...dateDraft.bind} /></label>
        <div role="group" aria-label="Calendar view">
          <button type="button" aria-pressed={!week} onClick={() => move(date, false)}>Day</button>
          <button type="button" aria-pressed={week} onClick={() => move(date, true)}>Week</button>
        </div>
      </div>
      <div className={booking ? "owner-record-grid demo-calendar-selection" : undefined}>
        <div className="demo-calendar-days" data-week={week}>
          {days.map(day => {
            const scheduled = bookings.filter(row => row.startDay <= day && row.endDay >= day);
            return <section className="demo-calendar-day" key={day} aria-label={dateLabel(day)}>
              {week && <h3>{dateLabel(day)}</h3>}
              {!scheduled.length && <p className="record-note">No recorded bookings.</p>}
              {scheduled.map(({booking: row, startDay}) => <button className="demo-calendar-event" type="button" key={row.id}
                aria-pressed={booking?.id === row.id} onClick={e => { trigger.current = e.currentTarget; setSelected({ id: row.id, scope }); }}>
                <strong>{row.reference}</strong>
                <span>{getService(ctx, row.selection.serviceId, store)?.name ?? "Offering unavailable"}</span>
                {/* A booking that began on an earlier day has no start time on this one. */}
                <small>{startDay === day ? wallMinute(row.slotStart, tenant.timezone).slice(11) : `Continues from ${dateLabel(startDay)}`} · <StateBadge state={row.state} /></small>
              </button>)}
            </section>;
          })}
        </div>
        {booking && <aside className="demo-calendar-day" aria-labelledby="demo-calendar-reservation-heading" onKeyDown={e => { if (e.key === "Escape") close(); }}>
          <h3 id="demo-calendar-reservation-heading" ref={heading} tabIndex={-1}>{booking.reference}</h3>
          <StateBadge state={booking.state} />
          <p>{getService(ctx, booking.selection.serviceId, store)?.name ?? "Offering unavailable"}</p>
          <p>{fmtSlot(tenant, booking.slotStart, booking.slotEnd)}</p>
          <button type="button" onClick={close}>Close booking summary</button>
        </aside>}
      </div>
    </section>
  </div>;
}
