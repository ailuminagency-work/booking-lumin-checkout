import { DEMO_SERVICE_CHOICES } from "./choice";

/**
 * Demo checkout runs on another localhost port, so it cannot read the portal
 * store or localStorage. A host cookie is visible to both apps and carries the
 * daily count the owner set. Booked tallies written by checkout are preserved.
 */
export const DEMO_DAILY_AVAILABILITY_COOKIE = "booking-lumin-demo-daily-availability";

export interface DemoDailyShare {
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

export function readDemoDailyShare(): DemoDailyShare {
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

function writeDemoDailyShare(share: DemoDailyShare): void {
  document.cookie = `${DEMO_DAILY_AVAILABILITY_COOKIE}=${encodeURIComponent(JSON.stringify(share))}; Path=/; SameSite=Lax; Max-Age=604800`;
}

const COUNTED_KEY = "lumin.demo.daily-counted.v1";
const countedBookingIds = new Set<string>();
const releasedBookingIds = new Set<string>();
let countedWriteLanded = true;

function readCountedIds(): Set<string> {
  const ids = new Set<string>();
  let readable = false;
  try {
    const raw = localStorage.getItem(COUNTED_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    if (Array.isArray(parsed)) {
      for (const id of parsed) if (typeof id === "string" && id) ids.add(id);
    }
    readable = true;
  } catch {
    for (const id of countedBookingIds) ids.add(id);
  }
  // A failed write leaves this page's counted ids only in memory. Keep those
  // ids, and drop ids this page already released, until a write lands.
  if (readable && !countedWriteLanded) {
    for (const id of countedBookingIds) ids.add(id);
  }
  for (const id of releasedBookingIds) ids.delete(id);
  countedBookingIds.clear();
  for (const id of ids) countedBookingIds.add(id);
  return ids;
}

function writeCountedIds(ids: Set<string>): void {
  countedBookingIds.clear();
  for (const id of ids) countedBookingIds.add(id);
  try {
    localStorage.setItem(COUNTED_KEY, JSON.stringify([...ids]));
    countedWriteLanded = true;
  } catch {
    // The in-page set still knows which booking was counted.
    countedWriteLanded = false;
  }
}

/** Tests clear the in-page booking ids between cases. */
export function resetDemoDailyBookingMemory(): void {
  countedBookingIds.clear();
  releasedBookingIds.clear();
  countedWriteLanded = true;
  try {
    localStorage.removeItem(COUNTED_KEY);
  } catch {
    // Tests can run without storage.
  }
}

/** Count one demo booking against the shared daily tally. */
export function rememberDemoDailyBooking(serviceId: string, day: string, bookingId?: string): void {
  if (typeof document === "undefined") return;
  if (bookingId) {
    const counted = readCountedIds();
    if (counted.has(bookingId)) return;
    // A failed payment releases the id, and the same reference can be held again.
    releasedBookingIds.delete(bookingId);
    counted.add(bookingId);
    writeCountedIds(counted);
  }
  const share = readDemoDailyShare();
  const key = `${serviceId}:${day}`;
  share.booked[key] = (share.booked[key] ?? 0) + 1;
  writeDemoDailyShare(share);
}

/**
 * Release the day only for a booking that this browser counted.
 * The shared tally does not name bookings, so an uncounted id must not
 * decrement a slot that belongs to another booking.
 */
export function releaseDemoDailyBooking(serviceId: string, day: string, bookingId: string): void {
  if (typeof document === "undefined") return;
  if (releasedBookingIds.has(bookingId)) return;
  const counted = readCountedIds();
  if (!counted.has(bookingId)) return;
  releasedBookingIds.add(bookingId);
  counted.delete(bookingId);
  writeCountedIds(counted);
  const share = readDemoDailyShare();
  const key = `${serviceId}:${day}`;
  share.booked[key] = Math.max(0, (share.booked[key] ?? 0) - 1);
  writeDemoDailyShare(share);
}

/**
 * Publish one service's daily count. Shared checkout aliases are written only
 * when exactly one service of that type has a limit, and another service's own
 * name is never overwritten.
 */
export function publishDemoDailyLimit(
  serviceName: string,
  available: number | null,
  otherLimits: Record<string, number> = {},
): void {
  if (typeof document === "undefined") return;
  const share = readDemoDailyShare();
  const owned = { ...otherLimits };
  if (available == null) delete owned[serviceName];
  else owned[serviceName] = available;
  if (available == null) delete share.limits[serviceName];
  else share.limits[serviceName] = available;

  for (const choice of DEMO_SERVICE_CHOICES) {
    if (!choice.seedNames.includes(serviceName) && owned[serviceName] == null && otherLimits[serviceName] == null) {
      continue;
    }
    if (!choice.seedNames.includes(serviceName)) continue;
    const owners = choice.seedNames.filter((name) => owned[name] != null);
    for (const key of [choice.key, ...choice.seedNames]) {
      if (owned[key] == null) delete share.limits[key];
      else share.limits[key] = owned[key]!;
    }
    if (owners.length === 1) {
      const limit = owned[owners[0]!]!;
      share.limits[choice.key] = limit;
      for (const seed of choice.seedNames) {
        if (owned[seed] == null) share.limits[seed] = limit;
      }
    } else {
      delete share.limits[choice.key];
    }
  }
  // A cleared service keeps its own name clear even when another service of the
  // same type republishes the checkout aliases.
  if (available == null) delete share.limits[serviceName];
  writeDemoDailyShare(share);
}
