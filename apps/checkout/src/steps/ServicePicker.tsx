import { money } from "@lumin/contracts";
import { services } from "../config/demoTenant";
import { showcaseFor } from "../config/serviceShowcase";
import { useCheckout } from "../state/checkout";
import { display } from "../lib/i18n";
import { CheckIcon, ClockIcon } from "../components/Icons";
import { StarRating } from "../components/StarRating";

export function ServicePicker() {
  const { state, dispatch } = useCheckout();

  return (
    <section aria-labelledby="service-heading">
      <h2 id="service-heading">Choose a service</h2>
      <p className="step-lead">
        Pick a published service to begin. Prices below are starting rates — your exact
        total, including any options and tax, is shown for review before you pay.
      </p>
      <ul className="service-list" aria-label="Published services">
        {services
          .filter((s) => s.active)
          .map((service) => {
            const selected = state.selection?.serviceId === service.id;
            const showcase = showcaseFor(service.id);
            const priceLabel =
              service.basePrice > 0
                ? `From ${display.money(money(service.basePrice, service.currency))}`
                : "Priced by your selection";
            return (
              <li key={service.id}>
                <button
                  type="button"
                  className={`service-card${selected ? " selected" : ""}`}
                  aria-pressed={selected}
                  onClick={() => dispatch({ type: "SELECT_SERVICE", service })}
                >
                  <span className="service-media">
                    {showcase ? (
                      <img src={showcase.image} alt="" loading="lazy" />
                    ) : (
                      <span className="service-media-fallback" aria-hidden="true">
                        {service.name.charAt(0)}
                      </span>
                    )}
                    <span className="service-price">{priceLabel}</span>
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
                        <StarRating rating={showcase.rating} count={showcase.reviewCount} compact />
                      )}
                    </span>
                    <span className="service-desc">{service.description}</span>
                    <span className="service-meta">
                      <ClockIcon size={13} />
                      {service.durationMinutes} min
                      {showcase && showcase.tags[0] ? ` · ${showcase.tags[0]}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
      </ul>
      <p className="honest-note">
        <strong>What you're seeing.</strong> Only services the business has published are
        listed, at the prices it published. Photos, ratings and reviews come from this
        checkout's demo catalog.
      </p>
    </section>
  );
}
