import { afterEach, describe, expect, it } from "vitest";
import { confirmEmbedBooking, failEmbedBooking, getSavedEmbedService, holdEmbedBooking, remainingOnDay } from "../demo-embed/catalog";
import { createStore, demoContext } from "../data/mockTenant";
import { journeyDayIsFull, journeyRangeIsFull, listBookings, listCustomers, setServiceAvailablePerDay, transitionBooking } from "../data/api";
import { remainingOnRange, syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { restoreEmbedBookings } from "../demo-onboarding/demoEmbedBookings";
import { calendarDaysInclusive, listJourneyBookings } from "../demo-onboarding/demoJourney";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";
import { readDemoDailyShare, releaseDemoDailyBooking, rememberDemoDailyBooking, resetDemoDailyBookingMemory } from "../demo-onboarding/dailyAvailabilityShare";

afterEach(() => {
  localStorage.clear();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetDemoDailyBookingMemory();
});

describe("demo embed booking restore", () => {
  it("puts a confirmed customer booking on the owner bookings and customers lists", () => {
    const store = createStore();
    applyDemoServiceScope(store, "pressure-washing");
    holdEmbedBooking({
      id: "LMN-TEST01",
      serviceId: "5e601001-0000-4000-a000-00000000000b",
      date: "2026-12-29",
      time: "10:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Casey Customer",
      email: "casey@example.test",
      state: "confirmed",
    });

    restoreEmbedBookings(store);

    expect(listBookings(demoContext, {}, store).some((booking) => booking.reference === "LMN-TEST01")).toBe(true);
    expect(listCustomers(demoContext, store).some((customer) => customer.details.email === "casey@example.test")).toBe(true);
    expect(store.events.some((event) => event.name === "booking.confirmed" && event.data.reference === "LMN-TEST01")).toBe(true);
  });

  it("keeps a vacation date range on the owner booking", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    holdEmbedBooking({
      id: "LMN-TOUR01",
      serviceId: "5e601001-0000-4000-a000-00000000000d",
      date: "2026-12-28",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      pickupHotel: "Harbor Hotel",
      returnDate: "2026-12-30",
      state: "confirmed",
    });

    restoreEmbedBookings(store);

    const booking = listBookings(demoContext, {}, store).find((row) => row.reference === "LMN-TOUR01");
    expect(booking).toBeTruthy();
    expect(Date.parse(booking!.slotEnd) - Date.parse(booking!.slotStart)).toBeGreaterThan(24 * 60 * 60 * 1000);
  });

  it("keeps custom journey answers on the restored owner booking", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    holdEmbedBooking({
      id: "LMN-TOUR02",
      serviceId: "5e601001-0000-4000-a000-00000000000d",
      date: "2026-12-28",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      pickupHotel: "Harbor Hotel",
      returnDate: "2026-12-30",
      journeyAnswers: {
        "Family size": "4 travelers",
        "Pickup hotel": "Harbor Hotel",
        "Hotel room number": "412",
      },
      state: "confirmed",
    });

    restoreEmbedBookings(store);

    expect(listJourneyBookings().find((row) => row.reference === "LMN-TOUR02")?.answers["Hotel room number"]).toBe("412");
  });

  it("keeps Pressure Washing in the pressure washing demo catalog", () => {
    const store = createStore();
    applyDemoServiceScope(store, "pressure-washing");
    expect(store.services.some((service) => service.name === "Pressure Washing")).toBe(true);
    expect(store.services.some((service) => service.name === "Premium Detail Package")).toBe(false);
  });

  it("counts a restored customer booking once against the daily limit", () => {
    const store = createStore();
    applyDemoServiceScope(store, "pressure-washing");
    const serviceId = "5e601001-0000-4000-a000-00000000000b";
    holdEmbedBooking({
      id: "LMN-TEST02",
      serviceId,
      date: "2026-12-29",
      time: "10:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Casey Customer",
      email: "casey@example.test",
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    setServiceAvailablePerDay(demoContext, serviceId, 2, store);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-29", store)).toBe(false);
    holdEmbedBooking({
      id: "LMN-TEST03",
      serviceId,
      date: "2026-12-29",
      time: "13:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Riley Customer",
      email: "riley@example.test",
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-29", store)).toBe(true);
  });

  it("keeps a later cancel on a restored customer booking after reload", () => {
    const store = createStore();
    applyDemoServiceScope(store, "pressure-washing");
    holdEmbedBooking({
      id: "LMN-TEST04",
      serviceId: "5e601001-0000-4000-a000-00000000000b",
      date: "2026-12-29",
      time: "10:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Casey Customer",
      email: "casey@example.test",
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    const booking = listBookings(demoContext, {}, store).find((row) => row.reference === "LMN-TEST04");
    expect(booking).toBeTruthy();
    resetDemoDailyBookingMemory();
    // Reload drops the in-page set. The counted id is still in this browser.
    localStorage.setItem("lumin.demo.daily-counted.v1", JSON.stringify(["LMN-TEST04"]));
    transitionBooking(demoContext, booking!.id, "cancelled", "Owner cancelled", store);
    expect(readDemoDailyShare().booked["5e601001-0000-4000-a000-00000000000b:2026-12-29"]).toBe(0);

    const reloaded = createStore();
    applyDemoServiceScope(reloaded, "pressure-washing");
    restoreEmbedBookings(reloaded);
    expect(listBookings(demoContext, {}, reloaded).find((row) => row.reference === "LMN-TEST04")?.state).toBe("cancelled");
    expect(reloaded.events.some((event) => event.name === "booking.confirmed" && event.data.reference === "LMN-TEST04")).toBe(true);
    expect(reloaded.events.some((event) => event.name === "booking.cancelled" && event.data.reference === "LMN-TEST04")).toBe(true);
  });

  it("does not release another day's slot when the cancelled booking is no longer counted", () => {
    const store = createStore();
    applyDemoServiceScope(store, "pressure-washing");
    const serviceId = "5e601001-0000-4000-a000-00000000000b";
    holdEmbedBooking({
      id: "LMN-TEST05",
      serviceId,
      date: "2026-12-29",
      time: "10:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Casey Customer",
      email: "casey@example.test",
      state: "confirmed",
    });
    document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
    resetDemoDailyBookingMemory();
    rememberDemoDailyBooking(serviceId, "2026-12-29", "later-hold");
    restoreEmbedBookings(store);
    const booking = listBookings(demoContext, {}, store).find((row) => row.reference === "LMN-TEST05");
    expect(booking).toBeTruthy();
    transitionBooking(demoContext, booking!.id, "cancelled", "Owner cancelled", store);
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
  });

  it("does not release a slot again after another tab already removed the counted id", () => {
    const serviceId = "5e601001-0000-4000-a000-00000000000b";
    rememberDemoDailyBooking(serviceId, "2026-12-29", "later-hold");
    rememberDemoDailyBooking(serviceId, "2026-12-29", "stale-hold");
    // Another tab released stale-hold: storage and the cookie no longer include it.
    localStorage.setItem("lumin.demo.daily-counted.v1", JSON.stringify(["later-hold"]));
    const share = readDemoDailyShare();
    share.booked[`${serviceId}:2026-12-29`] = 1;
    document.cookie = `booking-lumin-demo-daily-availability=${encodeURIComponent(JSON.stringify(share))}; Path=/; SameSite=Lax`;
    releaseDemoDailyBooking(serviceId, "2026-12-29", "stale-hold");
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
    expect(JSON.parse(localStorage.getItem("lumin.demo.daily-counted.v1") || "[]")).toEqual(["later-hold"]);
  });

  it("keeps a counted booking when this page cannot write the counted-id record", () => {
    const serviceId = "5e601001-0000-4000-a000-00000000000b";
    const setItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => {
      throw new Error("quota");
    };
    try {
      rememberDemoDailyBooking(serviceId, "2026-12-29", "quota-hold");
      rememberDemoDailyBooking(serviceId, "2026-12-29", "quota-hold");
      expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
      releaseDemoDailyBooking(serviceId, "2026-12-29", "quota-hold");
      expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(0);
    } finally {
      localStorage.setItem = setItem;
    }
  });

  it("counts a retried payment once after the first attempt failed", () => {
    const serviceId = "5e601001-0000-4000-a000-00000000000b";
    const booking = {
      id: "LMN-RETRY",
      serviceId,
      date: "2026-12-29",
      time: "10:00",
      durationMinutes: 90,
      optionName: "Pressure Washing",
      totalLabel: "$120.00",
      customerName: "Casey Customer",
      email: "casey@example.test",
      state: "pending_payment" as const,
    };
    holdEmbedBooking(booking);
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
    failEmbedBooking("LMN-RETRY");
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(0);
    holdEmbedBooking(booking);
    confirmEmbedBooking("LMN-RETRY");
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
    expect(failEmbedBooking("LMN-RETRY")?.state).toBe("confirmed");
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(1);
    releaseDemoDailyBooking(serviceId, "2026-12-29", "LMN-RETRY");
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-29`]).toBe(0);
  });

  it("moves the daily count when a held booking changes day", () => {
    const serviceId = "5e601001-0000-4000-a000-00000000000d";
    holdEmbedBooking({
      id: "LMN-MOVE",
      serviceId,
      date: "2026-12-22",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      state: "pending_payment",
    });
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-22`]).toBe(1);
    holdEmbedBooking({
      id: "LMN-MOVE",
      serviceId,
      date: "2026-12-26",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      returnDate: "2026-12-27",
      state: "pending_payment",
    });
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-22`] ?? 0).toBe(0);
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-26`]).toBe(1);
  });

  it("counts a restored tours booking once against the daily limit", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    const serviceId = "5e601001-0000-4000-a000-00000000000d";
    holdEmbedBooking({
      id: "LMN-TOUR03",
      serviceId,
      date: "2026-12-28",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      pickupHotel: "Harbor Hotel",
      returnDate: "2026-12-30",
      journeyAnswers: {
        "Family size": "4 travelers",
        "Pickup hotel": "Harbor Hotel",
      },
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    setServiceAvailablePerDay(demoContext, serviceId, 2, store);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-28", store)).toBe(false);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-29", store)).toBe(false);
    holdEmbedBooking({
      id: "LMN-TOUR04",
      serviceId,
      date: "2026-12-29",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Casey Family",
      email: "casey.family@example.test",
      journeyAnswers: { "Family size": "2 travelers" },
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-29", store)).toBe(true);
  });

  it("rejects invalid or truncated ranges and includes the leap day", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    syncEmbedCatalogFromStore(demoContext, store);
    const service = getSavedEmbedService("5e601001-0000-4000-a000-00000000000d")!;
    expect(calendarDaysInclusive("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(calendarDaysInclusive("9999-12-31")).toEqual(["9999-12-31"]);
    for (const [start, end] of [["2028-02-30", "2028-03-01"], ["2026-12-30", "2026-12-29"], ["2028-01-01", "2029-01-01"]] as const) {
      expect(calendarDaysInclusive(start, end)).toEqual([]);
      expect(remainingOnRange(service, start, end)).toBe(true);
      expect(journeyRangeIsFull(demoContext, service.id, start, end, store)).toBe(true);
    }
  });

  it("keeps a later cookie-only booking when a vacation hold is rechecked", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    const serviceId = "5e601001-0000-4000-a000-00000000000d";
    setServiceAvailablePerDay(demoContext, serviceId, 1, store);
    syncEmbedCatalogFromStore(demoContext, store);
    rememberDemoDailyBooking(serviceId, "2026-12-23", "cookie-later");
    holdEmbedBooking({
      id: "LMN-RANGE",
      serviceId,
      date: "2026-12-22",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      returnDate: "2026-12-24",
      state: "pending_payment",
    });
    const service = getSavedEmbedService(serviceId)!;
    expect(remainingOnDay(service, "2026-12-23", "LMN-RANGE")).toBe(0);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-23", store, "LMN-RANGE")).toBe(true);
    setServiceAvailablePerDay(demoContext, serviceId, 2, store);
    expect(remainingOnDay(service, "2026-12-23")).toBe(0);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-23", store)).toBe(true);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-23", store, "LMN-RANGE")).toBe(false);
  });

  it("keeps a later cookie-only booking beside a restored vacation", () => {
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    const serviceId = "5e601001-0000-4000-a000-00000000000d";
    holdEmbedBooking({
      id: "LMN-TOUR05",
      serviceId,
      date: "2026-12-28",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Riley Family",
      email: "riley.family@example.test",
      pickupHotel: "Harbor Hotel",
      returnDate: "2026-12-30",
      journeyAnswers: {
        "Family size": "4 travelers",
        "Pickup hotel": "Harbor Hotel",
      },
      state: "confirmed",
    });
    restoreEmbedBookings(store);
    setServiceAvailablePerDay(demoContext, serviceId, 2, store);
    rememberDemoDailyBooking(serviceId, "2026-12-29", "cookie-later-restored");
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-28", store)).toBe(false);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-29", store)).toBe(true);
  });
});
