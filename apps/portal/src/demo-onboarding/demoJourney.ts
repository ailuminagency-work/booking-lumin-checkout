import { BookingRecord, InventoryService, type BookingStateChange, type Service } from "@lumin/contracts";
import type { PortalStore } from "../data/mockTenant";
import { JourneyDocument, defaultJourney, type JourneyStep } from "@lumin/workflow";
import { demoTourWorkspace } from "./choice";

const JOURNEY_KEY = "lumin.demo.booking-journey.v1";
const BOOKING_KEY = "lumin.demo.journey-bookings.v1";

export interface JourneyBookingRecord {
  bookingId: string;
  reference: string;
  serviceId: string;
  serviceName: string;
  date: string;
  /** Vacation end day when the booking keeps a date range. */
  returnDate?: string;
  time: string;
  customerName: string;
  email: string;
  phone: string;
  totalLabel: string;
  answers: Record<string, string>;
  booking: BookingRecord;
  history?: BookingStateChange[];
  /** True when this booking incremented the shared daily cookie. */
  dailyCounted?: boolean;
}

const localId = /^[a-z][a-z0-9_-]{0,39}$/;
const reserved = new Set(["constructor", "prototype", "tenant", "role", "provider", "total", "price", "amount", "package", "vehicle", "location", "guests"]);

function safeId(raw: string, fallback: string, used: Set<string>): string {
  let base = raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").replace(/^[^a-z]+/, "");
  if (!localId.test(base) || reserved.has(base)) base = fallback;
  let id = base;
  let n = 2;
  while (used.has(id) || reserved.has(id)) {
    const suffix = String(n++);
    id = `${base.slice(0, Math.max(1, 40 - suffix.length))}${suffix}`;
  }
  used.add(id);
  return id;
}

function uniqueLabel(label: string, used: Set<string>): string {
  const trimmed = label.trim().slice(0, 100) || "Option";
  let next = trimmed;
  let n = 2;
  while (used.has(next.toLowerCase())) next = `${trimmed.slice(0, 90)} ${n++}`;
  used.add(next.toLowerCase());
  return next;
}

/** Turn a saved portal service into the offering the journey editor already understands. */
export function journeyOffering(service: Service): InventoryService | null {
  const questionIds = new Set<string>();
  const addonIds = new Set<string>();
  const questions: Array<{
    id: string;
    prompt: string;
    kind: "single_choice" | "multi_choice" | "quantity";
    required: boolean;
    choices: { id: string; label: string; priceDelta: number }[];
    unitPrice: number;
    minQty: number;
    maxQty: number;
  }> = [];
  for (const [index, question] of service.questions.slice(0, 20).entries()) {
    const id = safeId(question.id, `q${index + 1}`, questionIds);
    const prompt = question.prompt.trim().slice(0, 200);
    if (!prompt) continue;
    if (question.kind === "quantity") {
      const minQty = Math.max(0, question.minQty ?? 0);
      const maxQty = Math.max(minQty || 1, question.maxQty ?? 1);
      questions.push({
        id,
        prompt,
        kind: "quantity",
        required: question.required,
        choices: [],
        unitPrice: Math.max(0, question.unitPrice ?? 0),
        minQty,
        maxQty,
      });
      continue;
    }
    const choiceIds = new Set<string>();
    const labels = new Set<string>();
    const choices = question.choices.slice(0, 20).map((choice, choiceIndex) => ({
      id: safeId(choice.id, `c${choiceIndex + 1}`, choiceIds),
      label: uniqueLabel(choice.label, labels),
      priceDelta: Math.max(0, choice.priceDelta),
    }));
    if (!choices.length) continue;
    questions.push({
      id,
      prompt,
      kind: question.kind,
      required: question.required,
      choices,
      unitPrice: 0,
      minQty: 0,
      maxQty: 1,
    });
  }
  const addonNames = new Set<string>();
  const addons = service.addons.slice(0, 20).map((addon, index) => ({
    id: safeId(addon.id, `a${index + 1}`, addonIds),
    name: uniqueLabel(addon.name, addonNames),
    price: Math.max(0, addon.price),
  }));
  const rental = service.archetype === "rental" ? service.rental : undefined;
  const parsed = InventoryService.safeParse({
    id: service.id,
    name: service.name.trim().slice(0, 100) || "Service",
    description: service.description.slice(0, 2000),
    mode: rental ? "DATE_RANGE_RESOURCE" : "TIME_SLOT_SERVICE",
    active: service.active,
    price: Math.max(0, rental ? rental.pricePerPeriod : service.basePrice),
    taxRateBp: service.taxRateBp,
    durationMinutes: rental
      ? Math.min(525600, Math.max(5, rental.periodMinutes))
      : Math.min(1440, Math.max(5, service.durationMinutes)),
    locationId: rental && service.active ? DEMO_RENTAL_LOCATION : null,
    resourceId: rental && service.active ? DEMO_RENTAL_RESOURCE : null,
    categoryId: null,
    capacity: 1,
    turnaroundMinutes: 0,
    addons,
    questions,
    detailing: null,
    rental: rental
      ? {
          periodMinutes: Math.min(525600, Math.max(5, rental.periodMinutes)),
          minPeriods: rental.minPeriods,
          maxPeriods: rental.maxPeriods,
          depositAmount: Math.max(0, rental.depositAmount),
        }
      : null,
  });
  return parsed.success ? parsed.data : null;
}

const DEMO_RENTAL_LOCATION = "5e601001-0000-4000-a000-00000000f001";
const DEMO_RENTAL_RESOURCE = "5e601001-0000-4000-a000-00000000f002";

/** Vacation reservation steps for a family tour-bus demo service. */
export function tourVacationJourney(service: Service): JourneyDocument | null {
  const offering = journeyOffering(service);
  if (!offering) return null;
  try {
    const base = defaultJourney(offering);
    const insertAt = base.steps.findIndex((step) => step.kind === "availability");
    if (insertAt < 0) return base;
    const extra: JourneyStep[] = [
      { id: "pickup_location", kind: "pickup_location", label: "Pickup hotel", required: true, condition: null },
      { id: "pickup_date", kind: "pickup_date", label: "Vacation start", required: true, condition: null },
      { id: "return_date", kind: "return_date", label: "Vacation end", required: true, condition: null },
    ];
    const steps = [...base.steps];
    steps.splice(insertAt, 0, ...extra);
    return JourneyDocument.parse({ serviceId: offering.id, steps });
  } catch {
    return null;
  }
}

export function defaultJourneyFor(service: Service): JourneyDocument | null {
  if (demoTourWorkspace()) return tourVacationJourney(service);
  const offering = journeyOffering(service);
  if (!offering) return null;
  try {
    return defaultJourney(offering);
  } catch {
    return null;
  }
}

export function journeyUsesVacationDates(document: JourneyDocument, service: Service): boolean {
  return (
    service.archetype !== "rental" &&
    document.steps.some((step) => step.kind === "pickup_date") &&
    document.steps.some((step) => step.kind === "return_date")
  );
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

export function readSavedJourney(serviceId: string): JourneyDocument | null {
  const all = readJson<Record<string, unknown>>(JOURNEY_KEY, {});
  const parsed = JourneyDocument.safeParse(all[serviceId]);
  return parsed.success && parsed.data.serviceId === serviceId ? parsed.data : null;
}

export function saveJourney(document: JourneyDocument): boolean {
  const parsed = JourneyDocument.safeParse(document);
  if (!parsed.success) return false;
  const all = readJson<Record<string, JourneyDocument>>(JOURNEY_KEY, {});
  all[parsed.data.serviceId] = parsed.data;
  try {
    localStorage.setItem(JOURNEY_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function listJourneyBookings(): JourneyBookingRecord[] {
  const rows = readJson<JourneyBookingRecord[]>(BOOKING_KEY, []);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const booking = BookingRecord.safeParse(row?.booking);
    if (!booking.success || typeof row.reference !== "string") return [];
    return [{ ...row, booking: booking.data, bookingId: booking.data.id, reference: booking.data.reference }];
  });
}

export function rememberDemoBookingEvents(store: PortalStore, booking: BookingRecord): void {
  const existing = new Set(
    store.events
      .filter((event) => event.data["bookingId"] === booking.id)
      .map((event) => event.name),
  );
  const at = booking.updatedAt || booking.createdAt || store.now;
  const names = ["booking.created", "booking.pending_payment"] as const;
  const outcomes: Array<"booking.failed" | "booking.confirmed" | "booking.cancelled" | "booking.completed"> = [];
  if (booking.state === "failed") outcomes.push("booking.failed");
  else if (booking.state === "confirmed" || booking.state === "cancelled" || booking.state === "completed") {
    outcomes.push("booking.confirmed");
    if (booking.state === "cancelled") outcomes.push("booking.cancelled");
    if (booking.state === "completed") outcomes.push("booking.completed");
  }
  for (const name of [...names, ...outcomes]) {
    if (existing.has(name)) continue;
    store.events.push({
      id: `evt-${booking.id}-${name}`,
      tenantId: booking.tenantId,
      name,
      data: { bookingId: booking.id, reference: booking.reference },
      at,
    });
  }
}

export function restoreJourneyBookings(store: PortalStore): void {
  let added = false;
  for (const row of listJourneyBookings()) {
    if (store.bookings.some((booking) => booking.id === row.booking.id)) continue;
    store.bookings.push(row.booking);
    if (!store.customers.some((customer) => customer.tenantId === row.booking.tenantId && customer.details.email === row.booking.customer.email)) {
      store.customers.push({
        id: crypto.randomUUID(),
        tenantId: row.booking.tenantId,
        details: row.booking.customer,
        createdAt: row.booking.createdAt || store.now,
      });
    }
    const history: BookingStateChange[] = row.history?.length
      ? row.history
      : [
          { bookingId: row.booking.id, from: "draft", to: "pending_payment", at: row.booking.createdAt },
          { bookingId: row.booking.id, from: "pending_payment", to: "confirmed", at: row.booking.createdAt },
          ...(row.booking.state === "confirmed"
            ? []
            : [{ bookingId: row.booking.id, from: "confirmed" as const, to: row.booking.state, at: row.booking.updatedAt }]),
        ];
    store.history.set(row.booking.id, history);
    rememberDemoBookingEvents(store, row.booking);
    added = true;
  }
  if (added) store.notify();
}

export function rememberJourneyBooking(record: JourneyBookingRecord): void {
  const rows = listJourneyBookings().filter((row) => row.bookingId !== record.bookingId);
  rows.push(record);
  try {
    localStorage.setItem(BOOKING_KEY, JSON.stringify(rows));
  } catch {
    // The booking still exists in this tab if demo storage is full.
  }
}

/** Keep the saved journey booking aligned with a later cancel or completion. */
export function syncJourneyBooking(booking: BookingRecord, history: BookingStateChange[]): void {
  const rows = listJourneyBookings();
  const index = rows.findIndex((row) => row.bookingId === booking.id);
  if (index < 0) return;
  rows[index] = { ...rows[index]!, booking, history, reference: booking.reference };
  try {
    localStorage.setItem(BOOKING_KEY, JSON.stringify(rows));
  } catch {
    // The live booking still reflects the change in this tab.
  }
}

function bookingCoversDay(date: string, returnDate: string | undefined, day: string): boolean {
  const end = returnDate && returnDate >= date ? returnDate : date;
  return date <= day && day <= end;
}

function activeJourneyBookings(serviceId: string, day: string): JourneyBookingRecord[] {
  return listJourneyBookings().filter((row) =>
    row.serviceId === serviceId &&
    bookingCoversDay(row.date, row.returnDate, day) &&
    (row.booking.state === "pending_payment" || row.booking.state === "confirmed" || row.booking.state === "completed"),
  );
}

export function journeyBookingsOnDay(serviceId: string, day: string): JourneyBookingRecord[] {
  return activeJourneyBookings(serviceId, day);
}

export function journeyBookingCountedInShare(bookingId: string): boolean {
  return listJourneyBookings().some((row) => row.bookingId === bookingId && row.dailyCounted === true);
}

export function journeyDisplayAnswers(
  service: Service,
  document: JourneyDocument,
  answers: {
    choices: Record<string, string[]>;
    quantities: Record<string, number>;
    text: Record<string, string>;
    addons: string[];
    pickupLocation: string;
    date: string;
    returnDate: string;
  },
): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const step of document.steps) {
    if (step.kind === "catalog") {
      const questionId = questionIdForStep(service, step.id);
      const question = service.questions.find((row) => row.id === questionId);
      if (!question) continue;
      shown[step.label] =
        question.kind === "quantity"
          ? answers.quantities[question.id] === undefined
            ? ""
            : String(answers.quantities[question.id])
          : (answers.choices[question.id] ?? []).map((id) => question.choices.find((choice) => choice.id === id)?.label ?? id).join(", ");
    }
    if (step.kind === "question") shown[step.label] = answers.text[step.id] ?? "";
    if (step.kind === "pickup_location") shown[step.label] = answers.pickupLocation;
    if (step.kind === "pickup_date") shown[step.label] = answers.date;
    if (step.kind === "return_date") shown[step.label] = answers.returnDate;
  }
  if (answers.addons.length) {
    shown["Add-ons"] = answers.addons.map((id) => service.addons.find((addon) => addon.id === id)?.name ?? id).join(", ");
  }
  return shown;
}

export function questionIdForStep(service: Service, stepId: string): string | null {
  if (!stepId.startsWith("catalog_")) return null;
  const questionIds = new Set<string>();
  for (const [index, question] of service.questions.slice(0, 20).entries()) {
    const id = safeId(question.id, `q${index + 1}`, questionIds);
    const prompt = question.prompt.trim().slice(0, 200);
    if (!prompt) continue;
    if (question.kind !== "quantity" && question.choices.length === 0) continue;
    if (`catalog_${id}` === stepId) return question.id;
  }
  return null;
}
