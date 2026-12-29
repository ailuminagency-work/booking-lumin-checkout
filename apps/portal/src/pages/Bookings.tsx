import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { BookingState } from "@lumin/contracts";
import { BookingDrawer } from "../components/BookingDrawer";
import { usePortal } from "../components/PortalProvider";
import { EmptyState, STATE_LABELS, StateBadge } from "../components/ui";
import { getBooking, getBookingStateCounts, getService, bookingsForPeriod, getTenant, listBookings } from "../data/api";
import { fmtMoney, fmtSlot } from "../data/i18n";
import { KitAvatar, KitIcon } from "./platform/kit";

const FILTER_TABS: Array<BookingState | "all"> = [
  "all",
  "confirmed",
  "pending_payment",
  "completed",
  "cancelled",
  "refunded",
  "failed",
  "draft",
];

export function BookingsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const { bookingId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const stateFilter = FILTER_TABS.find(tab => tab === params.get("state")) ?? "all";
  const period = params.get("period");
  const periodName = period === "upcoming" ? "Upcoming bookings" : period === "week" ? "Confirmed in the next 7 days" : "";
  function setStateFilter(tab: BookingState | "all") {
    const next = new URLSearchParams(params);
    next.delete("period");
    if (tab === "all") next.delete("state");
    else next.set("state", tab);
    setParams(next, { replace: true });
  }
  const [search, setSearch] = useState("");
  const selectedId = bookingId ?? params.get("bookingId");
  const selected = selectedId ? getBooking(ctx, selectedId, store) : null;
  function close() {
    const next = new URLSearchParams(params);
    next.delete("bookingId");
    navigate({pathname:"/bookings",search:next.toString()}, { replace: true });
  }
  // Counts openings; the drawer is keyed by it (see below).
  const [opening, setOpening] = useState(0);
  const open = (bookingId: string) => {
    const next = new URLSearchParams(params);
    next.set("bookingId", bookingId);
    navigate({pathname:"/bookings",search:next.toString()}, { replace: !!selectedId });
    setOpening((count) => count + 1);
  };

  const matches = listBookings(ctx, { state: stateFilter, search }, store);
  const bookings = period === "week" || period === "upcoming" ? bookingsForPeriod(matches, store.now, period) : matches;
  const counts = getBookingStateCounts(ctx, store);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const countFor = (tab: BookingState | "all") => (tab === "all" ? total : counts[tab]);

  return (
    <div className={selected ? "with-drawer" : ""}>
      <div className="page-main">
        <header className="kit-page-head">
          <div>
            <p className="kit-eyebrow">Workspace</p>
            <h1>Bookings</h1>
            <p className="kit-page-sub">{periodName || "Every booking for this business, newest slot first."}</p>
          </div>
          <div className="kit-page-actions">
            <Link className="kit-btn" to="/calendar/availability">
              <KitIcon name="calendar" size={16} />
              Availability
            </Link>
            <Link className="kit-btn kit-btn-primary" to="/analytics">
              <KitIcon name="analytics" size={16} />
              Analytics
            </Link>
          </div>
        </header>

        {selectedId && !selected && <p role="alert">This booking is unavailable in this business. <button type="button" className="link-button" onClick={close}>Dismiss</button></p>}
        {periodName && <p role="status">{bookings.length} matching · <button className="link-button" type="button" onClick={() => setStateFilter("all")}>Clear date filter</button></p>}
        <div className="bk-toolbar">
          <div className="tabs bk-tabs" role="tablist" aria-label="Filter by state">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`booking-tab-${tab}`}
                aria-selected={stateFilter === tab}
                aria-controls="bookings-results"
                className={`tab ${stateFilter === tab ? "tab-active" : ""}`}
                onClick={() => setStateFilter(tab)}
              >
                {tab === "all" ? "All" : STATE_LABELS[tab]}
                <span className="bk-count">{countFor(tab)}</span>
              </button>
            ))}
          </div>
          <label className="bk-search">
            <span className="visually-hidden">Search bookings</span>
            <KitIcon name="search" size={16} />
            <input
              type="search"
              placeholder="Search reference, customer, email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        <div role="tabpanel" id="bookings-results" aria-labelledby={`booking-tab-${stateFilter}`}>
        {bookings.length === 0 ? (
          <EmptyState
            title="No bookings match"
            hint={search ? "Try a different search term." : "Bookings in this state will appear here."}
          />
        ) : (
          <div className="table-wrap bk-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Service</th>
                  <th scope="col">Slot</th>
                  <th scope="col">State</th>
                  <th scope="col" className="num">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr
                    key={b.id}
                    className={selectedId === b.id ? "row-selected" : ""}
                  >
                    <td>
                      <button
                        type="button"
                        className="link-button bk-ref"
                        onClick={() => open(b.id)}
                        aria-label={`Open booking ${b.reference}`}
                      >
                        {b.reference}
                      </button>
                    </td>
                    <td>
                      <span className="bk-customer">
                        <KitAvatar name={b.customer.name} size={32} />
                        <span className="bk-customer-main">
                          <strong>{b.customer.name}</strong>
                          <small>{b.customer.email}</small>
                        </span>
                      </span>
                    </td>
                    <td>{getService(ctx, b.selection.serviceId, store)?.name ?? "—"}</td>
                    <td className="bk-slot">{fmtSlot(tenant, b.slotStart, b.slotEnd)}</td>
                    <td>
                      <StateBadge state={b.state} />
                    </td>
                    <td className="num bk-total">{fmtMoney(tenant, b.pricing.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </div>

      {/* Keyed by opening: every opening, of another booking or of the one already
          showing, mounts a fresh drawer, so focus moves into it (Escape then closes it)
          and nothing pending on the previous booking carries over. */}
      {selected ? (
        <BookingDrawer key={`${selected.id}:${opening}`} bookingId={selected.id} onClose={close} />
      ) : null}
    </div>
  );
}
