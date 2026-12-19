import { afterEach, describe, expect, it, vi } from "vitest";
import { createService, listServices, serviceImage, setServiceActive, setServiceImage } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import { listSavedEmbedServices, publishEmbedService, syncEmbedCatalogFromStore, type SavedEmbedService } from "../demo-embed/catalog";
import { saveDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

function savedCard(id: string): SavedEmbedService {
  return {
    id,
    savedAt: "2026-12-18T12:00:00.000Z",
    businessName: "Demo Services Co",
    currency: "USD",
    timezone: "America/Chicago",
    availablePerDay: 2,
    draft: {
      title: "Interior Detail",
      groups: [
        {
          id: "base",
          name: "Service options",
          mode: "one",
          items: [
            {
              id: "opt-interior",
              name: "Interior Detail",
              description: "Vacuum, wipe, and glass.",
              pricing: "paid",
              price: "145",
              plan: "month",
              image: PIXEL,
              discount: false,
              was: "",
              cap: "",
              state: "active",
              start: "",
              end: "",
              remaining: true,
              hide: false,
              durationMinutes: "60",
              needsStaff: true,
              unitsUsed: "1",
              min: "1",
              max: "",
              only: "",
            },
            {
              id: "opt-plus",
              name: "Interior Plus",
              description: "Adds leather care.",
              pricing: "paid",
              price: "190",
              plan: "month",
              image: "",
              discount: false,
              was: "",
              cap: "",
              state: "active",
              start: "",
              end: "",
              remaining: true,
              hide: false,
              durationMinutes: "90",
              needsStaff: true,
              unitsUsed: "1",
              min: "1",
              max: "",
              only: "",
            },
          ],
        },
        { id: "extra", name: "Add-ons", mode: "many", items: [] },
      ],
      questions: [],
      photoPrompt: "Upload a photo",
      photoRequired: false,
      notesLabel: "Notes",
      resource: "staff",
      staff: "2",
      slots: "1",
      overrides: [],
      layout: ["image", "name", "price", "description"],
      enabled: {
        image: true,
        price: true,
        description: true,
        extras: true,
        questions: true,
        request: false,
        notes: false,
      },
    },
  };
}

describe("embed catalog sync", () => {
  it("keeps the saved card when an inactive service is turned back on", () => {
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    const created = createService(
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
    setServiceImage(demoContext, created.id, PIXEL, store);
    publishEmbedService(savedCard(created.id));
    syncEmbedCatalogFromStore(demoContext, store);
    setServiceActive(demoContext, created.id, false, store);
    syncEmbedCatalogFromStore(demoContext, store);
    expect(listSavedEmbedServices().some((row) => row.id === created.id)).toBe(false);
    setServiceActive(demoContext, created.id, true, store);
    syncEmbedCatalogFromStore(demoContext, store);
    const restored = listSavedEmbedServices().find((row) => row.id === created.id);
    expect(restored?.draft.groups[0]?.items.map((item) => item.name)).toEqual(["Interior Detail", "Interior Plus"]);
    expect(restored?.draft.groups[0]?.items[0]?.image).toBe(PIXEL);
    expect(serviceImage(demoContext, created.id, store)).toBe(PIXEL);
    expect(listServices(demoContext, store).some((service) => service.id === created.id && service.active)).toBe(true);
  });

  it("does not throw when the demo snapshot cannot be written", () => {
    const store = createStore();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => saveDemoPortalServices(store)).not.toThrow();
  });
});
