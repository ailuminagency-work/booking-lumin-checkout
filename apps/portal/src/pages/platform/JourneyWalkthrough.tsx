import { useMemo, useState } from "react";
import { formatMoney, money, type Service, type TenantContext } from "@lumin/contracts";
import { journeyVisible, type JourneyDocument, type JourneyStep } from "@lumin/workflow";
import {
  createDemoJourneyBooking,
  getTenant,
  journeyDayIsFull,
  journeyPrice,
  serviceAvailablePerDay,
} from "../../data/api";
import type { PortalStore } from "../../data/mockTenant";
import { localDay } from "../../demo-embed/catalog";
import { journeyUsesVacationDates, questionIdForStep, rememberJourneyBooking, type JourneyBookingRecord } from "../../demo-onboarding/demoJourney";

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
  returnDate: string;
  pickupLocation: string;
  time: string;
  minute: number;
  pickupTime: string;
  pickupMinute: number;
  returnTime: string;
  returnMinute: number;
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
  returnDate: "",
  pickupLocation: "",
  time: "",
  minute: 0,
  pickupTime: "",
  pickupMinute: 0,
  returnTime: "",
  returnMinute: 0,
  name: "",
  email: "",
  phone: "",
});

function rentalUsesTimes(service: Service): boolean {
  return !!service.rental && service.rental.periodMinutes % 1440 !== 0;
}

function rentalPeriodsFor(
  service: Service,
  pickup: string,
  back: string,
  pickupMinute = 0,
  returnMinute = 0,
): number | null {
  const rental = service.rental;
  if (!rental || !pickup || !back) return null;
  const timed = rentalUsesTimes(service);
  const start = Date.parse(`${pickup}T00:00:00Z`) + (timed ? pickupMinute * 60_000 : 0);
  const end = Date.parse(`${back}T00:00:00Z`) + (timed ? returnMinute * 60_000 : 0);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const span = end - start;
  if (span % (rental.periodMinutes * 60_000) !== 0) return null;
  const periods = span / (rental.periodMinutes * 60_000);
  if (!Number.isInteger(periods) || periods < rental.minPeriods || periods > rental.maxPeriods) return null;
  return periods;
}

function quantityProblem(question: Service["questions"][number], value: number | undefined): string {
  if (value === undefined) return question.required ? "Answer this question." : "";
  const min = question.minQty ?? 0;
  const max = question.maxQty ?? 10000;
  if (!Number.isInteger(value) || value < min || value > max) return `Enter a quantity from ${min} to ${max}.`;
  if (question.required && value <= 0 && min <= 0) return "Answer this question.";
  return "";
}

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
  const [stepId, setStepId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>(empty);
  const [error, setError] = useState("");
  const [done, setDone] = useState<JourneyBookingRecord | null>(null);
  const found = steps.findIndex((row) => row.id === stepId);
  const index = found >= 0 ? found : 0;
  const step = steps[index];
  const today = localDay(tenant.timezone);
  const periods = rentalPeriodsFor(service, answers.date, answers.returnDate, answers.pickupMinute, answers.returnMinute) ?? 0;
  const priced = journeyPrice(service, selectionAnswers(service, answers), answers.addons, answers.items, periods);
  const total = formatMoney(money(priced.total, service.currency));
  const rental = service.archetype === "rental";
  const vacation = journeyUsesVacationDates(document, service);

  function start() {
    setOpen(true);
    setStepId(steps[0]?.id ?? null);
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
      if (!question) return "This question is no longer on the service.";
      if (question.kind === "quantity") {
        const problem = quantityProblem(question, answers.quantities[question.id]);
        if (problem) return problem;
      } else if (question.required && !(answers.choices[question.id]?.length)) {
        return "Choose an answer.";
      }
    }
    if (current.kind === "pickup_location" && current.required && !answers.pickupLocation.trim()) return "Enter the pickup location.";
    if (current.kind === "pickup_date" && !answers.date) return "Choose a pickup date.";
    if (current.kind === "pickup_time" && current.required && !answers.pickupTime) return "Choose a pickup time.";
    if (current.kind === "return_date" && !answers.returnDate) return "Choose a return date.";
    if (current.kind === "return_date" && vacation && answers.returnDate < answers.date) {
      return "Choose a vacation end on or after the start date.";
    }
    if (current.kind === "return_date" && rental && !rentalUsesTimes(service) && !rentalPeriodsFor(service, answers.date, answers.returnDate)) {
      return "Choose a return date within this rental's limits.";
    }
    if (current.kind === "return_date" && rentalUsesTimes(service) && answers.returnDate < answers.date) {
      return "Choose a return date on or after the pickup date.";
    }
    if (current.kind === "return_time" && current.required && !answers.returnTime) return "Choose a return time.";
    if (current.kind === "return_time" && !rentalPeriodsFor(service, answers.date, answers.returnDate, answers.pickupMinute, answers.returnMinute)) {
      return "Choose a return time within this rental's limits.";
    }
    if (current.kind === "driver" && current.required && !answers.name.trim()) return "Enter the renter name.";
    if (current.kind === "availability" && rental && !rentalPeriodsFor(service, answers.date, answers.returnDate, answers.pickupMinute, answers.returnMinute)) {
      return "Choose a pickup date and a return date.";
    }
    if (current.kind === "availability" && vacation && (!answers.date || !answers.returnDate || !answers.time)) {
      return "Choose the vacation dates and a time.";
    }
    if (current.kind === "availability" && !rental && !vacation && (!answers.date || !answers.time)) return "Choose a day and a time.";
    if (current.kind === "availability" && journeyDayIsFull(ctx, service.id, answers.date, store)) {
      return "This service is fully booked for that day.";
    }
    if (current.kind === "name" && !answers.name.trim()) return "Enter the customer name.";
    if (current.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email.trim())) return "Enter a valid email.";
    if (current.kind === "phone" && current.required && !answers.phone.trim()) return "Enter a phone number.";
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
      const missing = steps.find((row) => row.kind !== "payment" && row.kind !== "confirmation" && canContinue(row));
      if (missing) {
        setStepId(missing.id);
        setError(canContinue(missing));
        return;
      }
      const result = createDemoJourneyBooking(ctx, {
        serviceId: service.id,
        day: answers.date,
        minuteOfDay: rental ? (answers.pickupTime ? answers.pickupMinute : 9 * 60) : answers.minute,
        customer: { name: answers.name, email: answers.email, phone: answers.phone },
        addonIds: answers.addons,
        answers: selectionAnswers(service, answers),
        itemQuantities: answers.items,
        ...(rental ? { rentalPeriods: periods } : {}),
        ...(vacation ? { returnDay: answers.returnDate } : {}),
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
        ...(vacation ? { returnDate: answers.returnDate } : {}),
        time: rental
          ? `${answers.date}${answers.pickupTime ? ` ${answers.pickupTime}` : ""} to ${answers.returnDate}${answers.returnTime ? ` ${answers.returnTime}` : ""}`
          : vacation
            ? `${answers.date} to ${answers.returnDate} · ${answers.time}`
            : answers.time,
        customerName: result.booking.customer.name,
        email: result.booking.customer.email,
        phone: answers.phone,
        totalLabel: total,
        answers: displayAnswers(service, document, answers),
        booking: result.booking,
        dailyCounted: true,
      };
      rememberJourneyBooking(record);
      setDone(record);
      onBooked();
      setStepId(steps.find((row) => row.kind === "confirmation")?.id ?? step.id);
      return;
    }
    const nextStep = steps[Math.min(steps.length - 1, index + 1)];
    if (nextStep) setStepId(nextStep.id);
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
            {done.serviceName} for {done.customerName}. {done.time.startsWith(done.date) ? done.time : `${done.date} at ${done.time}`}. Reference {done.reference}. Total {done.totalLabel}.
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
          <StepFields service={service} step={step} answers={answers} setAnswers={setAnswers} today={today} total={total} deposit={priced.deposit} ctx={ctx} store={store} vacation={vacation} />
          {error && <p role="alert">{error}</p>}
          <div className="journey-follow-actions">
            <button type="button" disabled={index === 0} onClick={() => { setError(""); const previous = steps[index - 1]; if (previous) setStepId(previous.id); }}>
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
    if (question.kind === "quantity") {
      const quantity = answers.quantities[question.id];
      if (quantity === undefined && !question.required) next[question.id] = { choiceIds: [] };
      else next[question.id] = { choiceIds: [], quantity: quantity ?? 0 };
    }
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
        ? (answers.quantities[question.id] === undefined ? "" : String(answers.quantities[question.id]))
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

function StepFields({
  service,
  step,
  answers,
  setAnswers,
  today,
  total,
  deposit,
  ctx,
  store,
  vacation,
}: {
  service: Service;
  step: JourneyStep;
  answers: Answers;
  setAnswers: (next: Answers) => void;
  today: string;
  total: string;
  deposit: number;
  ctx: TenantContext;
  store: PortalStore;
  vacation: boolean;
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
    if (step.kind === "pickup_location") {
      return <label>{step.label}<input value={answers.pickupLocation} onChange={(event) => setAnswers({ ...answers, pickupLocation: event.target.value })} /></label>;
    }
    if (step.kind === "pickup_date") {
      return <label>{step.label}<input type="date" min={today} value={answers.date} onChange={(event) => setAnswers({ ...answers, date: event.target.value })} /></label>;
    }
    if (step.kind === "return_date") {
      return <label>{step.label}<input type="date" min={answers.date || today} value={answers.returnDate} onChange={(event) => setAnswers({ ...answers, returnDate: event.target.value })} /></label>;
    }
    if (step.kind === "pickup_time" || step.kind === "return_time") {
      const selected = step.kind === "pickup_time" ? answers.pickupTime : answers.returnTime;
      return (
        <div className="journey-times" role="group" aria-label={step.kind === "pickup_time" ? "Pickup times" : "Return times"}>
          {TIMES.map((time) => (
            <button
              key={time.label}
              type="button"
              aria-pressed={selected === time.label}
              onClick={() => setAnswers(step.kind === "pickup_time"
                ? { ...answers, pickupTime: time.label, pickupMinute: time.minute }
                : { ...answers, returnTime: time.label, returnMinute: time.minute })}
            >
              {time.label}
            </button>
          ))}
        </div>
      );
    }
    if (step.kind === "resource") return <p>{service.name} is the unit for this rental.</p>;
    if (step.kind === "driver") {
      return <label>Renter name<input value={answers.name} onChange={(event) => setAnswers({ ...answers, name: event.target.value })} /></label>;
    }
    if (step.kind === "availability") {
    const limit = serviceAvailablePerDay(ctx, service.id, store);
    const rentalService = service.archetype === "rental";
    return (
      <div>
        {!rentalService && !vacation && <label>
          Day
          <input type="date" min={today} value={answers.date} onChange={(event) => setAnswers({ ...answers, date: event.target.value })} />
        </label>}
        {(rentalService || vacation) && <p>{answers.date && answers.returnDate ? `${answers.date} to ${answers.returnDate}` : vacation ? "Choose the vacation start and end dates." : "Choose the pickup and return dates."}</p>}
        {answers.date && (
          <p>
            {journeyDayIsFull(ctx, service.id, answers.date, store)
              ? "This day is fully booked."
              : limit == null
                ? "No daily limit is set for this service."
                : "This day still has room."}
          </p>
        )}
        {!rentalService && <div className="journey-times" role="group" aria-label="Times">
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
        </div>}
        <p>{rentalService && service.rental ? `${service.rental.periodMinutes} minutes per period` : `${service.durationMinutes} minutes`}</p>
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
        {answers.date && <p>{answers.date}{answers.returnDate ? ` to ${answers.returnDate}` : ""}{answers.time ? ` · ${answers.time}` : ""}</p>}
        {answers.pickupLocation && <p>{answers.pickupLocation}</p>}
        {answers.name && <p>{answers.name}</p>}
        <p>Total {total}</p>
        {deposit > 0 && <p>Deposit {formatMoney(money(deposit, service.currency))} is held separately and is not included in the total.</p>}
        {step.kind === "payment" && <p>Demo payment is simulated. No card is charged.</p>}
      </div>
    );
  }
  return <p>{step.label}</p>;
}
