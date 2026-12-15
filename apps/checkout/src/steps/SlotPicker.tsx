import { useEffect, useState } from "react";
import type { Slot } from "@lumin/contracts";
import { getService, locale, policy, tenant } from "../config/demoTenant";
import { availabilityEngine, listExistingHolds } from "../engines";
import { dateKeyInTz } from "../lib/datetime";
import { display } from "../lib/i18n";
import { isResourceBacked, resourceStatusForSlot } from "../lib/resources";
import { overrides, rules } from "../config/demoTenant";
import { useCheckout } from "../state/checkout";
import { ReservationSummary } from "../components/ReservationSummary";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "../components/Icons";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

function monthLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, (month ?? 1) - 1, 1)));
}

/** Days laid out Sunday-first for one tenant-local month, padded with blanks. */
function monthCells(monthKey: string): (number | null)[] {
  const [year, month] = monthKey.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year!, (month ?? 1) - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year!, month ?? 1, 0)).getUTCDate();
  return [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
}

export function SlotPicker() {
  const { state, dispatch } = useCheckout();
  const service = getService(state.selection?.serviceId);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [revision, retryAvailability] = useState(0);
  // Stable "now" for resource-availability reads across this render session.
  const [nowIso] = useState(() => new Date().toISOString());
  const [selectedDate, setSelectedDate] = useState<string | null>(
    state.slot ? dateKeyInTz(state.slot.start, tenant.timezone) : null,
  );
  const [activeMonth, setActiveMonth] = useState<string | null>(null);
  const resourceBacked = service ? isResourceBacked(service.id) : false;

  useEffect(() => {
    if (!service) return;
    dispatch({ type: "SLOT_AVAILABILITY_PENDING", pending: true });
    let cancelled = false;
    setSlots(null);
    setAvailabilityError(false);
    void (async () => {
      let result: Slot[] = [];
      try {
        const existing = await listExistingHolds();
        const nowIso = new Date().toISOString();
        result = availabilityEngine.getSlots({
          tenantTimezone: tenant.timezone,
          serviceId: service.id,
          durationMinutes: service.durationMinutes,
          policy,
          rules,
          overrides,
          existing,
          now: nowIso,
          from: nowIso,
          to: new Date(Date.now() + policy.horizonDays * 24 * 60 * 60 * 1000).toISOString(),
        });
      } catch {
        // Fail closed: a failed read is not an empty availability calendar.
        if (!cancelled) setAvailabilityError(true);
      }
      if (!cancelled) {
        setSlots([...result].sort((a, b) => a.start.localeCompare(b.start)));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [service?.id, revision, dispatch]);

  useEffect(() => {
    if (slots === null || !service) return;
    if (state.slot) {
      const selected = slots.find(slot => slot.start === state.slot?.start && slot.end === state.slot?.end);
      const resourceAvailable = !resourceBacked || resourceStatusForSlot(service.id, state.slot, nowIso).satisfiable;
      if (!selected || !resourceAvailable) dispatch({ type: "CLEAR_SLOT" });
    }
    dispatch({ type: "SLOT_AVAILABILITY_PENDING", pending: false });
  }, [slots, state.slot, service, resourceBacked, nowIso, dispatch]);

  if (!service) return <p className="empty">Choose a service first.</p>;

  if (slots === null) {
    return (
      <section aria-labelledby="slot-heading">
        <h2 id="slot-heading">Choose your date and time</h2>
        <p role="status" className="visually-hidden">
          Loading available times
        </p>
        <div className="skeleton calendar-skeleton" aria-hidden="true" />
        <div className="skeleton-grid" aria-hidden="true">
          <div className="skeleton slot" />
          <div className="skeleton slot" />
          <div className="skeleton slot" />
          <div className="skeleton slot" />
          <div className="skeleton slot" />
          <div className="skeleton slot" />
        </div>
      </section>
    );
  }

  const byDate = new Map<string, Slot[]>();
  for (const slot of slots) {
    const key = dateKeyInTz(slot.start, tenant.timezone);
    const bucket = byDate.get(key);
    if (bucket) bucket.push(slot);
    else byDate.set(key, [slot]);
  }
  const dateKeys = [...byDate.keys()];
  const activeDate =
    selectedDate && byDate.has(selectedDate) ? selectedDate : (dateKeys[0] ?? null);
  const activeSlots = activeDate ? (byDate.get(activeDate) ?? []) : [];

  if (dateKeys.length === 0) {
    return (
      <section aria-labelledby="slot-heading">
        <h2 id="slot-heading">Choose your date and time</h2>
        {availabilityError ? (
          <>
            <p className="empty" role="alert">Availability could not be checked.</p>
            <button type="button" className="btn secondary" onClick={() => retryAvailability(value => value + 1)}>
              Retry availability
            </button>
          </>
        ) : (
          <>
            <p className="empty" role="status">No times available</p>
            <p className="muted">Please check back soon — new times open up regularly.</p>
          </>
        )}
      </section>
    );
  }

  const months = [...new Set(dateKeys.map((key) => key.slice(0, 7)))];
  const month = activeMonth && months.includes(activeMonth)
    ? activeMonth
    : (activeDate ?? dateKeys[0]!).slice(0, 7);
  const monthIndex = months.indexOf(month);
  const cells = monthCells(month);
  const [year, monthNumber] = month.split("-").map(Number);

  function chooseDate(key: string) {
    setSelectedDate(key);
    if (state.slot && dateKeyInTz(state.slot.start, tenant.timezone) !== key) {
      dispatch({ type: "CLEAR_SLOT" });
    }
  }

  return (
    <section aria-labelledby="slot-heading">
      <div className="step-layout">
        <div>
      <h2 id="slot-heading">Choose your date and time</h2>
      <p className="muted">
        Times shown in {tenant.timezone.replace("_", " ")} · {service.durationMinutes} min
      </p>
      {resourceBacked && (
        <p className="muted" data-testid="slot-resource-hint">
          Some times are limited by resource availability.
        </p>
      )}
      <p className="step-lead">
        These times come from the business's current availability. Choosing one does not
        reserve it — availability is checked again right before payment.
      </p>

      <div className="calendar">
        <div className="calendar-head">
          <button
            type="button"
            className="calendar-nav"
            aria-label="Previous month"
            disabled={monthIndex <= 0}
            onClick={() => setActiveMonth(months[monthIndex - 1] ?? null)}
          >
            <ChevronLeftIcon size={16} />
          </button>
          <span className="calendar-title">{monthLabel(month)}</span>
          <button
            type="button"
            className="calendar-nav"
            aria-label="Next month"
            disabled={monthIndex < 0 || monthIndex >= months.length - 1}
            onClick={() => setActiveMonth(months[monthIndex + 1] ?? null)}
          >
            <ChevronRightIcon size={16} />
          </button>
        </div>
        <div className="calendar-weekdays" aria-hidden="true">
          {WEEKDAYS.map((day, i) => (
            <span key={`${day}-${i}`}>{day}</span>
          ))}
        </div>
        <div className="calendar-grid" role="group" aria-label="Choose a date">
          {cells.map((day, i) => {
            if (day === null) {
              return <span key={`pad-${i}`} className="calendar-pad" />;
            }
            const key = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            const first = byDate.get(key)?.[0];
            if (!first) {
              return (
                <span key={key} className="calendar-day disabled" aria-hidden="true">
                  {day}
                </span>
              );
            }
            return (
              <button
                key={key}
                type="button"
                className={`calendar-day${key === activeDate ? " selected" : ""}`}
                aria-pressed={key === activeDate}
                aria-label={display.dayLabel(first.start)}
                onClick={() => chooseDate(key)}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>

      {activeDate && (
        <div className="calendar-selected">
          <CalendarIcon size={15} />
          <strong>{display.dayLabel(activeSlots[0]!.start)}</strong>
          <span className="muted">
            {activeSlots.length} {activeSlots.length === 1 ? "time" : "times"} available
          </span>
        </div>
      )}

      <div className="slot-grid" role="group" aria-label="Choose a start time">
        {activeSlots.map((slot) => {
          const chosen = state.slot?.start === slot.start;
          const rstat = resourceBacked
            ? resourceStatusForSlot(service.id, { start: slot.start, end: slot.end }, nowIso)
            : null;
          const blocked = rstat != null && !rstat.satisfiable;
          return (
            <button
              key={slot.start}
              type="button"
              className={`slot-btn${chosen ? " selected" : ""}${blocked ? " unavailable" : ""}`}
              aria-pressed={chosen}
              disabled={blocked}
              title={
                rstat && rstat.resourceName
                  ? `${rstat.remaining}/${rstat.capacity} ${rstat.resourceName} available`
                  : undefined
              }
              onClick={() => dispatch({ type: "SET_SLOT", slot })}
            >
              {display.time(slot.start)}
              {rstat && rstat.resourceName && (
                <>
                  <span className="slot-resource" aria-hidden="true">
                    {rstat.remaining}/{rstat.capacity}
                  </span>
                  <span className="visually-hidden">
                    {" "}
                    {rstat.remaining} of {rstat.capacity} {rstat.resourceName} available
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>
      {state.attempted.slot && !state.slot && <p role="alert">Please choose a time before continuing.</p>}
        </div>
        <div className="step-aside">
          <ReservationSummary service={service} selection={state.selection!} slot={state.slot} />
        </div>
      </div>
    </section>
  );
}
