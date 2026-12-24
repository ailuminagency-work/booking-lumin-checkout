import { afterEach, describe, expect, it } from "vitest";
import { createDemoBooking, getBooking, listBookings, listCustomers, transitionBooking } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import { restoreDemoPanelBookings } from "../demo-onboarding/demoPanelBookings";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";

afterEach(() => {
  localStorage.clear();
});

describe("demo panel booking restore", () => {
  it("puts a Book this day reservation back on bookings and customers after reload", () => {
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    const service = store.services.find((row) => row.name === "Premium Detail Package");
    expect(service).toBeTruthy();
    const created = createDemoBooking(demoContext, service!.id, "2026-09-08", store);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const reloaded = createStore();
    applyDemoServiceScope(reloaded, "car-detailing");
    expect(listBookings(demoContext, {}, reloaded).some((booking) => booking.reference === created.booking.reference)).toBe(false);
    restoreDemoPanelBookings(reloaded);
    expect(listBookings(demoContext, {}, reloaded).some((booking) => booking.reference === created.booking.reference)).toBe(true);
    expect(listCustomers(demoContext, reloaded).some((customer) => customer.details.email === "guest@example.test")).toBe(true);
    expect(reloaded.events.some((event) => event.name === "booking.confirmed" && event.data.reference === created.booking.reference)).toBe(true);
  });

  it("refuses Book this day on a closed date", () => {
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    const service = store.services.find((row) => row.name === "Premium Detail Package");
    expect(service).toBeTruthy();
    const created = createDemoBooking(demoContext, service!.id, "2026-09-07", store);
    expect(created).toEqual({ ok: false, message: "This day is closed." });
  });

  it("keeps a later cancel on a Book this day reservation after reload", () => {
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    const service = store.services.find((row) => row.name === "Premium Detail Package");
    expect(service).toBeTruthy();
    const created = createDemoBooking(demoContext, service!.id, "2026-09-08", store);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    transitionBooking(demoContext, created.booking.id, "cancelled", "Owner cancelled", store);

    const reloaded = createStore();
    applyDemoServiceScope(reloaded, "car-detailing");
    restoreDemoPanelBookings(reloaded);
    expect(getBooking(demoContext, created.booking.id, reloaded)?.state).toBe("cancelled");
    expect(reloaded.events.some((event) => event.name === "booking.confirmed" && event.data.reference === created.booking.reference)).toBe(true);
    expect(reloaded.events.some((event) => event.name === "booking.cancelled" && event.data.reference === created.booking.reference)).toBe(true);
  });
});
