import { afterEach, describe, expect, it } from "vitest";
import { holdEmbedBooking } from "../demo-embed/catalog";
import { createStore, demoContext } from "../data/mockTenant";
import { listBookings, listCustomers } from "../data/api";
import { restoreEmbedBookings } from "../demo-onboarding/demoEmbedBookings";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";

afterEach(() => {
  localStorage.clear();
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
});
