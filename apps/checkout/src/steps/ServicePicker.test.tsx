import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Service } from "@lumin/contracts";
import { getTemplate } from "@lumin/templates";
import {
  carDetailingService,
  cartService,
  configurableService,
  services,
  simpleService,
  tenant,
  TENANT_ID,
} from "../config/demoTenant";
import { CheckoutProvider, createFreshState } from "../state/checkout";
import { lowestStartingAmount, rateBasisFor, ServicePicker, termsFor } from "./ServicePicker";

function renderPicker() {
  render(
    <CheckoutProvider initialState={createFreshState()}>
      <ServicePicker />
    </CheckoutProvider>,
  );
}

const card = (name: string) => screen.getByRole("button", { name: `Select ${name}` });

describe("ServicePicker — rate basis on each demo service card (D-CKD-02)", () => {
  it.each([
    ["Standard Consultation", "$75.00", "Flat published rate $75.00."],
    ["Item Pickup", "Per item", "Priced per item at $25.00–$75.00 each; you choose quantities in the next step."],
    ["Deep Clean Package", "From $120.00", "Published starting rate $120.00; the options you choose set the amount."],
    [
      "Car Detailing",
      "From $80.00",
      "From $80.00 before tax with the lowest-priced choices; the options you choose set the amount.",
    ],
    ["Tent & Event Rental", "Per item", "Priced per item at $2.00–$520.00 each; you choose quantities in the next step."],
  ])("states the rate basis of %s", (name, chip, text) => {
    renderPicker();
    const button = card(name);
    expect(button.querySelector(".service-price")).toHaveTextContent(chip);
    expect(within(button).getByText(text)).toBeVisible();
  });

  it("never calls a service with priced choices unpriced", () => {
    renderPicker();
    expect(screen.queryByText(/rate on request|no published starting rate/i)).toBeNull();
    // A flat rate is not a starting rate.
    expect(card("Standard Consultation").querySelector(".service-price")).not.toHaveTextContent(/from/i);
  });

  it("lists Car Detailing's published package and vehicle prices in its terms", () => {
    renderPicker();
    const detailing = card("Car Detailing").closest("li")!;
    expect(detailing).toHaveTextContent(
      "Detail package: Basic wash & vac +$80.00 · Deluxe interior + exterior +$150.00 · Showroom full detail +$240.00",
    );
    expect(detailing).toHaveTextContent("Vehicle type: Sedan · SUV ×1.25 · Truck / van ×1.5");
  });
});

describe("ServicePicker — names a screen reader hears (D-CKD-07)", () => {
  it("keeps each card's description, and its rate, as the card's description", () => {
    renderPicker();
    for (const service of services) {
      const rate = rateBasisFor(service).text;
      expect(card(service.name)).toHaveAccessibleDescription(`${service.description} ${rate}`);
    }
  });

  it("names every terms disclosure after its service", () => {
    renderPicker();
    const summaries = [...document.querySelectorAll("summary")].map((summary) =>
      (summary.textContent ?? "").replace(/\s+/g, " ").trim(),
    );
    expect(summaries).toEqual(services.map((service) => `Details and terms for ${service.name}`));
    expect(new Set(summaries).size).toBe(summaries.length);
  });
});

describe("lowestStartingAmount — the engine's cheapest bookable configuration", () => {
  it("prices Car Detailing at its cheapest package and vehicle", () => {
    expect(lowestStartingAmount(carDetailingService)).toBe(8_000);
  });

  it("follows a required choice that lowers the price below the base rate", () => {
    const discounted: Service = {
      ...configurableService,
      id: "7a1b2c3d-4e5f-4a6b-8c7d-909090909009",
      questions: configurableService.questions.map((question) =>
        question.id === "q-package-size"
          ? {
              ...question,
              choices: question.choices.map((choice, index) =>
                index === 0 ? { ...choice, priceMultiplierBp: 8_000 } : choice,
              ),
            }
          : question,
      ),
    };
    expect(lowestStartingAmount(configurableService)).toBe(12_000);
    expect(lowestStartingAmount(discounted)).toBe(9_600);
  });

  it("leaves per-item and flat services to their own published rates", () => {
    expect(lowestStartingAmount(cartService)).toBeNull();
    expect(rateBasisFor(simpleService)).toEqual({ chip: "$75.00", text: "Flat published rate $75.00." });
  });
});

describe("termsFor — a rental's deposit (D-CKD-10)", () => {
  it("states the deposit amount without promising a refund", () => {
    const rental = getTemplate("vehicle-rental").build({
      tenantId: TENANT_ID,
      currency: tenant.currency,
      timezone: tenant.timezone,
      serviceId: "8e2c9a33-3c4d-4e5f-8a6b-808080808008",
    });
    const deposit = termsFor(rental).find((term) => term.label === "Deposit");
    expect(deposit?.value).toBe("$200.00, collected with payment");
    expect(termsFor(rental).map((term) => term.value).join(" ")).not.toMatch(/refund/i);
  });
});
