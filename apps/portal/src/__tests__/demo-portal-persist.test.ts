import { afterEach, describe, expect, it, vi } from "vitest";
import { createService, getCheckoutSettings, getTenant, listServices, serviceAvailablePerDay, serviceImage, setServiceAvailablePerDay, setServiceImage, updateCheckoutSettings, updateTenantSettings } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import { restoreDemoPortalServices, saveDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

afterEach(() => {
  localStorage.clear();
});

describe("demo portal service persistence", () => {
  it("restores a created service, image, and daily availability after the in-memory store is replaced", () => {
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    const saved = createService(
      demoContext,
      {
        name: "Interior Detail",
        description: "Vacuum, wipe, and glass.",
        basePrice: 14500,
        durationMinutes: 60,
        addons: [],
        questions: [],
      },
      store,
    );
    setServiceImage(demoContext, saved.id, PIXEL, store);
    setServiceAvailablePerDay(demoContext, saved.id, 2, store);
    saveDemoPortalServices(store);

    const reloaded = createStore();
    applyDemoServiceScope(reloaded, "car-detailing");
    expect(listServices(demoContext, reloaded).some((service) => service.name === "Interior Detail")).toBe(false);
    restoreDemoPortalServices(reloaded);
    const restored = listServices(demoContext, reloaded).find((service) => service.id === saved.id);
    expect(restored?.name).toBe("Interior Detail");
    expect(restored?.durationMinutes).toBe(60);
    expect(serviceImage(demoContext, saved.id, reloaded)).toBe(PIXEL);
    expect(serviceAvailablePerDay(demoContext, saved.id, reloaded)).toBe(2);
    applyDemoServiceScope(reloaded, "car-detailing");
    expect(listServices(demoContext, reloaded).some((service) => service.id === saved.id)).toBe(true);
  });

  it("restores the saved business name after the in-memory store is replaced", () => {
    const store = createStore();
    updateTenantSettings(demoContext, { name: "Persist Check Co" }, store);
    saveDemoPortalServices(store);

    const reloaded = createStore();
    expect(getTenant(demoContext, reloaded).name).toBe("Demo Services Co");
    restoreDemoPortalServices(reloaded);
    expect(getTenant(demoContext, reloaded).name).toBe("Persist Check Co");
  });

  it("keeps the other branding fields when one saved field is blank", () => {
    const store = createStore();
    updateCheckoutSettings(demoContext, { businessName: "Brand Persist Co", logoText: "", accentColor: "#224466" }, store);
    saveDemoPortalServices(store);

    const reloaded = createStore();
    restoreDemoPortalServices(reloaded);
    const checkout = getCheckoutSettings(demoContext, reloaded);
    expect(checkout.businessName).toBe("Brand Persist Co");
    expect(checkout.logoText).toBe("");
    expect(checkout.accentColor).toBe("#224466");
  });
});
