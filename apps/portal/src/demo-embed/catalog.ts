import { minorUnitFactor, type CurrencyCode, type Service, type Tenant, type TenantContext } from "@lumin/contracts";
import {
  getTenant,
  listServices,
  serviceAvailablePerDay,
  serviceImage,
  serviceListPriceAmount,
} from "../data/api";
import type { PortalStore } from "../data/mockTenant";
import { readDemoDailyShare, releaseDemoDailyBooking, rememberDemoDailyBooking } from "../demo-onboarding/dailyAvailabilityShare";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";
import { readDemoOnboarding } from "../demo-onboarding/choice";
import { restoreDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import { appStore, demoContext } from "../data/mockTenant";
import { fetchEmbedCatalogShare, publishEmbedCatalogShare, readEmbedCatalogShare } from "./catalogShare";

export type PricingKind = "paid" | "free" | "ask" | "plan";
export type GroupMode = "one" | "many" | "qty";
export type QuestionKind = "many" | "one" | "text";
export type LayoutKey = "image" | "name" | "price" | "description";
export type PlanPeriod = "week" | "month" | "year";

export interface EmbedOption {
  id: string;
  name: string;
  description: string;
  pricing: PricingKind;
  price: string;
  plan: PlanPeriod;
  image: string;
  discount: boolean;
  was: string;
  cap: string;
  state: "active" | "paused" | "sold" | "hidden";
  start: string;
  end: string;
  remaining: boolean;
  hide: boolean;
  durationMinutes: string;
  needsStaff: boolean;
  unitsUsed: string;
  min: string;
  max: string;
  only: string;
}

export interface EmbedGroup {
  id: string;
  name: string;
  mode: GroupMode;
  items: EmbedOption[];
}

export interface EmbedQuestion {
  id: string;
  name: string;
  kind: QuestionKind;
  required?: boolean;
  answers: { id: string; name: string; price: string; priceMultiplierBp?: number }[];
}

export interface EmbedDraft {
  title: string;
  groups: EmbedGroup[];
  questions: EmbedQuestion[];
  photoPrompt: string;
  photoRequired: boolean;
  notesLabel: string;
  resource: "staff" | "atv";
  staff: string;
  slots: string;
  overrides: { date: string; staff: string }[];
  layout: LayoutKey[];
  enabled: {
    image: boolean;
    price: boolean;
    description: boolean;
    extras: boolean;
    questions: boolean;
    request: boolean;
    notes: boolean;
  };
}

export interface SavedEmbedService {
  id: string;
  savedAt: string;
  businessName: string;
  currency: CurrencyCode;
  timezone: string;
  /** List daily limit. Null means the owner has not set a per-day cap. */
  availablePerDay?: number | null;
  draft: EmbedDraft;
}

export interface EmbedBooking {
  id: string;
  serviceId: string;
  date: string;
  time: string;
  durationMinutes: number;
  optionName: string;
  totalLabel: string;
  customerName: string;
  email: string;
  pickupHotel?: string;
  returnDate?: string;
  /** Saved journey answers the owner can read after the customer finishes. */
  journeyAnswers?: Record<string, string>;
  state?: "pending_payment" | "confirmed" | "failed" | "cancelled" | "completed";
}

const CATALOG_KEY = "lumin.demo.embed-catalog.v1";
const BOOKINGS_KEY = "lumin.demo.embed-bookings.v1";
const DRAFTS_KEY = "lumin.demo.embed-drafts.v1";
const LATEST_KEY = "lumin.demo.embed-latest.v1";

let memoryCatalog: SavedEmbedService[] | null = null;
let memoryCatalogOnly = false;
let memoryLatestId: string | null = null;
let memoryLatestOnly = false;

const MODES: Record<GroupMode, string> = {
  one: "Choose one",
  many: "Choose multiple",
  qty: "Choose quantity",
};

export function groupModeLabel(group: EmbedGroup): string {
  return group.mode === "one" && group.id !== "base" ? "Choose up to one" : MODES[group.mode];
}

export function localDay(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Inclusive calendar days from start through end. Invalid ends collapse to the start day. */
export function calendarDaysInclusive(start: string, end = start): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return [];
  const last = /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= start ? end : start;
  const days: string[] = [];
  let cursor = start;
  while (cursor <= last && days.length < 366) {
    days.push(cursor);
    const next = new Date(`${cursor}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    cursor = next.toISOString().slice(0, 10);
  }
  return days;
}

export function parseAmount(value: string, currency: CurrencyCode): number | null {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * minorUnitFactor(currency));
}

export function savedDuration(value: string): number {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return 60;
  return Math.max(5, Math.round(minutes));
}

function wholeUnits(value: string, min = 0): number | null {
  if (!/^\d{1,6}$/.test(value.trim())) return null;
  const amount = Number(value);
  return amount >= min ? amount : null;
}

export function dayCapacity(draft: EmbedDraft, day: string): number {
  const override = draft.overrides.find((row) => row.date === day);
  const count = wholeUnits(override?.staff ?? draft.staff) ?? 0;
  if (draft.resource === "atv") return count;
  const slots = wholeUnits(draft.slots, 1) ?? 0;
  return count * slots;
}

export function linkedDailyLimit(draft: EmbedDraft): boolean {
  return draft.groups[0]?.items.some((item) => item.needsStaff && !(draft.enabled.price && item.pricing === "plan")) ?? false;
}

export function optionPrice(option: EmbedOption, enabledPrice: boolean, currency: CurrencyCode): number {
  if (!enabledPrice || option.pricing === "free") return 0;
  return parseAmount(option.price, currency) ?? 0;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Demo storage can be full. The services page should still render.
  }
}

function validSavedServices(rows: unknown): SavedEmbedService[] {
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === "string" && row.draft) : [];
}

function readLatestId(): string | null {
  if (memoryLatestOnly) return memoryLatestId;
  try {
    return localStorage.getItem(LATEST_KEY);
  } catch {
    return memoryLatestId;
  }
}

function writeLatestId(id: string | null): void {
  memoryLatestId = id;
  memoryLatestOnly = false;
  try {
    if (id) localStorage.setItem(LATEST_KEY, id);
    else localStorage.removeItem(LATEST_KEY);
  } catch {
    memoryLatestOnly = true;
  }
}

function readLocalCatalog(): SavedEmbedService[] {
  if (memoryCatalogOnly && memoryCatalog) return memoryCatalog;
  try {
    const raw = localStorage.getItem(CATALOG_KEY);
    if (raw) {
      memoryCatalog = validSavedServices(JSON.parse(raw));
      memoryCatalogOnly = false;
      return memoryCatalog;
    }
  } catch {
    if (memoryCatalog) return memoryCatalog;
  }
  memoryCatalog = [];
  memoryCatalogOnly = false;
  return memoryCatalog;
}

/** Drop the in-memory catalog after tests clear browser storage. */
export function resetDemoEmbedCatalogMemory(): void {
  memoryCatalog = null;
  memoryCatalogOnly = false;
  memoryLatestId = null;
  memoryLatestOnly = false;
}

function writeLocalCatalog(rows: SavedEmbedService[]): void {
  memoryCatalog = rows;
  memoryCatalogOnly = false;
  try {
    localStorage.setItem(CATALOG_KEY, JSON.stringify(rows));
  } catch {
    // A photo can exceed the demo quota. Checkout still renders this in-memory catalog.
    memoryCatalogOnly = true;
  }
}

function writeCatalog(rows: SavedEmbedService[]): void {
  writeLocalCatalog(rows);
  publishEmbedCatalogShare({
    latestId: readLatestId(),
    services: rows,
  });
}

/** Checkout reads the shared cookie when its own local catalog is empty. */
function adoptSharedCatalogIfLocalEmpty(): void {
  if (readLocalCatalog().length > 0) return;
  const shared = readEmbedCatalogShare();
  if (shared.services.length === 0) return;
  writeLocalCatalog(shared.services);
  if (shared.latestId) writeLatestId(shared.latestId);
}

export function listSavedEmbedServices(): SavedEmbedService[] {
  adoptSharedCatalogIfLocalEmpty();
  return readLocalCatalog();
}

/** Prefer the catalog the owner published, including after a checkout reload. */
export function adoptSharedEmbedCatalog(): boolean {
  const shared = readEmbedCatalogShare();
  if (shared.services.length > 0) {
    writeLocalCatalog(shared.services);
    if (shared.latestId) writeLatestId(shared.latestId);
    return true;
  }
  return readLocalCatalog().length > 0;
}

/**
 * Checkout asks the local demo share first. A published empty share means the
 * owner cleared the catalog. A missing share is not a clear, so the host cookie
 * can still carry a saved card.
 */
export async function loadSharedEmbedCatalog(): Promise<boolean> {
  const remote = await fetchEmbedCatalogShare();
  if (remote) {
    if (remote.services.length === 0) {
      writeLocalCatalog([]);
      writeLatestId(null);
      return false;
    }
    writeLocalCatalog(remote.services);
    if (remote.latestId) writeLatestId(remote.latestId);
    return readLocalCatalog().length > 0;
  }
  return adoptSharedEmbedCatalog();
}

export function getSavedEmbedService(id: string | undefined): SavedEmbedService | null {
  if (!id) return latestSavedEmbedService();
  return listSavedEmbedServices().find((row) => row.id === id) ?? null;
}

/** A saved service that is no longer active stays in the draft archive. */
export function getSavedEmbedDraft(id: string): SavedEmbedService | null {
  return readDraftArchive().get(id) ?? null;
}

export function publishEmbedService(service: SavedEmbedService): void {
  const rows = listSavedEmbedServices().filter((row) => row.id !== service.id);
  rows.push(service);
  writeLatestId(service.id);
  writeCatalog(rows);
}

export function latestSavedEmbedService(): SavedEmbedService | null {
  const rows = listSavedEmbedServices();
  const latestId = readLatestId();
  const marked = latestId ? rows.find((row) => row.id === latestId) : null;
  if (marked) return marked;
  return rows.length ? rows[0]! : null;
}

export function listEmbedBookings(): EmbedBooking[] {
  const rows = readJson<EmbedBooking[]>(BOOKINGS_KEY, []);
  return Array.isArray(rows) ? rows : [];
}

const DAY_HOLDING_STATES = new Set(["pending_payment", "confirmed", "completed"]);

function bookingHoldsDay(booking: EmbedBooking): boolean {
  return booking.state == null || DAY_HOLDING_STATES.has(booking.state);
}

/** References the owner portal restored from customer checkout. */
export function embedBookingReferences(): Set<string> {
  return new Set(listEmbedBookings().map((row) => row.id));
}

/** Customer checkout bookings that still occupy this service day. */
export function embedBookingsHoldingDay(serviceId: string, date: string, exceptId?: string): number {
  return bookingsOnDay(serviceId, date, exceptId).length;
}

/** Write an owner cancel or completion back onto the customer checkout record. */
export function syncEmbedBookingState(bookingId: string, state: "cancelled" | "completed"): EmbedBooking | null {
  const current = getEmbedBooking(bookingId);
  if (!current) return null;
  if (current.state === state) return current;
  const next = { ...current, state };
  writeEmbedBookings(listEmbedBookings().map((row) => (row.id === bookingId ? next : row)));
  return next;
}

export function bookingsOnDay(serviceId: string, date: string, exceptId?: string): EmbedBooking[] {
  return listEmbedBookings().filter((row) => {
    if (row.serviceId !== serviceId || !bookingHoldsDay(row) || row.id === exceptId) return false;
    const end = row.returnDate && row.returnDate >= row.date ? row.returnDate : row.date;
    return row.date <= date && date <= end;
  });
}

function bookingCoversDay(booking: EmbedBooking, date: string): boolean {
  const end = booking.returnDate && booking.returnDate >= booking.date ? booking.returnDate : booking.date;
  return booking.date <= date && date <= end;
}

export function getEmbedBooking(id: string): EmbedBooking | null {
  return listEmbedBookings().find((row) => row.id === id) ?? null;
}

function writeEmbedBookings(rows: EmbedBooking[]): void {
  writeJson(BOOKINGS_KEY, rows);
}

export function dailyLimit(service: SavedEmbedService, date = localDay(service.timezone)): number | null {
  const share = readDemoDailyShare();
  const names = [service.draft.title, service.draft.groups[0]?.items[0]?.name].filter(Boolean) as string[];
  for (const name of names) {
    const limit = share.limits[name];
    if (typeof limit === "number") return limit;
  }
  if (service.availablePerDay === null) return null;
  if (typeof service.availablePerDay === "number") return service.availablePerDay;
  if (linkedDailyLimit(service.draft)) return dayCapacity(service.draft, date);
  return null;
}

function bookedOnDay(service: SavedEmbedService, date: string, exceptId?: string): number {
  const local = bookingsOnDay(service.id, date, exceptId).length;
  let remembered = readDemoDailyShare().booked[`${service.id}:${date}`] ?? 0;
  const own = exceptId ? getEmbedBooking(exceptId) : null;
  // A hold already counted for this booking must not block that same customer from paying.
  if (own && bookingHoldsDay(own) && bookingCoversDay(own, date)) remembered = Math.max(0, remembered - 1);
  return Math.max(local, remembered);
}

export function remainingOnDay(service: SavedEmbedService, date: string, exceptId?: string): number | null {
  const limit = dailyLimit(service, date);
  if (limit == null) return null;
  return Math.max(0, limit - bookedOnDay(service, date, exceptId));
}

/** True when any day from start through end has no remaining daily capacity. */
export function remainingOnRange(service: SavedEmbedService, start: string, end = start, exceptId?: string): boolean {
  return calendarDaysInclusive(start, end).some((day) => remainingOnDay(service, day, exceptId) === 0);
}

export function recordEmbedBooking(booking: EmbedBooking): void {
  holdEmbedBooking({ ...booking, state: booking.state ?? "confirmed" });
}

/** A pending demo booking holds the day until payment succeeds or the booking fails. */
export function holdEmbedBooking(booking: EmbedBooking): void {
  const next = { ...booking, state: booking.state ?? "pending_payment" };
  const previous = listEmbedBookings().find((row) => row.id === next.id);
  // Going back and changing the vacation start reuses this id. Move the daily count with it.
  if (previous && bookingHoldsDay(previous) && previous.date !== next.date) {
    releaseDemoDailyBooking(previous.serviceId, previous.date, previous.id);
  }
  writeEmbedBookings([...listEmbedBookings().filter((row) => row.id !== next.id), next]);
  if (bookingHoldsDay(next)) rememberDemoDailyBooking(next.serviceId, next.date, next.id);
}

export function confirmEmbedBooking(bookingId: string): EmbedBooking | null {
  const current = getEmbedBooking(bookingId);
  if (!current) return null;
  if (current.state === "confirmed") return current;
  const confirmed = { ...current, state: "confirmed" as const };
  writeEmbedBookings(listEmbedBookings().map((row) => (row.id === bookingId ? confirmed : row)));
  rememberDemoDailyBooking(confirmed.serviceId, confirmed.date, confirmed.id);
  return confirmed;
}

/**
 * A later declined click must not undo a booking that already succeeded.
 * Release the day only when this booking itself failed.
 */
export function failEmbedBooking(bookingId: string): EmbedBooking | null {
  const current = getEmbedBooking(bookingId);
  if (!current) return null;
  if (current.state === "confirmed" || current.state === "completed" || current.state === "cancelled") return current;
  const failed = { ...current, state: "failed" as const };
  writeEmbedBookings(listEmbedBookings().map((row) => (row.id === bookingId ? failed : row)));
  if (current.state !== "failed") releaseDemoDailyBooking(failed.serviceId, failed.date, failed.id);
  return failed;
}

function majorAmount(minor: number, currency: CurrencyCode): string {
  const factor = minorUnitFactor(currency);
  const amount = minor / factor;
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(factor === 1 ? 0 : 2);
}

function blankEmbedOption(): EmbedOption {
  return {
    id: "base-option",
    name: "",
    description: "",
    pricing: "paid",
    price: "0",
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
    durationMinutes: "60",
    needsStaff: true,
    unitsUsed: "1",
    min: "1",
    max: "",
    only: "",
  };
}

export function embedServiceFromPortal(
  service: Service,
  tenant: Tenant,
  image: string | null,
  availablePerDay: number | null,
  previous?: SavedEmbedService,
): SavedEmbedService {
  const price = majorAmount(serviceListPriceAmount(service), tenant.currency);
  const durationMinutes = String(service.durationMinutes);
  if (previous) {
    const draft = previous.draft;
    const base = draft.groups[0];
    const first = base?.items[0];
    if (first) {
      const severalOptions = draft.groups[0]!.items.filter((item) => item.name.trim()).length > 1;
      if (!severalOptions) first.price = price;
      first.durationMinutes = durationMinutes;
      if (image) first.image = image;
    }
    return {
      ...previous,
      savedAt: new Date().toISOString(),
      businessName: tenant.name,
      currency: tenant.currency,
      timezone: tenant.timezone,
      availablePerDay,
      draft: { ...draft, title: draft.title.trim() || service.name },
    };
  }

  const option = blankEmbedOption();
  option.id = service.id;
  option.name = service.name;
  option.description = service.description ?? "";
  option.price = price;
  option.image = image ?? "";
  option.durationMinutes = durationMinutes;
  option.needsStaff = availablePerDay != null;

  const extras = (service.addons ?? []).map((addon, index) => {
    const item = blankEmbedOption();
    item.id = addon.id || `addon-${index}`;
    item.name = addon.name;
    item.price = majorAmount(addon.price, tenant.currency);
    item.needsStaff = false;
    item.remaining = false;
    return item;
  });

  const questions = [
    ...(service.questions ?? []).filter((question) => question.kind !== "quantity").map((question) => ({
      id: question.id,
      name: question.prompt,
      kind: question.kind === "single_choice" ? ("one" as const) : ("many" as const),
      required: question.required,
      answers: question.choices.map((choice) => ({
        id: choice.id,
        name: choice.label,
        price: choice.priceDelta ? majorAmount(choice.priceDelta, tenant.currency) : "",
        priceMultiplierBp: choice.priceMultiplierBp,
      })),
    })),
  ];

  return {
    id: service.id,
    savedAt: new Date().toISOString(),
    businessName: tenant.name,
    currency: tenant.currency,
    timezone: tenant.timezone,
    availablePerDay,
    draft: {
      title: service.name,
      groups: [
        { id: "base", name: "Service options", mode: "one", items: [option] },
        { id: "extra", name: "Add-ons", mode: "many", items: extras },
      ],
      questions,
      photoPrompt: "Upload a photo",
      photoRequired: false,
      notesLabel: "Notes",
      resource: "staff",
      staff: availablePerDay == null ? "1" : String(availablePerDay),
      slots: "1",
      overrides: [],
      layout: ["image", "name", "price", "description"],
      enabled: {
        image: true,
        price: true,
        description: true,
        extras: extras.length > 0,
        questions: questions.length > 0,
        request: false,
        notes: false,
      },
    },
  };
}

function readDraftArchive(): Map<string, SavedEmbedService> {
  const rows = validSavedServices(readJson<SavedEmbedService[]>(DRAFTS_KEY, []));
  return new Map(rows.map((row) => [row.id, row]));
}

function writeDraftArchive(rows: SavedEmbedService[]): void {
  writeJson(DRAFTS_KEY, rows);
}

/** Copy the live Services & Pricing list into the customer embed catalog. */
export function syncEmbedCatalogFromStore(ctx: TenantContext, store: PortalStore): void {
  const tenant = getTenant(ctx, store);
  const previous = readDraftArchive();
  for (const row of listSavedEmbedServices()) previous.set(row.id, row);
  const next: SavedEmbedService[] = [];
  const drafts: SavedEmbedService[] = [];
  for (const service of listServices(ctx, store)) {
    const saved = embedServiceFromPortal(
      service,
      tenant,
      serviceImage(ctx, service.id, store),
      serviceAvailablePerDay(ctx, service.id, store),
      previous.get(service.id),
    );
    drafts.push(saved);
    if (service.active) next.push(saved);
  }
  writeDraftArchive(drafts);
  const latestId = readLatestId();
  if (!latestId && next[0]) writeLatestId(next[0].id);
  else if (latestId && !next.some((row) => row.id === latestId) && next[0]) {
    writeLatestId(next[0].id);
  }
  writeCatalog(next);
}

/** If the customer opens the embed before visiting the owner list, seed from the demo catalog. */
export function ensureCustomerEmbedCatalog(): void {
  if (listSavedEmbedServices().length > 0) return;
  const record = readDemoOnboarding();
  if (record) applyDemoServiceScope(appStore, record.serviceKey);
  // The customer page does not mount the owner portal, so saved active flags must be restored here.
  restoreDemoPortalServices(appStore);
  syncEmbedCatalogFromStore(demoContext, appStore);
}

export function slotTimes(durationMinutes: number): string[] {
  const times: string[] = [];
  for (let minutes = 9 * 60; minutes + durationMinutes <= 17 * 60; minutes += durationMinutes) {
    const hour = Math.floor(minutes / 60);
    const minute = minutes % 60;
    times.push(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }
  return times;
}

function minuteOfDay(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return (hour === 24 ? 0 : hour) * 60 + minute;
}

function dayInZone(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Hide times that are already past, or inside the booking lead time, on the selected day. */
export function bookableSlotTimes(
  durationMinutes: number,
  day: string,
  timeZone: string,
  leadTimeMinutes: number,
  now = new Date(),
): string[] {
  const slots = slotTimes(durationMinutes);
  const today = dayInZone(timeZone, now);
  if (day > today) return slots;
  if (day < today) return [];
  const earliest = minuteOfDay(timeZone, now) + Math.max(0, leadTimeMinutes);
  return slots.filter((slot) => {
    const [hourText, minuteText] = slot.split(":");
    return Number(hourText) * 60 + Number(minuteText) >= earliest;
  });
}

export function formatSlot(time: string): string {
  const [hourText, minute] = time.split(":");
  const hour = Number(hourText);
  const suffix = hour >= 12 ? "PM" : "AM";
  const display = ((hour + 11) % 12) + 1;
  return `${display}:${minute} ${suffix}`;
}
