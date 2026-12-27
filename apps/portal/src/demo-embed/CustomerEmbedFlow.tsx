import { useMemo, useState } from "react";
import {
  bookableSlotTimes,
  confirmEmbedBooking,
  failEmbedBooking,
  formatSlot,
  getEmbedBooking,
  getSavedEmbedDraft,
  getSavedEmbedService,
  holdEmbedBooking,
  localDay,
  remainingOnDay,
} from "./catalog";
import { BookingEmbedCard, BookingEmbedFrame, selectionBlockedOnDate } from "./BookingEmbedCard";
import { EmbedMonthCalendar, scheduleDayLabel, scheduleDayMark } from "./EmbedMonthCalendar";
import type { ServiceCardSelection } from "./ServiceCard";
import { getSchedulingPolicy } from "../data/api";
import { appStore, demoContext } from "../data/mockTenant";
import { demoTourWorkspace } from "../demo-onboarding/choice";
import "./booking-embed.css";

type Step = "service" | "time" | "details" | "payment" | "done";

function visualStep(step: Step): 1 | 2 | 3 {
  if (step === "service") return 1;
  if (step === "time") return 2;
  return 3;
}

export function CustomerEmbedFlow({ serviceId }: { serviceId?: string }) {
  const service = getSavedEmbedService(serviceId);
  const [step, setStep] = useState<Step>("service");
  const today = localDay(service?.timezone ?? "America/Chicago");
  const [date, setDate] = useState(today);
  const [viewMonth, setViewMonth] = useState(() => today.slice(0, 7));
  const [time, setTime] = useState("");
  const [selection, setSelection] = useState<ServiceCardSelection | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [pickupHotel, setPickupHotel] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const tourStay = demoTourWorkspace();

  const remaining = service ? remainingOnDay(service, date) : null;
  const dateBlock = service && selection ? selectionBlockedOnDate(service, selection.optionIds ?? [selection.option.id], selection.addonIds ?? [], date) : "";
  const leadTimeMinutes = getSchedulingPolicy(demoContext, appStore).leadTimeMinutes;
  const times = useMemo(() => {
    if (!selection || !service || remaining === 0) return [];
    return bookableSlotTimes(selection.durationMinutes, date, service.timezone, leadTimeMinutes);
  }, [date, leadTimeMinutes, remaining, selection, service]);
  const chosenTime = times.includes(time) ? time : "";

  if (!service) {
    const inactive = serviceId ? getSavedEmbedDraft(serviceId) : null;
    return (
      <main className="be-page">
        <section className="be-empty">
          <h1>Booking embed</h1>
          <p>
            {inactive
              ? "This service is not available for booking."
              : "Create a service in Services, then open this embed to book it."}
          </p>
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
    if (!chosenTime) {
      setError("Choose a time.");
      setStep("time");
      return;
    }
    if (tourStay && (!pickupHotel.trim() || !returnDate || returnDate < date)) {
      setError("Enter the pickup hotel and vacation dates.");
      setStep(!pickupHotel.trim() ? "service" : "time");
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
    const blocked = selectionBlockedOnDate(service, selection.optionIds ?? [selection.option.id], selection.addonIds ?? [], date);
    if (blocked) {
      setError(blocked);
      setStep("time");
      return;
    }
    const id = `LMN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    holdEmbedBooking({
      id,
      serviceId: service.id,
      date,
      time: chosenTime,
      durationMinutes: selection.durationMinutes,
      optionName: selection.option.name,
      totalLabel: selection.totalLabel,
      customerName: name.trim(),
      email: email.trim(),
      ...(tourStay ? { pickupHotel: pickupHotel.trim(), returnDate } : {}),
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
    <main className="be-page">
      <BookingEmbedFrame step={visualStep(step)}>
        {error ? (
          <p className="be-alert" role="alert">
            {error}
          </p>
        ) : null}

        <div hidden={step !== "service"}>
          <BookingEmbedCard
            service={service}
            date={date}
            actionLabel="Book now"
            extraBlocked={tourStay && !pickupHotel.trim()}
            beforeAction={
              tourStay ? (
                <label className="be-field be-section">
                  Pickup hotel
                  <input
                    value={pickupHotel}
                    onChange={(event) => setPickupHotel(event.target.value)}
                    autoComplete="street-address"
                  />
                </label>
              ) : null
            }
            onAction={review}
          />
        </div>

        {step === "time" && selection ? (
          <section className="be-panel" aria-labelledby="embed-time-heading">
            <h2 id="embed-time-heading">{tourStay ? "Choose vacation dates" : "Choose a time"}</h2>
            <p data-testid="embed-duration">
              {selection.option.name} · {selection.durationMinutes} minutes
              {remaining == null ? "" : ` · ${remaining} remaining`} · {selection.totalLabel}
            </p>
            {remaining == null ? null : (
              <p data-testid="embed-availability">{remaining} available on this date</p>
            )}
            <EmbedMonthCalendar
              month={viewMonth}
              selected={date}
              today={today}
              markFor={(day) =>
                scheduleDayMark(service, selection.optionIds ?? [selection.option.id], selection.addonIds ?? [], day, today)
              }
              onMonth={setViewMonth}
              onSelect={(day) => {
                setDate(day);
                setViewMonth(day.slice(0, 7));
                setTime("");
              }}
            />
            {tourStay ? (
              <label className="be-field">
                Vacation end
                <input
                  type="date"
                  min={date}
                  value={returnDate}
                  onChange={(event) => setReturnDate(event.target.value)}
                />
              </label>
            ) : null}
            <p data-testid="embed-selected-date">Times for {scheduleDayLabel(date)}</p>
            {dateBlock ? (
              <p role="status">{dateBlock}</p>
            ) : remaining === 0 ? (
              <p role="status">No times available. Daily availability for this service is used up.</p>
            ) : times.length === 0 ? (
              <p role="status">No times left on this date.</p>
            ) : (
              <div className="be-times" role="group" aria-label="Available times">
                {times.map((slot) => (
                  <button key={slot} type="button" aria-pressed={chosenTime === slot} onClick={() => setTime(slot)}>
                    {formatSlot(slot)}
                  </button>
                ))}
              </div>
            )}
            <div className="be-actions">
              <button type="button" className="be-secondary" onClick={() => setStep("service")}>
                Back
              </button>
              <button
                type="button"
                className="be-primary"
                disabled={!chosenTime || remaining === 0 || Boolean(dateBlock) || (tourStay && (!returnDate || returnDate < date))}
                onClick={() => setStep("details")}
              >
                Continue
              </button>
            </div>
          </section>
        ) : null}

        {step === "details" && selection ? (
          <section className="be-panel" aria-labelledby="embed-details-heading">
            <h2 id="embed-details-heading">Your details</h2>
            <p>
              {tourStay && returnDate ? `${date} to ${returnDate}` : date} · {formatSlot(chosenTime)} · {selection.totalLabel}
            </p>
            {tourStay && pickupHotel ? <p>Pickup hotel: {pickupHotel}</p> : null}
            <label className="be-field">
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
            </label>
            <label className="be-field">
              Email
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
            </label>
            <label className="be-field">
              Phone
              <input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />
            </label>
            <div className="be-actions">
              <button type="button" className="be-secondary" onClick={() => setStep("time")}>
                Back
              </button>
              <button type="button" className="be-primary" onClick={startPayment}>
                Continue to payment
              </button>
            </div>
          </section>
        ) : null}

        {step === "payment" && selection ? (
          <section className="be-panel" aria-labelledby="embed-payment-heading">
            <h2 id="embed-payment-heading">Payment</h2>
            <p>
              {tourStay && returnDate ? `${date} to ${returnDate}` : date} · {formatSlot(chosenTime)} · {selection.totalLabel}
            </p>
            <p>This demo payment is simulated. No card details are collected and no real charge is made.</p>
            <div className="be-actions">
              <button
                type="button"
                className="be-secondary"
                onClick={() => {
                  if (reference) failEmbedBooking(reference);
                  setReference("");
                  setError("");
                  setStep("details");
                }}
              >
                Back
              </button>
              <button type="button" className="be-secondary" onClick={() => settlePayment("failed")}>
                Simulate failure
              </button>
              <button type="button" className="be-primary" onClick={() => settlePayment("succeeded")}>
                Pay {selection.totalLabel}
              </button>
            </div>
          </section>
        ) : null}

        {step === "done" && selection ? (
          <section className="be-panel" aria-labelledby="embed-done-heading">
            <h2 id="embed-done-heading">Booking confirmed</h2>
            <p>
              {selection.option.name} is booked for {name} on {tourStay && returnDate ? `${date} to ${returnDate}` : date} at {formatSlot(chosenTime)}.
            </p>
            <p>Reference {reference}. This demo booking stays in this browser and is not saved to a server.</p>
          </section>
        ) : null}
      </BookingEmbedFrame>
    </main>
  );
}
