import { createPricingEngine } from "@lumin/core";
import {
  addMoney,
  type PriceBreakdown,
  type Selection,
  type Service,
  type Slot,
} from "@lumin/contracts";
import { display } from "../lib/i18n";
import { validateSelection } from "../state/validation";
import { requirementsForService } from "../lib/resources";
import { resourcesById } from "../config/resources";
import { workflowView } from "../lib/workflow";

const pricingEngine = createPricingEngine();

export interface ReservationSummaryProps {
  service: Service;
  selection: Selection;
  slot: Slot | null;
  /** Panel heading; defaults to "Reservation summary". */
  heading?: string;
}

/**
 * Presentational reservation summary (the reference blueprint's summary panel:
 * Offering / Resource / Schedule / Subtotal / Taxes & fees / Total).
 *
 * READ-ONLY. It renders the customer's current known values and a clearly
 * labelled estimate. It never writes, holds, or reserves anything:
 *
 * - Pricing runs through the SAME shared engine as the Summary step, and the
 *   server-side run of that engine remains the only amount that is charged.
 * - Amounts are labelled "estimated" so they are never mistaken for a final
 *   quote, and an incomplete selection (one the wizard would not let through,
 *   such as an empty cart the engine would price at 0.00) shows an explicit
 *   "unavailable" state instead of a fabricated number.
 * - "Your choices" lists what is priced: the customer's choices plus anything
 *   the service's flow adds on its own, marked as included automatically.
 * - A deposit is its own row, and the estimated total is what is due at
 *   payment (subtotal + tax + deposit), so the rows add up.
 * - No time is held by this panel; the schedule row says so plainly.
 */
export function ReservationSummary({
  service,
  selection,
  slot,
  heading = "Reservation summary",
}: ReservationSummaryProps) {
  const flow = workflowView(service, selection);
  const requirements = requirementsForService(service.id);
  const bookable =
    flow.disqualified.length === 0 &&
    validateSelection(service, selection, flow.hiddenQuestionIds).length === 0;

  let breakdown: PriceBreakdown | null = null;
  if (bookable) {
    try {
      breakdown = pricingEngine.price(service, flow.effectiveSelection);
    } catch {
      // An incomplete/invalid selection has no honest estimate. The engine is
      // still the authority; we only stop displaying numbers.
      breakdown = null;
    }
  }
  const amountDue = breakdown ? addMoney(breakdown.total, breakdown.deposit) : null;

  // Itemise what is priced: the effective selection, which includes anything
  // the flow added on its own (e.g. engine bay cleaning for a truck).
  const priced = flow.effectiveSelection;
  const automatic = " (included automatically)";
  const choices: string[] = [];
  for (const item of service.items) {
    const qty = priced.itemQuantities[item.id] ?? 0;
    const own = selection.itemQuantities[item.id] ?? 0;
    if (qty > 0) choices.push(`${item.name} × ${qty}${qty !== own ? automatic : ""}`);
  }
  for (const addon of service.addons) {
    if (!priced.addonIds.includes(addon.id)) continue;
    choices.push(`${addon.name}${selection.addonIds.includes(addon.id) ? "" : automatic}`);
  }
  for (const question of service.questions) {
    if (flow.hiddenQuestionIds.has(question.id)) continue; // hidden → not answered
    const answer = priced.answers[question.id];
    if (!answer) continue;
    if (question.kind === "quantity") {
      if ((answer.quantity ?? 0) > 0) choices.push(`${question.prompt}: ${answer.quantity}`);
    } else {
      const labels = (answer.choiceIds ?? [])
        .map((id) => question.choices.find((choice) => choice.id === id)?.label)
        .filter((label): label is string => Boolean(label));
      if (labels.length > 0) choices.push(labels.join(", "));
    }
  }

  return (
    <aside className="reserve-summary" aria-labelledby="reserve-summary-heading">
      <h3 id="reserve-summary-heading">{heading}</h3>
      <dl className="reserve-summary-rows">
        <div className="reserve-summary-row">
          <dt>Offering</dt>
          <dd>{service.name}</dd>
        </div>
        <div className="reserve-summary-row">
          <dt>Resource</dt>
          <dd>
            {requirements.length > 0
              ? requirements
                  .map(
                    (requirement) =>
                      `${requirement.quantityRequired} × ${
                        resourcesById.get(requirement.resourceId)?.name ?? requirement.resourceId
                      }`,
                  )
                  .join(", ")
              : "None required"}
          </dd>
        </div>
        <div className="reserve-summary-row">
          <dt>Schedule</dt>
          <dd>
            {slot ? display.dateTime(slot.start) : <span className="muted">Not chosen yet</span>}
          </dd>
        </div>
        {choices.length > 0 && (
          <div className="reserve-summary-row">
            <dt>Your choices</dt>
            <dd>{choices.join(" · ")}</dd>
          </div>
        )}
        {breakdown ? (
          <>
            <div className="reserve-summary-row">
              <dt>Subtotal</dt>
              <dd>{display.money(breakdown.subtotal)}</dd>
            </div>
            <div className="reserve-summary-row">
              <dt>Taxes &amp; fees</dt>
              <dd>{display.money(breakdown.tax)}</dd>
            </div>
            {breakdown.deposit.amount > 0 && (
              <div className="reserve-summary-row">
                <dt>Deposit</dt>
                <dd>{display.money(breakdown.deposit)}</dd>
              </div>
            )}
            <div className="reserve-summary-row grand">
              <dt>Estimated total</dt>
              <dd>{display.money(amountDue ?? breakdown.total)}</dd>
            </div>
          </>
        ) : (
          <div className="reserve-summary-row">
            <dt>Estimated total</dt>
            <dd>
              <span className="muted">
                Unavailable — finish your choices to see an estimate.
              </span>
            </dd>
          </div>
        )}
      </dl>
      <p className="reserve-summary-note">
        Estimates update as you choose. The exact amount is recalculated and confirmed
        before payment, and choosing a time does not reserve it.
      </p>
    </aside>
  );
}
