import { useState } from "react";
import { addMoney, type BookingState } from "@lumin/contracts";
import { branding, getService } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { CheckIcon } from "../components/Icons";
import { PriceLineList } from "../components/PriceLineList";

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

/** What the browser did with a clicked download link, as far as a page can know. */
type DownloadOutcome = "started" | "not-started" | "unconfirmed";

/** The parts of the Navigation API used below; older browsers have none of it. */
interface DownloadAnnouncer extends EventTarget {
  /** Null while the browser withholds navigation events (e.g. an opaque origin). */
  readonly currentEntry: unknown;
}

/**
 * Click a download link and report whether the browser accepted the request.
 *
 * A blocked download fails silently: `click()` returns normally whether or not
 * a file is saved. The one signal the platform offers is the Navigation API,
 * which announces every accepted `<a download>` click with a `navigate` event
 * carrying `downloadRequest`, synchronously inside `click()`. A request the
 * browser drops — a sandboxed preview frame without `allow-downloads`, say —
 * is never announced. Without that API, or where the browser withholds its
 * events, the page cannot tell either way ("unconfirmed").
 */
function clickDownloadLink(link: HTMLAnchorElement): DownloadOutcome {
  const scope = window as Window & {
    navigation?: DownloadAnnouncer;
    NavigateEvent?: { prototype: object };
  };
  const announcer = scope.navigation;
  const announcesDownloads =
    scope.NavigateEvent != null && "downloadRequest" in scope.NavigateEvent.prototype;
  if (!announcer || !announcesDownloads || announcer.currentEntry == null) {
    link.click();
    return "unconfirmed";
  }
  const announced: Event[] = [];
  const onNavigate = (event: Event) => {
    if ((event as Event & { downloadRequest?: string | null }).downloadRequest != null) {
      announced.push(event);
    }
  };
  announcer.addEventListener("navigate", onNavigate);
  try {
    link.click();
  } finally {
    announcer.removeEventListener("navigate", onNavigate);
  }
  return announced.some((event) => !event.defaultPrevented) ? "started" : "not-started";
}

/**
 * Honest labels for a booking that is NOT a confirmed reservation. Blueprint 08
 * requires that a pending or unknown state never renders as confirmed, so the
 * screen shows what the record actually says and what is (not) held.
 */
const NOT_CONFIRMED: Record<
  Exclude<BookingState, "confirmed">,
  { label: string; detail: string }
> = {
  draft: {
    label: "Not submitted",
    detail: "This booking was never sent for payment, so nothing is reserved or charged.",
  },
  pending_payment: {
    label: "Awaiting payment",
    detail:
      "Availability was checked and the booking is waiting for payment — it is not confirmed yet.",
  },
  failed: {
    label: "Payment failed",
    detail: "Payment did not complete, so this booking is not confirmed and no time is held.",
  },
  cancelled: {
    label: "Cancelled",
    detail: "This booking was cancelled, so it is not a confirmed reservation.",
  },
  refunded: {
    label: "Refunded",
    detail: "This booking was cancelled and refunded, so it is not a confirmed reservation.",
  },
  completed: {
    label: "Completed",
    detail: "This booking has already taken place, so it is not an upcoming reservation.",
  },
};

/**
 * Confirmation + receipt presentation (customer blueprints 08, 09 and 10).
 *
 * Success is shown ONLY for a booking the engine stored as `confirmed`; every
 * other state renders a recovery panel instead. The receipt below is rendered
 * from that confirmed booking record — this demo issues no separate document, so
 * no download, emailed copy or scoped management link is offered or implied.
 * The only actions are ones with real bindings: a locally built calendar file,
 * the browser's own print, and a reset to start again.
 */
export function Confirmation() {
  const { state, dispatch } = useCheckout();
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const booking = state.booking;

  if (!booking) {
    return (
      <section aria-labelledby="confirm-heading">
        <p className="eyebrow">Confirmation</p>
        <h2 id="confirm-heading">No confirmed booking in this session</h2>
        <p className="empty">
          We couldn't find a confirmed booking here, so there is nothing to confirm, print or
          manage. No payment was initiated from this screen.
        </p>
        <div className="honest-note" role="note">
          <strong>Already submitted a payment?</strong> This demo checkout has no booking lookup, so
          a reference can't be used to retrieve a booking from here. If you already have a reference,
          keep it and contact the business before starting another booking.
        </div>
        <div className="receipt-actions">
          <button
            type="button"
            className="btn primary"
            onClick={() => dispatch({ type: "RESET" })}
          >
            Start a new booking
          </button>
        </div>
      </section>
    );
  }

  if (booking.state !== "confirmed") {
    const copy = NOT_CONFIRMED[booking.state];
    const canReturnToPayment =
      booking.state === "pending_payment" || booking.state === "failed";
    return (
      <section aria-labelledby="confirm-heading">
        <p className="eyebrow">Confirmation</p>
        <h2 id="confirm-heading">Booking not confirmed</h2>
        <p className="muted">
          This booking's recorded state is <strong>{copy.label}</strong>. {copy.detail}
        </p>
        <dl className="receipt-details">
          <div className="receipt-row">
            <dt>Reference</dt>
            <dd>{booking.reference}</dd>
          </div>
          <div className="receipt-row">
            <dt>Status</dt>
            <dd>{copy.label}</dd>
          </div>
          <div className="receipt-row">
            <dt>When</dt>
            <dd>{display.dateTime(booking.slotStart)}</dd>
          </div>
          <div className="receipt-row">
            <dt>Quoted amount</dt>
            <dd>{display.money(addMoney(booking.pricing.total, booking.pricing.deposit))}</dd>
          </div>
        </dl>
        <div className="honest-note" role="note">
          <strong>No confirmation or receipt is issued for a booking in this state.</strong> This
          demo checkout can't cancel, refund or look a booking up, and nothing on this screen
          promises a refund.
        </div>
        <div className="receipt-actions">
          {canReturnToPayment && (
            <button
              type="button"
              className="btn primary"
              onClick={() => dispatch({ type: "GOTO", step: "payment" })}
            >
              Return to payment
            </button>
          )}
          <button
            type="button"
            className="btn secondary"
            onClick={() => dispatch({ type: "RESET" })}
          >
            Start a new booking
          </button>
        </div>
      </section>
    );
  }

  const service = getService(booking.selection.serviceId);
  const showcase = showcaseFor(booking.selection.serviceId);
  const paid = addMoney(booking.pricing.total, booking.pricing.deposit);
  const paymentRecorded = booking.paymentId != null;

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
      // When this file was made (RFC 5545), not when the booking starts.
      `DTSTAMP:${icsStamp(new Date().toISOString())}`,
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
      const outcome = clickDownloadLink(link);
      link.remove();
      URL.revokeObjectURL(url);
      setCalendarNote(
        outcome === "started"
          ? "Calendar file downloaded — open it to add this booking to your calendar."
          : outcome === "not-started"
            ? "The calendar file download could not be started in this browser — copy the details above instead."
            : "Calendar file downloaded — open it to add this booking to your calendar. If no file was saved, this browser blocked the download — copy the details above instead.",
      );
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
      <p className="eyebrow">Confirmation</p>
      <h2 id="confirm-heading">Booking confirmed</h2>
      <p className="honest-note demo-receipt-note">
        <strong>Demo receipt.</strong> This is the demo checkout: the payment was simulated
        and no real payment was taken.
      </p>
      <p className="muted">
        {paymentRecorded ? "Your simulated payment was verified. " : "No payment record is linked to this reservation. "}
        Keep the reference below for the day of your booking.
      </p>

      {/* Reservation panel: the confirmed booking record itself. */}
      <div className="ticket">
        <div className="ticket-head">
          {showcase && <img src={showcase.image} alt="" />}
          <div className="ticket-title">
            <strong>{service?.name ?? "Your booking"}</strong>
            <span className="muted">{display.dateTime(booking.slotStart)}</span>
          </div>
        </div>
        <div className="ticket-divider" aria-hidden="true" />
        <p className="ticket-label">Reservation reference</p>
        <p className="receipt-reference">
          <strong>{booking.reference}</strong>
        </p>
        <dl className="receipt-details">
          <div className="receipt-row">
            <dt>Status</dt>
            <dd>Confirmed</dd>
          </div>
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
          {/* No resource row: the booking record assigns no bay or other
              resource (the demo's resource picture is static preview data), so
              listing one here would read as an allocation that never happened. */}
          {booking.address && (
            <div className="receipt-row">
              <dt>Address</dt>
              <dd>
                {booking.address.line1}
                {booking.address.line2 ? `, ${booking.address.line2}` : ""}, {booking.address.city}
              </dd>
            </div>
          )}
          <div className="receipt-row">
            <dt>Total</dt>
            <dd>{display.money(paid)}</dd>
          </div>
        </dl>
      </div>

      {/* Receipt document (blueprint 10): rendered only from the confirmed
          booking record. No card data, no fabricated proof of payment. */}
      <section className="ticket" aria-labelledby="receipt-document-heading">
        <div className="section-head">
          <h3 id="receipt-document-heading">Receipt</h3>
          <span className="muted">{display.dateTime(booking.createdAt)}</span>
        </div>
        <dl className="receipt-details">
          <div className="receipt-row">
            <dt>Business</dt>
            <dd>{branding.businessName}</dd>
          </div>
          <div className="receipt-row">
            <dt>Offering</dt>
            <dd>{service?.name ?? "Unavailable"}</dd>
          </div>
          <div className="receipt-row">
            <dt>Customer</dt>
            <dd>{booking.customer.name}</dd>
          </div>
          <div className="receipt-row">
            <dt>Currency</dt>
            <dd>{booking.pricing.total.currency}</dd>
          </div>
          <div className="receipt-row">
            <dt>Recorded payment</dt>
            <dd>
              {paymentRecorded
                ? "Paid — simulated demo payment, no real charge"
                : "No payment record linked to this booking"}
            </dd>
          </div>
        </dl>
        {booking.pricing.lines.length > 0 && <PriceLineList lines={booking.pricing.lines} />}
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
            {/* "Paid" (marked as a demo payment) only when a payment record is
                linked to the booking; otherwise the same amount is the "Total". */}
            <dt>{paymentRecorded ? <>Paid <span className="demo-payment-tag">(demo — no real payment)</span></> : "Total"}</dt>
            <dd>{display.money(paid)}</dd>
          </div>
        </dl>
      </section>

      {/* Documents (blueprint 09 presentation): what exists, and what does not. */}
      <section aria-labelledby="documents-heading" className="what-next-block">
        <h3 id="documents-heading">Your documents</h3>
        <dl className="receipt-details">
          <div className="receipt-row">
            <dt>Receipt</dt>
            <dd>Shown on this page — use Print receipt to keep a copy</dd>
          </div>
          <div className="receipt-row">
            <dt>Policy</dt>
            <dd>
              <span className="muted">No policy is published for this demo business</span>
            </dd>
          </div>
        </dl>
        <div className="honest-note" role="note">
          <strong>No separate document is issued.</strong> This demo checkout doesn't generate,
          email or store a downloadable receipt or policy file, so there is nothing to open or
          download. The receipt above is rendered from the confirmed booking record.
        </div>
      </section>

      <section aria-labelledby="what-next-heading" className="what-next-block">
        <h3 id="what-next-heading">What happens next</h3>
        <ul className="what-next">
          <li>Keep your booking reference — the business will ask for it.</li>
          <li>Print this page as your receipt, or save the calendar file.</li>
          <li>
            To change or cancel this reservation, contact the business with your reference. This
            demo checkout has no online reservation management, and it never cancels or refunds
            anything.
          </li>
        </ul>
      </section>

      <p className="muted">
        Email delivery is simulated in this demo. No receipt was sent to {booking.customer.email}.
      </p>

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
