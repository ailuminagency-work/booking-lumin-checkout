import { minorUnitFactor, type CurrencyCode, type Service } from "@lumin/contracts";
import {
  serviceAvailablePerDay,
  serviceCustomerSetsPrice,
  serviceImage,
  serviceItemCustomerSetsPrice,
  serviceItemSubscriptionPeriod,
  serviceQuestionOrder,
  serviceSubscriptionPeriod,
  serviceWrittenQuestionRecords,
  serviceWrittenQuestions,
} from "../data/api";
import type { PortalStore } from "../data/mockTenant";
import type { TenantContext } from "@lumin/contracts";
import {
  getSavedEmbedService,
  type EmbedDraft,
  type EmbedOption,
  type EmbedQuestion,
} from "../demo-embed/catalog";

export type BuilderDraft = EmbedDraft;

function moneyText(amount: number, currency: CurrencyCode): string {
  const factor = minorUnitFactor(currency);
  const digits = Math.log10(factor);
  return (amount / factor).toFixed(digits);
}

function blankOption(name: string, price: string, durationMinutes: string): EmbedOption {
  return {
    id: crypto.randomUUID(),
    name,
    description: "",
    pricing: "paid",
    price,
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
    durationMinutes,
    needsStaff: true,
    unitsUsed: "1",
    min: "1",
    max: "",
    only: "",
  };
}

export function emptyBuilderDraft(): BuilderDraft {
  return {
    title: "",
    groups: [
      { id: "base", name: "Service options", mode: "one", items: [blankOption("", "0", "60")] },
      { id: "extra", name: "Add-ons", mode: "many", items: [] },
    ],
    questions: [],
    photoPrompt: "Upload a photo",
    photoRequired: false,
    notesLabel: "Notes",
    resource: "staff",
    staff: "1",
    slots: "1",
    overrides: [],
    layout: ["image", "name", "price", "description"],
    enabled: {
      image: true,
      price: true,
      description: true,
      extras: true,
      questions: true,
      request: true,
      notes: false,
    },
  };
}

function questionsFromService(service: Service): EmbedQuestion[] {
  const currency = service.currency;
  const written = serviceWrittenQuestionRecords(service.id);
  const order = serviceQuestionOrder(service.id);
  if (order.length > 0) {
    return order.flatMap((entry): EmbedQuestion[] => {
      if (entry.kind === "written") {
        return [{ id: crypto.randomUUID(), name: entry.prompt, kind: "text", required: Boolean(entry.required), answers: [] }];
      }
      const question = service.questions.find((row) => row.id === entry.id);
      if (!question || question.kind === "quantity") return [];
      return [{
        id: question.id,
        name: question.prompt,
        kind: question.kind === "single_choice" ? "one" : "many",
        required: question.required,
        answers: question.choices.map((choice) => ({
          id: choice.id,
          name: choice.label,
          price: moneyText(choice.priceDelta, currency),
        })),
      }];
    });
  }
  return [
    ...service.questions.filter((question) => question.kind !== "quantity").map((question) => ({
      id: question.id,
      name: question.prompt,
      kind: question.kind === "single_choice" ? "one" as const : "many" as const,
      required: question.required,
      answers: question.choices.map((choice) => ({
        id: choice.id,
        name: choice.label,
        price: moneyText(choice.priceDelta, currency),
      })),
    })),
    ...written.map((question) => ({
      id: crypto.randomUUID(),
      name: question.prompt,
      kind: "text" as const,
      required: question.required,
      answers: [],
    })),
  ];
}

function catalogDraftFromService(ctx: TenantContext, service: Service, store: PortalStore): BuilderDraft {
  const draft = emptyBuilderDraft();
  const currency = service.currency;
  const duration = String(service.durationMinutes);
  const image = serviceImage(ctx, service.id, store) ?? "";
  draft.title = service.name;
  draft.enabled.image = Boolean(image);
  draft.enabled.description = Boolean(service.description);
  draft.enabled.extras = service.addons.length > 0;
  draft.enabled.questions = service.questions.length > 0 || serviceWrittenQuestions(service.id).length > 0;
  draft.enabled.price = true;
  const daily = serviceAvailablePerDay(ctx, service.id, store);
  if (daily != null) {
    draft.staff = String(daily);
    draft.slots = "1";
  }
  if (service.archetype === "cart" || service.items.some((item) => item.maxQty > 1 || item.minQty > 0)) {
    draft.groups[0]!.mode = "qty";
  }

  if (service.items.length > 0) {
    draft.groups[0]!.items = service.items.map((item) => {
      const option = blankOption(item.name, moneyText(item.unitPrice, currency), duration);
      option.id = item.id;
      option.description = item.description ?? "";
      option.min = String(item.minQty);
      option.max = String(item.maxQty);
      if (serviceItemCustomerSetsPrice(item.id)) option.pricing = "ask";
      const plan = serviceItemSubscriptionPeriod(item.id);
      if (plan) {
        option.pricing = "plan";
        option.plan = plan;
      }
      option.image = image;
      return option;
    });
  } else {
    const amount = service.rental && service.items.length === 0 ? service.rental.pricePerPeriod : service.basePrice;
    const option = blankOption(service.name, moneyText(amount, currency), duration);
    option.description = service.description;
    option.image = image;
    if (serviceCustomerSetsPrice(service.id)) option.pricing = "ask";
    const plan = serviceSubscriptionPeriod(service.id);
    if (plan) {
      option.pricing = "plan";
      option.plan = plan;
    }
    draft.groups[0]!.items = [option];
  }

  draft.groups[1]!.items = service.addons.map((addon) => {
    const option = blankOption(addon.name, moneyText(addon.price, currency), duration);
    option.id = addon.id;
    return option;
  });
  draft.questions = questionsFromService(service);
  return draft;
}

function overlayOption(prior: EmbedOption | undefined, live: EmbedOption): EmbedOption {
  if (!prior) return live;
  return {
    ...prior,
    name: live.name,
    description: live.description,
    pricing: live.pricing,
    price: live.price,
    plan: live.plan,
    image: live.image || prior.image,
    durationMinutes: live.durationMinutes,
    min: live.min,
    max: live.max,
  };
}

/** Reopen a saved service in the approved builder without inventing catalog fields. */
export function builderDraftFromService(
  ctx: TenantContext,
  service: Service,
  store: PortalStore,
): BuilderDraft {
  const live = catalogDraftFromService(ctx, service, store);
  const saved = getSavedEmbedService(service.id);
  if (!saved?.draft) return live;

  const draft = structuredClone(saved.draft);
  draft.title = live.title;
  draft.groups[0] = {
    ...(draft.groups[0] ?? live.groups[0]!),
    items: live.groups[0]!.items.map((item, index) =>
      overlayOption(draft.groups[0]?.items.find((row) => row.id === item.id) ?? draft.groups[0]?.items[index], item),
    ),
  };
  const extra = draft.groups[1] ?? live.groups[1]!;
  draft.groups[1] = {
    ...extra,
    items: live.groups[1]!.items.map((item, index) =>
      overlayOption(extra.items.find((row) => row.id === item.id) ?? extra.items[index], item),
    ),
  };
  draft.questions = live.questions;
  draft.staff = live.staff;
  draft.slots = live.slots;
  if (live.groups[0]?.mode === "qty") draft.groups[0]!.mode = "qty";
  draft.enabled = {
    ...draft.enabled,
    image: live.enabled.image || draft.enabled.image,
    description: live.enabled.description || draft.enabled.description,
    extras: live.enabled.extras,
    questions: live.enabled.questions,
    price: live.enabled.price,
  };
  return draft;
}
