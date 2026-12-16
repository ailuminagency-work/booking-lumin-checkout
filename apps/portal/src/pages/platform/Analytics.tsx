import { useState } from "react";
import { BookingDrawer } from "../../components/BookingDrawer";
import { usePortal } from "../../components/PortalProvider";
import { getTenant, listBookings, listServices } from "../../data/api";
import { AnalyticsView, type AnalyticsBooking, type AnalyticsRules, type AnalyticsWording } from "./AnalyticsView";

/**
 * Owner 24 — Analytics on the local demo store. A thin container: it maps the demo workspace's
 * booking records and catalog onto the shared view, and opens a record in the demo booking drawer.
 * Figures re-read from the store on every change, so no stale cached snapshot is displayed.
 *
 * Two rules here differ from the connected page, because the demo page's own tests
 * (Analytics.test.tsx) check them and cannot be met any other way:
 * - booked value counts every booking except drafts and cancellations, so pending-payment, failed and
 *   refunded bookings are included, where real records count confirmed and completed bookings only;
 * - two whole dates with the end before the start empty every figure behind an alert, where real records
 *   keep the last valid figures with a polite status. A year typed in part keeps the figures here too.
 */
const DEMO_RULES: AnalyticsRules = {
  booked: ["pending_payment", "confirmed", "completed", "refunded", "failed"],
  reversedRange: "withhold",
};

const DEMO_WORDING: AnalyticsWording = {
  scope: "Local demo · computed from this workspace's booking records. Collected money, utilization and report export have no connected source.",
  snapshot: "Demo workspace snapshot",
  snapshotName: "workspace snapshot",
  filterHelp: "Resource is not an available dimension: bookings do not record which resource a slot consumed.",
  bookedHint: "priced totals of counted bookings in scope",
  booked: "Priced totals of bookings whose slot falls in scope, excluding drafts and cancellations; pending-payment, failed and "
    + "refunded bookings are included. Booked value is not collected money.",
  excluded: "Drafts and cancellations",
  states: "Every record in scope, including drafts and cancellations",
  records: "Every booking record whose slot falls in the period and offering filter, whatever its state.",
  contribution: "Booked value less direct cost. Unavailable: no cost or margin records are connected.",
  collected: {
    hint: "no payment provider records are connected",
    unsupported: "Captured money needs payment provider records, and none are connected in this workspace.",
    definition: "Money captured by a payment provider. Unavailable: no provider records are connected in this workspace.",
  },
  utilization: {
    hint: "resource occupancy is not recorded",
    unsupported: "Bookings do not record which resource consumed a slot, so occupancy cannot be computed.",
    definition: "Booked time as a share of resource capacity. Unavailable: bookings do not record the resource a slot consumed.",
  },
  source: "The source is this workspace's booking records, so figures re-read on every change and are never a cached snapshot.",
};

export function AnalyticsPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const [openBookingId, setOpenBookingId] = useState<string | null>(null);
  // Counts openings and keys the drawer with it: every opening, of another record or of the one already showing,
  // mounts a fresh drawer, so focus moves into it and Escape closes it (see useDrawerFocus).
  const [opening, setOpening] = useState(0);
  const catalog = listServices(ctx, store).map(({ id, name, active }) => ({ id, name, active }));
  const names = new Map(catalog.map(service => [service.id, service.name]));
  const bookings = listBookings(ctx, {}, store).map((booking): AnalyticsBooking => ({
    id: booking.id,
    reference: booking.reference,
    start: booking.slotStart,
    state: booking.state,
    serviceId: booking.selection.serviceId,
    serviceName: names.get(booking.selection.serviceId) ?? "Unrecognized service",
    total: booking.pricing.total,
  }));

  return <AnalyticsView bookings={bookings} catalog={catalog} timezone={tenant.timezone} now={store.now}
    rules={DEMO_RULES} wording={DEMO_WORDING}
    open={{ kind: "drawer", onOpen: bookingId => { setOpenBookingId(bookingId); setOpening(count => count + 1); } }}
    detail={openBookingId ? <BookingDrawer key={opening} bookingId={openBookingId} onClose={() => setOpenBookingId(null)} /> : null} />;
}
