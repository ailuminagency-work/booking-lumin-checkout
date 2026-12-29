import { remainingOnDay, type SavedEmbedService } from "./catalog";
import { selectionBlockedOnDate } from "./BookingEmbedCard";

export type ScheduleDayMark = "open" | "full" | "outside" | "past" | "unavailable";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const MARK_LABEL: Record<ScheduleDayMark, string> = {
  open: "Open",
  full: "Full",
  outside: "Outside available dates",
  past: "Past",
  unavailable: "Unavailable",
};

export function scheduleDayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1)));
}

export function scheduleMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, (month ?? 1) - 1, 1)));
}

export function shiftScheduleMonth(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const next = new Date(Date.UTC(year!, (month ?? 1) - 1 + delta, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthCells(monthKey: string): (number | null)[] {
  const [year, month] = monthKey.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year!, (month ?? 1) - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year!, month ?? 1, 0)).getUTCDate();
  return [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
}

export function scheduleDayMark(
  service: SavedEmbedService,
  optionIds: string[],
  addonIds: string[],
  date: string,
  today: string,
): ScheduleDayMark {
  if (date < today) return "past";
  const blocked = selectionBlockedOnDate(service, optionIds, addonIds, date);
  if (blocked === "Outside available dates") return "outside";
  if (blocked) return "unavailable";
  if (remainingOnDay(service, date) === 0) return "full";
  return "open";
}

export function EmbedMonthCalendar({
  month,
  selected,
  today,
  markFor,
  onMonth,
  onSelect,
}: {
  month: string;
  selected: string;
  today: string;
  markFor: (date: string) => ScheduleDayMark;
  onMonth: (month: string) => void;
  onSelect: (date: string) => void;
}) {
  const [year, monthNumber] = month.split("-").map(Number);
  const atFirstMonth = month <= today.slice(0, 7);
  const cells = monthCells(month);

  return (
    <div className="be-cal">
      <div className="be-cal-head">
        <button
          type="button"
          className="be-cal-nav"
          aria-label="Previous month"
          disabled={atFirstMonth}
          onClick={() => onMonth(shiftScheduleMonth(month, -1))}
        >
          ‹
        </button>
        <p className="be-cal-title" aria-live="polite">
          {scheduleMonthLabel(month)}
        </p>
        <button
          type="button"
          className="be-cal-nav"
          aria-label="Next month"
          onClick={() => onMonth(shiftScheduleMonth(month, 1))}
        >
          ›
        </button>
      </div>
      <div className="be-cal-week" aria-hidden="true">
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="be-cal-grid" role="group" aria-label="Choose a date">
        {cells.map((day, index) => {
          if (day === null) return <span key={`pad-${index}`} className="be-cal-pad" />;
          const date = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const mark = markFor(date);
          const label = scheduleDayLabel(date);
          return (
            <button
              key={date}
              type="button"
              className="be-cal-day"
              data-mark={mark}
              aria-pressed={date === selected}
              aria-label={`${label}, ${MARK_LABEL[mark]}`}
              disabled={mark === "past"}
              onClick={() => onSelect(date)}
            >
              {day}
            </button>
          );
        })}
      </div>
      <ul className="be-cal-legend">
        <li data-mark="open">Open</li>
        <li data-mark="full">Full</li>
        <li data-mark="outside">Outside available dates</li>
      </ul>
    </div>
  );
}
