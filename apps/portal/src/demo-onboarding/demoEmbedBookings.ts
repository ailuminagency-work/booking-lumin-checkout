import { minorUnitFactor, type BookingRecord, type BookingStateChange, type CurrencyCode } from "@lumin/contracts";
import { getService, getTenant, zonedUtc } from "../data/api";
import { demoContext, type PortalStore } from "../data/mockTenant";
import { listEmbedBookings, type EmbedBooking } from "../demo-embed/catalog";
import { rememberDemoBookingEvents, rememberJourneyBooking } from "./demoJourney";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function guidFrom(text: string): string {
  let hash = 2166136261;
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    for (const char of `${text}:${index}`) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    bytes[index] = hash & 255;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function minuteOfDay(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function minorFromLabel(label: string, currency: CurrencyCode): number {
  const numeric = Number(label.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * minorUnitFactor(currency));
}

function serviceName(store: PortalStore, serviceId: string): string {
  return getService(demoContext, serviceId, store)?.name ?? "Service";
}

function bookingFromEmbed(store: PortalStore, row: EmbedBooking): BookingRecord | null {
  if (!GUID.test(row.serviceId)) return null;
  const service = getService(demoContext, row.serviceId, store);
  if (!service) return null;
  const minute = minuteOfDay(row.time);
  if (minute == null || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  const tenant = getTenant(demoContext, store);
  const slotStart = zonedUtc(row.date, tenant.timezone, minute);
  const duration = Math.max(5, Math.round(row.durationMinutes) || service.durationMinutes);
  const endDay =
    row.returnDate && /^\d{4}-\d{2}-\d{2}$/.test(row.returnDate) && row.returnDate >= row.date ? row.returnDate : row.date;
  const amount = minorFromLabel(row.totalLabel, tenant.currency);
  const state =
    row.state === "failed" || row.state === "cancelled" || row.state === "completed" || row.state === "pending_payment"
      ? row.state
      : "confirmed";
  const createdAt = store.now;
  return {
    id: guidFrom(row.id),
    tenantId: tenant.id,
    reference: row.id,
    state,
    selection: {
      serviceId: service.id,
      itemQuantities: {},
      addonIds: [],
      answers: {},
    },
    pricing: {
      lines: [{ code: "base", label: row.optionName || service.name, amount: { amount, currency: tenant.currency }, quantity: 1 }],
      subtotal: { amount, currency: tenant.currency },
      tax: { amount: 0, currency: tenant.currency },
      deposit: { amount: 0, currency: tenant.currency },
      total: { amount, currency: tenant.currency },
    },
    slotStart,
    slotEnd: new Date(Date.parse(zonedUtc(endDay, tenant.timezone, minute)) + duration * 60_000).toISOString(),
    customer: { name: row.customerName, email: row.email },
    paymentId: null,
    idempotencyKey: row.id,
    createdAt,
    updatedAt: createdAt,
  };
}

/** Put customer embed and /book bookings back into the owner portal after a reload. */
export function restoreEmbedBookings(store: PortalStore): void {
  let added = false;
  for (const row of listEmbedBookings()) {
    if (!row.customerName?.trim() || !row.email?.trim()) continue;
    if (store.bookings.some((booking) => booking.reference === row.id)) continue;
    const booking = bookingFromEmbed(store, row);
    if (!booking) continue;
    store.bookings.push(booking);
    if (!store.customers.some((customer) => customer.tenantId === booking.tenantId && customer.details.email === booking.customer.email)) {
      store.customers.push({
        id: guidFrom(`customer:${booking.customer.email}`),
        tenantId: booking.tenantId,
        details: booking.customer,
        createdAt: booking.createdAt,
      });
    }
    const history: BookingStateChange[] = [{ bookingId: booking.id, from: "draft", to: "pending_payment", at: booking.createdAt }];
    if (booking.state === "failed") {
      history.push({ bookingId: booking.id, from: "pending_payment", to: "failed", at: booking.updatedAt });
    } else if (booking.state !== "pending_payment") {
      history.push({ bookingId: booking.id, from: "pending_payment", to: "confirmed", at: booking.updatedAt });
      if (booking.state === "cancelled" || booking.state === "completed") {
        history.push({ bookingId: booking.id, from: "confirmed", to: booking.state, at: booking.updatedAt });
      }
    }
    store.history.set(booking.id, history);
    rememberDemoBookingEvents(store, booking);
    if (row.journeyAnswers && Object.keys(row.journeyAnswers).length > 0) {
      rememberJourneyBooking({
        bookingId: booking.id,
        reference: booking.reference,
        serviceId: booking.selection.serviceId,
        serviceName: serviceName(store, booking.selection.serviceId),
        date: row.date,
        ...(row.returnDate ? { returnDate: row.returnDate } : {}),
        time: row.returnDate && row.returnDate !== row.date ? `${row.date} to ${row.returnDate} · ${row.time}` : row.time,
        customerName: booking.customer.name,
        email: booking.customer.email,
        phone: booking.customer.phone ?? "",
        totalLabel: row.totalLabel,
        answers: row.journeyAnswers,
        booking,
        dailyCounted: true,
      });
    }
    added = true;
  }
  if (added) store.notify();
}
