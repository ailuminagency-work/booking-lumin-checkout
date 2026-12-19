import type { Service } from "@lumin/contracts";
import {
  getService,
  serviceAvailablePerDay,
  serviceImage,
  setServiceAvailablePerDay,
  setServiceImage,
} from "../data/api";
import { DEMO_TENANT_ID, demoContext, type PortalStore } from "../data/mockTenant";

const SNAPSHOT_KEY = "lumin.demo.portal-services.v1";

interface DemoPortalSnapshot {
  services: Service[];
  images: Record<string, string>;
  availability: Record<string, number>;
}

let restoring = false;
let watching = false;
let holdingSaves = false;

/** Keep a reload from rewriting the saved catalog before created services are restored. */
export function holdDemoPortalSaves(hold: boolean): void {
  holdingSaves = hold;
}

function readSnapshot(): DemoPortalSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DemoPortalSnapshot>;
    if (!Array.isArray(parsed.services)) return null;
    return {
      services: parsed.services.filter((service) => service && service.tenantId === DEMO_TENANT_ID && typeof service.id === "string"),
      images: parsed.images && typeof parsed.images === "object" ? parsed.images : {},
      availability: parsed.availability && typeof parsed.availability === "object" ? parsed.availability : {},
    };
  } catch {
    return null;
  }
}

export function saveDemoPortalServices(store: PortalStore): void {
  if (restoring || holdingSaves) return;
  const services = store.services.filter((service) => service.tenantId === DEMO_TENANT_ID);
  const images: Record<string, string> = {};
  const availability: Record<string, number> = {};
  for (const service of services) {
    const image = serviceImage(demoContext, service.id, store);
    if (image) images[service.id] = image;
    const limit = serviceAvailablePerDay(demoContext, service.id, store);
    if (limit != null) availability[service.id] = limit;
  }
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ services, images, availability } satisfies DemoPortalSnapshot));
  } catch {
    // A large image can fill demo storage. The owner page should keep working.
  }
}

/** Put a just-created demo service back after a full reload. */
export function restoreDemoPortalServices(store: PortalStore): void {
  const snapshot = readSnapshot();
  if (!snapshot) return;
  restoring = true;
  try {
    for (const saved of snapshot.services) {
      const current = getService(demoContext, saved.id, store);
      // Seed rows removed by onboarding stay removed. Created services come back.
      if (!current) {
        if (saved.id.startsWith("5e601001-")) continue;
        store.services.push({ ...saved, tenantId: DEMO_TENANT_ID });
      } else {
        current.name = saved.name;
        current.description = saved.description;
        current.basePrice = saved.basePrice;
        current.durationMinutes = saved.durationMinutes;
        current.active = saved.active;
        current.items = saved.items;
        current.addons = saved.addons;
        current.questions = saved.questions;
        current.archetype = saved.archetype;
      }
    }
    for (const [serviceId, image] of Object.entries(snapshot.images)) {
      if (typeof image === "string" && image) setServiceImage(demoContext, serviceId, image, store);
    }
    for (const [serviceId, available] of Object.entries(snapshot.availability)) {
      if (typeof available === "number") setServiceAvailablePerDay(demoContext, serviceId, available, store);
    }
  } finally {
    restoring = false;
  }
}

export function watchDemoPortalServices(store: PortalStore): void {
  if (watching) return;
  watching = true;
  const original = store.notify.bind(store);
  store.notify = () => {
    original();
    saveDemoPortalServices(store);
  };
  saveDemoPortalServices(store);
}
