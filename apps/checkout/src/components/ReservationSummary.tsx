import { createPricingEngine } from "@lumin/core";
import {
  type PriceBreakdown,
  type Selection,
  type Service,
  type Slot,
} from "@lumin/contracts";
import { display } from "../lib/i18n";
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
 *   quote, and an incomplete selection shows an explicit "unavailable" state
 *   instead of a fabricated number.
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

  let breakdown: PriceBreakdown | null = null;
  try {
    breakdown = pricingEngine.price(service, flow.effectiveSelection);
  } catch {
    // An incomplete/invalid selection has no honest estimate. The engine is
    // still the authority; we only stop displaying numbers.
    breakdown = null;
  }

  const choices: string[] = [];
  for (const item of service.items) {
    const qty = selection.itemQuantities[item.id] ?? 0;
    if (qty > 0) choices.push(`${item.name} × ${qty}`);
  }
  for (const addon of service.addons) {
    if (selection.addonIds.includes(addon.id)) choices.push(addon.name);
  }
  for (const question of service.questions) {
    if (flow.hiddenQuestionIds.has(question.id)) continue; // hidden → not answered
    const answer = selection.answers[question.id];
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
            <div className="reserve-summary-row grand">
              <dt>Estimated total</dt>
              <dd>{display.money(breakdown.total)}</dd>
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
