import { afterEach, describe, expect, it, vi } from "vitest";
import { carDetailingService } from "../config/demoTenant";
import * as engines from "../engines";
import {
  checkoutDailyLimit,
  checkoutDayIsFull,
  releaseCheckoutDayBooking,
  rememberCheckoutDayBooking,
  resetCheckoutDayBookingMemory,
} from "./dailyAvailability";

const DAY = "2030-02-04";
const SLOT = "2030-02-04T16:00:00.000Z";

function writeShare(share: unknown) {
  document.cookie = `booking-lumin-demo-daily-availability=${encodeURIComponent(JSON.stringify(share))}; Path=/`;
}

afterEach(() => {
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetCheckoutDayBookingMemory();
  vi.restoreAllMocks();
});

describe("checkout daily availability", () => {
  it("reads the portal count published for car detailing", () => {
    writeShare({ limits: { "car-detailing": 1 }, booked: {} });
    expect(checkoutDailyLimit(carDetailingService)).toBe(1);
  });

  it("treats the day as full once the remembered checkout count reaches the portal limit", () => {
    writeShare({
      limits: { "Premium Detail Package": 1 },
      booked: { [`${carDetailingService.id}:${DAY}`]: 1 },
    });
    vi.spyOn(engines.bookingEngine, "listBookings").mockReturnValue([]);
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(true);
    expect(checkoutDayIsFull(carDetailingService, "2030-02-05")).toBe(false);
  });

  it("adds each checkout booking and drops a failed payment from the saved count", () => {
    writeShare({ limits: { "car-detailing": 2 }, booked: {} });
    vi.spyOn(engines.bookingEngine, "listBookings").mockReturnValue([]);
    rememberCheckoutDayBooking(carDetailingService, { id: "booking-1", slotStart: SLOT });
    rememberCheckoutDayBooking(carDetailingService, { id: "booking-2", slotStart: SLOT });
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(true);
    releaseCheckoutDayBooking(carDetailingService, { id: "booking-2", slotStart: SLOT });
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(false);
  });

  it("lets a reloaded pending booking resume without taking a second place", () => {
    writeShare({
      limits: { "car-detailing": 1 },
      booked: { [`${carDetailingService.id}:${DAY}`]: 1 },
    });
    vi.spyOn(engines.bookingEngine, "listBookings").mockReturnValue([]);
    rememberCheckoutDayBooking(carDetailingService, { id: "booking-resumed", slotStart: SLOT }, { replacement: true });
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(true);
    releaseCheckoutDayBooking(carDetailingService, { id: "booking-resumed", slotStart: SLOT });
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(false);
  });

  it("remembers a checkout booking so the next visit still sees the day count", () => {
    writeShare({ limits: { "car-detailing": 1 }, booked: {} });
    vi.spyOn(engines.bookingEngine, "listBookings").mockReturnValue([]);
    rememberCheckoutDayBooking(carDetailingService, { id: "booking-confirmed", slotStart: SLOT });
    expect(checkoutDayIsFull(carDetailingService, DAY)).toBe(true);
  });
});
