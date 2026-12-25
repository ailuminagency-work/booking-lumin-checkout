/**
 * Mock resource dataset for the portal's Resources view (via @lumin/resources,
 * a pure reader). Fixed instants keep the availability preview deterministic.
 * The database is authoritative at runtime; this is preview data only.
 */
import { Resource, type ResourceReservation, type ResourceSlot } from "@lumin/resources";
import { DEMO_TENANT_ID } from "./mockTenant";

export const portalResources: Resource[] = [
  {
    id: "res-crew-a",
    tenantId: DEMO_TENANT_ID,
    name: "Field crew",
    kind: "crew",
    mode: "pooled",
    capacity: 3,
    active: true,
  },
  {
    id: "res-bay-1",
    tenantId: DEMO_TENANT_ID,
    name: "Service bay 1",
    kind: "equipment",
    mode: "exclusive",
    capacity: 1,
    active: true,
  },
  {
    id: "res-van-1",
    tenantId: DEMO_TENANT_ID,
    name: "Cargo van",
    kind: "vehicle",
    mode: "exclusive",
    capacity: 1,
    active: true,
  },
];

/** The slot the Resources view previews availability for. */
export const SAMPLE_SLOT: ResourceSlot = {
  start: "2026-09-08T15:00:00.000Z",
  end: "2026-09-08T16:00:00.000Z",
};

export const SAMPLE_NOW = "2026-09-08T12:00:00.000Z";

const farFuture = "2027-01-01T00:00:00.000Z";

/**
 * Active holds over the sample slot: one crew unit and the single bay are taken,
 * so the preview shows crew 2/3 and bay 0/1 (fully booked), van 1/1 (free).
 */
export const portalReservations: ResourceReservation[] = [
  {
    id: "rr-crew-1",
    tenantId: DEMO_TENANT_ID,
    resourceId: "res-crew-a",
    bookingId: "seed-portal-crew",
    slotStart: SAMPLE_SLOT.start,
    slotEnd: SAMPLE_SLOT.end,
    status: "held",
    expiresAt: farFuture,
  },
  {
    id: "rr-bay-1",
    tenantId: DEMO_TENANT_ID,
    resourceId: "res-bay-1",
    bookingId: "seed-portal-bay",
    slotStart: SAMPLE_SLOT.start,
    slotEnd: SAMPLE_SLOT.end,
    status: "consumed",
    expiresAt: farFuture,
  },
];

export interface DemoResource {
  resource: Resource;
  serviceIds: string[];
}

const registerKey = (tenantId: string) => "lumin.demo.resources.v1:" + tenantId;

export function resourceRegister(tenantId: string): DemoResource[] {
  const raw = localStorage.getItem(registerKey(tenantId));
  if (raw === null) return portalResources.filter(r => r.tenantId === tenantId).map(resource => ({resource, serviceIds: []}));
  const rows: DemoResource[] = JSON.parse(raw);
  const seen = new Set<string>();
  return rows.map(row => {
    const resource = Resource.parse(row.resource);
    if (resource.tenantId !== tenantId || seen.has(resource.id) || !Array.isArray(row.serviceIds) ||
        row.serviceIds.some(id => typeof id !== "string")) throw Error("Invalid resource register");
    seen.add(resource.id);
    return { resource, serviceIds: [...new Set(row.serviceIds)] };
  });
}

/** A broken local register must not block the service page or expose another tenant's entries. */
export function readDemoResources(tenantId: string): DemoResource[] {
  try { return resourceRegister(tenantId); } catch { return []; }
}

export function saveDemoResource(tenantId: string, before: DemoResource[], entry: DemoResource): DemoResource[] {
  const rows = resourceRegister(tenantId);
  if (JSON.stringify(rows) !== JSON.stringify(before)) throw Error("Resource register changed");
  const index = rows.findIndex(row => row.resource.id === entry.resource.id);
  if (entry.resource.tenantId !== tenantId) throw Error("Wrong workspace");
  rows[index === -1 ? rows.length : index] = entry;
  const body = JSON.stringify(rows);
  localStorage.setItem(registerKey(tenantId), body);
  if (localStorage.getItem(registerKey(tenantId)) !== body) throw Error("Could not verify resource");
  return rows;
}
