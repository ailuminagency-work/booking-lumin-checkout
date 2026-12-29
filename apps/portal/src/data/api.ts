/**
 * Tenant-scoped data access for the Business Portal.
 *
 * EVERY function requires a TenantContext and filters by ctx.tenantId. This
 * mirrors the future RLS-backed API exactly: in production the DATABASE is
 * the real security boundary (deny-by-default RLS, Security Invariant 4) —
 * the filtering here is a convenience layer that keeps the UI honest about
 * tenant scoping, never the enforcement mechanism itself.
 *
 * All money math is integer minor units; formatting goes through
 * contracts' formatMoney only.
 */

import {
  BOOKING_TRANSITIONS,
  BookingError,
  TenancyError,
  money,
} from "@lumin/contracts";
import { listTemplates } from "@lumin/templates";
import type {
  AuditEvent,
  AvailabilityOverride,
  AvailabilityRule,
  BookingRecord,
  BookingState,
  BookingStateChange,
  IntegrationConnection,
  Money,
  SchedulingPolicy,
  Service,
  Tenant,
  TenantContext,
} from "@lumin/contracts";
import type { CheckoutSettings, CustomerRecord, PortalStore, TenantMember } from "./mockTenant";
import { DAY_MS, appStore } from "./mockTenant";
import { publishDemoDailyLimit, readDemoDailyShare, releaseDemoDailyBooking, rememberDemoDailyBooking } from "../demo-onboarding/dailyAvailabilityShare";
import { calendarDaysInclusive, journeyBookingCountedInShare, journeyBookingsOnDay, rememberDemoBookingEvents, syncJourneyBooking } from "../demo-onboarding/demoJourney";
import { rememberDemoPanelBooking, syncDemoPanelBooking } from "../demo-onboarding/demoPanelBookings";
import { bookingHoldsDay, bookingsOnDay, embedBookingReferences, getEmbedBooking, syncEmbedBookingState } from "../demo-embed/catalog";

interface TenantScoped {
  tenantId: string;
}

function scoped<T extends TenantScoped>(ctx: TenantContext, rows: readonly T[]): T[] {
  return rows.filter((r) => r.tenantId === ctx.tenantId);
}

/* ------------------------------------------------------------------ */
/* Tenant & settings                                                   */
/* ------------------------------------------------------------------ */

export function getTenant(ctx: TenantContext, store: PortalStore = appStore): Tenant {
  const tenant = store.tenants.find((t) => t.id === ctx.tenantId);
  if (!tenant) throw new TenancyError("TENANT_MISMATCH", "No such tenant in context");
  return tenant;
}

export function updateTenantSettings(
  ctx: TenantContext,
  patch: Partial<Pick<Tenant, "name" | "timezone" | "currency">>,
  store: PortalStore = appStore,
): Tenant {
  const tenant = getTenant(ctx, store);
  Object.assign(tenant, patch);
  store.events.push({
    id: `evt-${store.getVersion()}-${store.events.length}`,
    tenantId: ctx.tenantId,
    name: "tenant.settings_updated",
    data: { fields: Object.keys(patch) },
    at: store.now,
  });
  store.notify();
  return tenant;
}

export function listMembers(ctx: TenantContext, store: PortalStore = appStore): TenantMember[] {
  return scoped(ctx, store.members);
}

/* ------------------------------------------------------------------ */
/* Services                                                            */
/* ------------------------------------------------------------------ */

export function listServices(ctx: TenantContext, store: PortalStore = appStore): Service[] {
  return scoped(ctx, store.services);
}

export function getService(ctx: TenantContext, serviceId: string, store: PortalStore = appStore): Service | null {
  return scoped(ctx, store.services).find((s) => s.id === serviceId) ?? null;
}

export function setServiceActive(
  ctx: TenantContext,
  serviceId: string,
  active: boolean,
  store: PortalStore = appStore,
): void {
  const service = getService(ctx, serviceId, store);
  if (!service) return;
  service.active = active;
  store.notify();
}

const serviceImages = new WeakMap<PortalStore, Map<string, string>>();
const serviceDailyAvailability = new WeakMap<PortalStore, Map<string, number>>();

function listingMap<T>(maps: WeakMap<PortalStore, Map<string, T>>, store: PortalStore): Map<string, T> {
  const existing = maps.get(store);
  if (existing) return existing;
  const created = new Map<string, T>();
  maps.set(store, created);
  return created;
}

function listingKey(tenantId: string, serviceId: string): string {
  return `${tenantId}:${serviceId}`;
}

export function serviceImage(ctx: TenantContext, serviceId: string, store: PortalStore = appStore): string | null {
  return listingMap(serviceImages, store).get(listingKey(ctx.tenantId, serviceId)) ?? null;
}

export function setServiceImage(
  ctx: TenantContext,
  serviceId: string,
  image: string,
  store: PortalStore = appStore,
): void {
  if (!getService(ctx, serviceId, store)) return;
  const images = listingMap(serviceImages, store);
  const key = listingKey(ctx.tenantId, serviceId);
  if (image) images.set(key, image);
  else images.delete(key);
  store.notify();
}

/** Daily booking cap from the pricing builder, or from the services list. Null when none is set. */
export function serviceAvailablePerDay(
  ctx: TenantContext,
  serviceId: string,
  store: PortalStore = appStore,
): number | null {
  return listingMap(serviceDailyAvailability, store).get(listingKey(ctx.tenantId, serviceId)) ?? null;
}

export function setServiceAvailablePerDay(
  ctx: TenantContext,
  serviceId: string,
  available: number | null,
  store: PortalStore = appStore,
): void {
  const service = getService(ctx, serviceId, store);
  if (!service) return;
  const availability = listingMap(serviceDailyAvailability, store);
  const key = listingKey(ctx.tenantId, serviceId);
  const cleared = available == null || !Number.isFinite(available) || available < 0;
  if (cleared) availability.delete(key);
  else availability.set(key, Math.round(available));
  // The running demo portal uses appStore. Checkout reads this count from the cookie.
  if (store === appStore) {
    const otherLimits: Record<string, number> = {};
    for (const row of listServices(ctx, store)) {
      if (row.id === serviceId) continue;
      const limit = serviceAvailablePerDay(ctx, row.id, store);
      if (limit != null) otherLimits[row.name] = limit;
    }
    publishDemoDailyLimit(service.name, cleared ? null : Math.round(available), otherLimits);
  }
  store.notify();
}

const DAY_BOOKING_STATES = new Set(["pending_payment", "confirmed", "completed"]);

function localDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function zonedUtc(day: string, timeZone: string, minuteOfDay: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const wall = Date.UTC(year!, month! - 1, date!, 0, 0, 0) + minuteOfDay * 60_000;
  const offset = (utc: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(utc));
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    let hour = value("hour");
    if (hour === 24) hour = 0;
    const asUtc = Date.UTC(value("year"), value("month") - 1, value("day"), hour, value("minute"), value("second"));
    return asUtc - utc;
  };
  let utc = wall - offset(wall);
  utc = wall - offset(utc);
  return new Date(utc).toISOString();
}

/** Bookings that still use a day's availability for this service. */
export function serviceBookingsOnDay(
  ctx: TenantContext,
  serviceId: string,
  day: string,
  store: PortalStore = appStore,
): BookingRecord[] {
  const tenant = getTenant(ctx, store);
  return scoped(ctx, store.bookings).filter(
    (booking) =>
      booking.selection.serviceId === serviceId &&
      DAY_BOOKING_STATES.has(booking.state) &&
      localDay(booking.slotStart, tenant.timezone) === day,
  );
}

export function serviceDayIsFull(
  ctx: TenantContext,
  serviceId: string,
  day: string,
  store: PortalStore = appStore,
): boolean {
  const limit = serviceAvailablePerDay(ctx, serviceId, store);
  if (limit == null) return false;
  return serviceBookingsOnDay(ctx, serviceId, day, store).length >= limit;
}

/**
 * Journey bookings and customer checkout share one daily count.
 * Checkout writes the host cookie because it cannot read the portal store.
 * Journey bookings already in that cookie are not counted twice.
 */
export function journeyDayIsFull(
  ctx: TenantContext,
  serviceId: string,
  day: string,
  store: PortalStore = appStore,
  exceptId?: string,
): boolean {
  const limit = serviceAvailablePerDay(ctx, serviceId, store);
  if (limit == null) return false;
  const journey = journeyBookingsOnDay(serviceId, day).filter(
    (row) => row.bookingId !== exceptId && row.reference !== exceptId,
  );
  const journeyIds = new Set(journey.map((row) => row.bookingId));
  const embedRefs = embedBookingReferences();
  // Restored customer bookings are already in the checkout cookie. Count them once.
  const portalOnly = serviceBookingsOnDay(ctx, serviceId, day, store).filter(
    (booking) =>
      booking.id !== exceptId &&
      booking.reference !== exceptId &&
      !journeyIds.has(booking.id) &&
      !embedRefs.has(booking.reference),
  ).length;
  const journeyRefs = new Set(journey.map((row) => row.reference));
  // A restored customer booking is already a journey record. Count that reservation once.
  const embedHeld = bookingsOnDay(serviceId, day, exceptId).filter((row) => !journeyRefs.has(row.id));
  let shared = readDemoDailyShare().booked[`${serviceId}:${day}`] ?? 0;
  const ownEmbed = exceptId ? getEmbedBooking(exceptId) : null;
  // The hold counts the shared cookie only on its start day.
  if (ownEmbed && bookingHoldsDay(ownEmbed) && ownEmbed.serviceId === serviceId && ownEmbed.date === day) {
    shared = Math.max(0, shared - 1);
  }
  // Journey bookings increment the shared cookie only on the start day.
  const countedInShare = journey.filter((row) => row.dailyCounted && row.date === day).length;
  const checkoutOnly = Math.max(0, shared - countedInShare - embedHeld.filter((row) => row.date === day).length);
  return portalOnly + checkoutOnly + journey.length + embedHeld.length >= limit;
}

/** True when any day from start through end is at its daily limit. */
export function journeyRangeIsFull(
  ctx: TenantContext,
  serviceId: string,
  start: string,
  end: string | undefined,
  store: PortalStore = appStore,
  exceptId?: string,
): boolean {
  const days = calendarDaysInclusive(start, end);
  return !days.length || days.some((day) =>
    journeyDayIsFull(ctx, serviceId, day, store, exceptId),
  );
}

/** Round an integer amount at a basis-point rate, resolving halves away from zero. */
export function roundBasisPoints(amount: number, rate: number): number {
  const product = amount * rate;
  const remainder = product % 10000;
  return Math.trunc(product / 10000) + (remainder >= 5000 ? 1 : remainder <= -5000 ? -1 : 0);
}

export type DemoBookingResult = { ok: true; booking: BookingRecord } | { ok: false; message: string };

/** A closed override, or a weekday with no window, cannot take a Book this day reservation. */
export function demoBookingDayClosed(
  ctx: TenantContext,
  serviceId: string,
  day: string,
  store: PortalStore = appStore,
): boolean {
  const overrides = store.overrides.filter(
    (row) => row.tenantId === ctx.tenantId && row.date === day && (row.serviceId == null || row.serviceId === serviceId),
  );
  if (overrides.some((row) => row.kind === "closed")) return true;
  if (overrides.length > 0) return false;
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return !store.rules.some(
    (rule) => rule.tenantId === ctx.tenantId && rule.weekday === weekday && (rule.serviceId == null || rule.serviceId === serviceId),
  );
}

/**
 * Record a demo booking in this workspace. A day that has reached the
 * service's daily availability cannot take another booking.
 */
export function createDemoBooking(
  ctx: TenantContext,
  serviceId: string,
  day: string,
  store: PortalStore = appStore,
): DemoBookingResult {
  const service = getService(ctx, serviceId, store);
  if (!service) return { ok: false, message: "That service is not in this workspace." };
  if (!service.active) return { ok: false, message: "That service is inactive." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: "Choose a booking day." };
  if (demoBookingDayClosed(ctx, serviceId, day, store)) {
    return { ok: false, message: "This day is closed." };
  }
  if (serviceDayIsFull(ctx, serviceId, day, store)) {
    return { ok: false, message: "This service is fully booked for that day." };
  }
  const tenant = getTenant(ctx, store);
  const slotStart = zonedUtc(day, tenant.timezone, 10 * 60);
  const slotEnd = new Date(Date.parse(slotStart) + service.durationMinutes * 60_000).toISOString();
  const amount = serviceListPriceAmount(service);
  const tax = Math.floor((amount * service.taxRateBp) / 10000);
  const customer = { name: "Demo Guest", email: "guest@example.test" };
  if (!store.customers.some((row) => row.tenantId === ctx.tenantId && row.details.email === customer.email)) {
    store.customers.push({
      id: crypto.randomUUID(),
      tenantId: ctx.tenantId,
      details: customer,
      createdAt: store.now,
    });
  }
  const booking: BookingRecord = {
    id: crypto.randomUUID(),
    tenantId: ctx.tenantId,
    reference: `DEMO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    state: "confirmed",
    selection: { serviceId: service.id, itemQuantities: {}, addonIds: [], answers: {} },
    pricing: {
      lines: [{ code: "base", label: service.name, amount: money(amount, service.currency), quantity: 1 }],
      subtotal: money(amount, service.currency),
      tax: money(tax, service.currency),
      deposit: money(0, service.currency),
      total: money(amount + tax, service.currency),
    },
    slotStart,
    slotEnd,
    customer,
    paymentId: null,
    idempotencyKey: crypto.randomUUID(),
    createdAt: store.now,
    updatedAt: store.now,
  };
  store.bookings.push(booking);
  store.history.set(booking.id, [
    { bookingId: booking.id, from: "draft", to: "pending_payment", at: store.now },
    { bookingId: booking.id, from: "pending_payment", to: "confirmed", at: store.now },
  ]);
  rememberDemoBookingEvents(store, booking);
  rememberDemoPanelBooking(store, booking);
  store.notify();
  return { ok: true, booking };
}

export interface DemoJourneyBookingInput {
  serviceId: string;
  day: string;
  minuteOfDay: number;
  customer: { name: string; email: string; phone?: string };
  addonIds: string[];
  answers: Record<string, { choiceIds: string[]; quantity?: number }>;
  itemQuantities?: Record<string, number>;
  rentalPeriods?: number;
  /** Vacation end day. When set, the booking slot runs through this date. */
  returnDay?: string;
}

export interface JourneyPrice {
  amount: number;
  tax: number;
  deposit: number;
  total: number;
}

/** Price a journey selection the same way the booking engine does. */
export function journeyPrice(
  service: Service,
  answers: DemoJourneyBookingInput["answers"],
  addonIds: string[],
  itemQuantities: Record<string, number>,
  rentalPeriods = 0,
): JourneyPrice {
  let amount = service.basePrice;
  for (const item of service.items) {
    const quantity = itemQuantities[item.id] ?? 0;
    if (quantity > 0) amount += item.unitPrice * quantity;
  }
  for (const addonId of addonIds) {
    amount += service.addons.find((addon) => addon.id === addonId)?.price ?? 0;
  }
  const multipliers: number[] = [];
  for (const question of service.questions) {
    const answer = answers[question.id];
    if (!answer) continue;
    if (question.kind === "quantity") {
      amount += (question.unitPrice ?? 0) * (answer.quantity ?? 0);
      continue;
    }
    for (const choice of question.choices) {
      if (!answer.choiceIds.includes(choice.id)) continue;
      amount += choice.priceDelta;
      if (choice.priceMultiplierBp !== 10000) multipliers.push(choice.priceMultiplierBp);
    }
  }
  let deposit = 0;
  if (service.archetype === "rental" && service.rental && rentalPeriods > 0) {
    amount += service.rental.pricePerPeriod * rentalPeriods;
    deposit = service.rental.depositAmount;
  }
  for (const bp of multipliers) amount = roundBasisPoints(amount, bp);
  const tax = roundBasisPoints(amount, service.taxRateBp);
  return { amount, tax, deposit, total: amount + tax };
}

export function journeyAmount(
  service: Service,
  answers: DemoJourneyBookingInput["answers"],
  addonIds: string[],
  itemQuantities: Record<string, number>,
  rentalPeriods = 0,
): number {
  return journeyPrice(service, answers, addonIds, itemQuantities, rentalPeriods).amount;
}

/** Record a booking the owner completed by following the saved journey. */
export function createDemoJourneyBooking(
  ctx: TenantContext,
  input: DemoJourneyBookingInput,
  store: PortalStore = appStore,
): DemoBookingResult {
  const service = getService(ctx, input.serviceId, store);
  if (!service) return { ok: false, message: "That service is not in this workspace." };
  if (!service.active) return { ok: false, message: "That service is inactive." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) return { ok: false, message: "Choose a booking day." };
  if (!Number.isInteger(input.minuteOfDay) || input.minuteOfDay < 0 || input.minuteOfDay > 23 * 60 + 59) {
    return { ok: false, message: "Choose a booking time." };
  }
  const name = input.customer.name.trim();
  const email = input.customer.email.trim();
  if (!name) return { ok: false, message: "Enter the customer name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Enter a valid customer email." };
  for (const item of service.items) {
    const quantity = input.itemQuantities?.[item.id] ?? 0;
    if (!Number.isInteger(quantity) || quantity < item.minQty || quantity > item.maxQty) {
      return { ok: false, message: `Choose a valid quantity for ${item.name}.` };
    }
  }
  for (const question of service.questions) {
    if (question.kind !== "quantity") continue;
    const quantity = input.answers[question.id]?.quantity;
    if (quantity === undefined) {
      if (question.required) return { ok: false, message: "Answer this question." };
      continue;
    }
    const min = question.minQty ?? 0;
    const max = question.maxQty ?? 10000;
    if (!Number.isInteger(quantity) || quantity < min || quantity > max) {
      return { ok: false, message: `Enter a quantity from ${min} to ${max}.` };
    }
  }
  if (service.archetype === "rental") {
    const periods = input.rentalPeriods;
    const rental = service.rental;
    if (!rental || !Number.isInteger(periods) || periods! < rental.minPeriods || periods! > rental.maxPeriods) {
      return { ok: false, message: "Choose a rental length within this service's limits." };
    }
  } else if (input.rentalPeriods !== undefined) {
    return { ok: false, message: "This service is not a rental." };
  }
  if (input.returnDay !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.returnDay) || input.returnDay < input.day) {
      return { ok: false, message: "Choose a vacation end on or after the start date." };
    }
  }
  const lastDay = input.returnDay && input.returnDay >= input.day ? input.returnDay : input.day;
  if (journeyRangeIsFull(ctx, service.id, input.day, lastDay, store)) {
    return { ok: false, message: "This service is fully booked for that day." };
  }
  const tenant = getTenant(ctx, store);
  const slotStart = zonedUtc(input.day, tenant.timezone, input.minuteOfDay);
  const rentalMinutes = service.archetype === "rental" && service.rental && input.rentalPeriods
    ? service.rental.periodMinutes * input.rentalPeriods
    : service.durationMinutes;
  const endDay = input.returnDay && service.archetype !== "rental" ? input.returnDay : input.day;
  const slotEnd = new Date(Date.parse(zonedUtc(endDay, tenant.timezone, input.minuteOfDay)) + rentalMinutes * 60_000).toISOString();
  const priced = journeyPrice(service, input.answers, input.addonIds, input.itemQuantities ?? {}, input.rentalPeriods ?? 0);
  const amount = priced.amount;
  const tax = priced.tax;
  const customer = {
    name,
    email,
    ...(input.customer.phone?.trim() ? { phone: input.customer.phone.trim() } : {}),
  };
  if (!store.customers.some((row) => row.tenantId === ctx.tenantId && row.details.email === customer.email)) {
    store.customers.push({
      id: crypto.randomUUID(),
      tenantId: ctx.tenantId,
      details: customer,
      createdAt: store.now,
    });
  }
  const booking: BookingRecord = {
    id: crypto.randomUUID(),
    tenantId: ctx.tenantId,
    reference: `LMN-${crypto.randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase()}`,
    state: "confirmed",
    selection: {
      serviceId: service.id,
      itemQuantities: input.itemQuantities ?? {},
      addonIds: input.addonIds,
      answers: input.answers,
      ...(input.rentalPeriods ? { rentalPeriods: input.rentalPeriods } : {}),
    },
    pricing: {
      lines: [{ code: "base", label: service.name, amount: money(amount, service.currency), quantity: 1 }],
      subtotal: money(amount, service.currency),
      tax: money(tax, service.currency),
      deposit: money(priced.deposit, service.currency),
      total: money(amount + tax, service.currency),
    },
    slotStart,
    slotEnd,
    customer,
    paymentId: null,
    idempotencyKey: crypto.randomUUID(),
    createdAt: store.now,
    updatedAt: store.now,
  };
  store.bookings.push(booking);
  store.history.set(booking.id, [
    { bookingId: booking.id, from: "draft", to: "pending_payment", at: store.now },
    { bookingId: booking.id, from: "pending_payment", to: "confirmed", at: store.now },
  ]);
  rememberDemoBookingEvents(store, booking);
  rememberDemoDailyBooking(service.id, input.day, booking.id);
  store.notify();
  return { ok: true, booking };
}

export function setServiceDuration(
  ctx: TenantContext,
  serviceId: string,
  durationMinutes: number,
  store: PortalStore = appStore,
): void {
  const service = getService(ctx, serviceId, store);
  if (!service || !Number.isFinite(durationMinutes)) return;
  service.durationMinutes = Math.max(5, Math.round(durationMinutes));
  store.notify();
}

/** Amount the services list shows and lets the owner edit. Integer minor units. */
export function serviceListPriceAmount(service: Service): number {
  const fixedItems = service.items.filter((item) => !serviceItemCustomerSetsPrice(item.id));
  const mixedCustomerPrice = service.items.length > 0 && fixedItems.length > 0 && fixedItems.length < service.items.length;
  if (mixedCustomerPrice) return Math.min(...fixedItems.map((item) => item.unitPrice));
  return servicePriceFrom(service).amount;
}

/** Update every item that currently shares the starting price. */
function setTiedItemPrices(items: Service["items"], current: number, next: number): void {
  for (const item of items) {
    if (item.unitPrice === current) item.unitPrice = next;
  }
}

/** Update the amount the services list shows. Customer-set prices stay unchanged. */
export function setServiceListPrice(
  ctx: TenantContext,
  serviceId: string,
  amount: number,
  store: PortalStore = appStore,
): void {
  const service = getService(ctx, serviceId, store);
  if (!service || serviceCustomerSetsPrice(serviceId) || !Number.isFinite(amount)) return;
  const next = Math.max(0, Math.round(amount));
  if (next === serviceListPriceAmount(service)) return;
  if (service.archetype === "rental" && service.rental) {
    const periods = Math.max(1, service.rental.minPeriods);
    service.rental.pricePerPeriod = Math.max(0, Math.round(next / periods));
    store.notify();
    return;
  }
  const fixedItems = service.items.filter((item) => !serviceItemCustomerSetsPrice(item.id));
  const mixedCustomerPrice = service.items.length > 0 && fixedItems.length > 0 && fixedItems.length < service.items.length;
  if (mixedCustomerPrice) {
    setTiedItemPrices(fixedItems, Math.min(...fixedItems.map((item) => item.unitPrice)), next);
  } else if (service.archetype === "cart" && service.items.length > 0) {
    const itemMinimum = service.items.reduce((sum, item) => sum + item.minQty * item.unitPrice, 0);
    const minimumOrder = itemMinimum + service.basePrice;
    if (minimumOrder > 0) {
      service.basePrice = Math.max(0, next - itemMinimum);
    } else {
      setTiedItemPrices(service.items, Math.min(...service.items.map((item) => item.unitPrice)), next);
    }
  } else {
    service.basePrice = next;
  }
  store.notify();
}

/**
 * Adopt a ready-made template as a real service for this tenant. Adopting the
 * same template twice re-activates the service it already created.
 */
export function adoptTemplate(
  ctx: TenantContext,
  templateKey: string,
  store: PortalStore = appStore,
): Service | null {
  const template = listTemplates().find((t) => t.key === templateKey);
  if (!template) return null;
  const existing = adoptedTemplateService(ctx, templateKey, store);
  if (existing) {
    existing.active = true;
    store.notify();
    return existing;
  }
  const tenant = getTenant(ctx, store);
  const service = template.build({
    tenantId: ctx.tenantId,
    currency: tenant.currency,
    timezone: tenant.timezone,
  });
  store.services.push(service);
  adoptedMap(store).set(adoptionKey(ctx.tenantId, templateKey), service.id);
  store.notify();
  return service;
}

export interface NewServiceDraft {
  name: string;
  description: string;
  /** Price in integer minor units. */
  basePrice: number;
  durationMinutes: number;
  addons: { id?: string; name: string; price: number }[];
  question?: { prompt: string; answers: { label: string; priceDelta: number }[] };
  questions?: {
    id?: string;
    prompt: string;
    kind: "many" | "one" | "text";
    required?: boolean;
    answers: { id?: string; label: string; priceDelta: number }[];
  }[];
  options?: {
    id?: string;
    name: string;
    description: string;
    price: number;
    minQty?: number;
    maxQty?: number;
    customerSetsPrice?: boolean;
    plan?: "week" | "month" | "year";
  }[];
  customerSetsPrice?: boolean;
  customerSuggestedPrice?: number;
  subscriptionPeriod?: "week" | "month" | "year";
}

const customerSetPrices = new Map<string, true>();
const customerSuggestedPrices = new Map<string, number>();
const customerSetItems = new Set<string>();
const subscriptionPeriods = new Map<string, "week" | "month" | "year">();
const itemSubscriptionPeriods = new Map<string, "week" | "month" | "year">();
type WrittenQuestion = { prompt: string; required: boolean };
type QuestionOrderEntry = { kind: "written"; prompt: string; required: boolean } | { kind: "choice"; id: string };
const writtenQuestions = new Map<string, WrittenQuestion[]>();
const questionOrder = new Map<string, QuestionOrderEntry[]>();
const adoptedTemplates = new WeakMap<PortalStore, Map<string, string>>();

function adoptionKey(tenantId: string, templateKey: string): string {
  return `${tenantId}:${templateKey}`;
}

function adoptedMap(store: PortalStore): Map<string, string> {
  const existing = adoptedTemplates.get(store);
  if (existing) return existing;
  const created = new Map<string, string>();
  adoptedTemplates.set(store, created);
  return created;
}

export function serviceCustomerSetsPrice(serviceId: string): boolean {
  return customerSetPrices.has(serviceId);
}

export function serviceCustomerSuggestedPrice(serviceId: string): number | undefined {
  return customerSuggestedPrices.get(serviceId);
}

export function serviceItemCustomerSetsPrice(itemId: string): boolean {
  return customerSetItems.has(itemId);
}

export function serviceSubscriptionPeriod(serviceId: string): "week" | "month" | "year" | undefined {
  return subscriptionPeriods.get(serviceId);
}

export function serviceItemSubscriptionPeriod(itemId: string): "week" | "month" | "year" | undefined {
  return itemSubscriptionPeriods.get(itemId);
}

export function serviceWrittenQuestions(serviceId: string): string[] {
  return (writtenQuestions.get(serviceId) ?? []).map((question) => question.prompt);
}

export function serviceWrittenQuestionRecords(serviceId: string): WrittenQuestion[] {
  return writtenQuestions.get(serviceId) ?? [];
}

export function serviceQuestionOrder(serviceId: string): QuestionOrderEntry[] {
  return questionOrder.get(serviceId) ?? [];
}

export function adoptedTemplateService(
  ctx: TenantContext,
  templateKey: string,
  store: PortalStore = appStore,
): Service | null {
  const id = adoptedMap(store).get(adoptionKey(ctx.tenantId, templateKey));
  return id ? getService(ctx, id, store) : null;
}

function localId(): string {
  return crypto.randomUUID();
}

/**
 * Save a service in the in-memory portal store. This never calls a server.
 * The saved row is visible in this workspace until the page is reloaded.
 */
export function createService(
  ctx: TenantContext,
  draft: NewServiceDraft,
  store: PortalStore = appStore,
): Service {
  const tenant = getTenant(ctx, store);
  const name = draft.name.trim();
  if (!name) throw new Error("A service needs a name");
  const durationMinutes = Math.max(5, Math.round(draft.durationMinutes));
  const addons = draft.addons
    .map((addon) => ({
      id: localId(),
      name: addon.name.trim(),
      price: Math.max(0, Math.round(addon.price)),
    }))
    .filter((addon) => addon.name.length > 0);
  const questionDrafts: NonNullable<NewServiceDraft["questions"]> =
    draft.questions ??
    (draft.question
      ? [{ prompt: draft.question.prompt, kind: "many" as const, required: false, answers: draft.question.answers }]
      : []);
  const written: WrittenQuestion[] = [];
  const order: QuestionOrderEntry[] = [];
  const questions = questionDrafts.flatMap((question) => {
    const prompt = question.prompt.trim();
    if (!prompt) return [];
    if (question.kind === "text") {
      const required = Boolean(question.required);
      written.push({ prompt, required });
      order.push({ kind: "written", prompt, required });
      return [];
    }
    const choices = question.answers
      .map((answer) => ({
        id: localId(),
        label: answer.label.trim(),
        priceDelta: Math.max(0, Math.round(answer.priceDelta)),
        priceMultiplierBp: 10000,
      }))
      .filter((answer) => answer.label.length > 0);
    if (choices.length === 0) return [];
    const saved = {
      id: localId(),
      prompt,
      kind: question.kind === "one" ? ("single_choice" as const) : ("multi_choice" as const),
      required: Boolean(question.required),
      choices,
    };
    order.push({ kind: "choice", id: saved.id });
    return [saved];
  });
  const optionDrafts = (draft.options ?? []).filter((option) => option.name.trim().length > 0);
  const options = optionDrafts.map((option) => ({
    id: localId(),
    name: option.name.trim(),
    description: option.description.trim() || undefined,
    unitPrice: Math.max(0, Math.round(option.price)),
    minQty: Math.max(0, Math.round(option.minQty ?? 0)),
    maxQty: Math.max(1, Math.round(option.maxQty ?? 1)),
    customerSetsPrice: Boolean(option.customerSetsPrice),
    plan: option.plan,
  }));
  const severalOptions = options.length > 1;
  const service: Service = {
    id: localId(),
    tenantId: ctx.tenantId,
    archetype: severalOptions ? "cart" : addons.length > 0 || questions.length > 0 || written.length > 0 ? "configurable" : "simple",
    name,
    description: draft.description.trim(),
    currency: tenant.currency,
    basePrice: severalOptions ? 0 : Math.max(0, Math.round(draft.basePrice)),
    durationMinutes,
    items: severalOptions
      ? options.map(({ customerSetsPrice: _customerSetsPrice, plan: _plan, ...item }) => item)
      : [],
    addons,
    questions,
    taxRateBp: 0,
    active: true,
  };
  store.services.push(service);
  rememberServiceDraft(service, draft, options);
  if (written.length > 0) writtenQuestions.set(service.id, written);
  if (order.length > 0) questionOrder.set(service.id, order);
  store.notify();
  return service;
}

function rememberServiceDraft(
  service: Service,
  draft: NewServiceDraft,
  options: { id: string; customerSetsPrice: boolean; plan?: "week" | "month" | "year"; unitPrice: number }[],
): void {
  customerSetPrices.delete(service.id);
  customerSuggestedPrices.delete(service.id);
  subscriptionPeriods.delete(service.id);
  writtenQuestions.delete(service.id);
  questionOrder.delete(service.id);
  for (const item of service.items) {
    customerSetItems.delete(item.id);
    itemSubscriptionPeriods.delete(item.id);
  }
  const customerOptions = options.filter((option) => option.customerSetsPrice);
  if (draft.customerSetsPrice || (customerOptions.length > 0 && customerOptions.length === options.length)) {
    customerSetPrices.set(service.id, true);
  }
  const suggested = draft.customerSuggestedPrice ?? customerOptions[0]?.unitPrice;
  if (suggested != null && (draft.customerSetsPrice || customerOptions.length > 0)) {
    customerSuggestedPrices.set(service.id, suggested);
  }
  for (const option of options) {
    if (option.customerSetsPrice) customerSetItems.add(option.id);
    if (option.plan) itemSubscriptionPeriods.set(option.id, option.plan);
  }
  const sharedPlan =
    options.length > 0 && options.every((option) => option.plan && option.plan === options[0]?.plan) ? options[0]?.plan : undefined;
  const plan = draft.subscriptionPeriod && (!options.length || sharedPlan === draft.subscriptionPeriod) ? draft.subscriptionPeriod : sharedPlan;
  if (plan) subscriptionPeriods.set(service.id, plan);
}

function matchPrevious<T extends { id: string }>(
  previous: T[],
  id: string | undefined,
  index: number,
  used: Set<string>,
): T | undefined {
  if (id) {
    const match = previous.find((row) => row.id === id && !used.has(row.id));
    if (match) used.add(match.id);
    return match;
  }
  const fallback = previous[index];
  if (!fallback || used.has(fallback.id)) return undefined;
  used.add(fallback.id);
  return fallback;
}

/**
 * Replace a saved service's catalog fields while keeping the same id, active
 * flag, bookings, and any rental record. This never calls a server.
 */
export function updateService(
  ctx: TenantContext,
  serviceId: string,
  draft: NewServiceDraft,
  store: PortalStore = appStore,
): Service {
  const current = getService(ctx, serviceId, store);
  if (!current) throw new Error("That service was not found");
  const name = draft.name.trim();
  if (!name) throw new Error("A service needs a name");
  const durationMinutes = Math.max(5, Math.round(draft.durationMinutes));
  const previousItems = current.items;
  const previousAddons = current.addons;
  const previousQuestions = current.questions;
  const usedAddons = new Set<string>();
  const addons = draft.addons
    .map((addon, index) => {
      const previous = matchPrevious(previousAddons, addon.id, index, usedAddons);
      return {
        id: previous?.id ?? localId(),
        name: addon.name.trim(),
        price: Math.max(0, Math.round(addon.price)),
      };
    })
    .filter((addon) => addon.name.length > 0);
  const questionDrafts: NonNullable<NewServiceDraft["questions"]> =
    draft.questions ??
    (draft.question
      ? [{ prompt: draft.question.prompt, kind: "many" as const, answers: draft.question.answers }]
      : []);
  const written: WrittenQuestion[] = [];
  const order: QuestionOrderEntry[] = [];
  const previousChoices = previousQuestions.filter((question) => question.kind !== "quantity");
  const usedQuestions = new Set<string>();
  let previousChoiceIndex = 0;
  const questions: Service["questions"] = questionDrafts.flatMap((question) => {
    const prompt = question.prompt.trim();
    if (!prompt) return [];
    if (question.kind === "text") {
      const required = Boolean(question.required);
      written.push({ prompt, required });
      order.push({ kind: "written", prompt, required });
      return [];
    }
    const previous = question.id
      ? matchPrevious(previousChoices, question.id, previousChoiceIndex, usedQuestions)
      : previousChoices[previousChoiceIndex];
    if (!question.id && previous) usedQuestions.add(previous.id);
    previousChoiceIndex += 1;
    const usedChoices = new Set<string>();
    const choices = question.answers
      .map((answer, answerIndex) => {
        const prior = "id" in answer && answer.id
          ? matchPrevious(previous?.choices ?? [], answer.id, answerIndex, usedChoices)
          : previous?.choices[answerIndex];
        return {
          id: prior?.id ?? localId(),
          label: answer.label.trim(),
          priceDelta: Math.max(0, Math.round(answer.priceDelta)),
          priceMultiplierBp: prior?.priceMultiplierBp ?? 10000,
        };
      })
      .filter((answer) => answer.label.length > 0);
    if (choices.length === 0) return [];
    const saved = {
      id: previous?.id ?? localId(),
      prompt,
      kind: question.kind === "one" ? ("single_choice" as const) : ("multi_choice" as const),
      required: question.required ?? previous?.required ?? false,
      choices,
    };
    order.push({ kind: "choice", id: saved.id });
    return [saved];
  });
  for (const question of previousQuestions) {
    if (question.kind !== "quantity") continue;
    questions.push(question);
    order.push({ kind: "choice", id: question.id });
  }
  const optionDrafts = (draft.options ?? []).filter((option) => option.name.trim().length > 0);
  const usedItems = new Set<string>();
  const options = optionDrafts.map((option, index) => {
    const previous = option.id
      ? matchPrevious(previousItems, option.id, index, usedItems)
      : previousItems[index];
    if (!option.id && previous) usedItems.add(previous.id);
    const minQty = option.minQty ?? previous?.minQty ?? 0;
    const maxQty = option.maxQty ?? previous?.maxQty ?? 1;
    return {
      id: previous?.id ?? localId(),
      name: option.name.trim(),
      description: option.description.trim() || undefined,
      unitPrice: Math.max(0, Math.round(option.price)),
      minQty: Math.max(0, Math.round(minQty)),
      maxQty: Math.max(1, Math.round(maxQty)),
      customerSetsPrice: Boolean(option.customerSetsPrice),
      plan: option.plan,
    };
  });
  const severalOptions = options.length > 1;
  for (const item of previousItems) {
    customerSetItems.delete(item.id);
    itemSubscriptionPeriods.delete(item.id);
  }
  current.name = name;
  current.description = draft.description.trim();
  current.durationMinutes = durationMinutes;
  current.addons = addons;
  current.questions = questions;
  current.archetype = current.rental
    ? current.archetype
    : severalOptions
      ? "cart"
      : addons.length > 0 || questions.length > 0 || written.length > 0
        ? "configurable"
        : "simple";
  if (current.rental && !severalOptions) {
    current.basePrice = 0;
    current.rental = { ...current.rental, pricePerPeriod: Math.max(0, Math.round(draft.basePrice)) };
  } else {
    current.basePrice = severalOptions ? 0 : Math.max(0, Math.round(draft.basePrice));
  }
  current.items = severalOptions
    ? options.map(({ customerSetsPrice: _customerSetsPrice, plan: _plan, ...item }) => item)
    : [];
  rememberServiceDraft(current, draft, options);
  if (written.length > 0) writtenQuestions.set(current.id, written);
  if (order.length > 0) questionOrder.set(current.id, order);
  store.notify();
  return current;
}

/** Lowest meaningful "from" price for a service card. Integer minor units. */
export function servicePriceFrom(service: Service): Money {
  if (service.archetype === "rental" && service.rental) {
    return money(service.rental.pricePerPeriod * service.rental.minPeriods, service.currency);
  }
  if (service.archetype === "cart" && service.items.length > 0) {
    // The cheapest order a customer can actually place: every item at its
    // minimum quantity. With no minimums, show the cheapest single item.
    const minimumOrder = service.items.reduce(
      (sum, it) => sum + it.minQty * it.unitPrice,
      service.basePrice,
    );
    if (minimumOrder > 0) return money(minimumOrder, service.currency);
    const min = service.items.reduce((m, it) => Math.min(m, it.unitPrice), Number.MAX_SAFE_INTEGER);
    return money(min, service.currency);
  }
  // Configurable services can be priced entirely by their required choices.
  if (service.basePrice === 0) {
    const required = service.questions.filter(
      (q) => q.required && (q.kind === "single_choice" || q.kind === "multi_choice") && q.choices.length > 0,
    );
    if (required.length > 0) {
      const amount = required.reduce(
        (sum, q) => sum + Math.min(...q.choices.map((c) => c.priceDelta)),
        0,
      );
      return money(amount, service.currency);
    }
  }
  return money(service.basePrice, service.currency);
}

/* ------------------------------------------------------------------ */
/* Bookings                                                            */
/* ------------------------------------------------------------------ */

export interface BookingFilter {
  state?: BookingState | "all";
  search?: string;
}

export function listBookings(
  ctx: TenantContext,
  filter: BookingFilter = {},
  store: PortalStore = appStore,
): BookingRecord[] {
  let rows = scoped(ctx, store.bookings);
  if (filter.state && filter.state !== "all") {
    rows = rows.filter((b) => b.state === filter.state);
  }
  const q = filter.search?.trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (b) =>
        b.reference.toLowerCase().includes(q) ||
        b.customer.name.toLowerCase().includes(q) ||
        b.customer.email.toLowerCase().includes(q),
    );
  }
  return [...rows].sort((a, b) => b.slotStart.localeCompare(a.slotStart));
}

export function getBooking(ctx: TenantContext, bookingId: string, store: PortalStore = appStore): BookingRecord | null {
  return scoped(ctx, store.bookings).find((b) => b.id === bookingId) ?? null;
}

export function getBookingHistory(
  ctx: TenantContext,
  bookingId: string,
  store: PortalStore = appStore,
): BookingStateChange[] {
  // History is only served for bookings the context can see.
  if (!getBooking(ctx, bookingId, store)) return [];
  return store.history.get(bookingId) ?? [];
}

/** Legal next states for a booking, straight from the shared state machine. */
export function legalNextStates(state: BookingState): readonly BookingState[] {
  return BOOKING_TRANSITIONS[state].filter((to) => to === "completed" || to === "cancelled");
}

export function transitionBooking(
  ctx: TenantContext,
  bookingId: string,
  to: BookingState,
  reason?: string,
  store: PortalStore = appStore,
): BookingRecord {
  const booking = getBooking(ctx, bookingId, store);
  if (!booking) throw new BookingError("BOOKING_NOT_FOUND");
  if (!legalNextStates(booking.state).includes(to)) {
    throw new BookingError("ILLEGAL_TRANSITION", `${booking.state} → ${to} is not allowed`);
  }
  const change: BookingStateChange = {
    bookingId,
    from: booking.state,
    to,
    at: store.now,
    ...(reason ? { reason } : {}),
  };
  booking.state = to;
  booking.updatedAt = store.now;
  const history = store.history.get(bookingId) ?? [];
  history.push(change);
  store.history.set(bookingId, history);
  syncJourneyBooking(booking, history);
  syncDemoPanelBooking(booking, history);
  const embed = getEmbedBooking(booking.reference);
  const embedHeld = Boolean(embed && (embed.state == null || embed.state === "pending_payment" || embed.state === "confirmed" || embed.state === "completed"));
  if (embed && (to === "cancelled" || to === "completed")) syncEmbedBookingState(booking.reference, to);
  if (to === "cancelled") {
    const tenant = getTenant(ctx, store);
    const day = localDay(booking.slotStart, tenant.timezone);
    if (journeyBookingCountedInShare(booking.id)) {
      releaseDemoDailyBooking(booking.selection.serviceId, day, booking.id);
    } else if (embedHeld) {
      releaseDemoDailyBooking(booking.selection.serviceId, day, booking.reference);
    }
  }
  store.events.push({
    id: `evt-${store.getVersion()}-${store.events.length}`,
    tenantId: ctx.tenantId,
    name: `booking.${to}` as AuditEvent["name"],
    data: { bookingId, reference: booking.reference, state: to },
    at: store.now,
  });
  store.notify();
  return booking;
}

/* ------------------------------------------------------------------ */
/* Dashboard aggregates                                                */
/* ------------------------------------------------------------------ */

export function getUpcomingBookings(
  ctx: TenantContext,
  limit = 5,
  store: PortalStore = appStore,
): BookingRecord[] {
  return bookingsForPeriod(scoped(ctx, store.bookings), store.now, "upcoming")
    .sort((a, b) => a.slotStart.localeCompare(b.slotStart))
    .slice(0, limit);
}

export function countUpcomingBookings(ctx: TenantContext, store: PortalStore = appStore): number {
  return bookingsForPeriod(scoped(ctx, store.bookings), store.now, "upcoming").length;
}

/** Keep dashboard counts and the drill-down lists on the same clock and boundaries. */
export function bookingsForPeriod(rows: readonly BookingRecord[], now: string, period: "week" | "upcoming"): BookingRecord[] {
  if (period === "upcoming") {
    return rows.filter(b => (b.state === "confirmed" || b.state === "pending_payment") && Date.parse(b.slotStart) >= Date.parse(now));
  }
  const start = startOfDayUTC(now);
  return rows.filter(b => b.state === "confirmed" && Date.parse(b.slotStart) >= start && Date.parse(b.slotStart) < start + 7 * DAY_MS);
}

/** UTC start of the store's current day. */
function startOfDayUTC(iso: string): number {
  const ms = Date.parse(iso);
  return ms - (ms % DAY_MS);
}

/**
 * Confirmed revenue for the 7-day window starting at the beginning (UTC)
 * of the store's current day: sum of pricing.total in integer minor units.
 */
export function getWeekConfirmedRevenue(ctx: TenantContext, store: PortalStore = appStore): Money {
  const rows = bookingsForPeriod(scoped(ctx, store.bookings), store.now, "week");
  return money(rows.reduce((sum, b) => sum + b.pricing.total.amount, 0), getTenant(ctx, store).currency);
}

export function getBookingStateCounts(
  ctx: TenantContext,
  store: PortalStore = appStore,
): Record<BookingState, number> {
  const counts: Record<BookingState, number> = {
    draft: 0,
    pending_payment: 0,
    confirmed: 0,
    completed: 0,
    cancelled: 0,
    refunded: 0,
    failed: 0,
  };
  for (const b of scoped(ctx, store.bookings)) counts[b.state] += 1;
  return counts;
}

export function listRecentEvents(ctx: TenantContext, limit = 8, store: PortalStore = appStore): AuditEvent[] {
  return store.events
    .filter((e) => e.tenantId === ctx.tenantId)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Customers                                                           */
/* ------------------------------------------------------------------ */

export function listCustomers(ctx: TenantContext, store: PortalStore = appStore): CustomerRecord[] {
  return [...scoped(ctx, store.customers)].sort((a, b) => a.details.name.localeCompare(b.details.name));
}

export function getCustomer(ctx: TenantContext, customerId: string, store: PortalStore = appStore): CustomerRecord | null {
  return scoped(ctx, store.customers).find((c) => c.id === customerId) ?? null;
}

export function listCustomerBookings(
  ctx: TenantContext,
  customerId: string,
  store: PortalStore = appStore,
): BookingRecord[] {
  const customer = getCustomer(ctx, customerId, store);
  if (!customer) return [];
  return scoped(ctx, store.bookings)
    .filter((b) => b.customer.email === customer.details.email)
    .sort((a, b) => b.slotStart.localeCompare(a.slotStart));
}

/** Lifetime value: sum of totals for confirmed + completed bookings. Integer minor units. */
export function customerLifetimeValue(
  ctx: TenantContext,
  customerId: string,
  store: PortalStore = appStore,
): Money {
  const tenant = getTenant(ctx, store);
  let amount = 0;
  for (const b of listCustomerBookings(ctx, customerId, store)) {
    if (b.state === "confirmed" || b.state === "completed") amount += b.pricing.total.amount;
  }
  return money(amount, tenant.currency);
}

/* ------------------------------------------------------------------ */
/* Availability                                                        */
/* ------------------------------------------------------------------ */

export function listAvailabilityRules(ctx: TenantContext, store: PortalStore = appStore): AvailabilityRule[] {
  return scoped(ctx, store.rules);
}

export function listAvailabilityOverrides(ctx: TenantContext, store: PortalStore = appStore): AvailabilityOverride[] {
  return [...scoped(ctx, store.overrides)].sort((a, b) => a.date.localeCompare(b.date));
}

export function getSchedulingPolicy(ctx: TenantContext, store: PortalStore = appStore): SchedulingPolicy {
  return store.policies.get(ctx.tenantId) ?? { leadTimeMinutes: 0, horizonDays: 60, slotIntervalMinutes: 30 };
}

/* ------------------------------------------------------------------ */
/* Integrations & checkout settings                                    */
/* ------------------------------------------------------------------ */

export function listIntegrations(ctx: TenantContext, store: PortalStore = appStore): IntegrationConnection[] {
  return scoped(ctx, store.integrations);
}

export function getCheckoutSettings(ctx: TenantContext, store: PortalStore = appStore): CheckoutSettings {
  const settings = store.checkoutSettings.find((s) => s.tenantId === ctx.tenantId);
  if (!settings) throw new TenancyError("TENANT_MISMATCH", "No checkout settings for tenant");
  return settings;
}

export function updateCheckoutSettings(
  ctx: TenantContext,
  patch: Partial<Omit<CheckoutSettings, "tenantId">>,
  store: PortalStore = appStore,
): CheckoutSettings {
  const settings = getCheckoutSettings(ctx, store);
  Object.assign(settings, patch);
  store.notify();
  return settings;
}

