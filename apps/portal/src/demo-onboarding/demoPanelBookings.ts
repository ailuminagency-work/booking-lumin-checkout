import type { BookingRecord, BookingStateChange } from "@lumin/contracts";
import type { PortalStore } from "../data/mockTenant";
import { rememberDemoBookingEvents } from "./demoJourney";

const PANEL_KEY = "lumin.demo.panel-bookings.v1";

interface PanelBookingRecord {
  booking: BookingRecord;
  history: BookingStateChange[];
}

function readPanelBookings(): PanelBookingRecord[] {
  try {
    const raw = localStorage.getItem(PANEL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is PanelBookingRecord => {
      const booking = row && typeof row === "object" ? (row as PanelBookingRecord).booking : null;
      return Boolean(booking && typeof booking.id === "string" && typeof booking.reference === "string" && booking.reference.startsWith("DEMO-"));
    });
  } catch {
    return [];
  }
}

function writePanelBookings(rows: PanelBookingRecord[]): void {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(rows));
  } catch {
    // Demo storage can fill. The in-memory booking should still stay on screen.
  }
}

/** Keep a Book this day reservation in this browser after the owner reloads. */
export function rememberDemoPanelBooking(store: PortalStore, booking: BookingRecord): void {
  const history = store.history.get(booking.id) ?? [];
  const rows = readPanelBookings().filter((row) => row.booking.id !== booking.id);
  rows.push({ booking, history });
  writePanelBookings(rows);
}

/** Keep a later cancel or completion on a Book this day reservation. */
export function syncDemoPanelBooking(booking: BookingRecord, history: BookingStateChange[]): void {
  const rows = readPanelBookings();
  const index = rows.findIndex((row) => row.booking.id === booking.id);
  if (index < 0) return;
  rows[index] = { booking, history };
  writePanelBookings(rows);
}

/** Put Book this day reservations back after the demo store is rebuilt. */
export function restoreDemoPanelBookings(store: PortalStore): void {
  let added = false;
  for (const row of readPanelBookings()) {
    if (store.bookings.some((booking) => booking.id === row.booking.id || booking.reference === row.booking.reference)) continue;
    if (!store.services.some((service) => service.id === row.booking.selection.serviceId)) continue;
    store.bookings.push(row.booking);
    if (!store.customers.some((customer) => customer.tenantId === row.booking.tenantId && customer.details.email === row.booking.customer.email)) {
      store.customers.push({
        id: row.booking.id,
        tenantId: row.booking.tenantId,
        details: row.booking.customer,
        createdAt: row.booking.createdAt,
      });
    }
    store.history.set(row.booking.id, row.history.length ? row.history : [
      { bookingId: row.booking.id, from: "draft", to: "pending_payment", at: row.booking.createdAt },
      { bookingId: row.booking.id, from: "pending_payment", to: "confirmed", at: row.booking.updatedAt },
    ]);
    rememberDemoBookingEvents(store, row.booking);
    added = true;
  }
  if (added) store.notify();
}
