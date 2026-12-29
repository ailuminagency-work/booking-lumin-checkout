import { DEMO_TENANT_ID, type PortalStore } from "../data/mockTenant";
import { allowedDemoServiceNames } from "./choice";

/**
 * Keep only the demo tenant services that belong to the chosen type.
 * Other tenants stay intact so isolation checks still have their rows.
 */
const DEMO_SEED_SERVICE_ID = /^5e601001-/;

export function applyDemoServiceScope(store: PortalStore, serviceKey: string): void {
  const allowed = allowedDemoServiceNames(serviceKey);
  const keepIds = new Set(
    store.services
      .filter(
        (service) =>
          service.tenantId !== DEMO_TENANT_ID ||
          allowed.has(service.name) ||
          !DEMO_SEED_SERVICE_ID.test(service.id),
      )
      .map((service) => service.id),
  );
  store.services = store.services.filter((service) => keepIds.has(service.id));
  store.bookings = store.bookings.filter(
    (booking) => booking.tenantId !== DEMO_TENANT_ID || keepIds.has(booking.selection.serviceId),
  );
  const remainingEmails = new Set(
    store.bookings
      .filter((booking) => booking.tenantId === DEMO_TENANT_ID)
      .map((booking) => booking.customer.email),
  );
  store.customers = store.customers.filter(
    (customer) => customer.tenantId !== DEMO_TENANT_ID || remainingEmails.has(customer.details.email),
  );
  store.rules = store.rules.filter(
    (rule) =>
      rule.tenantId !== DEMO_TENANT_ID || rule.serviceId === null || keepIds.has(rule.serviceId),
  );
  store.overrides = store.overrides.filter(
    (override) =>
      override.tenantId !== DEMO_TENANT_ID ||
      override.serviceId === null ||
      keepIds.has(override.serviceId),
  );
  store.notify();
}
