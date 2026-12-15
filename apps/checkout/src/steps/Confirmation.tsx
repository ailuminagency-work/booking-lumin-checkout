import { useState } from "react";
import { addMoney } from "@lumin/contracts";
import { getService } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { CheckIcon } from "../components/Icons";

/** Basic-format UTC stamp for an iCalendar DTSTART/DTEND value. */
function icsStamp(iso: string): string {
  const at = new Date(iso);
  return Number.isFinite(at.getTime())
    ? `${at.toISOString().replaceAll(/[-:]/g, "").split(".")[0]}Z`
    : "";
}

/** Escape per RFC 5545 TEXT (commas and semicolons are structural in iCalendar). */
function icsText(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll(",", "\\,").replaceAll(";", "\\;");
}

export function Confirmation() {
  const { state, dispatch } = useCheckout();
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const booking = state.booking;

  if (!booking) {
    return (
      <section aria-labelledby="confirm-heading">
        <h2 id="confirm-heading">No booking found</h2>
        <p className="empty">We couldn't find a confirmed booking in this session.</p>
        <button
          type="button"
          className="btn primary"
          onClick={() => dispatch({ type: "RESET" })}
        >
          Start a new booking
        </button>
      </section>
    );
  }

  const service = getService(booking.selection.serviceId);
  const showcase = showcaseFor(booking.selection.serviceId);

  /**
   * Local, genuine calendar file built from this confirmed booking record —
   * no server event is claimed or fabricated. If the browser cannot produce a
   * download we say so instead of pretending it worked.
   */
  const addToCalendar = () => {
    const start = icsStamp(booking.slotStart);
    const end = icsStamp(booking.slotEnd ?? booking.slotStart);
    if (!start || !end) {
      setCalendarNote("A calendar file can't be built from this booking — copy the details above instead.");
      return;
    }
    const title = icsText(`${service?.name ?? "Your booking"} — booking ${booking.reference}`);
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Booking Lumin Checkout//Demo//EN",
      "BEGIN:VEVENT",
      `UID:${icsText(booking.reference)}@booking-lumin-checkout`,
      `DTSTAMP:${start}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${icsText(
        `Booking reference ${booking.reference}. Demo checkout — no real payment was taken.`,
      )}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ];
    try {
      const blob = new Blob([`${lines.join("\r\n")}\r\n`], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `booking-${booking.reference}.ics`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setCalendarNote("Calendar file downloaded — open it to add this booking to your calendar.");
    } catch {
      setCalendarNote("A calendar file can't be downloaded in this browser — copy the details above instead.");
    }
  };

  const printReceipt = () => {
    if (typeof window.print === "function") window.print();
  };

  return (
    <section className="receipt" aria-labelledby="confirm-heading">
      <div className="receipt-check" aria-hidden="true">
        <CheckIcon size={30} />
      </div>
      <h2 id="confirm-heading">Booking confirmed</h2>
      <p className="muted">
        You're all set — this confirmation comes from the booking engine after it verified
        the payment. Keep this reference handy for the day of your booking.
      </p>

      <div className="ticket">
        <div className="ticket-head">
          {showcase && <img src={showcase.image} alt="" />}
          <div className="ticket-title">
            <strong>{service?.name ?? "Your booking"}</strong>
            <span className="muted">{display.dateTime(booking.slotStart)}</span>
          </div>
        </div>
        <div className="ticket-divider" aria-hidden="true" />
        <p className="ticket-label">Booking reference</p>
        <p className="receipt-reference">
          <strong>{booking.reference}</strong>
        </p>
        <dl className="receipt-details">
          <div className="receipt-row">
            <dt>When</dt>
            <dd>{display.dateTime(booking.slotStart)}</dd>
          </div>
          <div className="receipt-row">
            <dt>Name</dt>
            <dd>{booking.customer.name}</dd>
          </div>
          <div className="receipt-row">
            <dt>Email</dt>
            <dd>{booking.customer.email}</dd>
          </div>
          {booking.address && (
            <div className="receipt-row">
              <dt>Address</dt>
              <dd>
                {booking.address.line1}
                {booking.address.line2 ? `, ${booking.address.line2}` : ""}, {booking.address.city}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <div className="price-breakdown">
        <ul className="price-lines">
          {booking.pricing.lines.map((line, i) => (
            <li key={`${line.code}-${i}`} className="price-line">
              <span>
                {line.label}
                {line.quantity > 1 && <span className="muted"> × {line.quantity}</span>}
              </span>
              <span>{display.money(line.amount)}</span>
            </li>
          ))}
        </ul>
        <dl className="price-totals">
          <div className="price-total-row">
            <dt>Subtotal</dt>
            <dd>{display.money(booking.pricing.subtotal)}</dd>
          </div>
          <div className="price-total-row">
            <dt>Tax</dt>
            <dd>{display.money(booking.pricing.tax)}</dd>
          </div>
          {booking.pricing.deposit.amount > 0 && (
            <div className="price-total-row">
              <dt>Deposit</dt>
              <dd>{display.money(booking.pricing.deposit)}</dd>
            </div>
          )}
          <div className="price-total-row grand">
            <dt>Paid</dt>
            <dd>{display.money(addMoney(booking.pricing.total, booking.pricing.deposit))}</dd>
          </div>
        </dl>
      </div>

      <p className="muted">
        A receipt for this booking would be emailed to {booking.customer.email}. Email
        delivery is simulated in this demo — no message was actually sent, so print or keep
        this page.
      </p>

      <section aria-labelledby="what-next-heading" className="what-next-block">
        <h3 id="what-next-heading">What happens next</h3>
        <ul className="what-next">
          <li>Keep your booking reference — the business will ask for it.</li>
          <li>Print this page as your receipt, or save the calendar file.</li>
          <li>
            To change or cancel this booking, contact the business with your reference —
            this demo checkout has no online booking management.
          </li>
        </ul>
      </section>

      <div className="receipt-actions">
        <button
          type="button"
          className="btn secondary"
          onClick={() => dispatch({ type: "RESET" })}
        >
          Start a new booking
        </button>
      </div>
      <div className="receipt-actions">
        <button type="button" className="btn secondary" onClick={addToCalendar}>
          Download calendar file
        </button>
        <button type="button" className="btn secondary" onClick={printReceipt}>
          Print receipt
        </button>
      </div>
      {calendarNote && (
        <p role="status" className="muted">
          {calendarNote}
        </p>
      )}
    </section>
  );
}
