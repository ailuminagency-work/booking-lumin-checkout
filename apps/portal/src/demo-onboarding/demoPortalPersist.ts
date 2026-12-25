import type { Service, Tenant } from "@lumin/contracts";
import {
  getCheckoutSettings,
  getService,
  getTenant,
  serviceAvailablePerDay,
  serviceImage,
  setServiceAvailablePerDay,
  setServiceImage,
} from "../data/api";
import { DEMO_TENANT_ID, demoContext, type CheckoutSettings, type PortalStore } from "../data/mockTenant";

const SNAPSHOT_KEY = "lumin.demo.portal-services.v1";

interface DemoPortalSnapshot {
  services: Service[];
  images: Record<string, string>;
  availability: Record<string, number>;
  tenant?: Pick<Tenant, "name" | "timezone" | "currency">;
  checkout?: Pick<CheckoutSettings, "businessName" | "logoText" | "accentColor">;
}

let restoring = false;
const watched = new WeakSet<PortalStore>();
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
      tenant: parsed.tenant,
      checkout: parsed.checkout,
    };
  } catch {
    return null;
  }
}

/** The demo store still updates if the browser refuses the snapshot. Check the exact fields before confirming persistence. */
export function demoProfileSaved(tenant: Tenant): boolean {
  if (tenant.id !== DEMO_TENANT_ID) return false;
  const saved = readSnapshot()?.tenant;
  return !!saved && saved.name === tenant.name && saved.timezone === tenant.timezone && saved.currency === tenant.currency;
}

export function demoServiceImageSaved(serviceId: string, image: string): boolean {
  return readSnapshot()?.images[serviceId] === image;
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
  const tenant = getTenant(demoContext, store);
  const checkout = getCheckoutSettings(demoContext, store);
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
      services,
      images,
      availability,
      tenant: { name: tenant.name, timezone: tenant.timezone, currency: tenant.currency },
      checkout: { businessName: checkout.businessName, logoText: checkout.logoText, accentColor: checkout.accentColor },
    } satisfies DemoPortalSnapshot));
  } catch {
    // A large image can fill demo storage. The owner page should keep working.
  }
}

function isValidTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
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
    if (snapshot.tenant && typeof snapshot.tenant.name === "string" && snapshot.tenant.name.trim() &&
        typeof snapshot.tenant.currency === "string" && /^[A-Z]{3}$/.test(snapshot.tenant.currency) &&
        typeof snapshot.tenant.timezone === "string" && isValidTimezone(snapshot.tenant.timezone)) {
      const tenant = getTenant(demoContext, store);
      tenant.name = snapshot.tenant.name;
      tenant.timezone = snapshot.tenant.timezone;
      tenant.currency = snapshot.tenant.currency;
    }
    if (snapshot.checkout) {
      const checkout = getCheckoutSettings(demoContext, store);
      // Each branding field can be cleared on its own. A blank value is still a saved choice.
      if (typeof snapshot.checkout.businessName === "string") checkout.businessName = snapshot.checkout.businessName;
      if (typeof snapshot.checkout.logoText === "string") checkout.logoText = snapshot.checkout.logoText;
      if (typeof snapshot.checkout.accentColor === "string") checkout.accentColor = snapshot.checkout.accentColor;
    }
  } finally {
    restoring = false;
  }
}

export function watchDemoPortalServices(store: PortalStore): void {
  if (watched.has(store)) return;
  watched.add(store);
  const original = store.notify.bind(store);
  store.notify = () => {
    original();
    saveDemoPortalServices(store);
  };
  saveDemoPortalServices(store);
}
