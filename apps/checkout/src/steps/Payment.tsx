import { useCallback, useEffect, useRef, useState } from "react";
import {
  addMoney,
  LuminError,
  PaymentError,
  type BookingRecord,
  type CreateBookingRequest,
} from "@lumin/contracts";
import { getService, TENANT_ID } from "../config/demoTenant";
import { bookingEngine, confirmBookingAfterPayment, paymentProvider } from "../engines";
import { checkoutSlotDayIsFull, releaseCheckoutDayBooking, rememberCheckoutDayBooking } from "../lib/dailyAvailability";
import { hasConfiguration } from "../state/validation";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { workflowView } from "../lib/workflow";
import { showcaseFor } from "../config/serviceShowcase";
import { CreditCardIcon, ShieldIcon } from "../components/Icons";
import { PriceLineList } from "../components/PriceLineList";

const AVAILABILITY_CODES = new Set([
  "SLOT_UNAVAILABLE",
  "AVAILABILITY_UNVERIFIABLE",
  "LEAD_TIME_VIOLATION",
  "OUTSIDE_BOOKING_HORIZON",
]);

export function Payment() {
  const { state, dispatch } = useCheckout();
  const service = getService(state.selection?.serviceId);
  const startedRef = useRef(false);
  const [working, setWorking] = useState(false);

  const handleEngineError = useCallback(
    (err: unknown) => {
      const code = err instanceof LuminError ? err.code : null;
      if (code && AVAILABILITY_CODES.has(code)) {
        dispatch({
          type: "RETURN_TO",
          step: "slot",
          message: "That time is no longer available. Please choose another time.",
          clearSlot: true,
        });
        return;
      }
      if (code === "INVALID_SELECTION" || code === "INVALID_REQUEST") {
        dispatch({
          type: "RETURN_TO",
          step: service && hasConfiguration(service) ? "configure" : "service",
          message: "Please review your selections — something is no longer valid.",
        });
        return;
      }
      dispatch({
        type: "PAYMENT_FAILED",
        message: "We couldn't complete the payment. You have not been charged — please try again.",
      });
    },
    [dispatch, service],
  );

  /**
   * Create (or idempotently reuse) the booking and return the exact intent id
   * the engine minted for it. Payment must complete only intents the engine
   * knows about, so confirmation can be verified against the provider — the
   * app never mints its own intents on the side.
   *
   * A prior booking left terminally `failed` (declined payment) is superseded
   * by the engine on this same key (D5): a fresh booking + fresh intent.
   */
  const createBookingAndIntent = useCallback(async (): Promise<{
    booking: BookingRecord;
    intentId: string;
  } | null> => {
    if (!state.selection || !state.slot || !state.customer) return null;
    const resumingOwnBooking =
      state.booking?.state === "pending_payment" &&
      state.booking.slotStart === state.slot.start &&
      state.booking.selection.serviceId === service?.id;
    if (service && !resumingOwnBooking && checkoutSlotDayIsFull(service, state.slot.start)) {
      dispatch({
        type: "RETURN_TO",
        step: "slot",
        message: "This service is fully booked for that day.",
        clearSlot: true,
      });
      return null;
    }
    // Charge the EFFECTIVE selection (base + workflow pricing effects) so the
    // amount booked matches the amount shown in Summary. Same object for a
    // service with no flow — the engine remains the pricing authority.
    const effectiveSelection = service
      ? workflowView(service, state.selection).effectiveSelection
      : state.selection;
    const request: CreateBookingRequest = {
      tenantId: TENANT_ID,
      idempotencyKey: state.idempotencyKey,
      selection: effectiveSelection,
      slotStart: state.slot.start,
      customer: state.customer,
      ...(state.address ? { address: state.address } : {}),
    };
    const booking = await bookingEngine.createBooking(request);
    if (service && (booking.state === "pending_payment" || booking.state === "confirmed" || booking.state === "completed")) {
      rememberCheckoutDayBooking(service, booking, { replacement: resumingOwnBooking });
    }
    dispatch({ type: "BOOKING_CREATED", booking });
    if (booking.state === "failed") {
      if (service) releaseCheckoutDayBooking(service, booking);
      dispatch({
        type: "PAYMENT_FAILED",
        message: "The payment provider is unavailable right now. Please try again later.",
      });
      return null;
    }
    const intentId = bookingEngine.intentIdForBooking(booking.id);
    if (!intentId) {
      dispatch({
        type: "PAYMENT_FAILED",
        message: "We couldn't start the payment. Please try again.",
      });
      return null;
    }
    dispatch({ type: "SET_INTENT", intentId });
    return { booking, intentId };
  }, [dispatch, service, state.address, state.booking, state.customer, state.idempotencyKey, state.selection, state.slot]);

  /** A live pending booking with a still-completable engine intent, or a fresh one. */
  const ensureUsable = useCallback(async (): Promise<{
    booking: BookingRecord;
    intentId: string;
  } | null> => {
    if (state.booking && state.booking.state === "pending_payment" && state.intentId) {
      const existing = await paymentProvider.getIntent(state.intentId);
      if (existing && existing.state !== "failed") {
        return { booking: state.booking, intentId: state.intentId };
      }
    }
    return createBookingAndIntent();
  }, [createBookingAndIntent, state.booking, state.intentId]);

  const ensureBookingAndIntent = useCallback(async () => {
    if (!state.selection || !state.slot || !state.customer) return;
    dispatch({ type: "PAYMENT_STATUS", status: "working" });
    try {
      const ready = await createBookingAndIntent();
      if (ready) dispatch({ type: "PAYMENT_STATUS", status: "idle" });
    } catch (err) {
      handleEngineError(err);
    }
  }, [createBookingAndIntent, dispatch, handleEngineError, state.customer, state.selection, state.slot]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (!state.booking || !state.intentId) void ensureBookingAndIntent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const booking = state.booking;
  const ready = booking != null && state.intentId != null && state.paymentStatus !== "working";
  const chargeAmount = booking ? addMoney(booking.pricing.total, booking.pricing.deposit) : null;

  async function pay(outcome: "succeeded" | "failed") {
    if (working) return;
    setWorking(true);
    try {
      const usable = await ensureUsable();
      if (!usable) return; // failure/error already dispatched
      let intent = await paymentProvider.getIntent(usable.intentId);
      if (!intent) throw new PaymentError("PAYMENT_FAILED", "payment intent is no longer available");
      if (intent.state === "requires_payment" || intent.state === "processing") {
        intent = await Promise.resolve(paymentProvider.completePayment(intent.intentId, outcome));
      }

      if (intent.state === "succeeded") {
        // A later declined click must not undo a payment the provider already
        // accepted. Confirmation still verifies the intent with the engine.
        const confirmed = await confirmBookingAfterPayment(intent.intentId);
        dispatch({ type: "PAYMENT_SUCCEEDED", booking: confirmed });
        return;
      }

      if (outcome === "failed" || intent.state === "failed") {
        // Verify-and-fail: this drives the engine booking to terminal `failed`,
        // so the next attempt supersedes it under the same key. NEVER confirm.
        try {
          await confirmBookingAfterPayment(intent.intentId);
        } catch {
          // Expected: confirmFromPayment throws PAYMENT_FAILED for a failed intent.
        }
        const settledBooking = bookingEngine.getBooking(usable.booking.id) ?? usable.booking;
        if (settledBooking.state === "confirmed" || settledBooking.state === "completed") {
          dispatch({ type: "PAYMENT_SUCCEEDED", booking: settledBooking });
          return;
        }
        // Release the day only when the booking actually failed. A pending
        // booking still holds the place, so another checkout must stay blocked.
        if (service && settledBooking.state === "failed") {
          releaseCheckoutDayBooking(service, settledBooking);
        }
        dispatch({
          type: "BOOKING_CREATED",
          booking: settledBooking,
        });
        dispatch({
          type: "PAYMENT_FAILED",
          message: "Your payment was declined (simulated). You have not been charged — try again.",
        });
        return;
      }

      // Confirmation is verified against the provider inside the engine.
      const confirmed = await confirmBookingAfterPayment(intent.intentId);
      dispatch({ type: "PAYMENT_SUCCEEDED", booking: confirmed });
    } catch (err) {
      handleEngineError(err);
    } finally {
      setWorking(false);
    }
  }

  if (!state.selection || !state.slot || !state.customer) {
    return (
      <section aria-labelledby="payment-heading">
        <h2 id="payment-heading">Payment</h2>
        <p className="empty">Your checkout session is incomplete.</p>
        <button
          type="button"
          className="btn primary"
          onClick={() => dispatch({ type: "RESET" })}
        >
          Start over
        </button>
      </section>
    );
  }

  const showcase = showcaseFor(service?.id);

  return (
    <section aria-labelledby="payment-heading">
      <p className="eyebrow">Secure checkout</p>
      <h2 id="payment-heading">Payment</h2>
      {booking?.state === "pending_payment" && state.paymentStatus !== "failed" && (
        <p className="muted">
          Booking <strong>{booking.reference}</strong> is reserved — complete payment to confirm it.
        </p>
      )}
      {booking?.state === "failed" && (
        <p className="muted" role="status">
          This time is no longer reserved. Retrying checks availability again. If successful, you’ll get a new booking reference.
        </p>
      )}

      {!booking && state.paymentStatus === "working" ? (
        <div>
          <p role="status" className="muted">Preparing your payment…</p>
          <div className="skeleton card-skeleton" aria-hidden="true" />
        </div>
      ) : booking ? (
        <>
          <div className="step-layout">
            <div>
              <div className="payment-method" role="group" aria-labelledby="payment-method-heading">
                <div className="section-head">
                  <h3 id="payment-method-heading"><CreditCardIcon /> Payment method</h3>
                  <span className="pay-badge"><ShieldIcon size={12} /> Simulated</span>
                </div>
                <p>Mock payment provider — this is a simulated payment, no real charge occurs.</p>
                <p className="muted">No card details are collected or stored.</p>
              </div>
              <div className="honest-note" role="note">
                <strong>Policies and agreements.</strong> This demo has no published terms or
                cancellation policy to accept. Payment does not record policy acceptance.
              </div>
              <div className="pay-actions">
                <button type="button" className="btn secondary" disabled={!ready || working} onClick={() => void pay("failed")}>
                  Simulate failure
                </button>
              </div>
              {working && <p role="status" className="muted">Processing…</p>}
            </div>
            <aside className="step-aside pay-summary" aria-labelledby="payment-summary-heading">
              <h3 id="payment-summary-heading">Reservation summary</h3>
            <div className="pay-summary-head">
              {showcase && <img src={showcase.image} alt="" />}
              <div className="pay-summary-title">
                <strong>{service?.name}</strong>
                {state.slot && <span className="muted">{display.dateTime(state.slot.start)}</span>}
                {state.customer && <span className="muted">{state.customer.name}</span>}
              </div>
            </div>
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
                <dt>Total</dt>
                <dd>{chargeAmount ? display.money(chargeAmount) : ""}</dd>
              </div>
            </dl>
            </aside>
          </div>
        </>
      ) : null}

      {state.paymentStatus === "failed" && (!booking || !state.intentId) && (
        <button type="button" className="btn primary" onClick={() => void ensureBookingAndIntent()}>
          Retry payment setup
        </button>
      )}

      <div className="wizard-controls">
        <button
          type="button"
          className="btn secondary"
          disabled={working || state.paymentStatus === "working"}
          onClick={() => dispatch({ type: "GOTO", step: "customer" })}
        >
          Back
        </button>
        {booking && (
          <button
            type="button"
            className="btn primary"
            disabled={!ready || working}
            onClick={() => void pay("succeeded")}
          >
            Pay {chargeAmount ? display.money(chargeAmount) : ""}
          </button>
        )}
      </div>
    </section>
  );
}
