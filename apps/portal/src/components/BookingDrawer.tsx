import { useLayoutEffect, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { wallMinute } from "../connected/calendar-time";
import { formatMoney } from "@lumin/contracts";
import type { BookingState } from "@lumin/contracts";
import {
  getBooking,
  getBookingHistory,
  listCustomers,
  getService,
  getTenant,
  legalNextStates,
  transitionBooking,
} from "../data/api";
import { fmtDateTime, fmtSlot } from "../data/i18n";
import { DEMO_TENANT_ID } from "../data/mockTenant";
import { getEmbedBooking } from "../demo-embed/catalog";
import { listJourneyBookings } from "../demo-onboarding/demoJourney";
import { usePortal } from "./PortalProvider";
import { STATE_LABELS, StateBadge } from "./ui";
import { useDrawerFocus } from "./useDrawerFocus";

/**
 * Booking detail: full price breakdown, state history, and action buttons
 * for the LEGAL next transitions only — driven directly by the shared
 * BOOKING_TRANSITIONS state machine in @lumin/contracts.
 */
export function BookingDrawer({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const { ctx, store } = usePortal();
  const routed = useInRouterContext();
  const [pending, setPending] = useState<BookingState | null>(null);
  // A confirmation is asked about one booking only. If this drawer is given
  // another booking, the question is dropped before anything is rendered, so it
  // can never be shown for, or applied to, a booking it was not asked about.
  const [askedAbout, setAskedAbout] = useState(bookingId);
  if (askedAbout !== bookingId) {
    setAskedAbout(bookingId);
    setPending(null);
  }
  const drawerRef = useDrawerFocus(onClose);
  // Answering the confirmation removes the button that had focus. Focus then
  // goes back to the button that asked (dismissed) or to the drawer (confirmed).
  const focusAfterAnswer = useRef<BookingState | "drawer" | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterAnswer.current;
    focusAfterAnswer.current = null;
    const drawer = drawerRef.current;
    if (!target || !drawer) return;
    const asker =
      target === "drawer" ? null : drawer.querySelector<HTMLElement>(`[data-transition-to="${target}"]`);
    if (asker) asker.focus();
    else drawer.focus({ preventScroll: true });
  }, [pending, drawerRef]);
  const tenant = getTenant(ctx, store);
  const booking = getBooking(ctx, bookingId, store);
  if (!booking) return null;
  const service = getService(ctx, booking.selection.serviceId, store);
  const history = getBookingHistory(ctx, bookingId, store);
  const nextStates = legalNextStates(booking.state);
  const customers = listCustomers(ctx, store).filter(c => c.details.email === booking.customer.email);
  const customer = customers.length === 1 ? customers[0] : undefined;
  // These browser-only records are scoped to the demo tenant. A matching
  // booking reference in another workspace must never expose its answers.
  const local = ctx.tenantId === DEMO_TENANT_ID;
  const journey = local && listJourneyBookings().find((row) =>
    row.booking.tenantId === ctx.tenantId && row.bookingId === booking.id && row.reference === booking.reference,
  );
  const embedded = local ? getEmbedBooking(booking.reference) : null;
  const answers = journey ? journey.answers : embedded?.serviceId === booking.selection.serviceId ? embedded.journeyAnswers : null;
  const answerRows = Object.entries(answers ?? {}).filter(([, value]) => typeof value === "string" && value.trim());

  return (
    <aside
      className="drawer"
      role="dialog"
      aria-modal="false"
      aria-label={`Booking ${booking.reference}`}
      tabIndex={-1}
      ref={drawerRef}
    >
      <div className="drawer-header">
        <div>
          <h2 className="drawer-title">{booking.reference}</h2>
          <StateBadge state={booking.state} />
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close booking detail">
          ✕
        </button>
      </div>

      {routed && <nav aria-label="Related records" className="owner-shortcuts">
        {customer && <Link to={`/customers/${encodeURIComponent(customer.id)}`}>Customer history</Link>}
        {service && <Link to={`/services/${encodeURIComponent(service.id)}`}>Service details</Link>}
        <Link to={`/calendar?date=${wallMinute(booking.slotStart, tenant.timezone).slice(0,10)}`}>View day</Link>
        {booking.paymentId && <Link to={`/payments/${encodeURIComponent(booking.paymentId)}`}>Payment details</Link>}
      </nav>}
      <dl className="drawer-meta">
        <div>
          <dt>Customer</dt>
          <dd>
            {booking.customer.name}
            <br />
            <span className="muted">{booking.customer.email}</span>
          </dd>
        </div>
        <div>
          <dt>Service</dt>
          <dd>{service?.name ?? "—"}</dd>
        </div>
        <div>
          <dt>Slot</dt>
          <dd>{fmtSlot(tenant, booking.slotStart, booking.slotEnd)}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{fmtDateTime(tenant, booking.createdAt)}</dd>
        </div>
      </dl>

      {answerRows.length > 0 ? (
        <section aria-labelledby={`bd-answers-${booking.id}`}>
          <h3 id={`bd-answers-${booking.id}`}>Booking answers</h3>
          <dl className="drawer-meta">
            {answerRows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <section aria-labelledby={`bd-breakdown-${booking.id}`}>
        <h3 id={`bd-breakdown-${booking.id}`}>Price breakdown</h3>
        <table className="mini-table">
          <thead>
            <tr>
              <th scope="col">Line</th>
              <th scope="col" className="num">
                Qty
              </th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {booking.pricing.lines.map((line) => (
              <tr key={line.code}>
                <td>{line.label}</td>
                <td className="num">{line.quantity}</td>
                <td className="num">{formatMoney(line.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Subtotal
              </th>
              <td className="num">{formatMoney(booking.pricing.subtotal)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={2}>
                Tax
              </th>
              <td className="num">{formatMoney(booking.pricing.tax)}</td>
            </tr>
            {booking.pricing.deposit.amount > 0 ? (
              <tr>
                <th scope="row" colSpan={2}>
                  Deposit
                </th>
                <td className="num">{formatMoney(booking.pricing.deposit)}</td>
              </tr>
            ) : null}
            <tr className="total-row">
              <th scope="row" colSpan={2}>
                Total
              </th>
              <td className="num">{formatMoney(booking.pricing.total)}</td>
            </tr>
          </tfoot>
        </table>
      </section>

      <section aria-labelledby={`bd-history-${booking.id}`}>
        <h3 id={`bd-history-${booking.id}`}>State history</h3>
        {history.length === 0 ? (
          <p className="muted">No transitions yet — still in draft.</p>
        ) : (
          <ol className="history-list">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <span className="history-states">
                  {STATE_LABELS[h.from]} → {STATE_LABELS[h.to]}
                </span>
                <span className="muted">{fmtDateTime(tenant, h.at)}</span>
                {h.reason ? <span className="history-reason">{h.reason}</span> : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby={`bd-actions-${booking.id}`} className="drawer-actions">
        <h3 id={`bd-actions-${booking.id}`}>Actions</h3>
        {nextStates.length === 0 ? (
          <p className="muted">No manual actions are available. Payment states are managed by the payment system.</p>
        ) : pending ? (
          <div className="confirm-panel" role="alert">
            <p className="confirm-question">
              Mark {booking.reference} as {STATE_LABELS[pending].toLowerCase()}? This can’t be undone.
            </p>
            <div className="action-row">
              <button
                type="button"
                className="btn btn-primary"
                data-confirm-transition
                onClick={() => {
                  transitionBooking(ctx, booking.id, pending, "Portal action", store);
                  focusAfterAnswer.current = "drawer";
                  setPending(null);
                }}
              >
                Yes, mark {STATE_LABELS[pending].toLowerCase()}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                // The safe answer takes focus, so holding Enter cannot change a booking by accident.
                autoFocus
                onClick={() => {
                  focusAfterAnswer.current = pending;
                  setPending(null);
                }}
              >
                Keep as is
              </button>
            </div>
          </div>
        ) : (
          <div className="action-row" data-testid="transition-actions">
            {nextStates.map((to) => (
              <button
                key={to}
                type="button"
                className="btn btn-secondary"
                data-transition-to={to}
                onClick={() => setPending(to)}
              >
                Mark {STATE_LABELS[to].toLowerCase()}
              </button>
            ))}
          </div>
        )}
      </section>
    </aside>
  );
}

