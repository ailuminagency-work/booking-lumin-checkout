import { createPricingEngine } from "@lumin/core";
import { LuminError, type PriceBreakdown } from "@lumin/contracts";
import { getService } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { hasConfiguration } from "../state/validation";
import { workflowView } from "../lib/workflow";
import { requirementsForService } from "../lib/resources";
import { resourcesById } from "../config/resources";
import { CheckIcon, ClockIcon } from "../components/Icons";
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

/**
 * Live price summary. The breakdown is recomputed from the selection on EVERY
 * render by the shared pricing engine — no client-side totals are ever stored
 * (the server-side run of the same engine is the amount that gets charged).
 */
export function Summary() {
  const { state, dispatch } = useCheckout();
  const service = getService(state.selection?.serviceId);

  if (!service || !state.selection) {
    return <p className="empty">Choose a service first.</p>;
  }

  // Price the EFFECTIVE selection (base + any @lumin/workflow pricing effects).
  // For a service with no flow this equals the base selection, so the money math
  // is byte-for-byte unchanged.
  const { effectiveSelection } = workflowView(service, state.selection);
  const requirements = requirementsForService(service.id);
  const showcase = showcaseFor(service.id);

  let breakdown: PriceBreakdown | null = null;
  let error: string | null = null;
  try {
    breakdown = pricingEngine.price(service, effectiveSelection);
  } catch (err) {
    error =
      err instanceof LuminError && err.code === "INVALID_SELECTION"
        ? "Your selections are incomplete. Go back and review your options."
        : "We couldn't price this selection. Go back and review your options.";
  }

  return (
    <section aria-labelledby="summary-heading">
      {showcase && (
        <div className="summary-hero">
          <img src={showcase.image} alt="" />
          <span className="summary-hero-rating">
            <StarRating rating={showcase.rating} count={showcase.reviewCount} compact />
          </span>
        </div>
      )}

      <p className="eyebrow">Your order</p>
      <h2 id="summary-heading">{service.name}</h2>
      <p className="summary-meta">
        <ClockIcon size={14} />
        {service.durationMinutes} min
        {showcase && showcase.tags.length > 0 ? ` · ${showcase.tags.join(" · ")}` : ""}
      </p>
      <p className="muted">{service.description}</p>

      <div className="summary-edit-row">
        <span className="muted">Need a change?</span>
        <button type="button" className="link-btn" onClick={() => dispatch({ type: "GOTO", step: "service" })}>
          Change service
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

      {requirements.length > 0 && (
        <p className="muted resource-note" data-testid="summary-resource-note">
          Requires{" "}
          {requirements
            .map(
              (r) =>
                `${r.quantityRequired} × ${resourcesById.get(r.resourceId)?.name ?? r.resourceId}`,
            )
            .join(", ")}{" "}
          (mock resource).
        </p>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      {breakdown && (
        <div className="price-breakdown">
          <h3 className="price-heading">Price details</h3>
          <ul className="price-lines">
            {breakdown.lines.map((line, i) => (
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
              <dd data-testid="summary-subtotal">{display.money(breakdown.subtotal)}</dd>
            </div>
            <div className="price-total-row">
              <dt>Tax</dt>
              <dd data-testid="summary-tax">{display.money(breakdown.tax)}</dd>
            </div>
            {breakdown.deposit.amount > 0 && (
              <div className="price-total-row">
                <dt>Deposit</dt>
                <dd data-testid="summary-deposit">{display.money(breakdown.deposit)}</dd>
              </div>
            )}
            <div className="price-total-row grand">
              <dt>Total</dt>
              <dd data-testid="summary-total">{display.money(breakdown.total)}</dd>
            </div>
          </dl>
          <p className="rate-basis">
            {service.taxRateBp > 0
              ? `Tax is applied at ${(service.taxRateBp / 100).toFixed(2)}% of the subtotal.`
              : "This service is not taxed."}
            {breakdown.deposit.amount > 0 &&
              " A deposit is collected together with this payment."}
          </p>
          <p className="rate-basis">
            Live estimate from the shared pricing engine. The exact amount is recalculated
            when your booking is created and confirmed by the payment step — no time is held
            yet.
          </p>
        </div>
      )}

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
