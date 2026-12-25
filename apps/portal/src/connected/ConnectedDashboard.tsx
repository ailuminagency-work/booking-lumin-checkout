import { useEffect, useRef, useState } from "react";
import {
  formatMoney,
  type BookingState,
  type Money,
  type OperationAction,
  type OperationBooking,
  type OwnerBookingPeriodCounts,
  type OwnerOperations,
  type PaymentState,
} from "@lumin/contracts";
import { formatDateOnly, formatTimeOnly, zonedParts } from "@lumin/i18n";
import { SettingsError } from "@lumin/runtime-client";
import { STATE_LABELS } from "../components/ui";
import { DashboardView, dashboardGreeting, type DashboardData, type DashboardViewModel } from "../pages/DashboardView";
import { instantLabel } from "./calendar-time";
import { inDashboardPeriod } from "./dashboard-period";
import "./connected-dashboard.css";

/**
 * Owner Dashboard on real data: the finished design (pages/DashboardView)
 * filled from one owner operations snapshot.
 *
 * Everything shown is derived from that snapshot and from nothing else: "now" is
 * the snapshot's `now`, every time is rendered in the snapshot's business
 * timezone, and money is only ever added within one currency. The demo store is
 * never read. Only `readOwnerOperations` is called; this page changes nothing.
 */

type DashboardClient = { readOwnerOperations(tenantId: string): Promise<OwnerOperations> };

const LOCALE = "en-US";
const UPCOMING_ROWS = 5;
const ACTIVITY_ROWS = 8;
const REFRESH_LABEL = "Refresh dashboard";

/** Display order for the state counts. A snapshot only ever holds confirmed, completed, cancelled and refunded. */
const STATE_ORDER = Object.keys(STATE_LABELS) as BookingState[];

/**
 * History event kinds. The contract types a history event's `action` as a
 * plain string; these are the values the owner operations snapshot actually
 * writes there (supabase/migrations/0171_owner_operations.sql): booking state
 * changes, owner operation actions, the availability hold, and the payment's
 * current state. Anything else is shown as recorded, in readable form.
 */
type HistoryKind = BookingState | OperationAction | `payment_${PaymentState}` | "hold";
const HISTORY: Record<HistoryKind, { label: string; icon: string }> = {
  draft: { label: "Draft created", icon: "calendar" },
  pending_payment: { label: "Awaiting payment", icon: "wallet" },
  confirmed: { label: "Booking confirmed", icon: "check" },
  completed: { label: "Booking completed", icon: "check" },
  cancelled: { label: "Booking cancelled", icon: "lock" },
  refunded: { label: "Booking refunded", icon: "wallet" },
  failed: { label: "Booking failed", icon: "zap" },
  hold: { label: "Availability held", icon: "clock" },
  payment_requires_payment: { label: "Payment required", icon: "wallet" },
  payment_processing: { label: "Payment processing", icon: "wallet" },
  payment_succeeded: { label: "Payment succeeded", icon: "wallet" },
  payment_failed: { label: "Payment failed", icon: "wallet" },
  payment_refunded: { label: "Payment refunded", icon: "wallet" },
  payment_partially_refunded: { label: "Payment partially refunded", icon: "wallet" },
  dispatch: { label: "Dispatch recorded", icon: "send" },
  arrive: { label: "Arrival recorded", icon: "check" },
  start: { label: "Service started", icon: "zap" },
  checkIn: { label: "Checked in", icon: "check" },
  complete: { label: "Completion recorded", icon: "check" },
  pickup: { label: "Pickup recorded", icon: "arrowUpRight" },
  return: { label: "Return recorded", icon: "download" },
  cancel: { label: "Cancellation recorded", icon: "lock" },
  note: { label: "Note added", icon: "message" },
  reschedule: { label: "Booking rescheduled", icon: "calendar" },
  extend: { label: "Booking extended", icon: "clock" },
};
const HISTORY_KINDS = new Map<string, { label: string; icon: string }>(Object.entries(HISTORY));

/** "payment_unknown" -> "Payment unknown". The recorded kind, made readable; nothing is added. */
function readable(action: string): string {
  const text = action.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim().toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "History event";
}

function instant(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error("The operations snapshot holds an unreadable time.");
  return ms;
}

/** Code-unit order, so ties sort the same in every browser locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * "Tue, Dec 15, 9:00 AM–10:00 AM" in the business timezone. A slot that ends on
 * another day (a rental) names both days; a year other than the snapshot's is
 * spelled out.
 */
function slotLabel(startIso: string, endIso: string, zone: string, snapshotYear: number): string {
  const start = zonedParts(startIso, zone);
  const end = zonedParts(endIso, zone);
  const day = (iso: string, year: number) =>
    formatDateOnly(iso, zone, LOCALE, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: year === snapshotYear ? undefined : "numeric",
    });
  const time = (iso: string) => formatTimeOnly(iso, zone, LOCALE, { hour: "numeric" });
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day;
  return sameDay
    ? `${day(startIso, start.year)}, ${time(startIso)}–${time(endIso)}`
    : `${day(startIso, start.year)}, ${time(startIso)} – ${day(endIso, end.year)}, ${time(endIso)}`;
}

type BookedValue =
  | { kind: "none" }
  | { kind: "amount"; total: Money }
  | { kind: "mixed"; currencies: string[] }
  | { kind: "out_of_range" };

/** Sum of priced totals, within one currency only. Never a zero in a guessed currency. */
function bookedValue(bookings: readonly OperationBooking[]): BookedValue {
  const currencies = [...new Set(bookings.map((booking) => booking.pricing.total.currency))].sort(compareText);
  const currency = currencies[0];
  if (currency === undefined) return { kind: "none" };
  if (currencies.length > 1) return { kind: "mixed", currencies };
  let amount = 0;
  for (const booking of bookings) {
    amount += booking.pricing.total.amount;
    if (!Number.isSafeInteger(amount)) return { kind: "out_of_range" };
  }
  return { kind: "amount", total: { amount, currency } };
}

const VALUE_HINT =
  "Priced totals of confirmed bookings in this snapshot that start within 7 days after the snapshot time. Booked value, not collected money and not revenue.";

function describeValue(value: BookedValue): Pick<DashboardData, "nextSevenDaysStat"> & { hero: string } {
  const label = "Booked value (next 7 days)";
  switch (value.kind) {
    case "amount": {
      const amount = formatMoney(value.total, LOCALE, "code");
      return {
        hero: `${amount} booked value in the next 7 days`,
        nextSevenDaysStat: { label, value: amount, hint: VALUE_HINT },
      };
    }
    case "mixed":
      return {
        hero: "booked value unavailable (mixed currencies)",
        nextSevenDaysStat: {
          label,
          value: "Unavailable (mixed currencies)",
          hint: `${VALUE_HINT} These bookings use more than one currency (${value.currencies.join(", ")}), so they are not added together.`,
          textValue: true,
        },
      };
    case "out_of_range":
      return {
        hero: "booked value unavailable",
        nextSevenDaysStat: { label, value: "Unavailable (amount out of range)", hint: VALUE_HINT, textValue: true },
      };
    case "none":
      return {
        hero: "none starting in the next 7 days",
        nextSevenDaysStat: { label, value: "No bookings in the next 7 days", hint: VALUE_HINT, textValue: true },
      };
  }
}

type SnapshotData = Omit<DashboardData, "periods">;

/** Everything the Dashboard shows from one snapshot. Throws when the snapshot cannot be rendered truthfully. */
function describeSnapshot(snapshot: OwnerOperations): SnapshotData {
  const zone = snapshot.timezone;
  const zoneName = zone.replace(/_/g, " ");
  const now = instant(snapshot.now);
  const clock = zonedParts(snapshot.now, zone);

  const counts = new Map<BookingState, number>();
  for (const booking of snapshot.bookings) {
    if (!Object.hasOwn(STATE_LABELS, booking.state)) throw new Error("The operations snapshot holds an unknown booking state.");
    counts.set(booking.state, (counts.get(booking.state) ?? 0) + 1);
  }

  const upcoming = snapshot.bookings
    .filter((booking) => inDashboardPeriod(booking, now, "upcoming"))
    .sort((a, b) => instant(a.start) - instant(b.start) || compareText(a.reference, b.reference) || compareText(a.id, b.id));
  const value = describeValue(bookedValue(upcoming.filter((booking) => inDashboardPeriod(booking, now, "week"))));
  const next = upcoming[0];
  const currencies = [...new Set(snapshot.bookings.map((booking) => booking.pricing.total.currency))];

  const history = snapshot.bookings
    .flatMap((booking) => booking.history.map((event, index) => ({ booking, event, index, at: instant(event.at) })))
    .sort(
      (a, b) =>
        b.at - a.at ||
        compareText(a.booking.reference, b.booking.reference) ||
        compareText(a.booking.id, b.booking.id) ||
        b.index - a.index,
    )
    .slice(0, ACTIVITY_ROWS);

  return {
    hero: {
      today: formatDateOnly(snapshot.now, zone, LOCALE, { weekday: "long", month: "long", day: "numeric", year: undefined }),
      greeting: dashboardGreeting(clock.hour),
      nextSevenDays: value.hero,
      nextSlot: next ? slotLabel(next.start, next.end, zone, clock.year) : undefined,
      timezone: zoneName,
      currency: currencies.length === 1 ? currencies[0] : undefined,
    },
    drillDown: {
      upcoming: "/bookings?period=upcoming", week: "/bookings?period=week",
      state: state => "/bookings?state=" + encodeURIComponent(state),
    },
    upcomingCount: upcoming.length,
    upcomingHint: `Confirmed bookings in this snapshot that start at or after the snapshot time, ${instantLabel(snapshot.now, zone)}.`,
    nextSevenDaysStat: value.nextSevenDaysStat,
    states: {
      rows: STATE_ORDER.flatMap((state) => {
        const count = counts.get(state);
        return count ? [{ state, count }] : [];
      }),
      hint:
        "Bookings in the current operations snapshot: every booking confirmed through your booking form, on any date. Unconfirmed requests and Earlier bookings are not included.",
      emptyText: "No bookings in this snapshot",
    },
    upcoming: {
      description: `Confirmed bookings in this snapshot that start at or after the snapshot time, soonest first. Times are in ${zoneName}.`,
      rows: upcoming.slice(0, UPCOMING_ROWS).map((booking) => ({
        id: booking.id,
        customerName: booking.customer.name,
        reference: booking.reference,
        serviceName: booking.serviceName || "—",
        slot: slotLabel(booking.start, booking.end, zone, clock.year),
        state: booking.state,
        total: formatMoney(booking.pricing.total, LOCALE, "code"),
        href: `/bookings/${encodeURIComponent(booking.id)}`,
      })),
    },
    activity: {
      description: `The newest recorded history events of the bookings in this snapshot. Times are in ${zoneName}.`,
      entries: history.map(({ booking, event, index }) => {
        const kind = HISTORY_KINDS.get(event.action);
        return {
          id: `${booking.id}:${index}`,
          icon: kind?.icon ?? "zap",
          label: kind?.label ?? readable(event.action),
          href: "/bookings/" + encodeURIComponent(booking.id),
          reference: booking.reference,
          at: instantLabel(event.at, zone),
        };
      }),
    },
  };
}

const PERIODS_DESCRIPTION =
  "Confirmed, completed and cancelled bookings by scheduled start. A separate count over all of this business's bookings, so it also includes Earlier bookings that the snapshot above leaves out.";

/**
 * Same counts and timezone note as the scheduled-bookings table on the earlier
 * home screen. They come from a separate read over all of the business's
 * bookings (apps/api/src/owner-booking-period-counts.ts), not from the snapshot.
 */
function describePeriods(counts: OwnerBookingPeriodCounts): NonNullable<DashboardData["periods"]> {
  return {
    description: PERIODS_DESCRIPTION,
    note: `By scheduled start in ${counts.timezone}. Weeks begin Monday.`,
    rows: ([["Today", "today"], ["This week", "week"], ["This month", "month"]] as const).map(([label, period]) => ({
      label,
      confirmed: counts[period].confirmed,
      completed: counts[period].completed,
      cancelled: counts[period].cancelled,
    })),
  };
}

function failureMessage(error: unknown): string {
  const kind = error instanceof SettingsError ? error.kind : undefined;
  if (kind === "session") return "The dashboard data could not be verified because your session has ended. Sign in again, then retry.";
  if (kind === "forbidden") return "The dashboard data could not be verified. A current business owner membership is required to read it.";
  if (kind === "unsupported") return "The dashboard data could not be verified. Owner operations are not available for this business.";
  return "The dashboard data could not be verified, so nothing is shown. Retry to read it again.";
}

/** One settled read, tagged with the request it answers so an answer to anything else is never shown. */
type Read = { client: DashboardClient; tenantId: string; attempt: number; data?: SnapshotData; error?: string };

export function ConnectedDashboard({
  client,
  tenantId,
  businessName,
  periodCounts,
  periodCountsStatus,
  refreshPeriodCounts,
  analyticsHref,
}: {
  client: DashboardClient;
  tenantId: string;
  businessName?: string;
  /** Scheduled-booking counts from their own read. Undefined where the workspace has none; null until verified. */
  periodCounts?: OwnerBookingPeriodCounts | null;
  /** Where that read stands while no verified counts are given. Without either, the counts are treated as being read. */
  periodCountsStatus?: "reading" | "failed";
  /** Reads the counts again. Refresh dashboard and Retry call it beside the snapshot read, so both halves are current. */
  refreshPeriodCounts?: () => void;
  analyticsHref?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<Read>();

  useEffect(() => {
    let active = true;
    const request = { client, tenantId, attempt };
    // The executor turns a synchronous throw into a rejection as well.
    new Promise<OwnerOperations>((resolve) => resolve(client.readOwnerOperations(tenantId)))
      .then((snapshot) => {
        // A newer request, another business or an unmount has superseded this answer.
        if (!active) return;
        if (snapshot.tenantId !== tenantId.toLowerCase()) throw new Error("The snapshot belongs to another business.");
        setRead({ ...request, data: describeSnapshot(snapshot) });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRead({ ...request, error: failureMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [client, tenantId, attempt]);

  // Only the answer to the current request counts. Until it arrives nothing from an earlier read is shown.
  const current = read && read.client === client && read.tenantId === tenantId && read.attempt === attempt ? read : undefined;
  const loading = !current;
  const frame = useRef<HTMLDivElement>(null);
  const askedAgain = useRef(false);
  // Everything Home shows is read again: the snapshot here, and the scheduled counts through the workspace.
  const again = () => {
    askedAgain.current = true;
    setAttempt((value) => value + 1);
    refreshPeriodCounts?.();
  };

  // Retry disappears with its alert, which can leave the keyboard focus on nothing.
  // When the read the person asked for has settled, hand the focus to the control
  // that continues from there. Focus they have placed elsewhere is left alone.
  useEffect(() => {
    if (loading || !askedAgain.current) return;
    askedAgain.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    const control =
      frame.current?.querySelector<HTMLButtonElement>('[role="alert"] button') ??
      frame.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    control?.focus();
  }, [loading]);

  const name = businessName?.trim();
  const counts = periodCounts && periodCounts.tenantId.toLowerCase() === tenantId.toLowerCase() ? periodCounts : undefined;
  // Counts for another business are not this business's counts, so they count as not verified.
  const countsFailed = periodCounts !== undefined && !counts && (periodCountsStatus === "failed" || periodCounts !== null);
  const countsReading = periodCounts === null && periodCountsStatus === "reading";
  const countsMessage =
    periodCounts === undefined || counts
      ? undefined
      : countsFailed
        ? "Scheduled booking counts could not be verified. Use Refresh dashboard to try again."
        : "Loading scheduled booking counts.";
  // Busy until both halves of Home have been read. DashboardView marks Refresh dashboard aria-disabled meanwhile and
  // ignores presses; it is never disabled, so the keyboard focus stays on it.
  const busy = loading || countsReading;

  const model: DashboardViewModel = {
    subtitle: name ? `Overview for ${name}` : "Overview of your business",
    analyticsHref,
    refresh: { label: REFRESH_LABEL, busy, onRefresh: again },
    bookingsLink: { label: "View bookings", href: "/bookings" },
    notice: loading
      ? { kind: "loading", message: "Loading dashboard data…" }
      : current.error !== undefined
        ? { kind: "failed", message: current.error, retry: { label: "Retry", onRetry: again } }
        : undefined,
    // While the counts are read, or when they cannot be verified, the Scheduled bookings card keeps its place and says which.
    data: current?.data
      ? {
          ...current.data,
          periods: counts
            ? describePeriods(counts)
            : countsMessage
              ? { description: PERIODS_DESCRIPTION, message: countsMessage }
              : undefined,
        }
      : undefined,
  };

  return (
    <div className="connected-dashboard" ref={frame} aria-busy={loading || undefined}>
      <DashboardView model={model} />
    </div>
  );
}
