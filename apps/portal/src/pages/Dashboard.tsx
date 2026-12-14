import { Link } from "react-router-dom";
import { usePortal } from "../components/PortalProvider";
import { EmptyState, StateBadge } from "../components/ui";
import { fmtDateTime, fmtMoney, fmtSlot } from "../data/i18n";
import {
  countUpcomingBookings,
  getBookingStateCounts,
  getService,
  getTenant,
  getUpcomingBookings,
  getWeekConfirmedRevenue,
  listRecentEvents,
} from "../data/api";
import { KitAvatar, KitCard, KitIcon, KitStat } from "./platform/kit";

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
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function todayLabel(at: string, zone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: zone }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(at));
  }
}

export function DashboardPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const upcomingCount = countUpcomingBookings(ctx, store);
  const weekRevenue = getWeekConfirmedRevenue(ctx, store);
  const counts = getBookingStateCounts(ctx, store);
  const recordedStates = (Object.keys(counts) as Array<keyof typeof counts>).filter(state => counts[state] > 0);
  const upcoming = getUpcomingBookings(ctx, 5, store);
  const events = listRecentEvents(ctx, 8, store);
  const next = upcoming[0];

  return (
    <div>
      <header className="kit-page-head">
        <div>
          <p className="kit-eyebrow">Workspace</p>
          <h1>Dashboard</h1>
          <p className="kit-page-sub">Overview for {tenant.name}</p>
        </div>
        <div className="kit-page-actions">
          <Link className="kit-btn" to="/analytics">
            <KitIcon name="analytics" size={16} />
            Analytics
          </Link>
          <Link className="kit-btn kit-btn-primary" to="/bookings">
            All bookings
            <KitIcon name="arrowUpRight" size={15} />
          </Link>
        </div>
      </header>

      <section className="kit-hero" aria-label="Today at a glance">
        <span className="kit-hero-glow" aria-hidden="true" />
        <div className="kit-hero-body">
          <div className="kit-hero-text">
            <p className="dash-hero-date">{todayLabel(store.now, tenant.timezone)}</p>
            <div className="kit-hero-title">
              <h2>{greeting(store.now, tenant.timezone)}</h2>
            </div>
            <p className="kit-hero-sub">
              {upcomingCount} upcoming {upcomingCount === 1 ? "booking" : "bookings"} · {fmtMoney(tenant, weekRevenue)} confirmed this week
            </p>
            <div className="kit-hero-chips">
              <span>
                <KitIcon name="clock" size={14} />
                {next ? fmtSlot(tenant, next.slotStart, next.slotEnd) : "No upcoming bookings"}
              </span>
              <span>
                <KitIcon name="globe" size={14} />
                {tenant.timezone.replace(/_/g, " ")}
              </span>
              <span>
                <KitIcon name="users" size={14} />
                {tenant.currency} pricing
              </span>
            </div>
          </div>
          <div className="kit-hero-actions">
            <Link className="kit-btn kit-btn-hero" to="/embed">
              Open booking form
              <KitIcon name="arrowUpRight" size={15} />
            </Link>
          </div>
        </div>
      </section>

      <div className="kit-stats">
        <KitStat
          icon="calendar"
          label="Upcoming bookings"
          value={upcomingCount}
          testId="stat-upcoming"
          hint="confirmed or awaiting payment"
          index={0}
        />
        <KitStat
          icon="wallet"
          tone="green"
          label="Confirmed revenue (next 7 days)"
          value={fmtMoney(tenant, weekRevenue)}
          testId="stat-week-revenue"
          hint="confirmed bookings starting in the next 7 days"
          index={1}
        />
        <div className="kit-stat" style={{ ["--kit-i" as string]: 2 }}>
          <div className="kit-stat-top">
            <span className="kit-icon-tile" data-tone="blue" aria-hidden="true">
              <KitIcon name="analytics" size={18} />
            </span>
          </div>
          <span className="kit-stat-label">Bookings by state</span>
          {recordedStates.length > 0 && (
            <div className="booking-mix" aria-hidden="true" style={{ marginTop: 10 }}>
              {recordedStates.map(state => (
                <span key={state} className={`mix-${state}`} style={{ flexGrow: counts[state] }} />
              ))}
            </div>
          )}
          <ul className="state-count-list">
            {recordedStates.map((s) => (
              <li key={s}>
                <StateBadge state={s} />
                <span className="state-count" data-testid={`count-${s}`}>
                  {counts[s]}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="dash-columns">
        <KitCard
          icon="bookings"
          title="Next 5 upcoming"
          description="Confirmed and awaiting-payment bookings, soonest first."
          actions={<Link className="kit-btn" to="/bookings">All bookings</Link>}
          index={0}
        >
          {upcoming.length === 0 ? (
            <EmptyState title="No upcoming bookings" hint="New checkout bookings will appear here." />
          ) : (
            <ul className="dash-list">
              {upcoming.map((b) => (
                <li className="dash-row" key={b.id}>
                  <KitAvatar name={b.customer.name} size={36} />
                  <div className="dash-row-main">
                    <strong>{b.customer.name}</strong>
                    <small>
                      {b.reference} · {getService(ctx, b.selection.serviceId, store)?.name ?? "—"} · {fmtSlot(tenant, b.slotStart, b.slotEnd)}
                    </small>
                  </div>
                  <div className="dash-row-right">
                    <StateBadge state={b.state} />
                    <span className="dash-amount">{fmtMoney(tenant, b.pricing.total)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </KitCard>

        <KitCard
          icon="zap"
          tone="amber"
          title="Recent activity"
          description="Latest changes in this workspace."
          index={1}
        >
          {events.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="dash-timeline">
              {events.map((e) => (
                <li key={e.id}>
                  <span className="dash-dot" aria-hidden="true">
                    <KitIcon name={EVENT_ICONS[e.name] ?? "zap"} size={14} />
                  </span>
                  <div className="dash-timeline-main">
                    <strong>
                      {EVENT_LABELS[e.name] ?? e.name}
                      {typeof e.data["reference"] === "string" && e.data["reference"] ? ` · ${String(e.data["reference"])}` : ""}
                    </strong>
                    <small>{fmtDateTime(tenant, e.at)}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </KitCard>
      </div>
    </div>
  );
}
