import { z } from "zod";
import {
  ResourceReservation,
  type Resource,
  type ResourceSlot,
  type ServiceResourceRequirement,
} from "./types";

/**
 * Resource availability — a PURE, deterministic reader that composes with the
 * W6 capacity engine under IDENTICAL overlap semantics.
 *
 * A reservation consumes its units for a slot if it overlaps the slot and
 * is active:
 *   * status 'consumed'                      → always counts (confirmed unit)
 *   * status 'held' AND expiresAt > now      → counts (in-flight hold)
 *   * status 'held' AND expiresAt <= now     → does NOT count (expired hold)
 *   * status 'released' | 'expired'          → does NOT count (back in the pool)
 * This is exactly the rule lumin.reserve_resource (0012) and lumin.reserve_capacity
 * (0010) apply in the database, so the JS reader and the DB writer never disagree
 * about who holds a unit. The DB remains AUTHORITATIVE at runtime (it mints holds
 * under an advisory lock); this reader plans and previews.
 *
 * `now` is INJECTED (never a wall clock inside the engine) — same discipline as
 * the AvailabilityContract, so results are reproducible and fail-closed.
 */

const IntervalEndpoint = z.string().datetime({ offset: true });

/** Preserve the full precision of a PostgreSQL timestamp, including instants before 1970. */
function parseIntervalEndpoint(iso: string): bigint | undefined {
  if (!IntervalEndpoint.safeParse(iso).success) return undefined;
  const fractionalPart = /\.(\d+)/;
  const fraction = fractionalPart.exec(iso)?.[1] ?? "";
  // A finer instant cannot be compared to database records without a rounding policy.
  if (/[1-9]/.test(fraction.slice(6))) return undefined;
  const millis = Date.parse(fraction ? iso.replace(fractionalPart, "." + fraction.padEnd(3, "0").slice(0, 3)) : iso);
  if (!Number.isSafeInteger(millis)) return undefined;
  return BigInt(millis) * 1000n + BigInt(fraction.slice(3, 6).padEnd(3, "0"));
}

function isValidInterval(start: bigint | undefined, end: bigint | undefined): boolean {
  return start !== undefined && end !== undefined && start < end;
}

/**
 * Half-open overlap: [aStart, aEnd) intersects [bStart, bEnd) iff aStart < bEnd
 * and bStart < aEnd. Touching at an endpoint (aEnd === bStart) does NOT overlap.
 * Fails CLOSED: any unparseable or degenerate interval is treated as overlapping so
 * an unverifiable reservation can never silently free a unit.
 */
export function overlaps(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  const as = parseIntervalEndpoint(aStart);
  const ae = parseIntervalEndpoint(aEnd);
  const bs = parseIntervalEndpoint(bStart);
  const be = parseIntervalEndpoint(bEnd);
  if (as === undefined || ae === undefined || bs === undefined || be === undefined || as >= ae || bs >= be) return true;
  return as < be && bs < ae;
}

/**
 * Does a reservation currently consume capacity for `slot`, at
 * instant `now`? See the module header for the (status, expiry, overlap) rule.
 */
export function reservationConsumes(
  reservation: ResourceReservation,
  slot: ResourceSlot,
  now: string,
): boolean {
  if (reservation.status === "released" || reservation.status === "expired") return false;
  if (reservation.status === "held") {
    const expires = parseIntervalEndpoint(reservation.expiresAt);
    const current = parseIntervalEndpoint(now);
    if (expires !== undefined && current !== undefined && expires <= current) return false;
  }
  return overlaps(reservation.slotStart, reservation.slotEnd, slot.start, slot.end);
}

/** The effective capacity of a resource: exclusive is always 1, pooled is N. */
export function effectiveCapacity(resource: Resource): number {
  return resource.mode === "exclusive" ? 1 : resource.capacity;
}

/**
 * Remaining units of `resource` for `slot` at `now`: capacity minus units
 * from overlapping active reservations, floored at 0. A legacy reservation
 * uses one unit. Inactive resources and invalid requested intervals yield 0.
 *
 * `reservations` may contain rows for OTHER resources; only those whose
 * `resourceId` matches are counted, so callers can pass a tenant-wide list.
 */
export function resourceAvailability(
  resource: Resource,
  reservations: readonly ResourceReservation[],
  slot: ResourceSlot,
  now: string,
): number {
  if (!resource.active || parseIntervalEndpoint(now) === undefined ||
      !isValidInterval(parseIntervalEndpoint(slot.start), parseIntervalEndpoint(slot.end))) return 0;
  const capacity = effectiveCapacity(resource);
  let consumed = 0;
  for (const r of reservations) {
    if (r.resourceId !== resource.id || !reservationConsumes(r, slot, now)) continue;
    const quantity = ResourceReservation.shape.quantity.safeParse(r.quantity);
    if (!quantity.success) return 0;
    consumed += quantity.data ?? 1;
  }
  return Math.max(0, capacity - consumed);
}

/**
 * Can `quantity` units of `resource` be reserved for `slot` at `now`?
 * True iff remaining availability is at least the requested positive integer
 * `quantity` (default 1), within the persisted reservation quantity range.
 */
export function canReserve(
  resource: Resource,
  reservations: readonly ResourceReservation[],
  slot: ResourceSlot,
  now: string,
  quantity = 1,
): boolean {
  if (!ResourceReservation.shape.quantity.safeParse(quantity).success) return false;
  return resourceAvailability(resource, reservations, slot, now) >= quantity;
}

/** One line of a requirements resolution: what a service needs vs. what is free. */
export interface RequirementResolution {
  serviceId: string;
  resourceId: string;
  quantityRequired: number;
  remaining: number;
  /** True iff the resource exists, is active, and remaining >= quantityRequired. */
  satisfied: boolean;
  /** Present when the requirement points at a missing/unknown resource. */
  missing?: boolean;
}

/** The whole-service verdict: every requirement satisfied, plus per-line detail. */
export interface ServiceRequirementResult {
  satisfiable: boolean;
  resolutions: RequirementResolution[];
  /** The lines that were NOT satisfied (empty when satisfiable). */
  shortfalls: RequirementResolution[];
}

/**
 * Resolve a service's resource requirements against the current reservation
 * picture. A service that requires, say, 2 crew is satisfiable iff its crew
 * resource has >= 2 units free for the slot. Fails CLOSED: a requirement whose
 * resource is unknown (or inactive) is unsatisfied, never skipped.
 *
 * `resourcesById` maps resourceId → Resource; `reservations` is any list (rows
 * for unrelated resources are ignored per-line by `resourceAvailability`).
 */
export function resolveServiceRequirements(
  requirements: readonly ServiceResourceRequirement[],
  resourcesById: ReadonlyMap<string, Resource>,
  reservations: readonly ResourceReservation[],
  slot: ResourceSlot,
  now: string,
): ServiceRequirementResult {
  const resolutions: RequirementResolution[] = requirements.map((req) => {
    const resource = resourcesById.get(req.resourceId);
    if (!resource) {
      return {
        serviceId: req.serviceId,
        resourceId: req.resourceId,
        quantityRequired: req.quantityRequired,
        remaining: 0,
        satisfied: false,
        missing: true,
      };
    }
    const remaining = resourceAvailability(resource, reservations, slot, now);
    return {
      serviceId: req.serviceId,
      resourceId: req.resourceId,
      quantityRequired: req.quantityRequired,
      remaining,
      satisfied: remaining >= req.quantityRequired,
    };
  });

  const shortfalls = resolutions.filter((r) => !r.satisfied);
  return { satisfiable: shortfalls.length === 0, resolutions, shortfalls };
}
