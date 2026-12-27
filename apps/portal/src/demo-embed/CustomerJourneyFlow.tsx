import { useMemo, useState } from "react";
import { formatMoney, money, type Service } from "@lumin/contracts";
import { journeyVisible, type JourneyDocument, type JourneyStep } from "@lumin/workflow";
import {
  getSchedulingPolicy,
  getService,
  getTenant,
  journeyPrice,
  journeyRangeIsFull,
  serviceAvailablePerDay,
} from "../data/api";
import { appStore, demoContext } from "../data/mockTenant";
import {
  defaultJourneyFor,
  journeyDisplayAnswers,
  journeyUsesVacationDates,
  questionIdForStep,
  readSavedJourney,
} from "../demo-onboarding/demoJourney";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";
import { readDemoOnboarding } from "../demo-onboarding/choice";
import { restoreDemoPortalServices } from "../demo-onboarding/demoPortalPersist";
import {
  bookableSlotTimes,
  confirmEmbedBooking,
  failEmbedBooking,
  formatSlot,
  getEmbedBooking,
  getSavedEmbedService,
  holdEmbedBooking,
  localDay,
  remainingOnRange,
  type SavedEmbedService,
} from "./catalog";
import { BookingEmbedCard, BookingEmbedFrame, selectionBlockedOnDate } from "./BookingEmbedCard";
import { EmbedMonthCalendar, scheduleDayLabel, scheduleDayMark } from "./EmbedMonthCalendar";
import type { ServiceCardSelection } from "./ServiceCard";
import "./booking-embed.css";

type Answers = {
  choices: Record<string, string[]>;
  quantities: Record<string, number>;
  text: Record<string, string>;
  addons: string[];
  items: Record<string, number>;
  date: string;
  returnDate: string;
  pickupLocation: string;
  time: string;
  minute: number;
  name: string;
  email: string;
  phone: string;
};

const emptyAnswers = (today: string): Answers => ({
  choices: {},
  quantities: {},
  text: {},
  addons: [],
  items: {},
  date: today,
  returnDate: "",
  pickupLocation: "",
  time: "",
  minute: 0,
  name: "",
  email: "",
  phone: "",
});

function preparePortalService(serviceId: string): Service | null {
  const record = readDemoOnboarding();
  if (record) applyDemoServiceScope(appStore, record.serviceKey);
  restoreDemoPortalServices(appStore);
  return getService(demoContext, serviceId, appStore);
}

function journeyFor(service: Service): JourneyDocument | null {
  return readSavedJourney(service.id) ?? defaultJourneyFor(service);
}

function visibleSteps(document: JourneyDocument): JourneyStep[] {
  return document.steps.filter((step) => journeyVisible(step, {}));
}

function cardForJourney(service: SavedEmbedService, document: JourneyDocument): SavedEmbedService {
  const catalogLater = document.steps.some((step) => step.kind === "catalog");
  const addonsLater = document.steps.some((step) => step.kind === "addons");
  // Catalog steps ask choice and quantity questions later. Written questions stay on the card.
  const questions = catalogLater ? service.draft.questions.filter((question) => question.kind === "text") : service.draft.questions;
  return {
    ...service,
    draft: {
      ...service.draft,
      questions,
      enabled: {
        ...service.draft.enabled,
        questions: questions.some((question) => question.name.trim()) ? service.draft.enabled.questions : false,
        extras: addonsLater ? false : service.draft.enabled.extras,
      },
    },
  };
}

function cardWrittenAnswers(service: SavedEmbedService, answers: Answers, selection: ServiceCardSelection | null): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const question of service.draft.questions) {
    if (question.kind !== "text" || !question.name.trim()) continue;
    const value = (answers.text[question.id] ?? selection?.textAnswers?.[question.id] ?? "").trim();
    if (value) shown[question.name] = value;
  }
  return shown;
}

function seededCardAnswers(portal: Service, document: JourneyDocument, selection: ServiceCardSelection): Answers {
  const catalogLater = document.steps.some((step) => step.kind === "catalog");
  const addonsLater = document.steps.some((step) => step.kind === "addons");
  const seeded = emptyAnswers("");
  seeded.text = { ...(selection.textAnswers ?? {}) };
  if (!catalogLater) seeded.choices = { ...(selection.choiceAnswers ?? {}) };
  if (!addonsLater) seeded.addons = [...(selection.addonIds ?? [])];
  const items: Record<string, number> = {};
  for (const id of selection.optionIds ?? []) {
    if (portal.items.some((item) => item.id === id)) items[id] = (items[id] ?? 0) + 1;
  }
  seeded.items = items;
  return seeded;
}

function journeyTotalMinor(
  portal: Service,
  document: JourneyDocument,
  answers: Answers,
  selection: ServiceCardSelection | null,
): number {
  const priced = journeyPrice(portal, selectionAnswers(portal, answers), answers.addons, answers.items, 0).total;
  if (!selection) return priced;
  const seeded = seededCardAnswers(portal, document, selection);
  const cardBase = journeyPrice(portal, selectionAnswers(portal, seeded), seeded.addons, seeded.items, 0).total;
  // Keep the card amount, including quantities and customer-set prices, then add later journey price changes.
  return Math.max(0, selection.totalMinor + (priced - cardBase));
}

function selectionAnswers(service: Service, answers: Answers) {
  const next: Record<string, { choiceIds: string[]; quantity?: number }> = {};
  for (const question of service.questions) {
    if (question.kind === "quantity") {
      const quantity = answers.quantities[question.id];
      if (quantity === undefined && !question.required) next[question.id] = { choiceIds: [] };
      else next[question.id] = { choiceIds: [], quantity: quantity ?? 0 };
    } else next[question.id] = { choiceIds: answers.choices[question.id] ?? [] };
  }
  return next;
}

function minuteOf(time: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

function visualStep(step: JourneyStep | undefined): 1 | 2 | 3 {
  if (!step || step.kind === "service") return 1;
  if (step.kind === "payment" || step.kind === "confirmation") return 3;
  return 2;
}

export function CustomerJourneyFlow({ serviceId }: { serviceId?: string }) {
  const embed = getSavedEmbedService(serviceId);
  const portal = embed ? preparePortalService(embed.id) : null;
  const document = portal ? journeyFor(portal) : null;
  const tenant = getTenant(demoContext, appStore);
  const today = localDay(embed?.timezone ?? tenant.timezone);
  const steps = useMemo(() => (document ? visibleSteps(document) : []), [document]);
  const [stepId, setStepId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>(() => emptyAnswers(today));
  const [selection, setSelection] = useState<ServiceCardSelection | null>(null);
  const [viewMonth, setViewMonth] = useState(() => today.slice(0, 7));
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  if (!embed || !portal || !document) {
    return (
      <main className="be-page">
        <section className="be-empty">
          <h1>Booking embed</h1>
          <p>Create a service in Services, then open this embed to book it.</p>
        </section>
      </main>
    );
  }

  const found = steps.findIndex((row) => row.id === stepId);
  const index = found >= 0 ? found : 0;
  const step = steps[index];
  const vacation = journeyUsesVacationDates(document, portal);
  const rangeEnd = vacation && answers.returnDate ? answers.returnDate : answers.date;
  const totalMinor = journeyTotalMinor(portal, document, answers, selection);
  const total = formatMoney(money(totalMinor, portal.currency));
  const remainingFull = remainingOnRange(embed, answers.date, rangeEnd, reference || undefined);
  const leadTimeMinutes = getSchedulingPolicy(demoContext, appStore).leadTimeMinutes;
  const times = bookableSlotTimes(
    selection?.durationMinutes ?? portal.durationMinutes,
    answers.date,
    embed.timezone,
    leadTimeMinutes,
  );
  const chosenTime = times.includes(answers.time) ? answers.time : "";
  const dateBlock =
    selection
      ? selectionBlockedOnDate(embed, selection.optionIds ?? [selection.option.id], selection.addonIds ?? [], answers.date)
      : "";

  function canContinue(current: JourneyStep): string {
    if (current.kind === "service" && !selection) return "Choose this service to continue.";
    if (current.kind === "catalog") {
      const questionId = questionIdForStep(portal!, current.id);
      const question = portal!.questions.find((row) => row.id === questionId);
      if (!question) return "This question is no longer on the service.";
      if (question.kind === "quantity") {
        const value = answers.quantities[question.id];
        if (value === undefined) return question.required ? "Answer this question." : "";
      } else if (question.required && !(answers.choices[question.id]?.length)) {
        return "Choose an answer.";
      }
    }
    if (current.kind === "pickup_location" && current.required && !answers.pickupLocation.trim()) return "Enter the pickup location.";
    if (current.kind === "pickup_date" && !answers.date) return "Choose a pickup date.";
    if (current.kind === "return_date" && !answers.returnDate) return "Choose a return date.";
    if (current.kind === "return_date" && vacation && answers.returnDate < answers.date) {
      return "Choose a vacation end on or after the start date.";
    }
    if (
      current.kind === "availability" &&
      answers.date &&
      (remainingFull || journeyRangeIsFull(demoContext, portal!.id, answers.date, rangeEnd, appStore, reference || undefined))
    ) {
      return "This service is fully booked for that day.";
    }
    if (current.kind === "availability" && vacation && (!answers.date || !answers.returnDate || !chosenTime)) {
      return "Choose the vacation dates and a time.";
    }
    if (current.kind === "availability" && !vacation && (!answers.date || !chosenTime)) return "Choose a day and a time.";
    if (current.kind === "name" && !answers.name.trim()) return "Enter the customer name.";
    if (current.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email.trim())) return "Enter a valid email.";
    if (current.kind === "phone" && current.required && !answers.phone.trim()) return "Enter a phone number.";
    if (current.kind === "question" && current.required && !answers.text[current.id]?.trim()) return "Answer this question.";
    return "";
  }

  function hold() {
    if (!selection || !embed) return "";
    const existing = reference ? getEmbedBooking(reference) : null;
    if (existing?.state === "confirmed") return existing.id;
    const id = existing?.id ?? `LMN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    holdEmbedBooking({
      id,
      serviceId: embed.id,
      date: answers.date,
      time: chosenTime || answers.time,
      durationMinutes: selection.durationMinutes,
      optionName: selection.option.name,
      totalLabel: total,
      customerName: answers.name.trim(),
      email: answers.email.trim(),
      ...(answers.pickupLocation.trim() ? { pickupHotel: answers.pickupLocation.trim() } : {}),
      ...(vacation && answers.returnDate ? { returnDate: answers.returnDate } : {}),
      journeyAnswers: {
        ...journeyDisplayAnswers(portal!, document!, answers),
        ...cardWrittenAnswers(embed, answers, selection),
      },
      state: "pending_payment",
    });
    setReference(id);
    return id;
  }

  function next() {
    if (!step) return;
    const problem = canContinue(step);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    if (step.kind === "payment") {
      const missing = steps.find((row) => row.kind !== "payment" && row.kind !== "confirmation" && canContinue(row));
      if (missing) {
        setStepId(missing.id);
        setError(canContinue(missing));
        return;
      }
      const id = hold();
      if (!id) return;
      confirmEmbedBooking(id);
      setDone(true);
      setStepId(steps.find((row) => row.kind === "confirmation")?.id ?? step.id);
      return;
    }
    const upcoming = steps[Math.min(steps.length - 1, index + 1)];
    if (upcoming?.kind === "payment") {
      const missing = steps.find((row) => row.kind !== "payment" && row.kind !== "confirmation" && canContinue(row));
      if (missing) {
        setStepId(missing.id);
        setError(canContinue(missing));
        return;
      }
      hold();
    }
    if (upcoming) setStepId(upcoming.id);
  }

  return (
    <main className="be-page">
      <BookingEmbedFrame step={visualStep(step)} journeyStep={index + 1} journeyTotal={steps.length}>
        {error ? (
          <p className="be-alert" role="alert">
            {error}
          </p>
        ) : null}
        {done && step?.kind === "confirmation" ? (
          <section className="be-panel" aria-labelledby="embed-done-heading">
            <h2 id="embed-done-heading">Booking confirmed</h2>
            <p>
              {selection?.option.name ?? portal.name} is booked for {answers.name} on{" "}
              {vacation && answers.returnDate ? `${answers.date} to ${answers.returnDate}` : answers.date} at{" "}
              {formatSlot(chosenTime || answers.time)}.
            </p>
            <p>Reference {reference}. This demo booking stays in this browser and is not saved to a server.</p>
          </section>
        ) : step?.kind === "service" ? (
          <BookingEmbedCard
            service={cardForJourney(embed, document)}
            date={answers.date}
            actionLabel="Book now"
            restored={selection}
            onAction={(nextSelection) => {
              const seeded = seededCardAnswers(portal, document, nextSelection);
              const card = cardForJourney(embed, document);
              const catalogLater = document.steps.some((row) => row.kind === "catalog");
              const addonsLater = document.steps.some((row) => row.kind === "addons");
              const nextText = { ...answers.text };
              for (const question of card.draft.questions) {
                if (question.kind !== "text" || !question.name.trim()) continue;
                const value = nextSelection.textAnswers?.[question.id]?.trim() ?? "";
                if (value) nextText[question.id] = nextSelection.textAnswers![question.id]!;
                else delete nextText[question.id];
              }
              const nextChoices = { ...answers.choices };
              if (!catalogLater) {
                for (const question of card.draft.questions) {
                  if (question.kind === "text" || !question.name.trim()) continue;
                  const ids = nextSelection.choiceAnswers?.[question.id] ?? [];
                  if (ids.length) nextChoices[question.id] = ids;
                  else delete nextChoices[question.id];
                }
              }
              setSelection(nextSelection);
              setAnswers({
                ...answers,
                text: nextText,
                choices: catalogLater ? answers.choices : nextChoices,
                addons: addonsLater ? answers.addons : [...(nextSelection.addonIds ?? [])],
                items: { ...seeded.items },
              });
              setError("");
              const upcoming = steps[index + 1];
              if (upcoming) setStepId(upcoming.id);
            }}
          />
        ) : step ? (
          <section className="be-panel" aria-labelledby="embed-journey-heading">
            <h2 id="embed-journey-heading">{step.label}</h2>
            <JourneyStepFields
              embed={embed}
              portal={portal}
              document={document}
              step={step}
              answers={answers}
              setAnswers={setAnswers}
              selection={selection}
              today={today}
              viewMonth={viewMonth}
              setViewMonth={setViewMonth}
              times={times}
              remainingFull={remainingFull}
              dateBlock={dateBlock}
              total={total}
            />
            {step.kind !== "confirmation" ? (
              <div className="be-actions">
                <button
                  type="button"
                  className="be-secondary"
                  disabled={index === 0}
                  onClick={() => {
                    setError("");
                    const previous = steps[index - 1];
                    if (previous) setStepId(previous.id);
                  }}
                >
                  Back
                </button>
                {step.kind === "payment" ? (
                  <>
                    <button
                      type="button"
                      className="be-secondary"
                      onClick={() => {
                        if (reference) failEmbedBooking(reference);
                        setError("Your payment was declined (simulated). You have not been charged — try again.");
                      }}
                    >
                      Simulate failure
                    </button>
                    <button type="button" className="be-primary" onClick={next}>
                      Pay {total}
                    </button>
                  </>
                ) : (
                  <button type="button" className="be-primary" onClick={next}>
                    Continue
                  </button>
                )}
              </div>
            ) : null}
          </section>
        ) : null}
      </BookingEmbedFrame>
    </main>
  );
}

function JourneyStepFields({
  embed,
  portal,
  document,
  step,
  answers,
  setAnswers,
  selection,
  today,
  viewMonth,
  setViewMonth,
  times,
  remainingFull,
  dateBlock,
  total,
}: {
  embed: SavedEmbedService;
  portal: Service;
  document: JourneyDocument;
  step: JourneyStep;
  answers: Answers;
  setAnswers: (next: Answers) => void;
  selection: ServiceCardSelection | null;
  today: string;
  viewMonth: string;
  setViewMonth: (month: string) => void;
  times: string[];
  remainingFull: boolean;
  dateBlock: string;
  total: string;
}) {
  const vacation = journeyUsesVacationDates(document, portal);
  if (step.kind === "catalog") {
    const questionId = questionIdForStep(portal, step.id);
    const question = portal.questions.find((row) => row.id === questionId);
    if (!question) return <p>This question is no longer on the service.</p>;
    if (question.kind === "quantity") {
      return (
        <label className="be-field">
          {question.prompt}
          <input
            type="number"
            min={question.minQty ?? 0}
            max={question.maxQty ?? 99}
            value={answers.quantities[question.id] ?? ""}
            onChange={(event) => {
              const next = { ...answers.quantities };
              if (event.target.value === "") delete next[question.id];
              else next[question.id] = Number(event.target.value);
              setAnswers({ ...answers, quantities: next });
            }}
          />
        </label>
      );
    }
    return (
      <fieldset>
        <legend>{question.prompt}</legend>
        {question.choices.map((choice) => (
          <label key={choice.id} className="be-row">
            <input
              type={question.kind === "multi_choice" ? "checkbox" : "radio"}
              name={question.id}
              checked={(answers.choices[question.id] ?? []).includes(choice.id)}
              onChange={(event) => {
                const current = answers.choices[question.id] ?? [];
                const next =
                  question.kind === "multi_choice"
                    ? event.target.checked
                      ? [...current, choice.id]
                      : current.filter((id) => id !== choice.id)
                    : [choice.id];
                setAnswers({ ...answers, choices: { ...answers.choices, [question.id]: next } });
              }}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (step.kind === "addons") {
    return (
      <fieldset>
        <legend>{step.label}</legend>
        {portal.addons.map((addon) => (
          <label key={addon.id} className="be-row">
            <input
              type="checkbox"
              checked={answers.addons.includes(addon.id)}
              onChange={(event) =>
                setAnswers({
                  ...answers,
                  addons: event.target.checked ? [...answers.addons, addon.id] : answers.addons.filter((id) => id !== addon.id),
                })
              }
            />
            {addon.name}
          </label>
        ))}
      </fieldset>
    );
  }
  if (step.kind === "pickup_location") {
    return (
      <label className="be-field">
        {step.label}
        <input
          value={answers.pickupLocation}
          onChange={(event) => setAnswers({ ...answers, pickupLocation: event.target.value })}
          autoComplete="street-address"
        />
      </label>
    );
  }
  if (step.kind === "pickup_date") {
    return (
      <label className="be-field">
        {step.label}
        <input
          type="date"
          min={today}
          value={answers.date}
          onChange={(event) => setAnswers({ ...answers, date: event.target.value, time: "" })}
        />
      </label>
    );
  }
  if (step.kind === "return_date") {
    return (
      <label className="be-field">
        {step.label}
        <input
          type="date"
          min={answers.date || today}
          value={answers.returnDate}
          onChange={(event) => setAnswers({ ...answers, returnDate: event.target.value })}
        />
      </label>
    );
  }
  if (step.kind === "availability") {
    const limit = serviceAvailablePerDay(demoContext, portal.id, appStore);
    return (
      <div>
        {!vacation ? (
          <EmbedMonthCalendar
            month={viewMonth}
            selected={answers.date}
            today={today}
            markFor={(day) =>
              scheduleDayMark(embed, selection?.optionIds ?? (selection ? [selection.option.id] : []), selection?.addonIds ?? [], day, today)
            }
            onMonth={setViewMonth}
            onSelect={(day) => {
              setAnswers({ ...answers, date: day, time: "" });
              setViewMonth(day.slice(0, 7));
            }}
          />
        ) : (
          <p>{answers.date && answers.returnDate ? `${answers.date} to ${answers.returnDate}` : "Choose the vacation start and end dates."}</p>
        )}
        {answers.date ? (
          <p data-testid="embed-selected-date">Times for {scheduleDayLabel(answers.date)}</p>
        ) : null}
        {dateBlock ? (
          <p role="status">{dateBlock}</p>
        ) : remainingFull ? (
          <p role="status">No times available. Daily availability for this service is used up.</p>
        ) : times.length === 0 ? (
          <p role="status">No times left on this date.</p>
        ) : (
          <div className="be-times" role="group" aria-label="Available times">
            {times.map((slot) => (
              <button
                key={slot}
                type="button"
                aria-pressed={answers.time === slot}
                onClick={() => setAnswers({ ...answers, time: slot, minute: minuteOf(slot) })}
              >
                {formatSlot(slot)}
              </button>
            ))}
          </div>
        )}
        <p>
          {limit == null ? "No daily limit is set for this service." : `${portal.durationMinutes} minutes`}
        </p>
      </div>
    );
  }
  if (step.kind === "name") {
    return (
      <label className="be-field">
        {step.label}
        <input value={answers.name} onChange={(event) => setAnswers({ ...answers, name: event.target.value })} autoComplete="name" />
      </label>
    );
  }
  if (step.kind === "email") {
    return (
      <label className="be-field">
        {step.label}
        <input type="email" value={answers.email} onChange={(event) => setAnswers({ ...answers, email: event.target.value })} autoComplete="email" />
      </label>
    );
  }
  if (step.kind === "phone") {
    return (
      <label className="be-field">
        {step.label}
        <input value={answers.phone} onChange={(event) => setAnswers({ ...answers, phone: event.target.value })} autoComplete="tel" />
      </label>
    );
  }
  if (step.kind === "question") {
    return (
      <label className="be-field">
        {step.label}
        <input
          value={answers.text[step.id] ?? ""}
          onChange={(event) => setAnswers({ ...answers, text: { ...answers.text, [step.id]: event.target.value } })}
        />
      </label>
    );
  }
  if (step.kind === "note") return <p>{step.label}</p>;
  if (step.kind === "quote" || step.kind === "review" || step.kind === "hold" || step.kind === "payment") {
    return (
      <div>
        <p>{portal.name}</p>
        {answers.date ? (
          <p>
            {answers.date}
            {answers.returnDate ? ` to ${answers.returnDate}` : ""}
            {answers.time ? ` · ${formatSlot(answers.time)}` : ""}
          </p>
        ) : null}
        {answers.pickupLocation ? <p>{answers.pickupLocation}</p> : null}
        {answers.name ? <p>{answers.name}</p> : null}
        <p>Total {total}</p>
        {step.kind === "payment" ? <p>This demo payment is simulated. No card details are collected and no real charge is made.</p> : null}
      </div>
    );
  }
  return <p>{step.label}</p>;
}
