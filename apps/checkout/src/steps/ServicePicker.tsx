import { createPricingEngine } from "@lumin/core";
import { money, type Selection, type Service, type ServiceQuestion } from "@lumin/contracts";
import { services } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { validateSelection } from "../state/validation";
import { display } from "../lib/i18n";
import { workflowView } from "../lib/workflow";
import { CheckIcon, ClockIcon } from "../components/Icons";
import { StarRating } from "../components/StarRating";
import "./service-selection.css";

/**
 * Customer blueprint 01 — service selection.
 *
 * Every number on a card is a PUBLISHED value from the tenant's service record
 * (basePrice, item unit prices, choice prices, the rental period config). The
 * one derived figure is the "From" amount of a service priced only by its
 * required choices: the shared pricing engine prices its cheapest bookable
 * configuration (no extras, before tax), so the card never claims a service
 * with priced choices has no rate. The amount that is actually charged is
 * priced on the review step and re-priced by the server before payment.
 */
export interface RateBasis {
  /** Short pill on the card media. */
  chip: string;
  /** One-sentence published rate basis shown on the card body. */
  text: string;
}

function percentLabel(bp: number): string {
  const percent = bp / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2)}%`;
}

const pricingEngine = createPricingEngine();

/** Each required choice question answered every possible way (bounded). */
function requiredChoiceCombinations(service: Service): Selection["answers"][] | null {
  let combos: Selection["answers"][] = [{}];
  for (const question of service.questions) {
    if (!question.required || question.kind === "quantity") continue;
    combos = combos.flatMap((combo) =>
      question.choices.map((choice) => ({ ...combo, [question.id]: { choiceIds: [choice.id] } })),
    );
    if (combos.length > 64) return null;
  }
  return combos;
}

/**
 * The lowest pre-tax amount of a bookable configuration with no optional
 * extras, priced by the shared engine: required choices tried every way,
 * required quantities at their minimum, no add-ons, workflow effects applied
 * and answers to hidden questions dropped (as the options step does). Null for
 * item or rental pricing, or when no configuration can be priced.
 */
export function lowestStartingAmount(service: Service): number | null {
  if (service.items.length > 0 || service.archetype === "rental") return null;
  const combos = requiredChoiceCombinations(service);
  if (!combos) return null;
  const quantities: Selection["answers"] = {};
  for (const question of service.questions) {
    if (question.required && question.kind === "quantity") {
      quantities[question.id] = { choiceIds: [], quantity: question.minQty ?? 0 };
    }
  }
  let lowest: number | null = null;
  for (const combo of combos) {
    let selection: Selection = {
      serviceId: service.id,
      itemQuantities: {},
      addonIds: [],
      answers: { ...combo, ...quantities },
    };
    const hidden = workflowView(service, selection).hiddenQuestionIds;
    if (hidden.size > 0) {
      const answers = { ...selection.answers };
      for (const id of hidden) delete answers[id];
      selection = { ...selection, answers };
    }
    const view = workflowView(service, selection);
    if (view.disqualified.length > 0) continue;
    if (validateSelection(service, selection, view.hiddenQuestionIds).length > 0) continue;
    try {
      const amount = pricingEngine.price(service, view.effectiveSelection).subtotal.amount;
      if (lowest === null || amount < lowest) lowest = amount;
    } catch {
      // Not a bookable configuration; it sets no starting amount.
    }
  }
  return lowest;
}

function choicePriceHint(question: ServiceQuestion, currency: string): string {
  const price = (amount: number) => display.money(money(amount, currency));
  return question.choices
    .map((choice) => {
      const parts: string[] = [];
      if (choice.priceDelta > 0) parts.push(`+${price(choice.priceDelta)}`);
      if (choice.priceDelta < 0) parts.push(`−${price(-choice.priceDelta)}`);
      if (choice.priceMultiplierBp !== 10000) parts.push(`×${choice.priceMultiplierBp / 10000}`);
      return parts.length > 0 ? `${choice.label} ${parts.join(" ")}` : choice.label;
    })
    .join(" · ");
}

export function rateBasisFor(service: Service): RateBasis {
  const price = (amount: number) => display.money(money(amount, service.currency));
  const itemPrices = service.items.map((item) => item.unitPrice);
  const lowest = itemPrices.length > 0 ? Math.min(...itemPrices) : null;
  const highest = itemPrices.length > 0 ? Math.max(...itemPrices) : null;
  const itemRange =
    lowest != null && highest != null
      ? lowest === highest
        ? price(lowest)
        : `${price(lowest)}–${price(highest)}`
      : null;

  if (service.archetype === "rental" && service.rental) {
    const perPeriod = price(service.rental.pricePerPeriod);
    return {
      chip: `${perPeriod} / ${service.rental.periodMinutes} min`,
      text: `Rented per ${service.rental.periodMinutes}-minute period at ${perPeriod}, for ${service.rental.minPeriods}–${service.rental.maxPeriods} periods.`,
    };
  }
  if (service.basePrice > 0 && itemRange) {
    return {
      chip: `From ${price(service.basePrice)}`,
      text: `Published base rate ${price(service.basePrice)}, plus items priced ${itemRange} each.`,
    };
  }
  if (service.basePrice > 0) {
    const configurable = service.questions.length > 0 || service.addons.length > 0;
    return configurable
      ? {
          chip: `From ${price(service.basePrice)}`,
          text: `Published starting rate ${price(service.basePrice)}; the options you choose set the amount.`,
        }
      : { chip: price(service.basePrice), text: `Flat published rate ${price(service.basePrice)}.` };
  }
  if (itemRange) {
    return {
      chip: "Per item",
      text: `Priced per item at ${itemRange} each; you choose quantities in the next step.`,
    };
  }
  // Priced by its choices (no base rate, no items): state the lowest amount
  // the engine gives for a bookable choice, never "no rate".
  const startingAmount = lowestStartingAmount(service);
  if (startingAmount !== null && startingAmount > 0) {
    return {
      chip: `From ${price(startingAmount)}`,
      text: `From ${price(startingAmount)} before tax with the lowest-priced choices; the options you choose set the amount.`,
    };
  }
  return {
    chip: "Priced by your choices",
    text: "The amount depends on the options you choose and is shown for review before you pay.",
  };
}

export interface Term {
  label: string;
  value: string;
}

/** Accurate terms built only from the service record — no invented promises. */
export function termsFor(service: Service): Term[] {
  const price = (amount: number) => display.money(money(amount, service.currency));
  const terms: Term[] = [
    { label: "Appointment length", value: `${service.durationMinutes} minutes` },
  ];

  if (service.items.length > 0) {
    terms.push({
      label: "Priced per item",
      value: service.items
        .map((item) => `${item.name} ${price(item.unitPrice)} each (up to ${item.maxQty})`)
        .join(" · "),
    });
  }
  if (service.addons.length > 0) {
    terms.push({
      label: "Optional add-ons",
      value: service.addons.map((addon) => `${addon.name} +${price(addon.price)}`).join(" · "),
    });
  }
  // The published price of every priced question, so a service priced by its
  // choices shows those prices before it is selected.
  const optionPrices = service.questions.flatMap((question) => {
    if (question.kind === "quantity") {
      return question.unitPrice != null ? [`${question.prompt}: ${price(question.unitPrice)} each`] : [];
    }
    const priced = question.choices.some(
      (choice) => choice.priceDelta !== 0 || choice.priceMultiplierBp !== 10000,
    );
    return priced ? [`${question.prompt}: ${choicePriceHint(question, service.currency)}`] : [];
  });
  if (optionPrices.length > 0) {
    terms.push({ label: "Option prices", value: optionPrices.join(". ") });
  }
  if (service.questions.length > 0) {
    terms.push({
      label: "Questions",
      value: `${service.questions.length} ${
        service.questions.length === 1 ? "answer" : "answers"
      } in the next step.`,
    });
  }
  if (service.rental && service.rental.depositAmount > 0) {
    // The service record says only how much; it promises no refund.
    terms.push({ label: "Deposit", value: `${price(service.rental.depositAmount)}, collected with payment` });
  }
  terms.push({
    label: "Tax",
    value:
      service.taxRateBp > 0
        ? `${percentLabel(service.taxRateBp)} sales tax is added at the review step.`
        : "No sales tax is added for this service.",
  });

  return terms;
}

export function ServicePicker() {
  const { state, dispatch } = useCheckout();
  const published = services.filter((service) => service.active);

  return (
    <section aria-labelledby="service-heading" className="selection-step">
      <h2 id="service-heading">Choose your experience</h2>
      <p className="step-lead">
        Pick one service the business has published. The rate basis on each card is the
        business&rsquo;s published starting point — your exact total, including any options
        and tax, is shown for review before you pay.
      </p>

      {published.length === 0 ? (
        <p className="empty" role="status">
          This business has no services open for booking right now, so nothing can be
          selected here. Ask the business for its current booking link.
        </p>
      ) : (
        <ul className="service-list" aria-label="Published services">
          {published.map((service, index) => {
            const selected = state.selection?.serviceId === service.id;
            const showcase = showcaseFor(service.id);
            const rate = rateBasisFor(service);
            return (
              <li key={service.id} className={`offering${selected ? " is-selected" : ""}`}>
                <button
                  type="button"
                  className={`service-card${selected ? " selected" : ""}`}
                  aria-pressed={selected}
                  aria-label={`${selected ? "Selected" : "Select"} ${service.name}`}
                  // The label replaces the card's content as its name, so the
                  // description and the rate are read as its description.
                  aria-describedby={
                    service.description ? `desc-${service.id} rate-${service.id}` : `rate-${service.id}`
                  }
                  onClick={() => dispatch({ type: "SELECT_SERVICE", service })}
                >
                  <span className="service-media">
                    {showcase ? (
                      <img src={showcase.image} alt="" loading={index < 2 ? "eager" : "lazy"} />
                    ) : (
                      <span className="service-media-fallback" aria-hidden="true">
                        {service.name.charAt(0)}
                      </span>
                    )}
                    <span className="service-price">{rate.chip}</span>
                    {selected && (
                      <span className="service-selected-check" aria-hidden="true">
                        <CheckIcon size={14} />
                      </span>
                    )}
                  </span>
                  <span className="service-body">
                    <span className="service-name-row">
                      <span className="service-name">{service.name}</span>
                      {showcase && (
                        <StarRating
                          rating={showcase.rating}
                          count={showcase.reviewCount}
                          compact
                        />
                      )}
                    </span>
                    {service.description && (
                      <span className="service-desc" id={`desc-${service.id}`}>
                        {service.description}
                      </span>
                    )}
                    <span className="service-meta">
                      <ClockIcon size={13} />
                      {service.durationMinutes} min
                      {showcase?.tags[0] ? ` · ${showcase.tags[0]}` : ""}
                    </span>
                    <span className="service-rate">
                      <span className="service-rate-label">Rate basis</span>
                      <span className="service-rate-value" id={`rate-${service.id}`}>
                        {rate.text}
                      </span>
                    </span>
                    <span className="offering-state" aria-hidden="true">
                      {selected ? "Selected" : "Select"}
                    </span>
                  </span>
                </button>
                <details className="offering-terms">
                  <summary>
                    Details and terms
                    <span className="visually-hidden"> for {service.name}</span>
                  </summary>
                  <dl className="offering-terms-list">
                    {termsFor(service).map((term) => (
                      <div key={term.label} className="offering-terms-row">
                        <dt>{term.label}</dt>
                        <dd>{term.value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </li>
            );
          })}
        </ul>
      )}

      <p className="honest-note" role="note">
        <strong>What you&rsquo;re seeing.</strong> Only services the business has published are
        listed, with the rate basis it published. Amounts stay indicative until the review
        step prices your choices, and selecting a service holds no time and locks no price.
        Photos, ratings and reviews come from this checkout&rsquo;s demo catalog.
      </p>
    </section>
  );
}
