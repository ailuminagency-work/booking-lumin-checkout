import { Link } from "react-router-dom";
import type { BookingState } from "@lumin/contracts";
import { EmptyState, STATE_LABELS, StateBadge } from "../components/ui";
import { KitAvatar, KitCard, KitIcon, KitStat } from "./platform/kit";
import "./dashboard-overview.css";

/**
 * Owner Dashboard, presentation only.
 *
 * This is the finished design as a pure view: it renders a plain view model and
 * reads nothing itself (no store, no hooks that read data, no network). The demo
 * page builds the model from the local demo store; the connected page builds it
 * from the owner operations snapshot. Everything that depends on where the data
 * came from (amounts, times, scope hints) arrives here already formatted.
 *
 * The parts only the connected page uses (refresh button, loading and failure
 * notice, link rows, scheduled-bookings card) are styled by
 * connected/connected-dashboard.css, which the connected page loads.
 */

export interface DashboardUpcomingRow {
  id: string;
  customerName: string;
  reference: string;
  serviceName: string;
  /** Slot, already formatted in the business timezone. */
  slot: string;
  state: BookingState;
  /** Priced total, already formatted with its currency. */
  total: string;
  /** Address of the booking record. When given, the whole row is one link. */
  href?: string;
}

export interface DashboardActivityEntry {
  id: string;
  icon: string;
  label: string;
  /** Booking reference the entry belongs to, when it has one. */
  reference?: string;
  href?: string;
  /** When it happened, already formatted in the business timezone. */
  at: string;
}

export interface DashboardPeriodRow {
  label: string;
  confirmed: number;
  completed: number;
  cancelled: number;
}

export interface DashboardData {
  hero: {
    /** Today's date in the business timezone. */
    today: string;
    greeting: string;
    /** Second half of the hero sentence, after the upcoming count. Names the same period as the money stat. */
    nextSevenDays: string;
    /** Slot of the next upcoming booking. Omitted when there is none. */
    nextSlot?: string;
    timezone: string;
    /** Pricing currency for the chip. Omitted when no single currency applies. */
    currency?: string;
  };
  /** One number for both the hero sentence and the "Upcoming bookings" stat. */
  upcomingCount: number;
  /** Present only when a verified snapshot anchors the dashboard's time and metrics. */
  asOf?: string;
  drillDown?: { upcoming: string; week: string; activity?: string; state: (state: BookingState) => string };
  upcomingHint: string;
  nextSevenDaysStat: {
    label: string;
    value: string;
    hint: string;
    /** True when the value is a sentence instead of an amount, so it is set in text size. */
    textValue?: boolean;
  };
  states: {
    /** States with at least one booking, in display order. */
    rows: ReadonlyArray<{ state: BookingState; count: number }>;
    /** What the counts cover. */
    hint?: string;
    /** Shown in place of the list when there is nothing to count. */
    emptyText?: string;
  };
  upcoming: {
    description: string;
    /** At most five rows, soonest first. */
    rows: readonly DashboardUpcomingRow[];
  };
  activity: {
    description: string;
    /** Newest first. */
    entries: readonly DashboardActivityEntry[];
  };
  /**
   * Scheduled-bookings counts. The card is omitted when this is absent. While the
   * counts are read, or when they cannot be verified, `message` takes the table's place.
   */
  periods?:
    | {
        /** What is counted. */
        description: string;
        /** How it is counted, including the timezone. */
        note: string;
        rows: readonly DashboardPeriodRow[];
      }
    | { description: string; message: string };
}

export type DashboardNotice =
  | { kind: "loading"; message: string }
  | { kind: "failed"; message: string; retry: { label: string; onRetry: () => void } };

export interface DashboardViewModel {
  /** Line under the "Dashboard" heading. */
  subtitle: string;
  /** Header link to Analytics. Omitted when there is no analytics screen to open. */
  analyticsHref?: string;
  /** Header button that reads the data again. Omitted when the data is local. */
  refresh?: { label: string; busy: boolean; onRefresh: () => void };
  /** The bookings list: the primary header action. The upcoming card links to the same address. */
  bookingsLink: { label: string; href: string };
  /** Shown while the data is being read, or when it could not be read. */
  notice?: DashboardNotice;
  /** Absent while loading and after a failed read, so nothing from an earlier read is shown. */
  data?: DashboardData;
}

/** Greeting for an hour of the day (0-23) on the business clock. */
export function dashboardGreeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** One spoken name for a link row: everything the row shows, in reading order. */
function rowLabel(row: DashboardUpcomingRow): string {
  return [row.customerName, row.reference, row.serviceName, row.slot, STATE_LABELS[row.state], row.total]
    .filter((part) => part && part !== "—")
    .join(", ");
}

function UpcomingRow({ row }: { row: DashboardUpcomingRow }) {
  const content = (
    <>
      <KitAvatar name={row.customerName} size={36} />
      <div className="dash-row-main">
        <strong>{row.customerName}</strong>
        <small>
          {row.reference} · {row.serviceName} · {row.slot}
        </small>
      </div>
      <div className="dash-row-right">
        <StateBadge state={row.state} />
        <span className="dash-amount">{row.total}</span>
      </div>
    </>
  );
  if (row.href === undefined) return <li className="dash-row">{content}</li>;
  return (
    <li className="dash-row-item">
      <Link className="dash-row dash-row-link" to={row.href} aria-label={rowLabel(row)}>
        {content}
      </Link>
    </li>
  );
}

function Notice({ notice }: { notice: DashboardNotice }) {
  if (notice.kind === "loading") {
    return (
      <p className="dash-notice" role="status">
        {notice.message}
      </p>
    );
  }
  return (
    <div className="dash-notice" role="alert">
      <p>{notice.message}</p>
      <button type="button" className="kit-btn" onClick={notice.retry.onRetry}>
        {notice.retry.label}
      </button>
    </div>
  );
}

function DashboardBody({ data, bookingsHref }: { data: DashboardData; bookingsHref: string }) {
  const { hero, nextSevenDaysStat: stat, states, upcoming, activity, periods } = data;
  const upcomingCount = data.upcomingCount;
  // All scheduled counts share a scale, including zeroes. The numbers remain the accessible table.
  const peak = periods && "rows" in periods
    ? periods.rows.reduce((max, row) => Math.max(max, row.confirmed, row.completed, row.cancelled), 1)
    : 1;
  return (
    <>
      <section className="kit-hero" aria-label="Today at a glance">
        <span className="kit-hero-glow" aria-hidden="true" />
        <div className="kit-hero-body">
          <div className="kit-hero-text">
            <p className="dash-hero-date">{hero.today}</p>
            <div className="kit-hero-title">
              <h2>{hero.greeting}</h2>
            </div>
            <p className="kit-hero-sub">
              {upcomingCount} upcoming {upcomingCount === 1 ? "booking" : "bookings"} · {hero.nextSevenDays}
            </p>
            <div className="kit-hero-chips">
              <span>
                <KitIcon name="clock" size={14} />
                {hero.nextSlot ?? "No upcoming bookings"}
              </span>
              <span>
                <KitIcon name="globe" size={14} />
                {hero.timezone}
              </span>
              {hero.currency ? (
                <span>
                  <KitIcon name="wallet" size={14} />
                  {hero.currency} pricing
                </span>
              ) : null}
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
          action={data.drillDown && <Link className="dash-open dash-jump" aria-label="View upcoming" title="View upcoming" to={data.drillDown.upcoming}><KitIcon name="arrowUpRight" /></Link>}
          testId="stat-upcoming"
          hint={data.asOf ? "Confirmed · All future dates" : data.upcomingHint}
          index={0}
        />
        <KitStat
          icon="wallet"
          tone="green"
          label={stat.label}
          value={stat.textValue ? <span className="dash-stat-text">{stat.value}</span> : stat.value}
          action={data.drillDown && <Link className="dash-open dash-jump" aria-label="View breakdown" title="View breakdown" to={data.drillDown.week}><KitIcon name="arrowUpRight" /></Link>}
          testId="stat-week-revenue"
          hint={data.asOf ? "Confirmed booking prices" : stat.hint}
          index={1}
        />
        <div className="kit-stat" style={{ ["--kit-i" as string]: 2 }}>
          <div className="kit-stat-top">
            <span className="kit-icon-tile" data-tone="blue" aria-hidden="true">
              <KitIcon name="analytics" size={18} />
            </span>
          </div>
          <span className="kit-stat-label">Bookings by state</span>
          {states.rows.length > 0 && (
            <div className="booking-mix" aria-hidden="true" style={{ marginTop: 10 }}>
              {states.rows.map(({ state, count }) => (
                <span key={state} className={`mix-${state}`} style={{ flexGrow: count }} />
              ))}
            </div>
          )}
          {states.rows.length === 0 && states.emptyText ? (
            <span className="kit-stat-value">
              <span className="dash-stat-text">{states.emptyText}</span>
            </span>
          ) : (
            <ul className="state-count-list">
              {states.rows.map(({ state, count }) => (
                <li key={state}>
                  {data.drillDown ? <Link className="dash-open" to={data.drillDown.state(state)} aria-label={`View ${STATE_LABELS[state].toLowerCase()} bookings`}><StateBadge state={state} /><KitIcon name="arrowUpRight" size={13} /></Link> : <StateBadge state={state} />}
                  <span className="state-count" data-testid={`count-${state}`}>
                    {count}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {states.hint && !data.asOf ? <span className="kit-stat-hint">{states.hint}</span> : null}
        </div>
      </div>

      {data.asOf && (
        <details className="dash-methods">
          <summary>
            <span>Metric details</span>
            <span>Website bookings · {data.asOf}</span>
          </summary>
          <dl>
            <div><dt>Upcoming</dt><dd>{data.upcomingHint}</dd></div>
            <div><dt>Booked value</dt><dd>{stat.hint}</dd></div>
            {states.hint && <div><dt>State counts</dt><dd>{states.hint}</dd></div>}
          </dl>
        </details>
      )}

      <div className="dash-columns">
        <KitCard
          icon="bookings"
          title="Next 5 upcoming"
          description={upcoming.description}
          actions={<Link className="kit-btn" to={bookingsHref}>All bookings</Link>}
          index={0}
        >
          {upcoming.rows.length === 0 ? (
            <EmptyState title="No upcoming bookings" hint="New checkout bookings will appear here." />
          ) : (
            <ul className="dash-list">
              {upcoming.rows.map((row) => (
                <UpcomingRow key={row.id} row={row} />
              ))}
            </ul>
          )}
        </KitCard>

        <KitCard
          icon="zap"
          tone="amber"
          title="Recent activity"
          actions={data.drillDown?.activity && <Link className="kit-btn" to={data.drillDown.activity}>Event history</Link>}
          description={activity.description}
          index={1}
        >
          {activity.entries.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="dash-timeline">
              {activity.entries.map((entry) => (
                <li key={entry.id}>
                  <span className="dash-dot" aria-hidden="true">
                    <KitIcon name={entry.icon} size={14} />
                  </span>
                  <div className="dash-timeline-main">
                    <strong>
                      {entry.href && entry.reference
                        ? <Link className="dash-open" to={entry.href}>{entry.label} · {entry.reference}</Link>
                        : <>{entry.label}{entry.reference && <> · {entry.reference}</>}</>}
                    </strong>
                    <small>{entry.at}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </KitCard>
      </div>

      {periods ? (
        <div className="dash-periods">
          <KitCard
            icon="calendar"
            tone="blue"
            title="Scheduled bookings"
            description={periods.description}
            index={2}
          >
            {"message" in periods ? (
              <p className="dash-period-message" role="status">
                {periods.message}
              </p>
            ) : (
            <div className="dash-period-scroll">
              <table className="dash-period-table">
                <caption>{periods.note}</caption>
                <thead>
                  <tr>
                    <th scope="col">Period</th>
                    <th scope="col">Confirmed</th>
                    <th scope="col">Completed</th>
                    <th scope="col">Cancelled</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.rows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {(["confirmed", "completed", "cancelled"] as const).map(state => (
                        <td key={state}>
                          {row[state]}
                          <span className="dash-period-track" aria-hidden="true">
                            <span className={`mix-${state}`} style={{ width: `${100 * row[state] / peak}%` }} />
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </KitCard>
        </div>
      ) : null}
    </>
  );
}

export function DashboardView({ model }: { model: DashboardViewModel }) {
  const { refresh, notice, data } = model;
  return (
    <div className="dashboard-overview">
      <header className="kit-page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="kit-page-sub">{model.subtitle}</p>
        </div>
        <div className="kit-page-actions">
          {model.analyticsHref ? (
            <Link className="kit-btn" to={model.analyticsHref}>
              <KitIcon name="analytics" size={16} />
              Analytics
            </Link>
          ) : null}
          {refresh ? (
            // Never disabled: a disabled button drops the keyboard focus to the page body for as long as the read takes.
            // While busy it is marked aria-disabled and a press starts nothing.
            <button
              type="button"
              className="kit-btn dash-refresh"
              aria-label={refresh.label}
              title={refresh.label}
              aria-disabled={refresh.busy}
              onClick={refresh.busy ? undefined : refresh.onRefresh}
            >
              <svg aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <path d="M20 11a8 8 0 1 0-2 6.3M20 5v6h-6" />
              </svg>
            </button>
          ) : null}
          <Link className="kit-btn kit-btn-primary" to={model.bookingsLink.href}>
            {model.bookingsLink.label}
            <KitIcon name="arrowUpRight" size={15} />
          </Link>
        </div>
      </header>

      {notice ? <Notice notice={notice} /> : null}
      {data ? <DashboardBody data={data} bookingsHref={model.bookingsLink.href} /> : null}
    </div>
  );
}
