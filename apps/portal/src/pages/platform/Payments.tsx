import { useLocation, useParams } from "react-router-dom";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listBookings, listCustomers, listServices } from "../../data/api";
import { PaymentRegister } from "./PaymentRegister";
import { PaymentDetail } from "./PaymentDetail";
import { PaymentWorkspace } from "../../connected/PaymentWorkspace";

// The demo store has booking-linked IDs, not provider receipts or money collected.
export function PaymentsPage() {
  const { ctx, store } = usePortal();
  const { paymentId } = useParams();
  const { search } = useLocation();
  const { timezone, name, currency } = getTenant(ctx, store);
  const wrap = (content: React.ReactNode) => <PaymentWorkspace demo={{name,currency}} tenantId={ctx.tenantId} role={ctx.role}
    enabled canOpenServices canPreviewBookingForm canReadRecords>{content}</PaymentWorkspace>;
  const bookings = listBookings(ctx, {}, store);
  const services = new Map(listServices(ctx, store).map(service => [service.id, service.name]));
  const rows = bookings.flatMap(booking => booking.paymentId ? [{
    id: booking.paymentId, bookingReference: booking.reference, start: booking.slotStart,
    href: `/payments/${encodeURIComponent(booking.paymentId)}${search}`,
    bookingHref: `/bookings/${encodeURIComponent(booking.id)}`, bookingState: booking.state,
    serviceName: services.get(booking.selection.serviceId),
    bookingTotal: booking.pricing.total, deposit: booking.pricing.deposit,
  }] : []).reverse();
  if (paymentId) {
    const matches = bookings.filter(booking => booking.paymentId === paymentId);
    const booking = matches.length === 1 ? matches[0] : undefined;
    const row = booking && rows.find(item => item.id === paymentId);
    // Demo customers are linked by email. Don't guess if several profiles share one.
    const customers = booking ? listCustomers(ctx, store).filter(item => item.details.email === booking.customer.email) : [];
    const customerHref = customers.length === 1 ? `/customers/${encodeURIComponent(customers[0]!.id)}` : undefined;
    return wrap(<PaymentDetail embedded paymentId={paymentId} row={row && { ...row, customerHref }} timezone={timezone}
      status={matches.length > 1 ? "The payment could not be matched to a single booking." : undefined}
      scope="Local demo · no provider records are connected." />);
  }
  return wrap(<PaymentRegister embedded rows={rows} timezone={timezone} demoReferences
    scope="Local demo · existing booking-linked references only. Provider states and amounts are not connected." />);
}
