import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Selection, Service } from "@lumin/contracts";
import { carDetailingService, cartService, simpleService } from "../config/demoTenant";
import {
  checkoutReducer,
  CheckoutProvider,
  createFreshState,
  type CheckoutState,
} from "../state/checkout";
import { Summary } from "./Summary";

/** Build a review-step state, including legacy sessions that predate the time-first order. */
function reviewState(
  service: Service,
  selection: Selection,
  patch: Partial<CheckoutState> = {},
): CheckoutState {
  let state = createFreshState();
  state = checkoutReducer(state, { type: "SELECT_SERVICE", service });
  state = checkoutReducer(state, { type: "SET_SELECTION", selection });
  return { ...state, step: "summary", ...patch };
}

function renderSummary(state: CheckoutState) {
  return render(
    <CheckoutProvider initialState={state}>
      <Summary />
    </CheckoutProvider>,
  );
}

const cartSelection: Selection = {
  serviceId: cartService.id,
  itemQuantities: { "item-small": 2, "item-large": 1 },
  addonIds: ["addon-carry"],
  answers: {},
};

describe("Summary", () => {
  it("shows the engine-computed totals for a known cart fixture", () => {
    // Fixture (hand-computed minor units):
    //   2 × Small item  @ 2500 = 5000
    //   1 × Large item  @ 7500 = 7500
    //   Curbside carry-out add-on = 1500
    //   subtotal = 14000  → $140.00
    //   tax @ 8.25% (825bp) = 1155 → $11.55
    //   total = 15155 → $151.55
    renderSummary(reviewState(cartService, cartSelection));

    expect(screen.getByTestId("summary-subtotal")).toHaveTextContent("$140.00");
    expect(screen.getByTestId("summary-tax")).toHaveTextContent("$11.55");
    expect(screen.getByTestId("summary-total")).toHaveTextContent("$151.55");
  });

  it("presents the itemized quote rows (offering, resource, date, price, tax, total) with the currency", () => {
    renderSummary(reviewState(cartService, cartSelection));

    expect(screen.getByRole("heading", { name: "Review your reservation" })).toBeVisible();
    // Key/value rows from the blueprint's quotation panel.
    expect(screen.getByText("Offering")).toBeVisible();
    expect(screen.getByText("Required resource")).toBeVisible();
    expect(screen.getByText("Date")).toBeVisible();
    expect(screen.getByText("Subtotal")).toBeVisible();
    expect(screen.getByText("Taxes & fees")).toBeVisible();
    expect(screen.getByText("Total")).toBeVisible();
    // An older session can lack a time. It must choose one before continuing.
    expect(screen.getByText(/Choose a time before continuing/i)).toBeVisible();
    // Resource requirements are shown as "None required", not as an empty cell.
    expect(screen.getByTestId("summary-resource-note")).toHaveTextContent("None required");
    // Currency travels on the engine's Money value.
    expect(screen.getByText(/All amounts are in USD/i)).toBeVisible();
    // Itemised charges come from the engine's lines.
    expect(screen.getByText("Small item")).toBeVisible();
    expect(screen.getByText("Curbside carry-out")).toBeVisible();
  });

  it("states that the review holds nothing and locks no price", () => {
    renderSummary(reviewState(cartService, cartSelection));

    expect(
      screen.getByText(/Your time is not held and this estimate does not lock the price/i),
    ).toBeVisible();
    expect(screen.getByText(/exact amount are checked before payment/i)).toBeVisible();
    // Expiry note: there is no server quote to expire, and that is said plainly.
    expect(screen.getByText(/no expiry to count down/i)).toBeVisible();
    // Changing choices really does clear the picked time (reducer contract).
    expect(screen.getByText(/clears any time you already picked/i)).toBeVisible();
  });

  it("shows the chosen time in the Date row after the availability step", () => {
    renderSummary(
      reviewState(cartService, cartSelection, {
        slot: {
          start: "2030-02-04T16:00:00.000Z",
          end: "2030-02-04T17:00:00.000Z",
          remainingCapacity: 1,
        },
      }),
    );

    expect(screen.queryByText(/Choose a time before continuing/i)).toBeNull();
    expect(screen.getByText(/Monday, February 4, 2030/i)).toBeVisible();
    // Even with a chosen time, the review claims no hold.
    expect(screen.getByText(/time is not held/i)).toBeVisible();
  });

  it("exposes a real fee & tax disclosure instead of always-on explanation text", () => {
    renderSummary(reviewState(cartService, cartSelection));

    const toggle = screen.getByRole("button", { name: "How fees and tax are calculated" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Tax is applied at 8\.25%/i)).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Tax is applied at 8\.25% of the subtotal \(\$11\.55 on \$140\.00\)/i)).toBeVisible();
    expect(screen.getByText(/the booking engine stores on your booking/i)).toBeVisible();
    // The prototype's "refresh quote" is covered honestly: there is no cached
    // quote in this demo, so there is nothing to refresh.
    expect(screen.getByText(/no cached quote to refresh/i)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Hide fee & tax detail" }));
    expect(screen.queryByText(/Tax is applied at 8\.25%/i)).toBeNull();
  });

  it("presents an untaxed service as a real zero, distinct from missing data", () => {
    renderSummary(
      reviewState(simpleService, {
        serviceId: simpleService.id,
        itemQuantities: {},
        addonIds: [],
        answers: {},
      }),
    );

    expect(screen.getByTestId("summary-tax")).toHaveTextContent("$0.00");
    fireEvent.click(screen.getByRole("button", { name: "How fees and tax are calculated" }));
    expect(screen.getByText(/so tax is a real 0\.00 — not missing data/i)).toBeVisible();
  });

  it("shows an unavailable total — not a zero — when the selection cannot be priced", () => {
    renderSummary(
      reviewState(cartService, {
        serviceId: cartService.id,
        // Unknown item id: the pricing engine rejects it, so no amount is honest.
        itemQuantities: { "item-mystery": 1 },
        addonIds: [],
        answers: {},
      }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/no quote to show/i);
    expect(screen.getByText(/Unavailable — this selection can't be priced/i)).toBeVisible();
    expect(screen.getByText(/unavailable is not the same as zero/i)).toBeVisible();
    // Nothing is rendered as $0.00 and no total testid carries a number.
    expect(screen.queryByTestId("summary-total")).toBeNull();
    expect(screen.queryByTestId("summary-subtotal")).toBeNull();
  });

  it("names the resource a resource-backed service requires", () => {
    renderSummary(
      reviewState(carDetailingService, {
        serviceId: carDetailingService.id,
        itemQuantities: {},
        addonIds: [],
        answers: {
          package: { choiceIds: ["deluxe"] },
          vehicle: { choiceIds: ["sedan"] },
        },
      }),
    );

    expect(screen.getByTestId("summary-resource-note")).toHaveTextContent("1 × Detailing bay");
    expect(screen.getByText(/Resource availability shown here is demo data/i)).toBeVisible();
  });

  it("offers only the existing edit bindings and never a decorative refresh button", () => {
    renderSummary(reviewState(cartService, cartSelection));

    expect(screen.getByRole("button", { name: "Change service" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Change options" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Choose a time" })).toBeVisible();
    // No "refresh quote" control: the demo has no server quote to refresh and the
    // amount is recomputed on every render.
    expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
  });
});
