import { Link, useLocation, useParams } from "react-router-dom";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listBookings } from "../../data/api";
import { PaymentRegister } from "./PaymentRegister";
import { LxHeader } from "./shared";

// The demo store has booking-linked IDs, not provider receipts or money collected.
export function PaymentsPage() {
  const { ctx, store } = usePortal();
  const { paymentId } = useParams();
  const { search } = useLocation();
  const rows = listBookings(ctx, {}, store).flatMap(booking => booking.paymentId ? [{
    id: booking.paymentId, bookingReference: booking.reference, start: booking.slotStart,
    href: `/payments/${booking.paymentId}${search}`,
  }] : []).reverse();
  if (paymentId) {
    const row = rows.find(item => item.id === paymentId);
    return <div className="owner-payments">
      <LxHeader title="Payment details" subtitle="Local demo · no provider records are connected." />
      <section className="lx-panel" aria-label="Payment details">
        <Link className="payments-open" to={`/payments${search}`}>Back to payments</Link>
        {row ? <><h2>{row.bookingReference}</h2><p>Payment ID: <code>{row.id}</code></p><p>Provider state and payment amount are unavailable in the demo.</p></> : <p role="status">This payment was not found in the demo workspace.</p>}
      </section>
    </div>;
  }
  return <PaymentRegister rows={rows} timezone={getTenant(ctx, store).timezone}
    scope="Local demo · existing booking-linked references only. Provider states and amounts are not connected." />;
}
