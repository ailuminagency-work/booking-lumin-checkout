import {describe, expect, it} from "vitest";
import {overlaps, reservationConsumes, resourceAvailability} from "../src/availability";
import {exclusiveVehicle, heldReservation, NOW, SLOT} from "./fixtures";

const at = (fraction: string) => "2026-01-01T16:00:00." + fraction + "Z";
const van = exclusiveVehicle();
const hold = heldReservation("micro", van.id, {slotEnd: at("000500")});
describe("resource availability at PostgreSQL timestamp precision", () => {
  it("keeps the last occupied microsecond unavailable and permits the exact return boundary", () => {
    expect(overlaps(SLOT.start, at("000500"), at("000499"), at("999999"))).toBe(true);
    expect(resourceAvailability(van, [hold], {start: at("000499"), end: at("999999")}, NOW)).toBe(0);
    expect(overlaps(SLOT.start, at("000500"), at("000500"), at("999999"))).toBe(false);
  });
  it("can reserve a valid one-microsecond interval when the resource is genuinely idle", () => {
    expect(resourceAvailability(van, [], {start: at("000500"), end: at("000501")}, NOW)).toBe(1);
    expect(overlaps(at("000500"), at("000501"), at("000501"), at("000502"))).toBe(false);
  });
  it("compares held expiry as an instant across offsets and around the Unix epoch", () => {
    const known = {...hold, expiresAt: "1970-01-01T01:00:00.000001+01:00"};
    expect(reservationConsumes(known, SLOT, "1970-01-01T00:00:00.000000Z")).toBe(true);
    expect(reservationConsumes(known, SLOT, "1970-01-01T00:00:00.000001Z")).toBe(false);
    expect(reservationConsumes({...known, expiresAt: "1969-12-31T23:59:59.999999Z"}, SLOT,
      "1969-12-31T23:59:59.999998Z")).toBe(true);
  });
  it("does not free an overlapping hold when its expiration or clock cannot be verified", () => {
    expect(reservationConsumes({...hold, expiresAt: "unavailable"}, SLOT, NOW)).toBe(true);
    expect(resourceAvailability(van, [hold], SLOT, "unavailable")).toBe(0);
    expect(resourceAvailability(van, [], SLOT, "unavailable")).toBe(0);
    expect(reservationConsumes({...hold, status:"released", expiresAt:"unavailable"}, SLOT, NOW)).toBe(false);
  });
  it("refuses an unsupported finer-than-database interval and accepts equivalent trailing zeros", () => {
    expect(resourceAvailability(van, [], {start: SLOT.start, end: at("0000001")}, NOW)).toBe(0);
    expect(overlaps(SLOT.start, at("000500000"), at("000500"), at("000501"))).toBe(false);
  });
});
