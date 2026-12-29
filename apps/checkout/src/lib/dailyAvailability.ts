import type { BookingRecord, Service } from "@lumin/contracts";
import { carDetailingService, tenant, tentRentalService, TENANT_ID } from "../config/demoTenant";
import { bookingEngine } from "../engines";
import { dateKeyInTz } from "./datetime";

/**
 * Same cookie the demo portal writes when the owner sets daily availability.
 * Checkout and the portal are different localhost ports, so localStorage is
 * not shared. The cookie is.
 */
export const DEMO_DAILY_AVAILABILITY_COOKIE = "booking-lumin-demo-daily-availability";

const DAY_BOOKING_STATES = new Set(["pending_payment", "confirmed", "completed"]);

const TEMPLATE_KEY_BY_SERVICE_ID: Record<string, string> = {
  [carDetailingService.id]: "car-detailing",
  [tentRentalService.id]: "tent-event-rental",
};

interface DemoDailyShare {
  limits: Record<string, number>;
  booked: Record<string, number>;
}

function emptyShare(): DemoDailyShare {
  return { limits: {}, booked: {} };
}

function readNumberMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const next: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "number" && Number.isFinite(entry) && entry >= 0) next[key] = entry;
  }
  return next;
}

function readShare(): DemoDailyShare {
  if (typeof document === "undefined") return emptyShare();
  const prefix = `${DEMO_DAILY_AVAILABILITY_COOKIE}=`;
  const part = document.cookie.split("; ").find((row) => row.startsWith(prefix));
  if (!part) return emptyShare();
  try {
    const parsed = JSON.parse(decodeURIComponent(part.slice(prefix.length))) as Partial<DemoDailyShare>;
    return { limits: readNumberMap(parsed.limits), booked: readNumberMap(parsed.booked) };
  } catch {
    return emptyShare();
  }
}

function writeShare(share: DemoDailyShare): void {
  if (typeof document === "undefined") return;
  document.cookie = `${DEMO_DAILY_AVAILABILITY_COOKIE}=${encodeURIComponent(JSON.stringify(share))}; Path=/; SameSite=Lax; Max-Age=604800`;
}

function limitKeys(service: Service): string[] {
  const keys = [service.name];
  const templateKey = TEMPLATE_KEY_BY_SERVICE_ID[service.id];
  if (templateKey) keys.push(templateKey);
  if (service.id === carDetailingService.id) keys.push("Premium Detail Package");
  return keys;
}

/** Daily cap published by the portal for this checkout service. Null when none is set. */
export function checkoutDailyLimit(service: Service): number | null {
  const limits = readShare().limits;
  for (const key of limitKeys(service)) {
    const limit = limits[key];
    if (typeof limit === "number") return limit;
  }
  return null;
}

function bookedKey(serviceId: string, day: string): string {
  return `${serviceId}:${day}`;
}

function engineBookingsOnDay(serviceId: string, day: string): number {
  let bookings: BookingRecord[] = [];
  try {
    const listed = bookingEngine.listBookings(TENANT_ID);
    if (Array.isArray(listed)) bookings = listed;
  } catch {
    bookings = [];
  }
  return bookings.filter(
    (booking) =>
      booking.selection.serviceId === serviceId &&
      DAY_BOOKING_STATES.has(booking.state) &&
      dateKeyInTz(booking.slotStart, tenant.timezone) === day,
  ).length;
}

const countedBookingIds = new Set<string>();

/** Tests clear the in-page booking ids between cases. */
export function resetCheckoutDayBookingMemory(): void {
  countedBookingIds.clear();
}

/** Bookings already using this service's day, including a count kept across checkout reloads. */
export function checkoutBookingsOnDay(service: Service, day: string): number {
  const live = engineBookingsOnDay(service.id, day);
  const remembered = readShare().booked[bookedKey(service.id, day)] ?? 0;
  return Math.max(live, remembered);
}

export function checkoutDayIsFull(service: Service, day: string): boolean {
  const limit = checkoutDailyLimit(service);
  if (limit == null) return false;
  return checkoutBookingsOnDay(service, day) >= limit;
}

export function checkoutSlotDayIsFull(service: Service, slotStart: string): boolean {
  return checkoutDayIsFull(service, dateKeyInTz(slotStart, tenant.timezone));
}

/**
 * Keep the day's checkout count after the in-memory booking engine reloads.
 * A replacement booking after reload already occupies the saved place, so it
 * is tracked without adding a second count.
 */
export function rememberCheckoutDayBooking(
  service: Service,
  booking: { id: string; slotStart: string },
  options: { replacement?: boolean } = {},
): void {
  if (countedBookingIds.has(booking.id)) return;
  countedBookingIds.add(booking.id);
  if (options.replacement) return;
  const day = dateKeyInTz(booking.slotStart, tenant.timezone);
  const share = readShare();
  const key = bookedKey(service.id, day);
  share.booked[key] = (share.booked[key] ?? 0) + 1;
  writeShare(share);
}

/** A failed payment no longer holds the day, so the saved count comes back down. */
export function releaseCheckoutDayBooking(service: Service, booking: { id: string; slotStart: string }): void {
  if (!countedBookingIds.has(booking.id)) return;
  countedBookingIds.delete(booking.id);
  const day = dateKeyInTz(booking.slotStart, tenant.timezone);
  const share = readShare();
  const key = bookedKey(service.id, day);
  share.booked[key] = Math.max(0, (share.booked[key] ?? 0) - 1);
  writeShare(share);
}
