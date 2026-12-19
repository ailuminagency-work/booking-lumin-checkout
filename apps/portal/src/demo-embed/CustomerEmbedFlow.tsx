import { useMemo, useState } from "react";
import {
  confirmEmbedBooking,
  failEmbedBooking,
  formatSlot,
  getEmbedBooking,
  getSavedEmbedService,
  holdEmbedBooking,
  localDay,
  remainingOnDay,
  slotTimes,
} from "./catalog";
import { ServiceCard, type ServiceCardSelection } from "./ServiceCard";
import "./customer-embed.css";

type Step = "service" | "time" | "details" | "payment" | "done";

const STEPS: { id: Step; label: string }[] = [
  { id: "service", label: "Service" },
  { id: "time", label: "Date & time" },
  { id: "details", label: "Details" },
  { id: "payment", label: "Payment" },
  { id: "done", label: "Confirmation" },
];

export function CustomerEmbedFlow({ serviceId }: { serviceId?: string }) {
  const service = getSavedEmbedService(serviceId);
  const [step, setStep] = useState<Step>("service");
  const [date, setDate] = useState(() => localDay(service?.timezone ?? "America/Chicago"));
  const [time, setTime] = useState("");
  const [selection, setSelection] = useState<ServiceCardSelection | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");

  const remaining = service ? remainingOnDay(service, date) : null;
  const times = useMemo(() => {
    if (!selection || remaining === 0) return [];
    return slotTimes(selection.durationMinutes);
  }, [remaining, selection]);

  if (!service) {
    return (
      <main className="embed-page">
        <section className="embed-empty">
          <h1>Booking embed</h1>
          <p>Create a service in Services & Pricing, then open this embed to book it.</p>
        </section>
      </main>
    );
  }

  function review(next: ServiceCardSelection) {
    setSelection(next);
    setError("");
    setStep("time");
  }

  function startPayment() {
    if (!selection || !service) return;
    if (!name.trim() || !email.trim()) {
      setError("Enter a name and email to finish this booking.");
      return;
    }
    if (!time) {
      setError("Choose a time.");
      setStep("time");
      return;
    }
    const existing = reference ? getEmbedBooking(reference) : null;
    if (existing?.state === "confirmed") {
      setStep("done");
      return;
    }
    if (existing?.state === "pending_payment") {
      setError("");
      setStep("payment");
      return;
    }
    if (remainingOnDay(service, date) === 0) {
      setError("That day is fully booked.");
      setStep("time");
      return;
    }
    const id = `LMN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    holdEmbedBooking({
      id,
      serviceId: service.id,
      date,
      time,
      durationMinutes: selection.durationMinutes,
      optionName: selection.option.name,
      totalLabel: selection.totalLabel,
      customerName: name.trim(),
      email: email.trim(),
      state: "pending_payment",
    });
    setReference(id);
    setError("");
    setStep("payment");
  }

  function settlePayment(outcome: "succeeded" | "failed") {
    if (!reference || !service) return;
    const current = getEmbedBooking(reference);
    if (current?.state === "confirmed") {
      setError("");
      setStep("done");
      return;
    }
    if (outcome === "succeeded") {
      if (current?.state === "failed") {
        if (remainingOnDay(service, date) === 0) {
          setError("That day is fully booked.");
          return;
        }
        holdEmbedBooking({ ...current, state: "pending_payment" });
      }
      confirmEmbedBooking(reference);
      setError("");
      setStep("done");
      return;
    }
    const settled = failEmbedBooking(reference);
    if (settled?.state === "confirmed") {
      setError("");
      setStep("done");
      return;
    }
    setError("Your payment was declined (simulated). You have not been charged — try again.");
  }

  return (
    <main className="embed-page">
      <div className="embed-shell">
        <header className="embed-brand">
          <strong>{service.businessName}</strong>
          <span>Booking embed</span>
        </header>
        <ol className="embed-steps" aria-label="Booking steps">
          {STEPS.map((item) => (
            <li key={item.id} aria-current={item.id === step ? "step" : undefined}>
              {item.label}
            </li>
          ))}
        </ol>
        {error ? <p role="alert">{error}</p> : null}

        {step === "service" ? (
          <label className="sp-field">
            Date
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        ) : null}
        <div hidden={step !== "service"}>
          <ServiceCard service={service} date={date} actionLabel="Review selection →" onAction={review} />
        </div>

        {step === "time" && selection ? (
          <section className="embed-panel" aria-labelledby="embed-time-heading">
            <h1 id="embed-time-heading">Choose a time</h1>
            <p>
              {selection.option.name} · {selection.durationMinutes} minutes · {selection.totalLabel}
            </p>
            <label className="sp-field">
              Date
              <input
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setTime("");
                }}
              />
            </label>
            {remaining === 0 ? (
              <p role="status">No times available. Daily availability for this service is used up.</p>
            ) : (
              <div className="embed-times" role="group" aria-label="Available times">
                {times.map((slot) => (
                  <button key={slot} type="button" aria-pressed={time === slot} onClick={() => setTime(slot)}>
                    {formatSlot(slot)}
                  </button>
                ))}
              </div>
            )}
            <div className="embed-actions">
              <button type="button" className="sp-secondary" onClick={() => setStep("service")}>
                Back
              </button>
              <button type="button" className="sp-primary" disabled={!time || remaining === 0} onClick={() => setStep("details")}>
                Continue
              </button>
            </div>
          </section>
        ) : null}

        {step === "details" && selection ? (
          <section className="embed-panel" aria-labelledby="embed-details-heading">
            <h1 id="embed-details-heading">Your details</h1>
            <p>
              {date} · {formatSlot(time)} · {selection.totalLabel}
            </p>
            <label className="sp-field">
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
            </label>
            <label className="sp-field">
              Email
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
            </label>
            <label className="sp-field">
              Phone
              <input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />
            </label>
            <div className="embed-actions">
              <button type="button" className="sp-secondary" onClick={() => setStep("time")}>
                Back
              </button>
              <button type="button" className="sp-primary" onClick={startPayment}>
                Continue to payment
              </button>
            </div>
          </section>
        ) : null}

        {step === "payment" && selection ? (
          <section className="embed-panel" aria-labelledby="embed-payment-heading">
            <h1 id="embed-payment-heading">Payment</h1>
            <p>
              {date} · {formatSlot(time)} · {selection.totalLabel}
            </p>
            <p>This demo payment is simulated. No card details are collected and no real charge is made.</p>
            <div className="embed-actions">
              <button
                type="button"
                className="sp-secondary"
                onClick={() => {
                  if (reference) failEmbedBooking(reference);
                  setReference("");
                  setError("");
                  setStep("details");
                }}
              >
                Back
              </button>
              <button type="button" className="sp-secondary" onClick={() => settlePayment("failed")}>
                Simulate failure
              </button>
              <button type="button" className="sp-primary" onClick={() => settlePayment("succeeded")}>
                Pay {selection.totalLabel}
              </button>
            </div>
          </section>
        ) : null}

        {step === "done" && selection ? (
          <section className="embed-panel" aria-labelledby="embed-done-heading">
            <h1 id="embed-done-heading">Booking confirmed</h1>
            <p>
              {selection.option.name} is booked for {name} on {date} at {formatSlot(time)}.
            </p>
            <p>Reference {reference}. This demo booking stays in this browser and is not saved to a server.</p>
            <button type="button" className="sp-secondary" onClick={() => settlePayment("failed")}>
              Simulate failure
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}
