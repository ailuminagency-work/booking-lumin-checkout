import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Selection, Service } from "@lumin/contracts";
import { cartService, tentRentalService } from "../config/demoTenant";
import { WizardControls } from "../components/WizardControls";
import {
  checkoutReducer,
  CheckoutProvider,
  createFreshState,
  useCheckout,
  type CheckoutState,
} from "../state/checkout";
import { Summary } from "./Summary";

/** A Review step restored without a time, as a session saved by the old step order is. */
function reviewState(service: Service, selection: Selection): CheckoutState {
  let state = createFreshState();
  state = checkoutReducer(state, { type: "SELECT_SERVICE", service });
  state = checkoutReducer(state, { type: "SET_SELECTION", selection });
  return { ...state, step: "summary" };
}

function StepProbe() {
  const { state } = useCheckout();
  return <output data-testid="step">{state.step}</output>;
}

function renderReview(service: Service, selection: Selection) {
  return render(
    <CheckoutProvider initialState={reviewState(service, selection)}>
      <Summary />
      <WizardControls />
      <StepProbe />
    </CheckoutProvider>,
  );
}

const cart: Selection = {
  serviceId: cartService.id,
  itemQuantities: { "item-small": 2, "item-large": 1 },
  addonIds: ["addon-carry"],
  answers: {},
};

const money = (text: string) => Number(text.replace(/[^0-9.]/g, ""));

describe("Summary — Continue without a time (D-CKD-09)", () => {
  it("says why Continue does nothing, and stays on Review", () => {
    renderReview(cartService, cart);
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Please choose a time before continuing.");
    expect(screen.getByTestId("step")).toHaveTextContent("summary");
  });
});

describe("Summary — structure a screen reader relies on (D-CKD-07)", () => {
  it("names the step on its heading, which the wizard focuses", () => {
    renderReview(cartService, cart);
    expect(screen.getByRole("heading", { level: 2, name: "Review: Item Pickup" })).toBeVisible();
  });

  it("groups the reservation rows under their heading", () => {
    renderReview(cartService, cart);
    const group = screen.getByRole("group", { name: "Review your reservation" });
    expect(within(group).getByText("Subtotal")).toBeVisible();
  });

  it("keeps the disclosure's controlled region in the document while collapsed", () => {
    renderReview(cartService, cart);
    const toggle = screen.getByRole("button", { name: "How fees and tax are calculated" });
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(region).not.toBeNull();
    expect(region).not.toBeVisible();
    expect(region).toBeEmptyDOMElement();

    fireEvent.click(toggle);
    expect(document.getElementById("quote-calculation")).toBe(region);
    expect(region).toBeVisible();
    expect(region).toHaveTextContent(/Tax is applied at 8\.25%/);
  });
});

describe("Summary — customer copy (D-CKD-08)", () => {
  it("shows no implementation notes, collapsed or expanded", () => {
    const { container } = renderReview(cartService, cart);
    fireEvent.click(screen.getByRole("button", { name: "How fees and tax are calculated" }));
    const text = container.textContent ?? "";
    for (const note of [
      /\brender/i,
      /refresh control/i,
      /never sent as an amount/i,
      /never go stale/i,
      /creates no quote/i,
      /Quotation/,
    ]) {
      expect(text).not.toMatch(note);
    }
  });
});

describe("Summary — itemised lines add up (CK-12)", () => {
  it("prints each line's own total next to its unit price", () => {
    renderReview(cartService, cart);
    const lines = [...document.querySelectorAll(".price-lines .price-line")];
    const small = lines.find((line) => line.textContent?.startsWith("Small item"))!;
    expect(small).toHaveTextContent("Small item 2 × $25.00$50.00");

    const sum = lines.reduce((total, line) => total + money(line.lastElementChild?.textContent ?? ""), 0);
    expect(sum).toBeCloseTo(money(screen.getByTestId("summary-subtotal").textContent ?? ""), 2);
    expect(screen.getByTestId("summary-subtotal")).toHaveTextContent("$140.00");
  });
});

describe("Summary — no quote for a selection the wizard would not accept", () => {
  it("shows an unavailable total, not $0.00, for an empty cart", () => {
    renderReview(tentRentalService, {
      serviceId: tentRentalService.id,
      itemQuantities: {},
      addonIds: [],
      answers: {},
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/no quote to show/i);
    expect(screen.queryByTestId("summary-total")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });
});
