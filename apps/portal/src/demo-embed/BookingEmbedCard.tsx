import { useMemo, useState, type ReactNode } from "react";
import { formatMoneyLocalized } from "@lumin/i18n";
import {
  optionPrice,
  parseAmount,
  remainingOnDay,
  savedDuration,
  type EmbedDraft,
  type EmbedGroup,
  type EmbedOption,
  type SavedEmbedService,
} from "./catalog";
import type { ServiceCardSelection } from "./ServiceCard";
import "./booking-embed.css";

interface CardState {
  selected: Record<string, number>;
  addonOn: Record<string, boolean>;
  addonQty: Record<string, number>;
  answersOn: Record<string, boolean>;
  textAnswers: Record<string, string>;
  ownPrice: Record<string, string>;
  notes: string;
  photoName: string;
}

function money(service: SavedEmbedService, minor: number): string {
  return formatMoneyLocalized({ amount: minor, currency: service.currency }, "en-US");
}

function widgetMoney(service: SavedEmbedService, minor: number): string {
  return money(service, minor).replace(/\.00$/, "");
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

function startAt(option: EmbedOption, group: EmbedGroup): number {
  return group.mode === "qty" ? Math.max(1, Number(option.min) || 1) : 1;
}

function quantityCap(item: EmbedOption, group: EmbedGroup, room: number): number {
  const min = startAt(item, group);
  const savedMax = item.max.trim() ? Math.max(min, Number(item.max) || min) : 99;
  return Math.min(savedMax, Number.isFinite(room) ? Math.max(min, room) : 99);
}

export function optionReason(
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
  return "";
}

export function selectionBlockedOnDate(
  service: SavedEmbedService,
  optionIds: string[],
  addonIds: string[],
  date: string,
): string {
  const base = service.draft.groups[0];
  if (!base) return "Unavailable";
  const selectedBaseId = optionIds[0] ?? null;
  for (const item of base.items) {
    if (!optionIds.includes(item.id)) continue;
    const reason = optionReason(service, item, base, date, item.id);
    if (reason && reason !== "hidden") return reason;
  }
  for (const group of service.draft.groups.slice(1)) {
    for (const item of group.items) {
      if (!addonIds.includes(item.id)) continue;
      const reason = optionReason(service, item, group, date, selectedBaseId);
      if (reason && reason !== "hidden") return reason;
    }
  }
  return "";
}

function initialSelection(draft: EmbedDraft): Record<string, number> {
  const base = draft.groups[0];
  const first = base?.items.find(
    (item) =>
      item.name.trim() &&
      item.state !== "hidden" &&
      item.state !== "paused" &&
      item.state !== "sold" &&
      !(item.cap.trim() && (Number(item.cap) || 0) <= 0),
  );
  if (!base || !first || base.mode !== "one") return {};
  return { [first.id]: 1 };
}

function restoredCardState(draft: EmbedDraft, restored: ServiceCardSelection | null | undefined): CardState {
  if (!restored) {
    return {
      selected: initialSelection(draft),
      addonOn: {},
      addonQty: {},
      answersOn: {},
      textAnswers: {},
      ownPrice: {},
      notes: "",
      photoName: "",
    };
  }
  const selected: Record<string, number> = {};
  for (const id of restored.optionIds?.length ? restored.optionIds : [restored.option.id]) {
    const qty = restored.optionQtys?.[id];
    selected[id] = typeof qty === "number" && qty > 0 ? qty : 1;
  }
  const addonOn: Record<string, boolean> = {};
  for (const id of restored.addonIds ?? []) addonOn[id] = true;
  const answersOn: Record<string, boolean> = {};
  for (const ids of Object.values(restored.choiceAnswers ?? {})) {
    for (const id of ids) answersOn[id] = true;
  }
  return {
    selected,
    addonOn,
    addonQty: { ...(restored.addonQtys ?? {}) },
    answersOn,
    textAnswers: { ...(restored.textAnswers ?? {}) },
    ownPrice: { ...(restored.ownPrices ?? {}) },
    notes: restored.notes,
    photoName: restored.photoName,
  };
}

export function BookingEmbedFrame({
  step,
  journeyStep,
  journeyTotal,
  children,
}: {
  step: 1 | 2 | 3;
  journeyStep?: number;
  journeyTotal?: number;
  children: ReactNode;
}) {
  const labels = ["Service", "Schedule", "Checkout"] as const;
  const countingJourney = typeof journeyStep === "number" && typeof journeyTotal === "number" && journeyTotal > 0;
  const fill = countingJourney
    ? `${Math.min(100, Math.max(0, (journeyStep / journeyTotal) * 100))}%`
    : step === 1
      ? "33.33%"
      : step === 2
        ? "66.66%"
        : "100%";
  return (
    <div className="be-shell" data-testid="booking-embed-widget">
      <p className="be-step">{countingJourney ? `Step ${journeyStep} of ${journeyTotal}` : `Step ${step} of 3`}</p>
      <div className="be-track" aria-hidden="true">
        <span style={{ width: fill }} />
        <i />
        <i />
      </div>
      <ol className="be-labels" aria-label="Booking steps">
        {labels.map((label, index) => (
          <li key={label} aria-current={index + 1 === step ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <div className="be-card">{children}</div>
    </div>
  );
}

export function BookingEmbedCard({
  service,
  date,
  interactive = true,
  actionLabel,
  extraBlocked = false,
  beforeAction,
  restored,
  onAction,
}: {
  service: SavedEmbedService;
  date: string;
  interactive?: boolean;
  actionLabel?: string;
  extraBlocked?: boolean;
  beforeAction?: ReactNode;
  restored?: ServiceCardSelection | null;
  onAction?: (selection: ServiceCardSelection) => void;
}) {
  const draft = service.draft;
  const base = draft.groups[0]!;
  const [state, setState] = useState<CardState>(() => restoredCardState(draft, restored));

  const visibleBase = base.items.filter((item) => {
    if (!item.name.trim() || item.state === "hidden") return false;
    const reason = optionReason(service, item, base, date, null);
    if (reason === "Outside available dates") return true;
    return !(reason && item.hide);
  });
  const chosenBase =
    visibleBase.find((item) => (state.selected[item.id] ?? 0) > 0) ?? null;
  const selectedBase =
    chosenBase ??
    (base.mode === "one" ? visibleBase[0] ?? null : null);
  const durationMinutes = savedDuration(selectedBase?.durationMinutes ?? "60");
  const remaining = remainingOnDay(service, date);
  const serviceName = draft.title.trim() || selectedBase?.name.trim() || "Untitled service";
  const showOptionList = base.mode !== "one" || visibleBase.length > 1;

  const totals = useMemo(() => {
    const selectedBaseItems = visibleBase.filter((item) => (state.selected[item.id] ?? 0) > 0);
    const chosen = selectedBaseItems.length ? selectedBaseItems : selectedBase ? [selectedBase] : [];
    const baseTotal = chosen.reduce((sum, item) => {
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
  }, [base.mode, draft.groups, draft.questions, selectedBase, service, state.addonOn, state.addonQty, state.answersOn, state.ownPrice, state.selected, visibleBase]);

  const selectedBaseItems = visibleBase.filter((item) => (state.selected[item.id] ?? 0) > 0);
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
  const headerPrice =
    recurringPlan && !addonCharges && !answerCharges ? `${widgetMoney(service, totals)}/${recurringPlan}` : widgetMoney(service, totals);
  const missingRequired = draft.enabled.questions
    ? draft.questions.some((question) => {
        if (!question.required || !question.name.trim()) return false;
        if (question.kind === "text") return !state.textAnswers[question.id]?.trim();
        return !question.answers.some((answer) => state.answersOn[answer.id]);
      })
    : false;
  const selectedReason = selectedBase ? optionReason(service, selectedBase, base, date, selectedBase.id) : "Unavailable";
  const bookDisabled =
    !selectedBase ||
    Boolean(selectedReason && selectedReason !== "hidden" && selectedReason !== "Outside available dates") ||
    missingRequired ||
    extraBlocked ||
    (draft.enabled.request && draft.photoRequired && !state.photoName);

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

  const extras = draft.enabled.extras
    ? draft.groups.slice(1).flatMap((group) =>
        group.items
          .filter((item) => {
            if (!item.name.trim()) return false;
            const reason = optionReason(service, item, group, date, selectedBase?.id ?? null);
            if (reason === "Outside available dates") return true;
            return reason !== "hidden" && !(reason && item.hide);
          })
          .map((item) => ({ group, item })),
      )
    : [];

  return (
    <div data-testid="embed-service-card">
      {draft.enabled.image ? (
        <div className="be-hero" role="img" aria-label={`${selectedBase?.name || "Service"} photo`}>
          {selectedBase?.image ? <img alt="" src={selectedBase.image} /> : null}
        </div>
      ) : null}
      <div className="be-title-row">
        <h1>{serviceName}</h1>
        {draft.enabled.price ? <p className="be-price">{headerPrice}</p> : null}
      </div>
      {draft.enabled.description && selectedBase?.description ? <p className="be-desc">{selectedBase.description}</p> : null}

      {showOptionList ? (
        <div className="be-section">
          <h3>{base.name || "Service options"}</h3>
          {visibleBase.map((item) => {
            const qty = quantityOf(item, base);
            const on = qty > 0;
            const reason = optionReason(service, item, base, date, selectedBase?.id ?? null);
            const blocked = Boolean(reason && reason !== "Outside available dates");
            return (
              <div key={item.id}>
                <div className="be-row">
                  {base.mode === "qty" ? null : (
                    <input
                      type={base.mode === "one" ? "radio" : "checkbox"}
                      name="booking-base-choice"
                      checked={on}
                      disabled={!interactive || blocked}
                      aria-label={item.name}
                      onChange={() => choose(item, base, on ? 0 : 1)}
                    />
                  )}
                  <span className="be-grow">{item.name}</span>
                  {base.mode === "qty" ? (
                    <span className="be-qty">
                      <button type="button" aria-label={`Fewer ${item.name}`} disabled={!interactive || blocked || qty <= 0} onClick={() => choose(item, base, qty - 1)}>
                        −
                      </button>
                      <span>{qty}</span>
                      <button
                        type="button"
                        aria-label={`More ${item.name}`}
                        disabled={!interactive || blocked || qty >= quantityCap(item, base, roomFor(item, base))}
                        onClick={() => choose(item, base, qty + 1)}
                      >
                        +
                      </button>
                    </span>
                  ) : null}
                </div>
                {item.pricing === "ask" && on && draft.enabled.price ? (
                  <label className="be-field">
                    Your price ({service.currency})
                    <input
                      inputMode="decimal"
                      aria-label={`Your price for ${item.name}`}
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
      ) : null}

      {extras.length ? (
        <div className="be-section">
          <h3>{draft.groups[1]?.name || "Add-ons"}</h3>
          {extras.map(({ group, item }) => {
            const qty = quantityOf(item, group);
            const on = qty > 0;
            const reason = optionReason(service, item, group, date, selectedBase?.id ?? null);
            const blocked = Boolean(reason && reason !== "Outside available dates");
            const unit = chargedPrice(service, item, false, state.ownPrice);
            return (
              <div key={item.id}>
                <div className="be-row">
                  {group.mode === "qty" ? null : (
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!interactive || blocked}
                      aria-label={item.name}
                      onChange={() => choose(item, group, on ? 0 : 1)}
                    />
                  )}
                  <span className="be-grow">{item.name}</span>
                  {group.mode === "qty" ? (
                    <span className="be-qty">
                      <button type="button" aria-label={`Fewer ${item.name}`} disabled={!interactive || blocked || qty <= 0} onClick={() => choose(item, group, qty - 1)}>
                        −
                      </button>
                      <span>{qty}</span>
                      <button
                        type="button"
                        aria-label={`More ${item.name}`}
                        disabled={!interactive || blocked || qty >= quantityCap(item, group, roomFor(item, group))}
                        onClick={() => choose(item, group, qty + 1)}
                      >
                        +
                      </button>
                    </span>
                  ) : unit > 0 ? (
                    <span className="be-addon-price">+{widgetMoney(service, unit)}</span>
                  ) : null}
                  {group.mode === "qty" && unit > 0 ? <span className="be-addon-price">+{widgetMoney(service, unit)}</span> : null}
                </div>
                {item.pricing === "ask" && on ? (
                  <label className="be-field">
                    Your price ({service.currency})
                    <input
                      inputMode="decimal"
                      aria-label={`Your price for ${item.name}`}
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
      ) : null}

      {draft.enabled.questions
        ? draft.questions
            .filter((question) => question.name.trim())
            .map((question) => (
              <div key={question.id} className="be-section">
                <h3>
                  {question.name}
                  {question.required ? " *" : ""}
                </h3>
                {question.kind === "text" ? (
                  <textarea
                    rows={2}
                    aria-label={question.name}
                    disabled={!interactive}
                    value={state.textAnswers[question.id] ?? ""}
                    onChange={(event) =>
                      setState((current) => ({
                        ...current,
                        textAnswers: { ...current.textAnswers, [question.id]: event.target.value },
                      }))
                    }
                  />
                ) : (
                  question.answers
                    .filter((answer) => answer.name.trim())
                    .map((answer) => (
                      <label key={answer.id} className="be-row">
                        <input
                          type={question.kind === "one" ? "radio" : "checkbox"}
                          name={`booking-answer-${question.id}`}
                          checked={Boolean(state.answersOn[answer.id])}
                          disabled={!interactive}
                          aria-label={answer.name}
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
                        <span className="be-grow">{answer.name}</span>
                        {parseAmount(answer.price, service.currency) ? (
                          <span className="be-addon-price">+{widgetMoney(service, parseAmount(answer.price, service.currency) ?? 0)}</span>
                        ) : null}
                      </label>
                    ))
                )}
              </div>
            ))
        : null}

      {draft.enabled.request ? (
        <label className="be-upload">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 16V5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M8 8.5 12 4.5 16 8.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M5 16.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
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
        <label className="be-field be-section">
          {draft.notesLabel || "Notes"}
          <textarea
            rows={2}
            disabled={!interactive}
            value={state.notes}
            onChange={(event) => setState((current) => ({ ...current, notes: event.target.value }))}
          />
        </label>
      ) : null}

      {!showOptionList && selectedBase?.pricing === "ask" && draft.enabled.price ? (
        <label className="be-field be-section">
          Your price ({service.currency})
          <input
            inputMode="decimal"
            aria-label={`Your price for ${selectedBase.name}`}
            value={state.ownPrice[selectedBase.id] ?? selectedBase.price}
            disabled={!interactive}
            onChange={(event) =>
              setState((current) => ({ ...current, ownPrice: { ...current.ownPrice, [selectedBase.id]: event.target.value } }))
            }
          />
        </label>
      ) : null}

      {beforeAction}

      {actionLabel ? (
        <button
          type="button"
          className="be-book"
          disabled={!interactive || bookDisabled}
          onClick={() =>
            interactive &&
            selectedBase &&
            onAction?.({
              option: selectedBase,
              durationMinutes,
              totalMinor: totals,
                totalLabel,
                notes: state.notes,
                photoName: state.photoName,
                addonIds: draft.groups.slice(1).flatMap((group) => group.items.filter((item) => state.addonOn[item.id]).map((item) => item.id)),
                optionIds: chosenBaseOptions.map((item) => item.id),
                optionQtys: Object.fromEntries(chosenBaseOptions.map((item) => [item.id, quantityOf(item, base)])),
                addonQtys: Object.fromEntries(
                  draft.groups.slice(1).flatMap((group) =>
                    group.items.filter((item) => state.addonOn[item.id]).map((item) => [item.id, quantityOf(item, group)]),
                  ),
                ),
                ownPrices: { ...state.ownPrice },
                textAnswers: { ...state.textAnswers },
                choiceAnswers: Object.fromEntries(
                  draft.questions
                    .filter((question) => question.kind !== "text")
                    .map((question) => [
                      question.id,
                      question.answers.filter((answer) => state.answersOn[answer.id]).map((answer) => answer.id),
                    ])
                    .filter(([, ids]) => (ids as string[]).length > 0),
                ),
              })
          }
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
