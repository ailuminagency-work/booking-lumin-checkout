import { useLocation, useParams } from "react-router-dom";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listBookings } from "../../data/api";
import { PaymentRegister } from "./PaymentRegister";
import { PaymentDetail } from "./PaymentDetail";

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
    return <PaymentDetail paymentId={paymentId} row={row} scope="Local demo · no provider records are connected." />;
  }
  return <PaymentRegister rows={rows} timezone={getTenant(ctx, store).timezone}
    scope="Local demo · existing booking-linked references only. Provider states and amounts are not connected." />;
}
