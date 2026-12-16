import { useState } from "react";
import { createPricingEngine } from "@lumin/core";
import { addMoney, LuminError, type PriceBreakdown } from "@lumin/contracts";
import { getService } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { hasConfiguration, validateSelection } from "../state/validation";
import { workflowView } from "../lib/workflow";
import { requirementsForService } from "../lib/resources";
import { resourcesById } from "../config/resources";
import { CheckIcon, ClockIcon } from "../components/Icons";
import { PriceLineList } from "../components/PriceLineList";
import { StarRating } from "../components/StarRating";

const pricingEngine = createPricingEngine();

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/** "1 × Detailing bay" for a resource-backed service, or null when none apply. */
function resourceLabel(serviceId: string): string | null {
  const requirements = requirementsForService(serviceId);
  if (requirements.length === 0) return null;
  return requirements
    .map(
      (requirement) =>
        `${requirement.quantityRequired} × ${
          resourcesById.get(requirement.resourceId)?.name ?? requirement.resourceId
        }`,
    )
    .join(", ");
}

/**
 * Quotation & review step (customer blueprint 04).
 *
 * Live price review. The breakdown is recomputed from the selection on EVERY
 * render by the shared pricing engine — no client-side total is ever stored and
 * no amount is locked here (the booking engine's stored breakdown is the one
 * charged). This step never writes: Back/Continue belong to the shared wizard
 * footer, and the only other controls are the existing GOTO edit links and a
 * local disclosure of how fees/tax are derived.
 */
export function Summary() {
  const { state, dispatch } = useCheckout();
  // Presentation-only disclosure state; nothing about the quote is cached.
  const [showCalculation, setShowCalculation] = useState(false);
  const service = getService(state.selection?.serviceId);

  if (!service || !state.selection) {
    return <p className="empty">Choose a service first.</p>;
  }

  // Price the EFFECTIVE selection (base + any @lumin/workflow pricing effects).
  // For a service with no flow this equals the base selection, so the money math
  // is byte-for-byte unchanged.
  const { effectiveSelection, disqualified, hiddenQuestionIds } = workflowView(service, state.selection);
  const resources = resourceLabel(service.id);
  const showcase = showcaseFor(service.id);
  const incomplete =
    "Your selections are incomplete, so there is no quote to show. Go back and review your options.";

  let breakdown: PriceBreakdown | null = null;
  let error: string | null = null;
  // The engine prices some unbookable selections (an empty cart is $0.00), so
  // the wizard's own completeness rules gate the quote as well.
  if (validateSelection(service, state.selection, hiddenQuestionIds).length > 0) {
    error = incomplete;
  } else {
    try {
      breakdown = pricingEngine.price(service, effectiveSelection);
    } catch (err) {
      error =
        err instanceof LuminError && err.code === "INVALID_SELECTION"
          ? incomplete
          : "We couldn't price this selection, so no amount is shown. Go back and review your options.";
    }
  }
  // The amount due at payment: a deposit is collected on top of subtotal + tax,
  // so the rows above it (subtotal, tax, deposit) add up to this figure.
  const amountDue = breakdown ? addMoney(breakdown.total, breakdown.deposit) : null;

  const slotLabel = state.slot ? display.dateTime(state.slot.start) : null;
  // A session saved before the time step moved ahead of Review can arrive here
  // without a time; Continue then needs to say why it does nothing.
  const showMissingTime = state.attempted.summary === true && !state.slot;

  return (
    <section aria-labelledby="summary-heading" className="quote-step">
      <p className="eyebrow">Review</p>
      <h2 id="summary-heading">
        <span className="visually-hidden">Review: </span>
        {service.name}
      </h2>
      <p className="summary-meta">
        <ClockIcon size={14} />
        {service.durationMinutes} min
        {showcase && showcase.tags.length > 0 ? ` · ${showcase.tags.join(" · ")}` : ""}
      </p>
      <p className="muted">{service.description}</p>
      <p className="step-lead">
        Check your date, time and estimated total before entering your contact details.
      </p>

      <div className="summary-edit-row">
        <span className="muted">Need a change?</span>
        <button type="button" className="link-btn" onClick={() => dispatch({ type: "GOTO", step: "service" })}>
          Change service
        </button>
        <button type="button" className="link-btn" onClick={() => dispatch({ type: "GOTO", step: "slot" })}>
          {slotLabel ? "Change time" : "Choose a time"}
        </button>
        {hasConfiguration(service) && (
          <button
            type="button"
            className="link-btn"
            onClick={() => dispatch({ type: "GOTO", step: "configure" })}
          >
            Change options
          </button>
        )}
      </div>

      {showcase && (
        <ul className="tag-list" aria-label="Highlights">
          {showcase.highlights.map((highlight) => (
            <li key={highlight} className="tag">
              <CheckIcon size={12} />
              {highlight}
            </li>
          ))}
        </ul>
      )}

      {disqualified.length > 0 && (
        <p className="field-error" role="alert">
          These choices can&apos;t be booked as configured:{" "}
          {disqualified.map((entry) => entry.message).join(" ")}{" "}
          {hasConfiguration(service) && (
            <button
              type="button"
              className="link-btn"
              onClick={() => dispatch({ type: "GOTO", step: "configure" })}
            >
              Review options
            </button>
          )}
        </p>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      {showMissingTime && (
        <p className="field-error" role="alert">
          Please choose a time before continuing.
        </p>
      )}

      <div className="quote-layout">
        {/* Itemized quote: current known values only. Every amount comes from the
            pricing engine's breakdown; an unpriceable selection shows "unavailable"
            rather than a fabricated or zero total. */}
        <div className="reserve-summary" role="group" aria-labelledby="quote-heading">
          <h3 id="quote-heading">Review your reservation</h3>
          <dl className="reserve-summary-rows">
            <div className="reserve-summary-row">
              <dt>Offering</dt>
              <dd>{service.name}</dd>
            </div>
            <div className="reserve-summary-row">
              <dt>Required resource</dt>
              <dd data-testid="summary-resource-note">
                {resources ?? <span className="muted">None required</span>}
              </dd>
            </div>
            <div className="reserve-summary-row">
              <dt>Date</dt>
              <dd>
                {slotLabel ?? (
                  <span className="muted">Choose a time before continuing</span>
                )}
              </dd>
            </div>
            {breakdown ? (
              <>
                <div className="reserve-summary-row">
                  <dt>Subtotal</dt>
                  <dd data-testid="summary-subtotal">{display.money(breakdown.subtotal)}</dd>
                </div>
                <div className="reserve-summary-row">
                  <dt>Taxes &amp; fees</dt>
                  <dd data-testid="summary-tax">{display.money(breakdown.tax)}</dd>
                </div>
                {breakdown.deposit.amount > 0 && (
                  <div className="reserve-summary-row">
                    <dt>Deposit</dt>
                    <dd data-testid="summary-deposit">{display.money(breakdown.deposit)}</dd>
                  </div>
                )}
                <div className="reserve-summary-row grand">
                  <dt>Total</dt>
                  <dd data-testid="summary-total">{display.money(amountDue ?? breakdown.total)}</dd>
                </div>
              </>
            ) : (
              <div className="reserve-summary-row grand">
                <dt>Total</dt>
                <dd>
                  <span className="muted">Unavailable — this selection can&apos;t be priced.</span>
                </dd>
              </div>
            )}
          </dl>
          <p className="reserve-summary-note">
            {breakdown
              ? `All amounts are in ${breakdown.total.currency}.`
              : "No amount is shown until every required choice is made — unavailable is not the same as zero."}
          </p>
          <p className="reserve-summary-note">
            Your time is not held and this estimate does not lock the price. Availability and the
            exact amount are checked before payment. There is no expiry to count down: the estimate
            always follows your current choices.
          </p>
          {resources && (
            <p className="reserve-summary-note">
              Resource availability shown here is demo data, not a confirmed assignment.
            </p>
          )}
        </div>

        {breakdown && (
          <div className="price-breakdown">
            <h3 className="price-heading">Itemized charges</h3>
            <PriceLineList lines={breakdown.lines} />
            <button
              type="button"
              className="link-btn"
              aria-expanded={showCalculation}
              aria-controls="quote-calculation"
              onClick={() => setShowCalculation((open) => !open)}
            >
              {showCalculation ? "Hide fee & tax detail" : "How fees and tax are calculated"}
            </button>
            {/* Always mounted so aria-controls names a real element; the
                explanation itself is only rendered while it is shown. */}
            <div id="quote-calculation" hidden={!showCalculation}>
              {showCalculation && (
                <>
                  <p className="rate-basis">
                    {service.taxRateBp > 0
                      ? `Tax is applied at ${(service.taxRateBp / 100).toFixed(2)}% of the subtotal (${display.money(breakdown.tax)} on ${display.money(breakdown.subtotal)}).`
                      : "No tax rate is configured for this service, so tax is a real 0.00 — not missing data."}
                  </p>
                  {breakdown.deposit.amount > 0 && (
                    <p className="rate-basis">
                      The total includes a deposit of {display.money(breakdown.deposit)}, collected
                      together with this payment.
                    </p>
                  )}
                  <p className="rate-basis">
                    You are charged the amount the booking engine stores on your booking, which is
                    recalculated just before payment.
                  </p>
                  <p className="rate-basis">
                    Prices update as soon as you change a choice, so there is no cached quote to
                    refresh.
                  </p>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <p className="rate-basis">
        Changing your choices recalculates this quote and clears any time you already picked, so
        review the new total before continuing.
      </p>

      {showcase && (
        <section className="summary-reviews" aria-labelledby="reviews-heading">
          <div className="section-head">
            <h3 id="reviews-heading">Guest reviews (sample content)</h3>
            <StarRating rating={showcase.rating} count={showcase.reviewCount} />
          </div>
          <ul className="review-list">
            {showcase.reviews.map((review) => (
              <li key={review.author} className="review-card">
                <span className="review-avatar" aria-hidden="true">
                  {initials(review.author)}
                </span>
                <div className="review-body">
                  <div className="review-head">
                    <strong>{review.author}</strong>
                    <span className="muted">{review.date}</span>
                  </div>
                  <StarRating rating={review.rating} compact />
                  <p>{review.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
