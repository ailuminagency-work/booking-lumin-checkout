import { afterEach, describe, expect, it, vi } from "vitest";
import { createService, listServices, serviceImage, setServiceActive, setServiceImage } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import {
  latestSavedEmbedService,
  listSavedEmbedServices,
  loadSharedEmbedCatalog,
  publishEmbedService,
  resetDemoEmbedCatalogMemory,
  syncEmbedCatalogFromStore,
  type SavedEmbedService,
} from "../demo-embed/catalog";
import { clearEmbedCatalogShare, publishEmbedCatalogShare } from "../demo-embed/catalogShare";
import { saveDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

afterEach(() => {
  localStorage.clear();
  resetDemoEmbedCatalogMemory();
  clearEmbedCatalogShare();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as { __luminAllowEmbedShareFetch?: boolean }).__luminAllowEmbedShareFetch;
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

  it("keeps a cookie catalog when the local share file is missing", async () => {
    const service = savedCard("svc-interior");
    publishEmbedCatalogShare({ latestId: service.id, services: [service] });
    localStorage.clear();
    resetDemoEmbedCatalogMemory();
    (globalThis as { __luminAllowEmbedShareFetch?: boolean }).__luminAllowEmbedShareFetch = true;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    await expect(loadSharedEmbedCatalog()).resolves.toBe(true);
    expect(latestSavedEmbedService()?.draft.title).toBe("Interior Detail");
    expect(latestSavedEmbedService()?.draft.groups[0]?.items[0]?.image).toBe(PIXEL);
  });

  it("clears checkout when the owner publishes an empty share", async () => {
    const service = savedCard("svc-interior");
    publishEmbedService(service);
    (globalThis as { __luminAllowEmbedShareFetch?: boolean }).__luminAllowEmbedShareFetch = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ latestId: null, services: [] }), { status: 200 })),
    );
    clearEmbedCatalogShare();
    await expect(loadSharedEmbedCatalog()).resolves.toBe(false);
    expect(listSavedEmbedServices()).toEqual([]);
  });

  it("keeps the newer in-memory card when an older catalog is still stored", async () => {
    const previous = savedCard("svc-previous");
    previous.draft.title = "Previous Detail";
    publishEmbedService(previous);
    const next = savedCard("svc-interior");
    next.draft.groups[0]!.items[0]!.image = `data:image/jpeg;base64,${"B".repeat(200)}`;
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (String(key) === "lumin.demo.embed-catalog.v1") throw new Error("quota");
      write.call(this, key, value);
    });
    publishEmbedService(next);
    expect(latestSavedEmbedService()?.id).toBe("svc-interior");
    expect(latestSavedEmbedService()?.draft.groups[0]?.items[0]?.image).toContain("data:image/jpeg");
  });

  it("still shows a large saved catalog when checkout storage is full", async () => {
    const service = savedCard("svc-interior");
    service.draft.groups[0]!.items[0]!.image = `data:image/jpeg;base64,${"A".repeat(200)}`;
    (globalThis as { __luminAllowEmbedShareFetch?: boolean }).__luminAllowEmbedShareFetch = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ latestId: service.id, services: [service] }), { status: 200 })),
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key) => {
      if (String(key).startsWith("lumin.demo.embed-")) throw new Error("quota");
    });
    await expect(loadSharedEmbedCatalog()).resolves.toBe(true);
    expect(latestSavedEmbedService()?.draft.groups[0]?.items[0]?.image).toContain("data:image/jpeg");
  });
});
