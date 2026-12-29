import { usePortal } from "../components/PortalProvider";
import { fmtDateTime, fmtMoney, fmtSlot } from "../data/i18n";
import {
  countUpcomingBookings,
  getBookingStateCounts,
  getService,
  getTenant,
  getUpcomingBookings,
  getWeekConfirmedRevenue,
  listRecentEvents,
  listBookings,
} from "../data/api";
import { DashboardView, dashboardGreeting, type DashboardViewModel } from "./DashboardView";

const EVENT_LABELS: Record<string, string> = {
  "booking.created": "Booking created",
  "booking.pending_payment": "Awaiting payment",
  "booking.confirmed": "Booking confirmed",
  "booking.completed": "Booking completed",
  "booking.cancelled": "Booking cancelled",
  "booking.refunded": "Booking refunded",
  "booking.failed": "Booking failed",
  "tenant.settings_updated": "Settings updated",
};

const EVENT_ICONS: Record<string, string> = {
  "booking.created": "calendar",
  "booking.pending_payment": "wallet",
  "booking.confirmed": "check",
  "booking.completed": "check",
  "booking.cancelled": "lock",
  "booking.refunded": "wallet",
  "booking.failed": "zap",
  "tenant.settings_updated": "sliders",
};

/** Greeting follows the workspace clock (store.now), not the browser's date. */
function greeting(at: string, zone: string) {
  let hour = new Date(at).getUTCHours();
  try {
    hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date(at)));
  } catch {
    // An unknown IANA zone falls back to the UTC hour.
  }
  return dashboardGreeting(hour);
}

function todayLabel(at: string, zone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: zone }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(at));
  }
}

/** Demo container: builds the Dashboard view model from the local demo store. */
export function DashboardPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const upcomingCount = countUpcomingBookings(ctx, store);
  const weekRevenue = fmtMoney(tenant, getWeekConfirmedRevenue(ctx, store));
  const counts = getBookingStateCounts(ctx, store);
  const recordedStates = (Object.keys(counts) as Array<keyof typeof counts>).filter(state => counts[state] > 0);
  const upcoming = getUpcomingBookings(ctx, 5, store);
  const events = listRecentEvents(ctx, 8, store);
  const next = upcoming[0];
  const records = new Map(listBookings(ctx, {}, store).map(b => [b.id, b]));
  function activityLink(bookingId: unknown, reference: unknown) {
    const booking = typeof bookingId === "string" ? records.get(bookingId) : undefined;
    return booking && booking.reference === reference ? "/bookings/" + encodeURIComponent(booking.id) : undefined;
  }

  const model: DashboardViewModel = {
    subtitle: `Overview for ${tenant.name}`,
    analyticsHref: "/analytics",
    bookingsLink: { label: "All bookings", href: "/bookings" },
    data: {
      hero: {
        today: todayLabel(store.now, tenant.timezone),
        greeting: greeting(store.now, tenant.timezone),
        nextSevenDays: `${weekRevenue} confirmed in the next 7 days`,
        nextSlot: next ? fmtSlot(tenant, next.slotStart, next.slotEnd) : undefined,
        timezone: tenant.timezone.replace(/_/g, " "),
        currency: tenant.currency,
      },
      drillDown: {
        upcoming: "/bookings?period=upcoming",
        week: "/bookings?period=week",
        activity: "/communications#comms-events-heading",
        state: state => "/bookings?state=" + state,
      },
      upcomingCount,
      upcomingHint: "confirmed or awaiting payment",
      nextSevenDaysStat: {
        label: "Confirmed revenue (next 7 days)",
        value: weekRevenue,
        hint: "confirmed bookings starting in the next 7 days",
      },
      states: { rows: recordedStates.map(state => ({ state, count: counts[state] })) },
      upcoming: {
        description: "Confirmed and awaiting-payment bookings, soonest first.",
        rows: upcoming.map(b => ({
          id: b.id,
          href: "/bookings/" + encodeURIComponent(b.id),
          customerName: b.customer.name,
          reference: b.reference,
          serviceName: getService(ctx, b.selection.serviceId, store)?.name ?? "—",
          slot: fmtSlot(tenant, b.slotStart, b.slotEnd),
          state: b.state,
          total: fmtMoney(tenant, b.pricing.total),
        })),
      },
      activity: {
        description: "Latest changes in this workspace.",
        entries: events.map(e => ({
          id: e.id,
          href: activityLink(e.data["bookingId"], e.data["reference"]),
          icon: EVENT_ICONS[e.name] ?? "zap",
          label: EVENT_LABELS[e.name] ?? e.name,
          reference: typeof e.data["reference"] === "string" && e.data["reference"] ? String(e.data["reference"]) : undefined,
          at: fmtDateTime(tenant, e.at),
        })),
      },
    },
  };

  return <DashboardView model={model} />;
}
