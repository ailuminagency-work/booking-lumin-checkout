import { afterEach, describe, expect, it } from "vitest";
import { holdEmbedBooking } from "../demo-embed/catalog";
import { createStore, demoContext } from "../data/mockTenant";
import { journeyDayIsFull, listBookings, listCustomers, setServiceAvailablePerDay, transitionBooking } from "../data/api";
import { restoreEmbedBookings } from "../demo-onboarding/demoEmbedBookings";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";
import { resetDemoDailyBookingMemory } from "../demo-onboarding/dailyAvailabilityShare";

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
    transitionBooking(demoContext, booking!.id, "cancelled", "Owner cancelled", store);

    const reloaded = createStore();
    applyDemoServiceScope(reloaded, "pressure-washing");
    restoreEmbedBookings(reloaded);
    expect(listBookings(demoContext, {}, reloaded).find((row) => row.reference === "LMN-TEST04")?.state).toBe("cancelled");
  });
});
