import { useMemo, useState } from "react";
import { formatMoney, money, type Service, type TenantContext } from "@lumin/contracts";
import { journeyVisible, type JourneyDocument, type JourneyStep } from "@lumin/workflow";
import {
  createDemoJourneyBooking,
  getTenant,
  journeyAmount,
  serviceAvailablePerDay,
  serviceDayIsFull,
} from "../../data/api";
import type { PortalStore } from "../../data/mockTenant";
import { localDay } from "../../demo-embed/catalog";
import { questionIdForStep, rememberJourneyBooking, type JourneyBookingRecord } from "../../demo-onboarding/demoJourney";

const TIMES = [
  { label: "9:00 AM", minute: 9 * 60 },
  { label: "11:00 AM", minute: 11 * 60 },
  { label: "1:00 PM", minute: 13 * 60 },
  { label: "3:00 PM", minute: 15 * 60 },
] as const;

type Answers = {
  choices: Record<string, string[]>;
  quantities: Record<string, number>;
  text: Record<string, string>;
  addons: string[];
  items: Record<string, number>;
  date: string;
  time: string;
  minute: number;
  name: string;
  email: string;
  phone: string;
};

const empty = (): Answers => ({
  choices: {},
  quantities: {},
  text: {},
  addons: [],
  items: {},
  date: "",
  time: "",
  minute: 0,
  name: "",
  email: "",
  phone: "",
});

function visibleSteps(document: JourneyDocument): JourneyStep[] {
  return document.steps.filter((step) => journeyVisible(step, {}));
}

export function JourneyWalkthrough({
  service,
  document,
  ctx,
  store,
  saved,
  onBooked,
}: {
  service: Service;
  document: JourneyDocument;
  ctx: TenantContext;
  store: PortalStore;
  saved: JourneyBookingRecord[];
  onBooked: () => void;
}) {
  const tenant = getTenant(ctx, store);
  const steps = useMemo(() => visibleSteps(document), [document]);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>(empty);
  const [error, setError] = useState("");
  const [done, setDone] = useState<JourneyBookingRecord | null>(null);
  const step = steps[index];
  const today = localDay(tenant.timezone);
  const amount = journeyAmount(service, selectionAnswers(service, answers), answers.addons, answers.items);
  const tax = Math.floor((amount * service.taxRateBp) / 10000);
  const total = formatMoney(money(amount + tax, service.currency));

  function start() {
    setOpen(true);
    setIndex(0);
    setAnswers(empty());
    setError("");
    setDone(null);
  }

  function canContinue(current: JourneyStep): string {
    if (current.kind === "service" && service.items.length) {
      const chosen = service.items.some((item) => (answers.items[item.id] ?? 0) > 0);
      if (!chosen) return "Choose at least one option.";
    }
    if (current.kind === "catalog") {
      const questionId = questionIdForStep(service, current.id);
      const question = service.questions.find((row) => row.id === questionId);
      if (question?.required) {
        if (question.kind === "quantity" && !((answers.quantities[question.id] ?? 0) > 0)) return "Answer this question.";
        if (question.kind !== "quantity" && !(answers.choices[question.id]?.length)) return "Choose an answer.";
      }
    }
    if (current.kind === "availability" && (!answers.date || !answers.time)) return "Choose a day and a time.";
    if (current.kind === "availability" && serviceDayIsFull(ctx, service.id, answers.date, store)) {
      return "This service is fully booked for that day.";
    }
    if (current.kind === "name" && !answers.name.trim()) return "Enter the customer name.";
    if (current.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email.trim())) return "Enter a valid email.";
    if (current.kind === "question" && current.required && !answers.text[current.id]?.trim()) return "Answer this question.";
    return "";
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
      const result = createDemoJourneyBooking(ctx, {
        serviceId: service.id,
        day: answers.date,
        minuteOfDay: answers.minute,
        customer: { name: answers.name, email: answers.email, phone: answers.phone },
        addonIds: answers.addons,
        answers: selectionAnswers(service, answers),
        itemQuantities: answers.items,
      }, store);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const record: JourneyBookingRecord = {
        bookingId: result.booking.id,
        reference: result.booking.reference,
        serviceId: service.id,
        serviceName: service.name,
        date: answers.date,
        time: answers.time,
        customerName: result.booking.customer.name,
        email: result.booking.customer.email,
        phone: answers.phone,
        totalLabel: total,
        answers: displayAnswers(service, document, answers),
        booking: result.booking,
      };
      rememberJourneyBooking(record);
      setDone(record);
      onBooked();
      setIndex(steps.findIndex((row) => row.kind === "confirmation"));
      return;
    }
    setIndex((value) => Math.min(steps.length - 1, value + 1));
  }

  return (
    <section className="jc-panel jc-full-panel journey-follow" aria-label="Follow booking journey">
      <header className="jc-panel-head">
        <div>
          <h2>Follow this journey</h2>
          <p>Walk the saved steps and create a booking in this demo browser.</p>
        </div>
        <button type="button" className="journey-primary" onClick={start}>
          {open ? "Start again" : "Follow journey"}
        </button>
      </header>
      {saved.length > 0 && (
        <ul className="journey-booked" aria-label="Bookings created from this journey">
          {saved.filter((row) => row.serviceId === service.id).map((row) => (
            <li key={row.bookingId}>
              <strong>{row.reference}</strong> · {row.customerName} · {row.date} · {row.time} · {row.totalLabel}
            </li>
          ))}
        </ul>
      )}
      {open && done && (
        <div className="journey-follow-body" role="status">
          <h3>Booking confirmed</h3>
          <p>
            {done.serviceName} for {done.customerName} on {done.date} at {done.time}. Reference {done.reference}. Total {done.totalLabel}.
          </p>
          <p>This demo booking stays in this browser and is not saved to a server.</p>
        </div>
      )}
      {open && !done && step && (
        <div className="journey-follow-body">
          <p className="journey-follow-progress">
            Step {index + 1} of {steps.length}
          </p>
          <h3>{step.label}</h3>
          <StepFields service={service} step={step} answers={answers} setAnswers={setAnswers} today={today} total={total} ctx={ctx} store={store} />
          {error && <p role="alert">{error}</p>}
          <div className="journey-follow-actions">
            <button type="button" disabled={index === 0} onClick={() => { setError(""); setIndex((value) => value - 1); }}>
              Back
            </button>
            {step.kind !== "confirmation" && (
              <button type="button" className="journey-primary" onClick={next}>
                {step.kind === "payment" ? `Pay ${total}` : "Continue"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function selectionAnswers(service: Service, answers: Answers) {
  const next: Record<string, { choiceIds: string[]; quantity?: number }> = {};
  for (const question of service.questions) {
    if (question.kind === "quantity") next[question.id] = { choiceIds: [], quantity: answers.quantities[question.id] ?? 0 };
    else next[question.id] = { choiceIds: answers.choices[question.id] ?? [] };
  }
  return next;
}

function displayAnswers(service: Service, document: JourneyDocument, answers: Answers): Record<string, string> {
  const shown: Record<string, string> = {};
  for (const step of document.steps) {
    if (step.kind === "catalog") {
      const questionId = questionIdForStep(service, step.id);
      const question = service.questions.find((row) => row.id === questionId);
      if (!question) continue;
      shown[step.label] = question.kind === "quantity"
        ? String(answers.quantities[question.id] ?? 0)
        : (answers.choices[question.id] ?? []).map((id) => question.choices.find((choice) => choice.id === id)?.label ?? id).join(", ");
    }
    if (step.kind === "question") shown[step.label] = answers.text[step.id] ?? "";
  }
  if (answers.addons.length) {
    shown["Add-ons"] = answers.addons.map((id) => service.addons.find((addon) => addon.id === id)?.name ?? id).join(", ");
  }
  return shown;
}

function StepFields({
  service,
  step,
  answers,
  setAnswers,
  today,
  total,
  ctx,
  store,
}: {
  service: Service;
  step: JourneyStep;
  answers: Answers;
  setAnswers: (next: Answers) => void;
  today: string;
  total: string;
  ctx: TenantContext;
  store: PortalStore;
}) {
  if (step.kind === "service") {
    return (
      <div>
        <p>{service.description || service.name}</p>
        <p>
          {formatMoney(money(service.basePrice, service.currency))} · {service.durationMinutes} minutes
        </p>
        {service.items.map((item) => (
          <label key={item.id} className="jc-checkbox">
            <input
              type="checkbox"
              checked={(answers.items[item.id] ?? 0) > 0}
              onChange={(event) => setAnswers({
                ...answers,
                items: { ...answers.items, [item.id]: event.target.checked ? Math.max(1, item.minQty || 1) : 0 },
              })}
            />
            {item.name}
          </label>
        ))}
      </div>
    );
  }
  if (step.kind === "catalog") {
    const questionId = questionIdForStep(service, step.id);
    const question = service.questions.find((row) => row.id === questionId);
    if (!question) return <p>This question is no longer on the service.</p>;
    if (question.kind === "quantity") {
      return (
        <label>
          {question.prompt}
          <input
            type="number"
            min={question.minQty ?? 0}
            max={question.maxQty ?? 99}
            value={answers.quantities[question.id] ?? ""}
            onChange={(event) => setAnswers({ ...answers, quantities: { ...answers.quantities, [question.id]: Number(event.target.value) } })}
          />
        </label>
      );
    }
    return (
      <fieldset>
        <legend>{question.prompt}</legend>
        {question.choices.map((choice) => (
          <label key={choice.id} className="jc-checkbox">
            <input
              type={question.kind === "multi_choice" ? "checkbox" : "radio"}
              name={question.id}
              checked={(answers.choices[question.id] ?? []).includes(choice.id)}
              onChange={(event) => {
                const current = answers.choices[question.id] ?? [];
                const next = question.kind === "multi_choice"
                  ? event.target.checked ? [...current, choice.id] : current.filter((id) => id !== choice.id)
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
        <legend>Add-ons</legend>
        {service.addons.map((addon) => (
          <label key={addon.id} className="jc-checkbox">
            <input
              type="checkbox"
              checked={answers.addons.includes(addon.id)}
              onChange={(event) => setAnswers({
                ...answers,
                addons: event.target.checked ? [...answers.addons, addon.id] : answers.addons.filter((id) => id !== addon.id),
              })}
            />
            {addon.name} · {formatMoney(money(addon.price, service.currency))}
          </label>
        ))}
      </fieldset>
    );
  }
  if (step.kind === "availability") {
    const limit = serviceAvailablePerDay(ctx, service.id, store);
    return (
      <div>
        <label>
          Day
          <input type="date" min={today} value={answers.date} onChange={(event) => setAnswers({ ...answers, date: event.target.value })} />
        </label>
        {answers.date && (
          <p>
            {serviceDayIsFull(ctx, service.id, answers.date, store)
              ? "This day is fully booked."
              : limit == null
                ? "No daily limit is set for this service."
                : "This day still has room."}
          </p>
        )}
        <div className="journey-times" role="group" aria-label="Times">
          {TIMES.map((time) => (
            <button
              key={time.label}
              type="button"
              aria-pressed={answers.time === time.label}
              onClick={() => setAnswers({ ...answers, time: time.label, minute: time.minute })}
            >
              {time.label}
            </button>
          ))}
        </div>
        <p>{service.durationMinutes} minutes</p>
      </div>
    );
  }
  if (step.kind === "name") {
    return <label>Full name<input value={answers.name} onChange={(event) => setAnswers({ ...answers, name: event.target.value })} /></label>;
  }
  if (step.kind === "email") {
    return <label>Email<input type="email" value={answers.email} onChange={(event) => setAnswers({ ...answers, email: event.target.value })} /></label>;
  }
  if (step.kind === "phone") {
    return <label>Phone number<input value={answers.phone} onChange={(event) => setAnswers({ ...answers, phone: event.target.value })} /></label>;
  }
  if (step.kind === "question") {
    return <label>{step.label}<input value={answers.text[step.id] ?? ""} onChange={(event) => setAnswers({ ...answers, text: { ...answers.text, [step.id]: event.target.value } })} /></label>;
  }
  if (step.kind === "note") return <p>{step.label}</p>;
  if (step.kind === "quote" || step.kind === "review" || step.kind === "hold" || step.kind === "payment") {
    return (
      <div>
        <p>{service.name}</p>
        {answers.date && <p>{answers.date}{answers.time ? ` · ${answers.time}` : ""}</p>}
        {answers.name && <p>{answers.name}</p>}
        <p>Total {total}</p>
        {step.kind === "payment" && <p>Demo payment is simulated. No card is charged.</p>}
      </div>
    );
  }
  return <p>{step.label}</p>;
}
