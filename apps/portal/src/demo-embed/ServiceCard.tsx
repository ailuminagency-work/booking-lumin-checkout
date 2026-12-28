import { useMemo, useState } from "react";
import { formatMoneyLocalized } from "@lumin/i18n";
import {
  dayCapacity,
  groupModeLabel,
  linkedDailyLimit,
  optionPrice,
  parseAmount,
  remainingOnDay,
  savedDuration,
  type EmbedDraft,
  type EmbedGroup,
  type EmbedOption,
  type SavedEmbedService,
} from "./catalog";
import "../pages/service-builder.css";

interface CardState {
  selected: Record<string, number>;
  addonOn: Record<string, boolean>;
  addonQty: Record<string, number>;
  answersOn: Record<string, boolean>;
  ownPrice: Record<string, string>;
  promoOpen: boolean;
  promo: string;
  notes: string;
  photoName: string;
}

export interface ServiceCardSelection {
  option: EmbedOption;
  durationMinutes: number;
  totalMinor: number;
  totalLabel: string;
  notes: string;
  photoName: string;
  addonIds?: string[];
  optionIds?: string[];
  /** Base-option quantities collected on the glass card. */
  optionQtys?: Record<string, number>;
  /** Add-on quantities collected on the glass card. */
  addonQtys?: Record<string, number>;
  /** Customer-set prices collected on the glass card. */
  ownPrices?: Record<string, string>;
  /** Written answers collected on the glass card. */
  textAnswers?: Record<string, string>;
  /** Choice answers collected on the glass card, keyed by question id. */
  choiceAnswers?: Record<string, string[]>;
}

function money(service: SavedEmbedService, minor: number): string {
  return formatMoneyLocalized({ amount: minor, currency: service.currency }, "en-US");
}

function chargedPrice(
  service: SavedEmbedService,
  option: EmbedOption,
  baseGroup: boolean,
  ownPrice: Record<string, string>,
): number {
  const enabled = baseGroup ? service.draft.enabled.price : true;
  if (option.pricing === "ask" && enabled) {
    return parseAmount(ownPrice[option.id] ?? option.price, service.currency) ?? 0;
  }
  return optionPrice(option, enabled, service.currency);
}

function priceText(
  service: SavedEmbedService,
  option: EmbedOption,
  baseGroup: boolean,
  ownPrice: Record<string, string>,
): string {
  const enabled = baseGroup ? service.draft.enabled.price : true;
  if (option.pricing === "ask" && enabled) return "Your price";
  const amount = money(service, chargedPrice(service, option, baseGroup, ownPrice));
  return option.pricing === "plan" && enabled ? `${amount}/${option.plan}` : amount;
}

function startAt(option: EmbedOption, group: EmbedGroup): number {
  return group.mode === "qty" ? Math.max(1, Number(option.min) || 1) : 1;
}

function quantityCap(item: EmbedOption, group: EmbedGroup, room: number): number {
  const min = startAt(item, group);
  const savedMax = item.max.trim() ? Math.max(min, Number(item.max) || min) : 99;
  return Math.min(savedMax, Number.isFinite(room) ? Math.max(min, room) : 99);
}

function usesSharedPool(item: EmbedOption, priceEnabled: boolean): boolean {
  return item.needsStaff && !(priceEnabled && item.pricing === "plan");
}

function optionReason(
  service: SavedEmbedService,
  item: EmbedOption,
  group: EmbedGroup,
  date: string,
  selectedBaseId: string | null,
): string {
  const draft = service.draft;
  if (item.state === "hidden") return "hidden";
  if (group.id !== "base" && !draft.enabled.extras) return "hidden";
  if (group.id !== "base" && item.only && item.only !== selectedBaseId) return "hidden";
  if (item.state === "paused") return "Unavailable";
  if ((item.start && item.start > date) || (item.end && item.end < date)) return "Outside available dates";
  if (item.state === "sold") return "Sold out";
  if (item.cap.trim() && (Number(item.cap) || 0) <= 0) return "Sold out";
  const remaining = remainingOnDay(service, date);
  if (group.id === "base" && usesSharedPool(item, draft.enabled.price) && remaining === 0) return "Unavailable";
  if (group.id === "base" && linkedDailyLimit(draft) && dayCapacity(draft, date) <= 0 && usesSharedPool(item, draft.enabled.price)) {
    return "Unavailable";
  }
  return "";
}

function initialSelection(draft: EmbedDraft): Record<string, number> {
  const base = draft.groups[0];
  const first = base?.items.find((item) => item.name.trim() && item.state !== "hidden");
  if (!base || !first || base.mode !== "one") return {};
  return { [first.id]: 1 };
}

export function ServiceCard({
  service,
  date,
  phone = false,
  interactive = true,
  actionLabel,
  onAction,
}: {
  service: SavedEmbedService;
  date: string;
  phone?: boolean;
  interactive?: boolean;
  actionLabel?: string;
  onAction?: (selection: ServiceCardSelection) => void;
}) {
  const draft = service.draft;
  const base = draft.groups[0]!;
  const [state, setState] = useState<CardState>(() => ({
    selected: initialSelection(draft),
    addonOn: {},
    addonQty: {},
    answersOn: {},
    ownPrice: {},
    promoOpen: false,
    promo: "",
    notes: "",
    photoName: "",
  }));

  const chosenBase = base.items.find((item) => (state.selected[item.id] ?? 0) > 0) ?? null;
  const selectedBase =
    chosenBase ??
    (base.mode === "one" ? base.items.find((item) => item.name.trim() && item.state !== "hidden") ?? base.items[0] : null);
  const durationMinutes = savedDuration(selectedBase?.durationMinutes ?? "60");
  const remaining = remainingOnDay(service, date);
  const customLayout = draft.layout.join(",") !== "image,name,price,description";
  const serviceName = draft.title.trim() || selectedBase?.name.trim() || "Untitled service";

  const totals = useMemo(() => {
    const selectedBaseItems = base.items.filter((item) => item.name.trim() && (state.selected[item.id] ?? 0) > 0);
    const chosenBase = selectedBaseItems.length ? selectedBaseItems : selectedBase ? [selectedBase] : [];
    const baseTotal = chosenBase.reduce((sum, item) => {
      const quantity = base.mode === "qty" ? Math.max(0, state.selected[item.id] ?? 0) : 1;
      return sum + chargedPrice(service, item, true, state.ownPrice) * quantity;
    }, 0);
    const extras = draft.groups.slice(1).flatMap((group) =>
      group.items
        .filter((item) => state.addonOn[item.id])
        .map((item) => ({
          item,
          quantity: group.mode === "qty" ? Math.max(startAt(item, group), state.addonQty[item.id] ?? startAt(item, group)) : 1,
        })),
    );
    const addonTotal = extras.reduce((sum, row) => sum + chargedPrice(service, row.item, false, state.ownPrice) * row.quantity, 0);
    let total = baseTotal + addonTotal;
    const multipliers: number[] = [];
    for (const question of draft.questions) {
      for (const answer of question.answers) {
        if (!state.answersOn[answer.id]) continue;
        total += parseAmount(answer.price, service.currency) ?? 0;
        if (answer.priceMultiplierBp && answer.priceMultiplierBp !== 10000) multipliers.push(answer.priceMultiplierBp);
      }
    }
    for (const bp of multipliers) total = Math.round((total * bp) / 10000);
    return total;
  }, [base.items, base.mode, draft.groups, draft.questions, selectedBase, service, state.addonOn, state.addonQty, state.answersOn, state.ownPrice, state.selected]);

  const selectedBaseItems = base.items.filter((item) => item.name.trim() && (state.selected[item.id] ?? 0) > 0);
  const chosenBaseOptions = selectedBaseItems.length ? selectedBaseItems : selectedBase ? [selectedBase] : [];
  const recurringPlan =
    chosenBaseOptions.length > 0 &&
    chosenBaseOptions.every((item) => item.pricing === "plan" && draft.enabled.price && item.plan === chosenBaseOptions[0]?.plan)
      ? chosenBaseOptions[0]?.plan
      : undefined;
  const addonCharges = draft.groups.slice(1).some((group) =>
    group.items.some((item) => state.addonOn[item.id] && chargedPrice(service, item, false, state.ownPrice) * (group.mode === "qty" ? Math.max(startAt(item, group), state.addonQty[item.id] ?? startAt(item, group)) : 1) > 0),
  );
  const answerCharges = draft.questions.some((question) =>
    question.answers.some((answer) => state.answersOn[answer.id] && (parseAmount(answer.price, service.currency) ?? 0) > 0),
  );
  const totalLabel = recurringPlan && !addonCharges && !answerCharges ? `${money(service, totals)}/${recurringPlan}` : money(service, totals);
  const missingRequired = draft.enabled.questions
    ? draft.questions.some((question) => question.required && question.name.trim() && !question.answers.some((answer) => state.answersOn[answer.id]))
    : false;

  function quantityOf(item: EmbedOption, group: EmbedGroup): number {
    if (group.id === "base") {
      if (base.mode === "one") return selectedBase?.id === item.id ? 1 : 0;
      return state.selected[item.id] ?? 0;
    }
    if (group.mode === "qty") return state.addonOn[item.id] ? Math.max(startAt(item, group), state.addonQty[item.id] ?? startAt(item, group)) : 0;
    return state.addonOn[item.id] ? 1 : 0;
  }

  function roomFor(item: EmbedOption, group: EmbedGroup): number {
    if (group.id === "base" && remaining != null) return remaining;
    if (item.cap.trim()) return Math.max(0, Number(item.cap) || 0);
    return Number.POSITIVE_INFINITY;
  }

  function choose(item: EmbedOption, group: EmbedGroup, next: number) {
    if (!interactive) return;
    if (group.mode === "qty") {
      const min = startAt(item, group);
      const current = quantityOf(item, group);
      const max = quantityCap(item, group, roomFor(item, group));
      const qty = next > current ? Math.min(max, Math.max(next, min)) : current <= min ? 0 : Math.max(min, next);
      if (group.id === "base") {
        setState((stateNow) => ({ ...stateNow, selected: { ...stateNow.selected, [item.id]: qty } }));
        return;
      }
      setState((stateNow) => ({
        ...stateNow,
        addonOn: { ...stateNow.addonOn, [item.id]: qty > 0 },
        addonQty: { ...stateNow.addonQty, [item.id]: qty },
      }));
      return;
    }
    if (group.id === "base") {
      setState((current) => {
        if (base.mode === "one") return { ...current, selected: { [item.id]: 1 } };
        return { ...current, selected: { ...current.selected, [item.id]: next } };
      });
      return;
    }
    setState((current) => {
      if (group.mode === "one") {
        const addonOn = { ...current.addonOn };
        for (const option of group.items) addonOn[option.id] = false;
        addonOn[item.id] = next > 0 && !current.addonOn[item.id];
        return { ...current, addonOn };
      }
      return {
        ...current,
        addonOn: { ...current.addonOn, [item.id]: next > 0 },
        addonQty: { ...current.addonQty, [item.id]: next },
      };
    });
  }

  return (
    <div className={phone ? "sp-preview-card sp-phone" : "sp-preview-card"} data-testid="embed-service-card">
      {draft.enabled.image && draft.layout[0] === "image" ? (
        <div className="sp-hero" role="img" aria-label={`${selectedBase?.name || "Service"} photo`}>
          {selectedBase?.image ? <img alt="" src={selectedBase.image} /> : "Service photo"}
        </div>
      ) : null}
      <div className="sp-pad">
        <h3>{serviceName}</h3>
        <p className="sp-muted" data-testid="embed-duration">
          {durationMinutes} minutes
          {remaining == null ? "" : ` · ${remaining} remaining`}
        </p>
        {remaining == null ? null : (
          <p className="sp-muted" data-testid="embed-availability">
            {remaining} available on this date
          </p>
        )}
        {draft.groups
          .filter((group) => group.id === "base" || draft.enabled.extras)
          .map((group) => (
            <div key={group.id}>
              <div className="sp-grouphead">
                <strong>{group.name || "Unnamed group"}</strong>
                <small>{groupModeLabel(group)}</small>
              </div>
              {group.items
                .filter((item) => {
                  if (!item.name.trim()) return false;
                  const reason = optionReason(service, item, group, date, selectedBase?.id ?? null);
                  return reason !== "hidden" && !(reason && item.hide);
                })
                .map((item) => {
                  const qty = quantityOf(item, group);
                  const on = qty > 0;
                  const reason = optionReason(service, item, group, date, selectedBase?.id ?? null);
                  const room =
                    group.id === "base" && remaining != null
                      ? remaining
                      : item.cap.trim()
                        ? Math.max(0, Number(item.cap) || 0)
                        : Number.POSITIVE_INFINITY;
                  const remainingLabel = Number.isFinite(room) ? `${Math.max(0, room - (group.id === "base" ? 0 : qty))} remaining` : "";
                  const unit = chargedPrice(service, item, group.id === "base", state.ownPrice);
                  const priceNode = (
                    <span className="sp-cost">
                      {item.discount && item.was ? <del>{item.was}</del> : null}
                      {item.pricing === "ask" && (group.id === "base" ? draft.enabled.price : true)
                        ? "Your price"
                        : `${group.id !== "base" && unit > 0 ? "+" : ""}${priceText(service, item, group.id === "base", state.ownPrice)}`}
                    </span>
                  );
                  const imageNode =
                    draft.enabled.image && draft.layout[0] !== "image" && (group.id !== "base" ? item.image : item.id === selectedBase?.id) ? (
                      <span className="sp-pic">
                        {item.image ? <img alt="" src={item.image} /> : group.id === "base" ? "Service photo" : null}
                      </span>
                    ) : group.id !== "base" && item.image && draft.enabled.image && !customLayout ? (
                      <span className="sp-pic">
                        <img alt="" src={item.image} />
                      </span>
                    ) : null;
                  const nameNode = <strong>{item.name}</strong>;
                  const descriptionNode = draft.enabled.description && item.description ? <small>{item.description}</small> : null;
                  const availabilityNode = reason ? (
                    <small>{reason}</small>
                  ) : item.remaining && remainingLabel ? (
                    <small>{remainingLabel}</small>
                  ) : null;
                  return (
                    <div key={item.id}>
                      <label className="sp-pick" data-selected={on ? "true" : "false"} data-unavailable={reason ? "true" : "false"}>
                        {group.mode === "qty" ? null : (
                          <input
                            type={group.mode === "one" && group.id === "base" ? "radio" : "checkbox"}
                            name={`embed-choice-${group.id}`}
                            checked={on}
                            disabled={!interactive || Boolean(reason)}
                            aria-label={item.name}
                            onChange={() => choose(item, group, on ? 0 : 1)}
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
                            <button type="button" aria-label={`Fewer ${item.name}`} disabled={!interactive || Boolean(reason) || qty <= 0} onClick={() => choose(item, group, qty - 1)}>
                              −
                            </button>
                            <span>{qty}</span>
                            <button
                              type="button"
                              aria-label={`More ${item.name}`}
                              disabled={!interactive || Boolean(reason) || qty >= quantityCap(item, group, room)}
                              onClick={() => choose(item, group, qty + 1)}
                            >
                              +
                            </button>
                          </span>
                        ) : null}
                      </label>
                      {item.pricing === "ask" && on && (group.id === "base" ? draft.enabled.price : true) ? (
                        <label className="sp-field">
                          Your price ({service.currency})
                          <input
                            inputMode="decimal"
                            value={state.ownPrice[item.id] ?? item.price}
                            disabled={!interactive}
                            onChange={(event) =>
                              setState((current) => ({ ...current, ownPrice: { ...current.ownPrice, [item.id]: event.target.value } }))
                            }
                          />
                        </label>
                      ) : null}
                    </div>
                  );
                })}
            </div>
          ))}
        {draft.enabled.questions
          ? draft.questions
              .filter((question) => question.name.trim())
              .map((question) => (
                <div key={question.id}>
                  <strong>{question.name}</strong>
                  <div>
                    {question.kind === "text" ? (
                      <textarea rows={2} aria-label={question.name} disabled={!interactive} />
                    ) : (
                      question.answers
                        .filter((answer) => answer.name.trim())
                        .map((answer) => (
                          <label className="sp-check" key={answer.id}>
                            <input
                              type={question.kind === "one" ? "radio" : "checkbox"}
                              name={`embed-answer-${question.id}`}
                              checked={Boolean(state.answersOn[answer.id])}
                              disabled={!interactive}
                              onChange={() =>
                                setState((current) => {
                                  if (question.kind !== "one") {
                                    return { ...current, answersOn: { ...current.answersOn, [answer.id]: !current.answersOn[answer.id] } };
                                  }
                                  const answersOn = { ...current.answersOn };
                                  for (const row of question.answers) answersOn[row.id] = row.id === answer.id;
                                  return { ...current, answersOn };
                                })
                              }
                            />
                            {answer.name}
                            {parseAmount(answer.price, service.currency)
                              ? ` +${money(service, parseAmount(answer.price, service.currency) ?? 0)}`
                              : ""}
                          </label>
                        ))
                    )}
                  </div>
                </div>
              ))
          : null}
        {draft.enabled.request ? (
          <label className="sp-upload">
            {state.photoName || draft.photoPrompt || "Upload a photo"}
            {draft.photoRequired ? " *" : ""}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              disabled={!interactive}
              aria-label={draft.photoPrompt || "Upload a photo"}
              onChange={(event) => setState((current) => ({ ...current, photoName: event.target.files?.[0]?.name ?? "" }))}
            />
          </label>
        ) : null}
        {draft.enabled.notes ? (
          <label className="sp-field">
            {draft.notesLabel || "Notes"}
            <textarea
              rows={2}
              disabled={!interactive}
              value={state.notes}
              onChange={(event) => setState((current) => ({ ...current, notes: event.target.value }))}
            />
          </label>
        ) : null}
        {state.promoOpen ? (
          <label className="sp-field">
            Promo code
            <input
              value={state.promo}
              disabled={!interactive}
              onChange={(event) => setState((current) => ({ ...current, promo: event.target.value }))}
              placeholder="Promo code"
            />
          </label>
        ) : (
          <button type="button" className="sp-textbtn" disabled={!interactive} onClick={() => setState((current) => ({ ...current, promoOpen: true }))}>
            + Add promo code
          </button>
        )}
        <div className="sp-subtotal">
          <span>Subtotal</span>
          <span>{totalLabel}</span>
        </div>
        <div className="sp-subtotal">
          <span>Tax</span>
          <span>No tax</span>
        </div>
        <div className="sp-total">
          <span>Total</span>
          <span>{totalLabel}</span>
        </div>
        {actionLabel ? (
          <button
            type="button"
            className="sp-primary"
            disabled={
              !selectedBase ||
              remaining === 0 ||
              Boolean(optionReason(service, selectedBase, base, date, selectedBase.id)) ||
              missingRequired ||
              (draft.enabled.request && draft.photoRequired && !state.photoName)
            }
            onClick={() =>
              selectedBase &&
              onAction?.({
                option: selectedBase,
                durationMinutes,
                totalMinor: totals,
                totalLabel,
                notes: state.notes,
                photoName: state.photoName,
              })
            }
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
