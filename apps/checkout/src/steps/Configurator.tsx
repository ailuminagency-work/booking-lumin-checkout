import { useState } from "react";
import { money, type Selection, type Service, type ServiceQuestion } from "@lumin/contracts";
import type { AppliedEffect } from "@lumin/workflow";
import { getService, TENANT_ID } from "../config/demoTenant";
import { useCheckout } from "../state/checkout";
import { validateSelection, type SelectionIssue } from "../state/validation";
import { display } from "../lib/i18n";
import { workflowView } from "../lib/workflow";
import { ReservationSummary } from "../components/ReservationSummary";
import { serviceWantsPhoto } from "../config/media";
import { mockUploadPhoto, placeholderImageBytes } from "../lib/media";
import "./configurator-panels.css";

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

/** Accessible quantity stepper with real buttons and min/max enforcement. */
function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <div className="stepper" role="group" aria-label={`${label} quantity`}>
      <button
        type="button"
        className="stepper-btn"
        aria-label={`Decrease ${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <span className="stepper-value" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="stepper-btn"
        aria-label={`Increase ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}

function choiceHint(priceDelta: number, multiplierBp: number, currency: string): string {
  const parts: string[] = [];
  if (priceDelta > 0) parts.push(`+${display.money(money(priceDelta, currency))}`);
  if (priceDelta < 0) parts.push(`−${display.money(money(-priceDelta, currency))}`);
  if (multiplierBp !== 10000) parts.push(`×${multiplierBp / 10000}`);
  return parts.join(" ");
}

/**
 * Drop answers for questions the flow currently hides. A conditional answer is
 * only valid while the question is visible, so a choice that hides a dependent
 * question removes that dependent answer instead of carrying a stale value
 * into quotation. A service with no flow hides nothing and is unchanged.
 */
function pruneHiddenAnswers(service: Service, selection: Selection): Selection {
  const hidden = workflowView(service, selection).hiddenQuestionIds;
  if (hidden.size === 0) return selection;
  const answers = { ...selection.answers };
  let removed = false;
  for (const questionId of hidden) {
    if (questionId in answers) {
      delete answers[questionId];
      removed = true;
    }
  }
  return removed ? { ...selection, answers } : selection;
}

/**
 * What a workflow effect added, in the customer's words: the add-on's or
 * item's name, or the question and the chosen answer. Never the internal id.
 */
function effectLabel(service: Service, effect: AppliedEffect): string | null {
  if (effect.addonId) return service.addons.find((addon) => addon.id === effect.addonId)?.name ?? null;
  if (effect.itemId) {
    const item = service.items.find((candidate) => candidate.id === effect.itemId);
    if (!item) return null;
    return effect.quantity && effect.quantity > 1 ? `${item.name} × ${effect.quantity}` : item.name;
  }
  if (effect.questionKey) {
    const question = service.questions.find((candidate) => candidate.id === effect.questionKey);
    if (!question) return null;
    const labels = (effect.choiceIds ?? [])
      .map((id) => question.choices.find((choice) => choice.id === id)?.label)
      .filter((label): label is string => Boolean(label));
    return labels.length > 0 ? `${question.prompt}: ${labels.join(", ")}` : question.prompt;
  }
  return null;
}

/** Mock photo upload (via @lumin/media). No real file input, no network. */
function PhotoUpload({ ownerId }: { ownerId: string }) {
  const { state, dispatch } = useCheckout();
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  async function attach() {
    if (busy) return;
    setBusy(true);
    const fileName = `site-photo-${state.media.length + 1}.png`;
    try {
      const uploaded = await mockUploadPhoto({
        tenantId: TENANT_ID,
        ownerId,
        fileName,
        bytes: placeholderImageBytes(`${ownerId}-${state.media.length}`),
        mimeType: "image/png",
        altText: "Customer-provided site photo",
      });
      dispatch({ type: "ADD_MEDIA", media: uploaded });
      setAnnouncement(`${fileName} attached.`);
    } catch {
      setAnnouncement("The photo could not be attached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="config-group">
      <legend>
        Photos of the site
        <span className="visually-hidden"> (optional)</span>
      </legend>
      <p className="muted">Add a photo so the crew can plan — stored via the mock media provider.</p>
      <button type="button" className="btn secondary" onClick={() => void attach()} disabled={busy}>
        {busy ? "Attaching…" : "Attach a photo (mock)"}
      </button>
      {state.media.length > 0 && (
        <ul className="media-list" data-testid="media-list">
          {state.media.map((m, index) => (
            <li key={m.asset.id} className="media-item">
              <span className="config-row-name">{m.asset.altText ?? "Photo"}</span>
              <span className="config-row-desc">{m.fileName ?? `Photo ${index + 1}`}</span>
            </li>
          ))}
        </ul>
      )}
      {/* Present before anything is attached, so the announcement is read. */}
      <p role="status" className="visually-hidden">
        {announcement}
      </p>
    </fieldset>
  );
}

/**
 * Customer blueprint 02 — configure the reservation.
 *
 * Presentation only: the question groups, visibility and effects come from
 * @lumin/workflow, the draft lives in the checkout state, and the amount beside
 * the questions is the shared pricing engine's estimate — never a number this
 * screen computes. The server re-prices before payment.
 */
export function Configurator() {
  const { state, dispatch } = useCheckout();
  const service = getService(state.selection?.serviceId);
  const selection = state.selection;

  if (!service || !selection) {
    return <p className="empty">Choose a service first.</p>;
  }

  const flow = workflowView(service, selection);
  const showErrors = state.attempted["configure"] === true;
  const issues: SelectionIssue[] = showErrors
    ? validateSelection(service, selection, flow.hiddenQuestionIds)
    : [];
  const issueFor = (id: string) => issues.find((i) => i.id === id)?.message;
  const visibleQuestions = service.questions.filter((q) => !flow.hiddenQuestionIds.has(q.id));

  // Every draft change goes through here so a choice that hides a dependent
  // question also clears that question's stale answer.
  const update = (next: Selection) =>
    dispatch({ type: "SET_SELECTION", selection: pruneHiddenAnswers(service, next) });

  const setItemQty = (itemId: string, qty: number) =>
    update({ ...selection, itemQuantities: { ...selection.itemQuantities, [itemId]: qty } });

  const toggleAddon = (addonId: string) =>
    update({
      ...selection,
      addonIds: selection.addonIds.includes(addonId)
        ? selection.addonIds.filter((id) => id !== addonId)
        : [...selection.addonIds, addonId],
    });

  const setSingleChoice = (q: ServiceQuestion, choiceId: string) =>
    update({ ...selection, answers: { ...selection.answers, [q.id]: { choiceIds: [choiceId] } } });

  const toggleMultiChoice = (q: ServiceQuestion, choiceId: string) => {
    const current = selection.answers[q.id]?.choiceIds ?? [];
    const next = current.includes(choiceId)
      ? current.filter((id) => id !== choiceId)
      : [...current, choiceId];
    update({ ...selection, answers: { ...selection.answers, [q.id]: { choiceIds: next } } });
  };

  const setQuantityAnswer = (q: ServiceQuestion, qty: number) =>
    update({
      ...selection,
      answers: { ...selection.answers, [q.id]: { choiceIds: [], quantity: qty } },
    });

  const itemsError = issueFor("items");
  // Add-ons the flow includes on its own (e.g. engine bay cleaning for a truck):
  // they are charged, so they show as ticked and locked rather than unticked.
  const autoAddonIds = new Set(
    flow.appliedEffects.flatMap((effect) => (effect.addonId ? [effect.addonId] : [])),
  );
  const includedLabels = flow.appliedEffects
    .map((effect) => effectLabel(service, effect))
    .filter((label): label is string => Boolean(label));

  return (
    <section aria-labelledby="configure-heading" className="configurator-step">
      <div className="step-layout">
        <div>
          <h2 id="configure-heading">Make it yours</h2>
          <p className="eyebrow">Offering: {service.name}</p>
          {service.description && <p className="muted">{service.description}</p>}
          <p className="step-lead">
            Answer only what this service requires — the groups below appear when they
            apply. Your answers shape the estimate beside them; contact details, and the
            service address when you need us on site, are collected in the Details step.
          </p>

          {flow.disqualified.length > 0 && (
            <p
              className="field-error config-blocked"
              role="alert"
              data-testid="configure-disqualified"
            >
              These answers can&apos;t be booked as configured:{" "}
              {flow.disqualified.map((entry) => entry.message).join(" ")}
            </p>
          )}

          {service.items.length > 0 && (
            <fieldset
              className="config-group"
              aria-describedby={itemsError ? "err-items" : undefined}
            >
              <legend>
                What are we picking up?
                <span className="visually-hidden"> (required)</span>
              </legend>
              {service.items.map((item) => {
                const qty = selection.itemQuantities[item.id] ?? 0;
                return (
                  <div key={item.id} className="config-row">
                    <div className="config-row-text">
                      <span className="config-row-name">{item.name}</span>
                      {item.description && (
                        <span className="config-row-desc">{item.description}</span>
                      )}
                      <span className="config-row-price">
                        {display.money(money(item.unitPrice, service.currency))} each
                      </span>
                    </div>
                    <Stepper
                      label={item.name}
                      value={qty}
                      min={item.minQty}
                      max={item.maxQty}
                      onChange={(v) => setItemQty(item.id, v)}
                    />
                  </div>
                );
              })}
              {itemsError && (
                <p id="err-items" className="field-error">
                  {itemsError}
                </p>
              )}
            </fieldset>
          )}

          {visibleQuestions.map((q) => {
            const error = issueFor(q.id);
            const errorId = `err-${q.id}`;
            if (q.kind === "quantity") {
              const qty = selection.answers[q.id]?.quantity ?? (q.minQty ?? 0);
              return (
                <fieldset
                  key={q.id}
                  className="config-group"
                  aria-describedby={error ? errorId : undefined}
                >
                  <legend>
                    {q.prompt}
                    {q.required && (
                      <>
                        <span className="required-mark" aria-hidden="true">
                          {" "}
                          *
                        </span>
                        <span className="visually-hidden"> (required)</span>
                      </>
                    )}
                  </legend>
                  <div className="config-row">
                    <div className="config-row-text">
                      {q.unitPrice != null && (
                        <span className="config-row-price">
                          {display.money(money(q.unitPrice, service.currency))} each
                        </span>
                      )}
                    </div>
                    <Stepper
                      label={q.prompt}
                      value={qty}
                      min={q.minQty ?? 0}
                      max={q.maxQty ?? 99}
                      onChange={(v) => setQuantityAnswer(q, v)}
                    />
                  </div>
                  {error && (
                    <p id={errorId} className="field-error">
                      {error}
                    </p>
                  )}
                </fieldset>
              );
            }
            const chosen = selection.answers[q.id]?.choiceIds ?? [];
            return (
              <fieldset
                key={q.id}
                className="config-group"
                aria-describedby={error ? errorId : undefined}
              >
                <legend>
                  {q.prompt}
                  {q.required && (
                    <>
                      <span className="required-mark" aria-hidden="true">
                        {" "}
                        *
                      </span>
                      <span className="visually-hidden"> (required)</span>
                    </>
                  )}
                </legend>
                {q.choices.map((choice, choiceIndex) => {
                  const inputId = `${q.id}-${choice.id}`;
                  const hint = choiceHint(
                    choice.priceDelta,
                    choice.priceMultiplierBp,
                    service.currency,
                  );
                  return (
                    <div key={choice.id} className="choice-row">
                      <input
                        id={inputId}
                        type={q.kind === "multi_choice" ? "checkbox" : "radio"}
                        name={q.id}
                        checked={chosen.includes(choice.id)}
                        // One required radio makes the whole group required, so
                        // assistive tech announces it; checkboxes stay optional
                        // individually.
                        required={q.required && q.kind !== "multi_choice" && choiceIndex === 0}
                        onChange={() =>
                          q.kind === "multi_choice"
                            ? toggleMultiChoice(q, choice.id)
                            : setSingleChoice(q, choice.id)
                        }
                      />
                      <label htmlFor={inputId}>
                        {choice.label}
                        {hint && <span className="choice-hint"> {hint}</span>}
                      </label>
                    </div>
                  );
                })}
                {error && (
                  <p id={errorId} className="field-error">
                    {error}
                  </p>
                )}
              </fieldset>
            );
          })}

          {service.addons.length > 0 && (
            <fieldset className="config-group">
              <legend>
                Add-ons
                <span className="visually-hidden"> (optional)</span>
              </legend>
              {service.addons.map((addon) => {
                const inputId = `addon-input-${addon.id}`;
                const automatic = autoAddonIds.has(addon.id);
                return (
                  <div key={addon.id} className="choice-row">
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={automatic || selection.addonIds.includes(addon.id)}
                      disabled={automatic}
                      onChange={() => toggleAddon(addon.id)}
                    />
                    <label htmlFor={inputId}>
                      {addon.name}
                      <span className="choice-hint">
                        {" "}
                        +{display.money(money(addon.price, service.currency))}
                      </span>
                      {automatic && <span className="choice-hint"> · included automatically</span>}
                      {addon.description && (
                        <span className="config-row-desc">{addon.description}</span>
                      )}
                    </label>
                  </div>
                );
              })}
            </fieldset>
          )}

          {(flow.warnings.length > 0 || flow.recommendations.length > 0) && (
            <div className="flow-notes" data-testid="flow-notes">
              {flow.warnings.map((w) => (
                <p key={w.stepKey} className="flow-warning" role="note">
                  {w.message}
                </p>
              ))}
              {flow.recommendations.map((r) => (
                <p key={r.stepKey} className="flow-reco" role="note">
                  {r.text}
                </p>
              ))}
            </div>
          )}

          {includedLabels.length > 0 && (
            <p className="muted" data-testid="flow-effects">
              Included automatically for your choices: {includedLabels.join(", ")}
            </p>
          )}

          {serviceWantsPhoto(service.id) && <PhotoUpload ownerId={state.idempotencyKey} />}
        </div>
        {/* Sticky summary panel on desktop, collapsible compact drawer on a
            phone. It renders current known values only — the estimate is
            labelled and re-priced by the server before payment. */}
        <details className="step-aside summary-drawer" open>
          <summary className="summary-drawer-toggle">
            Estimated total and details
            <span className="visually-hidden"> — show or hide the estimate</span>
          </summary>
          <ReservationSummary service={service} selection={selection} slot={state.slot} />
        </details>
      </div>
    </section>
  );
}
