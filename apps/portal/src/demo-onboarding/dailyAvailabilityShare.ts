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

/** Publish one service's daily count under its name and, when known, its service key. */
export function publishDemoDailyLimit(serviceName: string, available: number | null): void {
  if (typeof document === "undefined") return;
  const share = readDemoDailyShare();
  const choice = DEMO_SERVICE_CHOICES.find((item) => item.seedNames.includes(serviceName));
  const keys = new Set([serviceName, ...(choice ? [choice.key, ...choice.seedNames] : [])]);
  for (const key of keys) {
    if (available == null) delete share.limits[key];
    else share.limits[key] = available;
  }
  writeDemoDailyShare(share);
}
