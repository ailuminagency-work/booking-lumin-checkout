import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { minorUnitFactor, type CurrencyCode } from "@lumin/contracts";
import { usePortal } from "../components/PortalProvider";
import { createService, getService, getTenant, serviceAvailablePerDay, setServiceAvailablePerDay, setServiceImage, updateService } from "../data/api";
import { fmtMoney } from "../data/i18n";
import { publishEmbedService, type EmbedDraft } from "../demo-embed/catalog";
import { builderDraftFromService, emptyBuilderDraft } from "./serviceBuilderDraft";
import "./service-builder.css";

type Step = 1 | 2 | 3;
type PricingKind = "paid" | "free" | "ask" | "plan";
type GroupMode = "one" | "many" | "qty";
type QuestionKind = "many" | "one" | "text";
type LayoutKey = "image" | "name" | "price" | "description";
type PlanPeriod = "week" | "month" | "year";

interface OptionDraft {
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

interface GroupDraft {
  id: string;
  name: string;
  mode: GroupMode;
  items: OptionDraft[];
}

interface QuestionDraft {
  id: string;
  name: string;
  kind: QuestionKind;
  required?: boolean;
  answers: { id: string; name: string; price: string }[];
}

interface DateOverride {
  date: string;
  staff: string;
}

interface BuilderDraft {
  title: string;
  groups: GroupDraft[];
  questions: QuestionDraft[];
  photoPrompt: string;
  photoRequired: boolean;
  notesLabel: string;
  resource: "staff" | "atv";
  staff: string;
  slots: string;
  overrides: DateOverride[];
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

const MODES: Record<GroupMode, string> = {
  one: "Choose one",
  many: "Choose multiple",
  qty: "Choose quantity",
};

const KINDS: Record<PricingKind, string> = {
  paid: "Fixed price",
  free: "Free",
  ask: "Customer sets price",
  plan: "Subscription",
};

const LAYOUT_LABELS: Record<LayoutKey | "extras" | "questions" | "request" | "notes", string> = {
  image: "Image",
  name: "Title",
  price: "Price",
  description: "Description",
  extras: "Add-ons",
  questions: "Questions",
  request: "Photo upload",
  notes: "Notes",
};

function newId(): string {
  return crypto.randomUUID();
}

function blankOption(name = ""): OptionDraft {
  return {
    id: newId(),
    name,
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

function emptyDraft(): BuilderDraft {
  return emptyBuilderDraft() as BuilderDraft;
}

function parseAmount(value: string, currency: CurrencyCode): number | null {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * minorUnitFactor(currency));
}

function savedDuration(value: string): number {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return 60;
  return Math.max(5, Math.round(minutes));
}

function optionPrice(option: OptionDraft, enabledPrice: boolean, currency: CurrencyCode): number {
  if (!enabledPrice || option.pricing === "free") return 0;
  return parseAmount(option.price, currency) ?? 0;
}

function startAt(option: OptionDraft, group: GroupDraft): number {
  return group.mode === "qty" ? Math.max(1, Number(option.min) || 1) : 1;
}

function localDay(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function wholeUnits(value: string, min = 0): number | null {
  if (!/^\d{1,6}$/.test(value.trim())) return null;
  const amount = Number(value);
  return amount >= min ? amount : null;
}

function calendarDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith("0000")) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

function dayCapacity(draft: BuilderDraft, day: string): number {
  const override = draft.overrides.find((row) => row.date === day);
  const count = wholeUnits(override?.staff ?? draft.staff) ?? 0;
  if (draft.resource === "atv") return count;
  const slots = wholeUnits(draft.slots, 1) ?? 0;
  return count * slots;
}

function usesSharedPool(item: OptionDraft, priceEnabled: boolean): boolean {
  return item.needsStaff && !(priceEnabled && item.pricing === "plan");
}

function poolUnits(item: OptionDraft, draft: BuilderDraft): number {
  if (!usesSharedPool(item, draft.enabled.price)) return 0;
  if (draft.resource !== "atv") return 1;
  return Math.max(1, wholeUnits(item.unitsUsed, 1) ?? 1);
}

export function ServiceBuilderPage() {
  const { ctx, store } = usePortal();
  const tenant = getTenant(ctx, store);
  const navigate = useNavigate();
  const { serviceId } = useParams();
  const [params] = useSearchParams();
  const editing = serviceId ? getService(ctx, serviceId, store) : null;
  const fileRef = useRef<HTMLInputElement>(null);
  const section = params.get("section");
  const [step, setStep] = useState<Step>(!editing || section === "details" || section === "pricing" ? 2 : 1);
  const [draft, setDraft] = useState<BuilderDraft>(() => (editing ? (builderDraftFromService(ctx, editing, store) as BuilderDraft) : emptyDraft()));
  const [openId, setOpenId] = useState<string | null>(() => (editing ? null : draft.groups[0]?.items[0]?.id ?? null));
  useEffect(() => {
    const current = serviceId ? getService(ctx, serviceId, store) : null;
    const nextDraft = current ? (builderDraftFromService(ctx, current, store) as BuilderDraft) : emptyDraft();
    setDraft(nextDraft);
    setOpenId(current ? null : nextDraft.groups[0]?.items[0]?.id ?? null);
    setStep(!current || section === "details" || section === "pricing" ? 2 : 1);
    setError("");
    setSaving(false);
  }, [serviceId]);
  const [advanced, setAdvanced] = useState(false);
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [phone, setPhone] = useState(false);
  const [previewDate, setPreviewDate] = useState(() => localDay(tenant.timezone));
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [addonOn, setAddonOn] = useState<Record<string, boolean>>({});
  const [answersOn, setAnswersOn] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const [overrideDate, setOverrideDate] = useState(() => localDay(tenant.timezone));
  const [overrideStaff, setOverrideStaff] = useState("");
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [moreFor, setMoreFor] = useState<string | null>(null);
  const [ownPrice, setOwnPrice] = useState<Record<string, string>>({});

  const base = draft.groups[0]!;
  const extras = draft.groups.slice(1);
  const namedOptions = base.items.filter((item) => item.name.trim());
  const visibleOptions = namedOptions.filter((item) => item.state !== "hidden");
  const savedOptions = namedOptions;
  const serviceName = draft.title.trim() || visibleOptions[0]?.name.trim() || namedOptions[0]?.name.trim() || "";
  const resourceLabel = draft.resource === "atv" ? "ATVs available" : "Staff available";
  const setupOptions = base.items.filter((item) => !(draft.enabled.price && item.pricing === "plan"));
  const linkedSetup = setupOptions.some((item) => item.needsStaff);
  const staffCount = wholeUnits(draft.staff);
  const slotCount = wholeUnits(draft.slots, 1);
  const appointments = draft.resource === "atv" ? (staffCount ?? 0) : (staffCount ?? 0) * (slotCount ?? 0);
  const resourceSummary =
    staffCount == null || (draft.resource === "staff" && slotCount == null)
      ? "Use whole numbers for daily availability."
      : draft.resource === "atv"
        ? `The checked packages share ${appointments} ATV${appointments === 1 ? "" : "s"} per day.`
        : `${appointments} appointment${appointments === 1 ? "" : "s"} per day across the checked services.`;

  const money = (minor: number) => fmtMoney(tenant, { amount: minor, currency: tenant.currency });

  useEffect(() => {
    if (base.mode === "one") return;
    setSelected((current) => {
      const booked = allocatedBase(current);
      let changed = false;
      const next = { ...current };
      for (const item of base.items) {
        const have = current[item.id] ?? 0;
        if (have <= 0 || keepsStoredChoice(item)) continue;
        const want = booked[item.id] ?? 0;
        if (want !== have) {
          next[item.id] = want;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [base.items, base.mode, draft, previewDate, selected]);

  function chargedPrice(option: OptionDraft, baseGroup: boolean): number {
    const enabled = baseGroup ? draft.enabled.price : true;
    if (option.pricing === "ask" && enabled) {
      return parseAmount(ownPrice[option.id] ?? option.price, tenant.currency) ?? 0;
    }
    return optionPrice(option, enabled, tenant.currency);
  }

  function priceText(option: OptionDraft, baseGroup: boolean): string {
    const enabled = baseGroup ? draft.enabled.price : true;
    if (option.pricing === "ask" && enabled) return "Your price";
    const amount = money(chargedPrice(option, baseGroup));
    return option.pricing === "plan" && enabled ? `${amount}/${option.plan}` : amount;
  }

  function baseQuantity(item: OptionDraft): number {
    if (base.mode === "one") {
      const chosen = base.items.find((option) => (selected[option.id] ?? 0) > 0 && !optionReason(option, base));
      if (chosen) return chosen.id === item.id ? 1 : 0;
      const fallback = base.items.find((option) => option.name.trim() && option.state !== "hidden" && !optionReason(option, base));
      return fallback?.id === item.id ? 1 : 0;
    }
    if (optionReason(item, base)) return 0;
    return allocatedBase(selected)[item.id] ?? 0;
  }

  function blockedWithoutPool(item: OptionDraft): boolean {
    if (item.state !== "active") return true;
    if ((item.start && item.start > previewDate) || (item.end && item.end < previewDate)) return true;
    return Boolean(item.cap.trim() && (Number(item.cap) || 0) <= 0);
  }

  function keepsStoredChoice(item: OptionDraft): boolean {
    if (blockedWithoutPool(item)) return true;
    if (!usesSharedPool(item, draft.enabled.price)) return false;
    if (wholeUnits(draft.staff) == null) return true;
    if (draft.resource === "staff" && wholeUnits(draft.slots, 1) == null) return true;
    const override = draft.overrides.find((row) => row.date === previewDate);
    if (override && wholeUnits(override.staff) == null) return true;
    return dayCapacity(draft, previewDate) <= 0;
  }

  function allocatedBase(chosen: Record<string, number>): Record<string, number> {
    const booked: Record<string, number> = {};
    if (base.mode === "one") return booked;
    let left = dayCapacity(draft, previewDate);
    for (const item of base.items) {
      const stored = chosen[item.id] ?? 0;
      if (stored <= 0 || blockedWithoutPool(item)) {
        booked[item.id] = 0;
        continue;
      }
      const units = poolUnits(item, draft);
      const capMax = item.cap.trim() ? Math.max(0, Number(item.cap) || 0) : Number.POSITIVE_INFINITY;
      const poolMax = units > 0 ? Math.floor(Math.max(0, left) / units) : Number.POSITIVE_INFINITY;
      const room = Math.min(poolMax, capMax);
      const want = base.mode === "qty" ? stored : 1;
      const qty = room < startAt(item, base) ? 0 : Math.min(want, room);
      booked[item.id] = qty;
      left -= qty * units;
    }
    return booked;
  }

  function optionReason(item: OptionDraft, group: GroupDraft): string {
    if (item.state === "hidden") return "hidden";
    if (group.id !== "base" && !draft.enabled.extras) return "hidden";
    if (group.id !== "base" && item.only) {
      const required = base.items.find((option) => option.id === item.only);
      if (!required || baseQuantity(required) <= 0) return "hidden";
    }
    if (item.state === "paused") return "Unavailable";
    if ((item.start && item.start > previewDate) || (item.end && item.end < previewDate)) return "Outside available dates";
    if (item.state === "sold") return "Sold out";
    if (item.cap.trim() && (Number(item.cap) || 0) <= 0) return "Sold out";
    if (group.id === "base" && usesSharedPool(item, draft.enabled.price) && dayCapacity(draft, previewDate) <= 0) return "Unavailable";
    if (group.id === "base" && poolUnits(item, draft) > dayCapacity(draft, previewDate) && usesSharedPool(item, draft.enabled.price)) {
      return "Limit reached";
    }
    if (group.id === "base" && poolRoom(item) < startAt(item, group)) return "Limit reached";
    return "";
  }

  function rawBaseQty(item: OptionDraft): number {
    if (base.mode === "one") {
      const chosen = base.items.find((option) => (selected[option.id] ?? 0) > 0 && !blockedWithoutPool(option));
      if (chosen) return chosen.id === item.id ? 1 : 0;
      return 0;
    }
    return allocatedBase(selected)[item.id] ?? 0;
  }

  function poolRoom(item: OptionDraft): number {
    const units = poolUnits(item, draft);
    const capacity = dayCapacity(draft, previewDate);
    const used =
      base.mode === "one"
        ? 0
        : base.items.reduce((sum, option) => (option.id === item.id ? sum : sum + rawBaseQty(option) * poolUnits(option, draft)), 0);
    const poolMax = units > 0 ? Math.floor(Math.max(0, capacity - used) / units) : Number.POSITIVE_INFINITY;
    const capMax = item.cap.trim() ? Math.max(0, Number(item.cap) || 0) : Number.POSITIVE_INFINITY;
    return Math.min(poolMax, capMax);
  }

  const primary =
    base.items.find((item) => item.name.trim() && baseQuantity(item) > 0) ??
    visibleOptions.find((item) => !optionReason(item, base)) ??
    visibleOptions[0] ??
    base.items[0];

  function patch(next: Partial<BuilderDraft> | ((current: BuilderDraft) => BuilderDraft)) {
    setDraft((current) => (typeof next === "function" ? next(current) : { ...current, ...next }));
    setError("");
  }

  function updateOption(id: string, next: Partial<OptionDraft>) {
    patch((current) => ({
      ...current,
      groups: current.groups.map((group) => ({
        ...group,
        items: group.items.map((item) => (item.id === id ? { ...item, ...next } : item)),
      })),
    }));
  }

  function priceIssue(): string {
    for (const group of draft.groups) {
      if (group.id !== "base" && !draft.enabled.extras) continue;
      const priceOn = group.id === "base" ? draft.enabled.price : true;
      for (const item of group.items) {
        if (!item.name.trim() || item.state === "hidden") continue;
        if (item.pricing !== "free" && priceOn && parseAmount(item.price, tenant.currency) == null) {
          return `Enter a valid price for ${item.name}.`;
        }
      }
    }
    if (draft.enabled.questions) {
      for (const question of draft.questions) {
        if (!question.name.trim() || question.kind === "text") continue;
        const answers = question.answers.filter((answer) => answer.name.trim());
        if (answers.length === 0) return `Add an answer for ${question.name}.`;
        for (const answer of answers) {
          if (answer.price.trim() && parseAmount(answer.price, tenant.currency) == null) {
            return `Enter a valid extra for ${answer.name}.`;
          }
        }
      }
    }
    return "";
  }

  function addOverride(): boolean {
    if (!calendarDate(overrideDate)) {
      setError("Choose a valid date.");
      return false;
    }
    if (wholeUnits(overrideStaff) == null) {
      setError("Enter a whole number from 0 to 999,999. Use 0 to close this date.");
      return false;
    }
    patch({
      overrides: [
        ...draft.overrides.filter((row) => row.date !== overrideDate),
        { date: overrideDate, staff: String(wholeUnits(overrideStaff)) },
      ],
    });
    setOverrideStaff("");
    return true;
  }

  function commitSetup(): boolean {
    if (setupOptions.length > 0 && linkedSetup) {
      if (wholeUnits(draft.staff) == null) {
        setError("Enter a whole number from 0 to 999,999.");
        return false;
      }
      if (draft.resource === "staff" && wholeUnits(draft.slots, 1) == null) {
        setError("Enter at least one appointment per person.");
        return false;
      }
      if (draft.resource === "atv") {
        const invalid = setupOptions.find((item) => item.needsStaff && wholeUnits(item.unitsUsed, 1) == null);
        if (invalid) {
          setError("Enter a whole number of ATVs per package, at least 1.");
          return false;
        }
      }
      if (overrideStaff.trim() !== "" && !addOverride()) return false;
    }
    setError("");
    return true;
  }

  function continueFromSetup() {
    if (!commitSetup()) return;
    setOpenId(base.items[0]?.id ?? null);
    setStep(2);
  }

  function go(next: Step) {
    if (next > 1 && !commitSetup()) {
      setStep(1);
      return;
    }
    if (next > 1 && !serviceName) {
      setError("Add a service name before continuing.");
      setStep(2);
      return;
    }
    if (next > 2) {
      if (visibleOptions.length === 0) {
        setError("Add a visible service option before continuing.");
        setStep(2);
        return;
      }
      const issue = priceIssue();
      if (issue) {
        setError(issue);
        setStep(2);
        return;
      }
    }
    setStep(next);
  }

  function save() {
    if (saving) return;
    if (!commitSetup()) {
      setStep(1);
      return;
    }
    if (!serviceName) {
      setError("Add a service name before saving.");
      setStep(2);
      return;
    }
    const issue = priceIssue();
    if (issue) {
      setError(issue);
      setStep(2);
      return;
    }
    const existingItemIds = new Set(editing?.items.map((item) => item.id) ?? []);
    const catalogOptions = savedOptions.filter((item) => item.state !== "hidden" || existingItemIds.has(item.id)).map((item) => ({
      id: item.id,
      name: item.name,
      description: draft.enabled.description ? item.description : "",
      price: optionPrice(item, draft.enabled.price, tenant.currency),
      minQty: base.mode === "qty" ? Math.max(0, Math.round(Number(item.min) || 0)) : undefined,
      maxQty: base.mode === "qty" ? Math.max(1, Math.round(Number(item.max) || 1)) : undefined,
      customerSetsPrice: item.pricing === "ask" && draft.enabled.price,
      plan: item.pricing === "plan" && draft.enabled.price ? item.plan : undefined,
      hidden: item.state === "hidden",
    }));
    const options = catalogOptions.filter((option) => !option.hidden).map(({ hidden: _hidden, ...option }) => option);
    if (visibleOptions.length === 0) {
      setError("Add a visible service option before saving.");
      setStep(2);
      return;
    }
    const first = visibleOptions[0]!;
    const customerOptions = options.filter((option) => option.customerSetsPrice);
    setSaving(true);
    try {
    const payload = {
        name: serviceName,
        description: draft.enabled.description ? first.description : "",
        basePrice: options[0]?.price ?? 0,
        durationMinutes: savedDuration(first.durationMinutes),
        options: catalogOptions.map(({ hidden: _hidden, ...option }) => option),
        customerSetsPrice: customerOptions.length > 0 && customerOptions.length === options.length,
        customerSuggestedPrice: customerOptions[0]?.price,
        subscriptionPeriod:
          options.length > 0 && options.every((option) => option.plan && option.plan === options[0]?.plan)
            ? options[0]?.plan
            : undefined,
        addons: (draft.enabled.extras ? extras.flatMap((group) => group.items) : [])
          .filter((item) => item.name.trim() && (item.state !== "hidden" || Boolean(editing?.addons.some((addon) => addon.id === item.id))))
          .map((item) => ({
            id: item.id,
            name: item.name,
            price: optionPrice(item, true, tenant.currency),
          })),
        questions: draft.enabled.questions
          ? draft.questions
              .filter((question) => question.name.trim())
              .map((question) => ({
                id: question.id,
                prompt: question.name,
                kind: question.kind,
                required: Boolean(question.required),
                answers: question.answers
                  .filter((answer) => answer.name.trim())
                  .map((answer) => ({
                    id: answer.id,
                    label: answer.name,
                    priceDelta: answer.price.trim() ? parseAmount(answer.price, tenant.currency) ?? 0 : 0,
                  })),
              }))
          : [],
      };
    const saved = editing
      ? updateService(ctx, editing.id, payload, store)
      : createService(ctx, payload, store);
    if (editing) setServiceImage(ctx, saved.id, draft.enabled.image && first.image ? first.image : "", store);
    else if (draft.enabled.image && first.image) setServiceImage(ctx, saved.id, first.image, store);
    if (linkedSetup && (!editing || serviceAvailablePerDay(ctx, editing.id, store) != null || staffCount != null)) {
      setServiceAvailablePerDay(ctx, saved.id, appointments, store);
    }
    publishEmbedService({
      id: saved.id,
      savedAt: new Date().toISOString(),
      businessName: tenant.name,
      currency: tenant.currency,
      timezone: tenant.timezone,
      availablePerDay: linkedSetup ? appointments : null,
      draft: draft as EmbedDraft,
    });
    navigate("/services");
    } catch (caught) {
      setSaving(false);
      setError(caught instanceof Error ? caught.message : "The service could not be saved.");
    }
  }

  const selectedBase = base.items.reduce((sum, item) => {
    if (!item.name.trim() || optionReason(item, base)) return sum;
    const qty = baseQuantity(item);
    return qty > 0 ? sum + chargedPrice(item, true) * qty : sum;
  }, 0);
  const extraSelected = extras.flatMap((group) =>
    group.items.filter((item) => item.name.trim() && !optionReason(item, group) && quantityOf(item, group) > 0),
  );
  const addonTotal = extraSelected.reduce((sum, item) => {
    const group = extras.find((row) => row.items.some((option) => option.id === item.id))!;
    return sum + chargedPrice(item, false) * quantityOf(item, group);
  }, 0);
  const answerTotal = draft.questions
    .flatMap((question) => question.answers)
    .filter((answer) => answersOn[answer.id])
    .reduce((sum, answer) => sum + (parseAmount(answer.price, tenant.currency) ?? 0), 0);
  const subtotal = selectedBase + addonTotal + answerTotal;
  const selectedBaseOptions = base.items.filter((item) => item.name.trim() && quantityOf(item, base) > 0);
  const recurringPlan =
    selectedBaseOptions.length > 0 &&
    selectedBaseOptions.every((item) => item.pricing === "plan" && draft.enabled.price && item.plan === selectedBaseOptions[0]?.plan)
      ? selectedBaseOptions[0]?.plan
      : undefined;
  const customerPricedSelection =
    draft.enabled.price &&
    selectedBaseOptions.length > 0 &&
    selectedBaseOptions.every((item) => item.pricing === "ask") &&
    addonTotal === 0 &&
    answerTotal === 0;
  const totalLabel = recurringPlan && addonTotal === 0 && answerTotal === 0 ? `${money(subtotal)}/${recurringPlan}` : money(subtotal);

  function quantityOf(item: OptionDraft, group: GroupDraft): number {
    if (optionReason(item, group)) return 0;
    if (group.id === "base") return baseQuantity(item);
    if (group.mode === "qty") return selected[item.id] ?? 0;
    return addonOn[item.id] ? 1 : 0;
  }

  function setQuantity(item: OptionDraft, group: GroupDraft, next: number) {
    if (optionReason(item, group)) return;
    const min = startAt(item, group);
    const poolMax = group.id === "base" ? poolRoom(item) : 99;
    const max = Math.min(item.max.trim() ? Math.max(min, Number(item.max) || min) : 99, Number.isFinite(poolMax) ? Math.max(min, poolMax) : 99);
    if (group.mode === "qty") {
      const current = group.id === "base" ? baseQuantity(item) : selected[item.id] ?? 0;
      const qty = next > current ? Math.min(max, Math.max(next, min)) : current <= min ? 0 : Math.max(min, next);
      setSelected((chosen) => ({ ...chosen, [item.id]: qty }));
      return;
    }
    if (group.id === "base" && group.mode === "one") {
      setSelected((chosen) => {
        const kept = { ...chosen };
        for (const option of base.items) delete kept[option.id];
        kept[item.id] = 1;
        return kept;
      });
      return;
    }
    if (group.id !== "base" && group.mode === "one") {
      setAddonOn((current) => {
        const kept = { ...current };
        for (const option of group.items) kept[option.id] = false;
        kept[item.id] = next > 0 && !current[item.id];
        return kept;
      });
      return;
    }
    if (group.id !== "base") {
      setAddonOn((current) => ({ ...current, [item.id]: next > 0 }));
      return;
    }
    setSelected((chosen) => ({ ...chosen, [item.id]: next > 0 ? 1 : 0 }));
  }

  const customLayout = draft.layout.join(",") !== "image,name,price,description";
  const previewCard = (
    <div className={phone ? "sp-preview-card sp-phone" : "sp-preview-card"}>
      {draft.enabled.image && draft.layout[0] === "image" ? (
        <div className="sp-hero" role="img" aria-label={`${primary?.name || "Service"} photo`}>
          {primary?.image ? <img alt="" src={primary.image} /> : "Service photo"}
        </div>
      ) : null}
      <div className="sp-pad">
        <h3>{draft.title.trim() || serviceName || "Untitled service"}</h3>
        <p className="sp-muted">{savedDuration(primary?.durationMinutes ?? "60")} minutes</p>
        {draft.groups.filter((group) => group.id === "base" || draft.enabled.extras).map((group) => (
          <div key={group.id}>
            <div className="sp-grouphead">
              <strong>{group.name || "Unnamed group"}</strong>
              <small>{group.mode === "one" && group.id !== "base" ? "Choose up to one" : MODES[group.mode]}</small>
            </div>
            {group.items.filter((item) => {
              if (!item.name.trim()) return false;
              const reason = optionReason(item, group);
              return reason !== "hidden" && !(reason && item.hide);
            }).map((item) => {
              const qty = quantityOf(item, group);
              const on = qty > 0;
              const reason = optionReason(item, group);
              const room = group.id === "base" ? poolRoom(item) : item.cap.trim() ? Math.max(0, Number(item.cap) || 0) : Number.POSITIVE_INFINITY;
              const remaining = Number.isFinite(room) ? `${Math.max(0, room - qty)} remaining` : "";
              const unit = chargedPrice(item, group.id === "base");
              const priceNode = (
                <span className="sp-cost">
                  {item.discount && item.was ? <del>{item.was}</del> : null}
                  {item.pricing === "ask" && (group.id === "base" ? draft.enabled.price : true)
                    ? "Your price"
                    : `${group.id !== "base" && unit > 0 ? "+" : ""}${priceText(item, group.id === "base")}`}
                </span>
              );
              const imageNode =
                draft.enabled.image && draft.layout[0] !== "image" && (group.id !== "base" ? item.image : item.id === primary?.id) ? (
                  <span className="sp-pic" key="image">
                    {item.image ? <img alt="" src={item.image} /> : group.id === "base" ? "Service photo" : null}
                  </span>
                ) : group.id !== "base" && item.image && draft.enabled.image && !customLayout ? (
                  <span className="sp-pic"><img alt="" src={item.image} /></span>
                ) : null;
              const nameNode = <strong key="name">{item.name}</strong>;
              const descriptionNode =
                draft.enabled.description && item.description ? <small key="description">{item.description}</small> : null;
              const availabilityNode = reason ? <small key="reason">{reason}</small> : item.remaining && remaining ? <small key="remaining">{remaining}</small> : null;
              return (
                <div key={item.id}>
                  <label className="sp-pick" data-selected={on ? "true" : "false"} data-unavailable={reason ? "true" : "false"}>
                    {group.mode === "qty" ? null : (
                      <input
                        type={group.mode === "one" && group.id === "base" ? "radio" : "checkbox"}
                        name={`choice-${group.id}`}
                        checked={on}
                        disabled={Boolean(reason)}
                        aria-label={item.name}
                        onChange={() => setQuantity(item, group, on ? 0 : 1)}
                      />
                    )}
                    {customLayout ? (
                      <span className="sp-grow sp-parts">
                        {draft.layout.map((key) =>
                          key === "image" ? imageNode : key === "name" ? nameNode : key === "description" ? descriptionNode : priceNode,
                        )}
                        {availabilityNode}
                      </span>
                    ) : (
                      <>
                        {imageNode}
                        <span className="sp-grow">
                          {nameNode}
                          {descriptionNode}
                          {availabilityNode}
                        </span>
                        {priceNode}
                      </>
                    )}
                    {group.mode === "qty" ? (
                      <span className="sp-qty">
                        <button type="button" aria-label={`Fewer ${item.name}`} disabled={Boolean(reason) || qty <= 0} onClick={() => setQuantity(item, group, qty - 1)}>−</button>
                        <span>{qty}</span>
                        <button type="button" aria-label={`More ${item.name}`} disabled={Boolean(reason) || (Number.isFinite(room) && qty >= room)} onClick={() => setQuantity(item, group, qty + 1)}>+</button>
                      </span>
                    ) : null}
                  </label>
                  {item.pricing === "ask" && on && (group.id === "base" ? draft.enabled.price : true) ? (
                    <label className="sp-field">
                      Your price ({tenant.currency})
                      <input
                        inputMode="decimal"
                        value={ownPrice[item.id] ?? item.price}
                        onChange={(event) => setOwnPrice((current) => ({ ...current, [item.id]: event.target.value }))}
                      />
                    </label>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
        {draft.enabled.questions
          ? draft.questions.filter((question) => question.name.trim()).map((question) => (
              <div key={question.id}>
                <strong>{question.name}</strong>
                <div>
                  {question.kind === "text" ? (
                    <textarea rows={2} aria-label={question.name} />
                  ) : (
                    question.answers.filter((answer) => answer.name.trim()).map((answer) => (
                      <label className="sp-check" key={answer.id}>
                        <input
                          type={question.kind === "one" ? "radio" : "checkbox"}
                          name={`answer-${question.id}`}
                          checked={Boolean(answersOn[answer.id])}
                          onChange={() =>
                            setAnswersOn((current) => {
                              if (question.kind !== "one") return { ...current, [answer.id]: !current[answer.id] };
                              const next = { ...current };
                              for (const row of question.answers) next[row.id] = row.id === answer.id;
                              return next;
                            })
                          }
                        />
                        {answer.name}
                        {parseAmount(answer.price, tenant.currency) ? ` +${money(parseAmount(answer.price, tenant.currency) ?? 0)}` : ""}
                      </label>
                    ))
                  )}
                </div>
              </div>
            ))
          : null}
        {draft.enabled.request ? (
          <>
            <button type="button" className="sp-upload" disabled aria-describedby="sp-upload-help">
              {draft.photoPrompt || "Upload a photo"}
              {draft.photoRequired ? " *" : ""}
            </button>
            <small id="sp-upload-help">Photo uploads are unavailable in this preview.</small>
          </>
        ) : null}
        {draft.enabled.notes ? (
          <label className="sp-field">
            {draft.notesLabel || "Notes"}
            <textarea rows={2} />
          </label>
        ) : null}
        <div className="sp-subtotal"><span>Subtotal</span><span>{totalLabel}</span></div>
        <div className="sp-total"><span>Total</span><span>{totalLabel}</span></div>
        {step < 3 ? (
          <button type="button" className="sp-primary" onClick={() => go(3)}>
            Review selection →
          </button>
        ) : null}
      </div>
    </div>
  );

  if (serviceId && !editing) {
    return (
      <div>
        <h1>Service not found</h1>
        <p><Link to="/services">Back to services</Link></p>
      </div>
    );
  }

  return (
    <div className="sp-builder">
      <div className="sp-top">
        <div>
          <p className="sp-kicker">Services</p>
          <div className="sp-heading">
            <span className="sp-stepno" aria-hidden="true">{step}</span>
            <h1>{step === 1 ? "Setup" : step === 2 ? "Fill in details" : "Review"}</h1>
            {step !== 1 ? (
              <button type="button" className="sp-setuplink" onClick={() => setStep(1)}>
                Step 1 · Setup
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <p className="note-banner" role="note">
        Local preview only. This draft and the saved service stay in this workspace. They are not saved to a server.
      </p>
      {error ? <p role="alert">{error}</p> : null}

      <div className="sp-grid">
        <div>
      {step === 1 ? (
        <section className="sp-setup" aria-labelledby="setup-heading">
          <h2 id="setup-heading">1 · Service setup</h2>
          <div className="sp-setupblock">
            <label className="sp-field">
              Shared daily resource
              <select
                value={draft.resource}
                onChange={(event) => patch({ resource: event.target.value as BuilderDraft["resource"] })}
              >
                <option value="staff">Staff</option>
                <option value="atv">ATVs</option>
              </select>
            </label>
            {setupOptions.length > 0 ? (
              <>
                <h3>{draft.resource === "atv" ? "Which packages use ATVs?" : "Which services need staff?"}</h3>
                {setupOptions.map((item) => (
                  <div className="sp-resource-row" key={item.id}>
                    <label className="sp-check">
                      <input
                        type="checkbox"
                        checked={item.needsStaff}
                        onChange={(event) => updateOption(item.id, { needsStaff: event.target.checked })}
                      />
                      {item.name.trim() || "Untitled option"}
                    </label>
                    {draft.resource === "atv" && item.needsStaff ? (
                      <label className="sp-field">
                        ATVs per package
                        <input
                          inputMode="numeric"
                          aria-label={`ATVs per package for ${item.name.trim() || "Untitled option"}`}
                          value={item.unitsUsed}
                          onChange={(event) => updateOption(item.id, { unitsUsed: event.target.value })}
                        />
                      </label>
                    ) : null}
                  </div>
                ))}
                {linkedSetup ? (
                  <>
                    <div className="sp-inputgrid">
                      <label className="sp-field">
                        {resourceLabel}
                        <input inputMode="numeric" value={draft.staff} onChange={(event) => patch({ staff: event.target.value })} />
                      </label>
                      {draft.resource === "staff" ? (
                        <label className="sp-field">
                          Daily slots per person
                          <input inputMode="numeric" value={draft.slots} onChange={(event) => patch({ slots: event.target.value })} />
                        </label>
                      ) : null}
                    </div>
                    <p className="sp-tip">{resourceSummary}</p>
                    <details>
                      <summary>Change for a date{draft.overrides.length ? ` (${draft.overrides.length})` : ""}</summary>
                      <div className="sp-inputgrid">
                        <label className="sp-field">
                          Date
                          <input
                            type="date"
                            min="0001-01-01"
                            max="9999-12-31"
                            value={overrideDate}
                            onChange={(event) => setOverrideDate(event.target.value)}
                          />
                        </label>
                        <label className="sp-field">
                          {resourceLabel}
                          <input
                            inputMode="numeric"
                            placeholder="Use 0 to close"
                            value={overrideStaff}
                            onChange={(event) => setOverrideStaff(event.target.value)}
                          />
                        </label>
                      </div>
                      <div className="sp-actions">
                        <span className="sp-tip">
                          {!calendarDate(overrideDate)
                            ? ""
                            : draft.overrides.some((row) => row.date === overrideDate)
                              ? `Set to ${draft.overrides.find((row) => row.date === overrideDate)?.staff} for this date`
                              : `Default · ${draft.staff || "0"}`}
                        </span>
                        <button type="button" className="sp-secondary" onClick={() => addOverride()}>
                          Set date
                        </button>
                      </div>
                      {[...draft.overrides].sort((left, right) => left.date.localeCompare(right.date)).map((row) => (
                        <div className="sp-actions" key={row.date}>
                          <span>{row.date} · {row.staff} available</span>
                          <button
                            type="button"
                            className="sp-textbtn"
                            aria-label={`Use default for ${row.date}`}
                            onClick={() => {
                              patch({ overrides: draft.overrides.filter((item) => item.date !== row.date) });
                              if (overrideDate === row.date) setOverrideStaff("");
                            }}
                          >
                            Use default
                          </button>
                        </div>
                      ))}
                    </details>
                  </>
                ) : null}
              </>
            ) : null}
          </div>

          <h3>Card layout</h3>
          <p className="sp-tip">Set the order of the service details. Only enabled sections appear in the editor.</p>
          {draft.layout.map((key, index) => (
            <div className="sp-layoutrow" key={key}>
              <label className="sp-check">
                <input
                  type="checkbox"
                  checked={key === "name" ? true : draft.enabled[key]}
                  disabled={key === "name"}
                  onChange={(event) => {
                    if (key === "name") return;
                    patch({ enabled: { ...draft.enabled, [key]: event.target.checked } });
                  }}
                />
                {LAYOUT_LABELS[key]}
              </label>
              <span>
                <button
                  type="button"
                  aria-label={`Move ${LAYOUT_LABELS[key]} up`}
                  disabled={index === 0}
                  onClick={() => {
                    const layout = [...draft.layout];
                    [layout[index - 1], layout[index]] = [layout[index]!, layout[index - 1]!];
                    patch({ layout });
                  }}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${LAYOUT_LABELS[key]} down`}
                  disabled={index === draft.layout.length - 1}
                  onClick={() => {
                    const layout = [...draft.layout];
                    [layout[index + 1], layout[index]] = [layout[index]!, layout[index + 1]!];
                    patch({ layout });
                  }}
                >
                  ↓
                </button>
              </span>
            </div>
          ))}
          {(["extras", "questions", "request", "notes"] as const).map((key) => (
            <label className="sp-check" key={key}>
              <input
                type="checkbox"
                checked={draft.enabled[key]}
                onChange={(event) => patch({ enabled: { ...draft.enabled, [key]: event.target.checked } })}
              />
              {LAYOUT_LABELS[key]}
            </label>
          ))}
          <p className="sp-tip">Turning off Price makes the base service free. Add-ons, priced answers and fees keep their prices. Availability stays in this workspace and is not saved to a server.</p>
          <div className="sp-actions">
            <Link className="sp-secondary" to="/services">Back to services</Link>
            <button
              type="button"
              className="sp-primary"
              onClick={() => continueFromSetup()}
            >
              Save & continue
            </button>
          </div>
        </section>
      ) : null}

            {step === 2 ? (
              <>
                {draft.groups.filter((group) => group.id === "base" || draft.enabled.extras).map((group) => (
                  <section className="sp-card" key={group.id} aria-label={group.name}>
                    <div className="sp-cardhead">
                      <h2>{group.name}</h2>
                      <div className="sp-row">
                        <select
                          className="sp-mode"
                          aria-label={`Selection for ${group.name}`}
                          value={group.mode}
                          onChange={(event) => {
                            const mode = event.target.value as GroupMode;
                            const previous = group.mode;
                            patch({
                              groups: draft.groups.map((row) => (row.id === group.id ? { ...row, mode } : row)),
                            });
                            const shown = group.items.filter((item) => {
                              if (optionReason(item, group)) return false;
                              if (group.id === "base" || previous === "qty") return (selected[item.id] ?? 0) > 0;
                              return Boolean(addonOn[item.id]);
                            });
                            const kept = mode === "one" ? shown.slice(0, 1) : shown;
                            setSelected((current) => {
                              const next = { ...current };
                              for (const item of group.items) delete next[item.id];
                              if (group.id === "base" || mode === "qty") {
                                for (const item of kept) {
                                  next[item.id] =
                                    mode === "qty" && previous === "qty"
                                      ? (selected[item.id] ?? startAt(item, { ...group, mode }))
                                      : mode === "qty"
                                        ? startAt(item, { ...group, mode })
                                        : 1;
                                }
                              }
                              return next;
                            });
                            if (group.id !== "base") {
                              setAddonOn((current) => {
                                const next = { ...current };
                                for (const item of group.items) next[item.id] = mode !== "qty" && kept.some((row) => row.id === item.id);
                                return next;
                              });
                            }
                          }}
                        >
                          <option value="one">Choose one</option>
                          <option value="many">Choose multiple</option>
                          <option value="qty">Choose quantity</option>
                        </select>
                        <button
                          type="button"
                          className="sp-secondary"
                          aria-label={`Settings for ${group.name}`}
                          onClick={() => setSettingsFor((current) => (current === group.id ? null : group.id))}
                        >
                          Settings
                        </button>
                      </div>
                    </div>
                    {settingsFor === group.id ? (
                      <div className="sp-settingspanel">
                        {group.id === "base" ? (
                          <label className="sp-field">
                            Card title
                            <input value={draft.title} onChange={(event) => patch({ title: event.target.value })} placeholder="Optional card title" />
                          </label>
                        ) : null}
                        <label className="sp-field">
                          Group name
                          <input
                            value={group.name}
                            onChange={(event) =>
                              patch({
                                groups: draft.groups.map((row) =>
                                  row.id === group.id ? { ...row, name: event.target.value } : row,
                                ),
                              })
                            }
                          />
                        </label>
                        <button type="button" className="sp-secondary" onClick={() => setSettingsFor(null)}>Done</button>
                      </div>
                    ) : null}
                    {group.items.map((item) =>
                      openId === item.id ? (
                        <div className="sp-editbox" key={item.id}>
                          {draft.enabled.image ? (
                            <div className="sp-imgwrap">
                              <div className="sp-pic">{item.image ? <img alt="" src={item.image} /> : "No image"}</div>
                              <button
                                type="button"
                                className="sp-textbtn"
                                onClick={() => {
                                  setUploadFor(item.id);
                                  fileRef.current?.click();
                                }}
                              >
                                {item.image ? "Replace image" : "Add image"}
                              </button>
                              {item.image ? (
                                <button type="button" className="sp-textbtn" onClick={() => updateOption(item.id, { image: "" })}>
                                  Remove
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                          <label className="sp-field">
                            {group.id === "base" ? "Option name" : "Add-on name"}
                            <input value={item.name} onChange={(event) => updateOption(item.id, { name: event.target.value })} />
                          </label>
                          {group.id !== "base" || draft.enabled.price ? (
                            <div className="sp-inputgrid">
                              <label className="sp-field">
                                Pricing
                                <select
                                  value={item.pricing}
                                  onChange={(event) => updateOption(item.id, { pricing: event.target.value as PricingKind })}
                                >
                                  {Object.entries(group.id === "base" ? KINDS : { paid: KINDS.paid, free: KINDS.free, ask: KINDS.ask }).map(
                                    ([value, label]) => (
                                      <option key={value} value={value}>{label}</option>
                                    ),
                                  )}
                                </select>
                              </label>
                              {item.pricing === "free" ? null : (
                                <label className="sp-field">
                                  {item.pricing === "ask" ? `Suggested (${tenant.currency})` : `Price (${tenant.currency})`}
                                  <input
                                    inputMode="decimal"
                                    value={item.price}
                                    onChange={(event) => updateOption(item.id, { price: event.target.value })}
                                  />
                                </label>
                              )}
                              {item.pricing === "plan" ? (
                                <label className="sp-field">
                                  Repeat every
                                  <select value={item.plan} onChange={(event) => updateOption(item.id, { plan: event.target.value as PlanPeriod })}>
                                    <option value="week">Week</option>
                                    <option value="month">Month</option>
                                    <option value="year">Year</option>
                                  </select>
                                </label>
                              ) : null}
                            </div>
                          ) : null}
                          {draft.enabled.description ? (
                            <label className="sp-field">
                              Description
                              <textarea rows={2} value={item.description} onChange={(event) => updateOption(item.id, { description: event.target.value })} placeholder="What’s included?" />
                            </label>
                          ) : null}
                          <details className="sp-settings" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
                            <summary>Additional settings</summary>
                            <details className="sp-fold" open>
                              <summary>Availability & limits</summary>
                              {group.id === "base" ? (
                                <label className="sp-field">
                                  Duration (minutes)
                                  <input
                                    inputMode="numeric"
                                    value={item.durationMinutes}
                                    onChange={(event) => updateOption(item.id, { durationMinutes: event.target.value })}
                                  />
                                </label>
                              ) : null}
                              <label className="sp-field">
                                {group.id === "base" ? "Daily sales limit (optional)" : "Daily add-on limit (optional)"}
                                <input
                                  inputMode="numeric"
                                  placeholder="Unlimited"
                                  value={item.cap}
                                  onChange={(event) => updateOption(item.id, { cap: event.target.value })}
                                />
                              </label>
                              {group.mode === "qty" ? (
                                <div className="sp-inputgrid">
                                  <label className="sp-field">
                                    Minimum per booking
                                    <input inputMode="numeric" value={item.min} onChange={(event) => updateOption(item.id, { min: event.target.value })} />
                                  </label>
                                  <label className="sp-field">
                                    Maximum per booking
                                    <input inputMode="numeric" value={item.max} onChange={(event) => updateOption(item.id, { max: event.target.value })} />
                                  </label>
                                </div>
                              ) : null}
                              <label className="sp-field">
                                Availability
                                <select value={item.state} onChange={(event) => updateOption(item.id, { state: event.target.value as OptionDraft["state"] })}>
                                  <option value="active">Available</option>
                                  <option value="paused">Unavailable</option>
                                  <option value="sold">Sold out</option>
                                  <option value="hidden">Hidden</option>
                                </select>
                              </label>
                              <div className="sp-inputgrid">
                                <label className="sp-field">
                                  First date
                                  <input type="date" value={item.start} onChange={(event) => updateOption(item.id, { start: event.target.value })} />
                                </label>
                                <label className="sp-field">
                                  Last date
                                  <input type="date" value={item.end} onChange={(event) => updateOption(item.id, { end: event.target.value })} />
                                </label>
                              </div>
                              {group.id !== "base" ? (
                                <label className="sp-field">
                                  Offer with
                                  <select value={item.only} onChange={(event) => updateOption(item.id, { only: event.target.value })}>
                                    <option value="">Any selected service</option>
                                    {base.items.map((option) => (
                                      <option key={option.id} value={option.id}>{option.name.trim() || "Untitled option"}</option>
                                    ))}
                                  </select>
                                </label>
                              ) : null}
                              <label className="sp-check">
                                <input type="checkbox" checked={item.remaining} onChange={(event) => updateOption(item.id, { remaining: event.target.checked })} />
                                Show remaining quantity
                              </label>
                              <label className="sp-check">
                                <input type="checkbox" checked={item.hide} onChange={(event) => updateOption(item.id, { hide: event.target.checked })} />
                                Hide when unavailable
                              </label>
                            </details>
                          </details>
                          {moreFor === item.id ? (
                            <div className="sp-more">
                              <button
                                type="button"
                                className="sp-secondary"
                                onClick={() => {
                                  const copy = { ...item, id: newId(), name: item.name ? `${item.name} copy` : "" };
                                  patch({
                                    groups: draft.groups.map((row) =>
                                      row.id === group.id ? { ...row, items: [...row.items, copy] } : row,
                                    ),
                                  });
                                  setOpenId(copy.id);
                                  setMoreFor(null);
                                }}
                              >
                                Duplicate
                              </button>
                              <button
                                type="button"
                                className="sp-secondary"
                                disabled={group.items.length < 2 && group.id === "base"}
                                onClick={() => {
                                  patch({
                                    groups: draft.groups.map((row) =>
                                      row.id === group.id ? { ...row, items: row.items.filter((entry) => entry.id !== item.id) } : row,
                                    ),
                                  });
                                  setOpenId(null);
                                  setMoreFor(null);
                                }}
                              >
                                Remove option
                              </button>
                            </div>
                          ) : null}
                          <div className="sp-editfoot">
                            <button type="button" className="sp-textbtn" onClick={() => setMoreFor((current) => (current === item.id ? null : item.id))}>
                              More
                            </button>
                            <button type="button" className="sp-done" onClick={() => { setOpenId(null); setMoreFor(null); }}>Done</button>
                          </div>
                        </div>
                      ) : (
                        <button type="button" className="sp-compact" key={item.id} onClick={() => setOpenId(item.id)}>
                          {draft.enabled.image && item.image ? <span className="sp-pic"><img alt="" src={item.image} /></span> : null}
                          <span className="sp-grow">{item.name.trim() || "Untitled option"}{item.state !== "active" ? ` · ${item.state}` : ""}</span>
                          <span>{priceText(item, group.id === "base")}</span>
                        </button>
                      ),
                    )}
                    <button
                      type="button"
                      className="sp-textbtn"
                      onClick={() => {
                        const item = blankOption();
                        if (group.id === "base") {
                          const eligible = base.items.filter((option) => !(draft.enabled.price && option.pricing === "plan"));
                          item.needsStaff =
                            draft.resource === "atv" || (eligible.length > 0 && eligible.every((option) => option.needsStaff));
                        }
                        patch({
                          groups: draft.groups.map((row) =>
                            row.id === group.id ? { ...row, items: [...row.items, item] } : row,
                          ),
                        });
                        setOpenId(item.id);
                      }}
                    >
                      {group.id === "base" ? "+ Add service option" : "+ Add add-on"}
                    </button>
                  </section>
                ))}

                {draft.enabled.questions ? (
                  <section className="sp-card" aria-label="Questions">
                    <div className="sp-cardhead">
                      <h2>Questions</h2>
                      <button type="button" className="sp-secondary" onClick={() => setQuestionsOpen((value) => !value)}>
                        {questionsOpen ? "Done" : `Edit (${draft.questions.length})`}
                      </button>
                    </div>
                    {questionsOpen
                      ? draft.questions.map((question) => (
                          <div key={question.id}>
                            <label className="sp-field">
                              Question
                              <input
                                value={question.name}
                                onChange={(event) =>
                                  patch({
                                    questions: draft.questions.map((row) =>
                                      row.id === question.id ? { ...row, name: event.target.value } : row,
                                    ),
                                  })
                                }
                              />
                            </label>
                            <label className="sp-field">
                              Answer type
                              <select
                                value={question.kind}
                                onChange={(event) =>
                                  patch({
                                    questions: draft.questions.map((row) =>
                                      row.id === question.id ? { ...row, kind: event.target.value as QuestionKind } : row,
                                    ),
                                  })
                                }
                              >
                                <option value="many">Checkboxes</option>
                                <option value="one">Choose one</option>
                                <option value="text">Written answer</option>
                              </select>
                            </label>
                            <label className="sp-field">
                              <input
                                type="checkbox"
                                checked={Boolean(question.required)}
                                onChange={(event) =>
                                  patch({
                                    questions: draft.questions.map((row) =>
                                      row.id === question.id ? { ...row, required: event.target.checked } : row,
                                    ),
                                  })
                                }
                              />
                              Required
                            </label>
                            {question.kind === "text"
                              ? null
                              : question.answers.map((answer, index) => (
                                  <div className="sp-inputgrid" key={answer.id}>
                                    <label className="sp-field">
                                      Answer {index + 1}
                                      <input
                                        value={answer.name}
                                        onChange={(event) =>
                                          patch({
                                            questions: draft.questions.map((row) =>
                                              row.id === question.id
                                                ? {
                                                    ...row,
                                                    answers: row.answers.map((item) =>
                                                      item.id === answer.id ? { ...item, name: event.target.value } : item,
                                                    ),
                                                  }
                                                : row,
                                            ),
                                          })
                                        }
                                      />
                                    </label>
                                    <label className="sp-field">
                                      Extra ({tenant.currency})
                                      <input
                                        inputMode="decimal"
                                        value={answer.price}
                                        onChange={(event) =>
                                          patch({
                                            questions: draft.questions.map((row) =>
                                              row.id === question.id
                                                ? {
                                                    ...row,
                                                    answers: row.answers.map((item) =>
                                                      item.id === answer.id ? { ...item, price: event.target.value } : item,
                                                    ),
                                                  }
                                                : row,
                                            ),
                                          })
                                        }
                                      />
                                    </label>
                                  </div>
                                ))}
                          </div>
                        ))
                      : null}
                    {questionsOpen ? (
                      <button
                        type="button"
                        className="sp-textbtn"
                        onClick={() =>
                          patch({
                            questions: [
                              ...draft.questions,
                              {
                                id: newId(),
                                name: "",
                                kind: "many",
                                required: false,
                                answers: [
                                  { id: newId(), name: "", price: "0" },
                                  { id: newId(), name: "", price: "0" },
                                ],
                              },
                            ],
                          })
                        }
                      >
                        + Add question
                      </button>
                    ) : null}
                  </section>
                ) : null}

                {draft.enabled.request ? (
                  <section className="sp-card" aria-label="Customer photo">
                    <div className="sp-cardhead">
                      <h2>Customer photo</h2>
                      <button type="button" className="sp-secondary" onClick={() => setPhotoOpen((value) => !value)}>
                        {photoOpen ? "Done" : "Edit"}
                      </button>
                    </div>
                    {photoOpen ? (
                      <>
                        <label className="sp-field">
                          Upload prompt
                          <input value={draft.photoPrompt} onChange={(event) => patch({ photoPrompt: event.target.value })} />
                        </label>
                        <label className="sp-check">
                          <input
                            type="checkbox"
                            checked={draft.photoRequired}
                            onChange={(event) => patch({ photoRequired: event.target.checked })}
                          />
                          Required
                        </label>
                      </>
                    ) : null}
                  </section>
                ) : null}

                {draft.enabled.notes ? (
                  <section className="sp-card" aria-label="Notes">
                    <div className="sp-cardhead">
                      <h2>Notes</h2>
                      <button type="button" className="sp-secondary" onClick={() => setNotesOpen((value) => !value)}>
                        {notesOpen ? "Done" : "Edit"}
                      </button>
                    </div>
                    {notesOpen ? (
                      <label className="sp-field">
                        Notes label
                        <input value={draft.notesLabel} onChange={(event) => patch({ notesLabel: event.target.value })} />
                      </label>
                    ) : null}
                  </section>
                ) : null}

                <div className="sp-savebar">
                  <button
                    type="button"
                    className="sp-textbtn"
                    onClick={() =>
                      patch({
                        groups: [...draft.groups, { id: newId(), name: "New group", mode: "many", items: [] }],
                      })
                    }
                  >
                    + Add group
                  </button>
                  <span className="sp-muted">Local preview only</span>
                  <button type="button" className="sp-primary" onClick={() => go(3)}>
                    Continue to review
                  </button>
                </div>
              </>
            ) : step === 3 ? (
              <section className="sp-card sp-review" aria-labelledby="review-heading">
                <h2 id="review-heading">Review selection</h2>
                <p className="sp-tip">Preview for {previewDate} · {serviceName || "Service"}</p>
                <dl>
                  <div><dt>Service</dt><dd>{serviceName}</dd></div>
                  <div>
                    <dt>Price</dt>
                    <dd>
                      {customerPricedSelection
                        ? `Customer sets price, suggested ${money(subtotal)}`
                        : totalLabel}
                    </dd>
                  </div>
                  <div><dt>Duration</dt><dd>{savedDuration(primary?.durationMinutes ?? "60")} minutes</dd></div>
                  <div>
                    <dt>Description</dt>
                    <dd>{draft.enabled.description ? primary?.description.trim() || "No description." : "No description."}</dd>
                  </div>
                  <div>
                    <dt>Options</dt>
                    <dd>{visibleOptions.map((item) => item.name).join(", ") || "None"}</dd>
                  </div>
                  <div>
                    <dt>Daily availability</dt>
                    <dd>
                      {setupOptions.length === 0 || !linkedSetup
                        ? "No shared daily limit."
                        : `${resourceSummary} Preview date ${previewDate} has ${dayCapacity(draft, previewDate)} ${draft.resource === "atv" ? "ATV" : "appointment"}${dayCapacity(draft, previewDate) === 1 ? "" : "s"}.`}
                    </dd>
                  </div>
                  <div><dt>Saved where</dt><dd>This workspace only. Not saved to a server.</dd></div>
                </dl>
                <p className="sp-tip">Local preview only. No booking, redemption or payment is submitted. The saved service is not saved to a server.</p>
                <div className="sp-actions">
                  <button type="button" className="sp-secondary" onClick={() => setStep(2)}>Back to details</button>
                  <button type="button" className="sp-primary" onClick={save} disabled={saving}>Save</button>
                </div>
              </section>
            ) : null}
        </div>

          <aside className="sp-preview" aria-label="Live preview">
            <div className="sp-preview-head">
              <h2>Live preview</h2>
              <div className="sp-devices">
                <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>Full-width preview</button>
                <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>Mobile preview</button>
              </div>
            </div>
            <label className="sp-field">
              Preview date
              <input type="date" value={previewDate} onChange={(event) => setPreviewDate(event.target.value)} />
            </label>
            {previewCard}
            <p className="sp-muted">Changes update this preview as you type. Nothing here is saved to a server.</p>
          </aside>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file || !uploadFor) return;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") updateOption(uploadFor, { image: reader.result });
          };
          reader.readAsDataURL(file);
          event.target.value = "";
        }}
      />
    </div>
  );
}
