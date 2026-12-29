import { describe, expect, it } from "vitest";
import {
  Resource,
  ResourceReservation,
  canReserve,
  effectiveCapacity,
  overlaps,
  resolveServiceRequirements,
  resourceAvailability,
} from "../src/index";
import type { ServiceResourceRequirement } from "../src/index";
import {
  LATER_SLOT,
  NOW,
  SLOT,
  TENANT_A,
  exclusiveVehicle,
  heldReservation,
  pooledCrew,
} from "./fixtures";

describe("exclusive resource: at most one overlapping reservation", () => {
  const van = exclusiveVehicle();

  it("is free (1 unit) with no reservations", () => {
    expect(resourceAvailability(van, [], SLOT, NOW)).toBe(1);
    expect(canReserve(van, [], SLOT, NOW)).toBe(true);
  });

  it("denies a SECOND overlapping reservation (0 remaining)", () => {
    const held = [heldReservation("r1", van.id)];
    expect(resourceAvailability(van, held, SLOT, NOW)).toBe(0);
    expect(canReserve(van, held, SLOT, NOW)).toBe(false);
  });
});

describe("exclusive vehicle rental interval boundaries", () => {
  const van = exclusiveVehicle();
  const reserved = [heldReservation("rental-1", van.id)];

  it.each([
    { relation: "contained in the existing rental", start: "14:30", end: "15:30", remaining: 0 },
    { relation: "containing the entire existing rental", start: "13:30", end: "16:30", remaining: 0 },
    { relation: "overlapping the existing pickup", start: "13:30", end: "14:30", remaining: 0 },
    { relation: "overlapping the existing return", start: "15:30", end: "16:30", remaining: 0 },
    { relation: "ending exactly when the existing rental starts", start: "13:00", end: "14:00", remaining: 1 },
    { relation: "starting exactly when the existing rental ends", start: "16:00", end: "17:00", remaining: 1 },
  ])("reports $remaining remaining for a rental $relation", ({ start, end, remaining }) => {
    const requested = {
      start: `2026-01-01T${start}:00.000Z`,
      end: `2026-01-01T${end}:00.000Z`,
    };
    expect(resourceAvailability(van, reserved, requested, NOW)).toBe(remaining);
    expect(canReserve(van, reserved, requested, NOW)).toBe(remaining === 1);
  });

  it.each([
    {
      transition: "spring forward",
      occupied: { start: "2026-03-08T01:30:00-08:00", end: "2026-03-08T03:30:00-07:00" },
      overlapping: { start: "2026-03-08T10:15:00.000Z", end: "2026-03-08T10:45:00.000Z" },
      adjacent: { start: "2026-03-08T03:30:00-07:00", end: "2026-03-08T04:30:00-07:00" },
    },
    {
      transition: "fall back with a repeated wall time",
      occupied: { start: "2026-11-01T01:15:00-07:00", end: "2026-11-01T01:15:00-08:00" },
      overlapping: { start: "2026-11-01T08:45:00.000Z", end: "2026-11-01T09:45:00.000Z" },
      adjacent: { start: "2026-11-01T01:15:00-08:00", end: "2026-11-01T02:15:00-08:00" },
    },
  ])("uses elapsed instants at $transition", ({ occupied, overlapping, adjacent }) => {
    const asUtc = (timestamp: string) => new Date(timestamp).toISOString();
    const confirmed = [ResourceReservation.parse(heldReservation("rental-dst", van.id, {
      status: "consumed",
      slotStart: asUtc(occupied.start),
      slotEnd: asUtc(occupied.end),
    }))];
    expect(resourceAvailability(van, confirmed, { start: asUtc(overlapping.start), end: asUtc(overlapping.end) }, NOW)).toBe(0);
    expect(resourceAvailability(van, confirmed, { start: asUtc(adjacent.start), end: asUtc(adjacent.end) }, NOW)).toBe(1);
  });
});

describe("pooled resource capacity 3: 3 ok, 4th denied", () => {
  const crew = pooledCrew(3);

  it("effective capacity is the pool size", () => {
    expect(effectiveCapacity(crew)).toBe(3);
  });

  it("has 3 free with none held, 1 free with two held", () => {
    expect(resourceAvailability(crew, [], SLOT, NOW)).toBe(3);
    const twoHeld = [heldReservation("r1", crew.id), heldReservation("r2", crew.id)];
    expect(resourceAvailability(crew, twoHeld, SLOT, NOW)).toBe(1);
    expect(canReserve(crew, twoHeld, SLOT, NOW)).toBe(true);
  });

  it("denies the 4th when three units are already held (0 remaining)", () => {
    const threeHeld = [
      heldReservation("r1", crew.id),
      heldReservation("r2", crew.id),
      heldReservation("r3", crew.id),
    ];
    expect(resourceAvailability(crew, threeHeld, SLOT, NOW)).toBe(0);
    expect(canReserve(crew, threeHeld, SLOT, NOW)).toBe(false);
  });

  it("counts a consumed reservation the same as a live hold", () => {
    const threeMixed = [
      heldReservation("r1", crew.id, { status: "consumed" }),
      heldReservation("r2", crew.id),
      heldReservation("r3", crew.id),
    ];
    expect(resourceAvailability(crew, threeMixed, SLOT, NOW)).toBe(0);
  });
});

describe("pooled resource reservation quantities", () => {
  const crew = pooledCrew(6);

  it("counts active pooled units alongside a legacy one-unit reservation", () => {
    const legacy = ResourceReservation.parse(heldReservation("legacy", crew.id));
    const held = ResourceReservation.parse({ ...heldReservation("party", crew.id), quantity: 2 });
    const confirmed = ResourceReservation.parse({
      ...heldReservation("confirmed", crew.id, { status: "consumed" }),
      quantity: 2,
    });
    const expired = ResourceReservation.parse({
      ...heldReservation("expired", crew.id, { expiresAt: "2026-01-01T11:00:00.000Z" }),
      quantity: 4,
    });
    const later = ResourceReservation.parse({
      ...heldReservation("later", crew.id, { slotStart: LATER_SLOT.start, slotEnd: LATER_SLOT.end }),
      quantity: 3,
    });
    const reservations = [legacy, held, confirmed, expired, later];
    expect(legacy).not.toHaveProperty("quantity");
    expect(held).toHaveProperty("quantity", 2);
    expect(resourceAvailability(crew, reservations, SLOT, NOW)).toBe(1);
    expect(canReserve(crew, reservations, SLOT, NOW, 1)).toBe(true);
    expect(canReserve(crew, reservations, SLOT, NOW, 2)).toBe(false);
  });

  it("accepts the largest persisted reservation quantity", () => {
    const record = ResourceReservation.parse({
      ...heldReservation("large", crew.id),
      quantity: 2_147_483_647,
    });
    expect(record).toHaveProperty("quantity", 2_147_483_647);
    expect(resourceAvailability(crew, [record], SLOT, NOW)).toBe(0);
  });

  it.each([0, -1, 1.5, 2_147_483_648])("rejects invalid persisted reservation quantity %s", (quantity) => {
    expect(ResourceReservation.safeParse({ ...heldReservation("invalid", crew.id), quantity }).success).toBe(false);
  });

  it("does not offer units if an overlapping active record has an unverified quantity", () => {
    const invalid = { ...heldReservation("invalid", crew.id), quantity: 0 };
    expect(resourceAvailability(crew, [invalid], SLOT, NOW)).toBe(0);
  });
});

describe("expired / released reservations free a unit", () => {
  const van = exclusiveVehicle();

  it("an EXPIRED-status hold does not consume", () => {
    const expired = [heldReservation("r1", van.id, { status: "expired" })];
    expect(resourceAvailability(van, expired, SLOT, NOW)).toBe(1);
    expect(canReserve(van, expired, SLOT, NOW)).toBe(true);
  });

  it("a held hold PAST its expiresAt does not consume (freed by TTL)", () => {
    // expiresAt one hour BEFORE NOW → lapsed.
    const lapsed = [
      heldReservation("r1", van.id, { expiresAt: "2026-01-01T11:00:00.000Z" }),
    ];
    expect(resourceAvailability(van, lapsed, SLOT, NOW)).toBe(1);
  });

  it("a RELEASED hold does not consume", () => {
    const released = [heldReservation("r1", van.id, { status: "released" })];
    expect(resourceAvailability(van, released, SLOT, NOW)).toBe(1);
  });
});

describe("non-overlapping reservations do not consume", () => {
  const crew = pooledCrew(2);

  it("a live hold on a DIFFERENT (non-overlapping) slot leaves full capacity", () => {
    const otherSlot = [
      heldReservation("r1", crew.id, {
        slotStart: LATER_SLOT.start,
        slotEnd: LATER_SLOT.end,
      }),
    ];
    expect(resourceAvailability(crew, otherSlot, SLOT, NOW)).toBe(2);
  });

  it("a reservation for a DIFFERENT resource id is ignored", () => {
    const otherResource = [heldReservation("r1", "res-someone-else")];
    expect(resourceAvailability(crew, otherResource, SLOT, NOW)).toBe(2);
  });

  it("half-open: touching at the endpoint does not overlap", () => {
    expect(overlaps(SLOT.start, SLOT.end, SLOT.end, LATER_SLOT.end)).toBe(false);
    expect(overlaps(SLOT.start, SLOT.end, "2026-01-01T15:00:00.000Z", "2026-01-01T17:00:00.000Z")).toBe(true);
  });

  it("accepts a valid leap day with an explicit offset and preserves the UTC boundary", () => {
    const slot = { start: "2028-02-29T22:00:00-05:00", end: "2028-02-29T23:00:00-05:00" };
    const adjacent = heldReservation("leap-day-adjacent", crew.id, {
      status: "consumed",
      slotStart: "2028-03-01T04:00:00Z",
      slotEnd: "2028-03-01T05:00:00Z",
    });
    expect(overlaps(slot.start, slot.end, adjacent.slotStart, adjacent.slotEnd)).toBe(false);
    expect(resourceAvailability(crew, [adjacent], slot, NOW)).toBe(2);
  });
});

describe("invalid reservation requests", () => {
  const crew = pooledCrew(3);

  it.each([
    { reason: "unparseable start", start: "", end: SLOT.end },
    { reason: "unparseable end", start: SLOT.start, end: "invalid date" },
    { reason: "a leap day in a common year", start: "2026-02-29T10:00:00Z", end: "2026-03-01T11:00:00Z" },
    { reason: "a day beyond the end of April", start: "2028-04-30T10:00:00-05:00", end: "2028-04-31T10:00:00-05:00" },
    { reason: "zero duration", start: SLOT.start, end: SLOT.start },
    { reason: "reversed endpoints", start: SLOT.end, end: SLOT.start },
  ])("returns no capacity when nothing is reserved and the request has $reason", ({ start, end }) => {
    const slot = { start, end };
    expect(resourceAvailability(crew, [], slot, NOW)).toBe(0);
    expect(canReserve(crew, [], slot, NOW)).toBe(false);

    const requirements = [{
      serviceId: "00000000-0000-0000-0000-0000000000aa",
      resourceId: crew.id,
      quantityRequired: 1,
    }];
    expect(resolveServiceRequirements(requirements, new Map([[crew.id, crew]]), [], slot, NOW))
      .toMatchObject({ satisfiable: false, shortfalls: [{ remaining: 0, satisfied: false }] });
  });

  it.each([
    { reason: "an impossible calendar date", start: "2026-02-29T10:00:00Z", end: "2026-03-01T11:00:00Z" },
    { reason: "zero duration", start: SLOT.start, end: SLOT.start },
    { reason: "reversed endpoints", start: SLOT.end, end: SLOT.start },
  ])("counts an active reservation with $reason conservatively in either overlap order", ({ start, end }) => {
    expect(overlaps(SLOT.start, SLOT.end, start, end)).toBe(true);
    expect(overlaps(start, end, SLOT.start, SLOT.end)).toBe(true);
    const booked = [heldReservation("unverified-window", crew.id, { slotStart: start, slotEnd: end, quantity: 2 })];
    expect(resourceAvailability(crew, booked, SLOT, NOW)).toBe(1);
  });

  it.each([0, -1, 1.5, NaN, Infinity])("denies a request for %s units", quantity => {
    expect(canReserve(crew, [], SLOT, NOW, quantity)).toBe(false);
  });

  it("accepts valid requested quantities through the PostgreSQL integer limit", () => {
    const maxQuantity = 2_147_483_647;
    expect(canReserve(crew, [], SLOT, NOW, 1)).toBe(true);
    expect(canReserve(crew, [], SLOT, NOW, 2)).toBe(true);
    expect(canReserve(pooledCrew(maxQuantity), [], SLOT, NOW, maxQuantity)).toBe(true);
    expect(canReserve(pooledCrew(maxQuantity + 1), [], SLOT, NOW, maxQuantity + 1)).toBe(false);
  });
});

describe("inactive resource fails closed", () => {
  it("an inactive resource has 0 availability regardless of holds", () => {
    const off: Resource = { ...exclusiveVehicle(), active: false };
    expect(resourceAvailability(off, [], SLOT, NOW)).toBe(0);
    expect(canReserve(off, [], SLOT, NOW)).toBe(false);
  });
});

describe("service resource requirements: a service requiring 2 crew resolves", () => {
  const crew = pooledCrew(3);
  const van = exclusiveVehicle();
  const resourcesById = new Map<string, Resource>([
    [crew.id, crew],
    [van.id, van],
  ]);
  const serviceId = "00000000-0000-0000-0000-0000000000aa";

  it("SATISFIED when the crew pool has >= 2 free units", () => {
    const reqs: ServiceResourceRequirement[] = [
      { serviceId, resourceId: crew.id, quantityRequired: 2 },
    ];
    const result = resolveServiceRequirements(reqs, resourcesById, [], SLOT, NOW);
    expect(result.satisfiable).toBe(true);
    expect(result.shortfalls).toEqual([]);
    expect(result.resolutions[0]!.remaining).toBe(3);
  });

  it("UNSATISFIED when only 1 crew unit remains but 2 are required", () => {
    const held: ResourceReservation[] = [
      heldReservation("r1", crew.id),
      heldReservation("r2", crew.id),
    ];
    const reqs: ServiceResourceRequirement[] = [
      { serviceId, resourceId: crew.id, quantityRequired: 2 },
    ];
    const result = resolveServiceRequirements(reqs, resourcesById, held, SLOT, NOW);
    expect(result.satisfiable).toBe(false);
    expect(result.shortfalls).toHaveLength(1);
    expect(result.shortfalls[0]!.remaining).toBe(1);
  });

  it("resolves a MULTI-resource service (2 crew AND 1 van) as a whole", () => {
    const reqs: ServiceResourceRequirement[] = [
      { serviceId, resourceId: crew.id, quantityRequired: 2 },
      { serviceId, resourceId: van.id, quantityRequired: 1 },
    ];
    const result = resolveServiceRequirements(reqs, resourcesById, [], SLOT, NOW);
    expect(result.satisfiable).toBe(true);
    expect(result.resolutions).toHaveLength(2);

    // With the van already exclusively held, the whole service cannot be met.
    const vanHeld = [heldReservation("v1", van.id)];
    const blocked = resolveServiceRequirements(reqs, resourcesById, vanHeld, SLOT, NOW);
    expect(blocked.satisfiable).toBe(false);
    expect(blocked.shortfalls.map((s) => s.resourceId)).toEqual([van.id]);
  });

  it("fails CLOSED on a requirement pointing at an unknown resource", () => {
    const reqs: ServiceResourceRequirement[] = [
      { serviceId, resourceId: "res-does-not-exist", quantityRequired: 1 },
    ];
    const result = resolveServiceRequirements(reqs, resourcesById, [], SLOT, NOW);
    expect(result.satisfiable).toBe(false);
    expect(result.shortfalls[0]!.missing).toBe(true);
  });
});

describe("schema validation", () => {
  it("accepts a valid pooled resource and rejects an exclusive with capacity > 1", () => {
    expect(() => Resource.parse(pooledCrew(5))).not.toThrow();
    expect(() =>
      Resource.parse({ ...exclusiveVehicle(), capacity: 2 }),
    ).toThrow();
  });

  it("accepts a valid reservation and rejects a bad status", () => {
    const good = heldReservation("r1", "res-van-1");
    expect(() => ResourceReservation.parse(good)).not.toThrow();
    expect(() => ResourceReservation.parse({ ...good, status: "bogus" })).toThrow();
    expect(good.tenantId).toBe(TENANT_A);
  });
});
