import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { cartService, configurableService } from "../config/demoTenant";
import { CheckoutProvider, createFreshState } from "../state/checkout";
import { ReservationSummary } from "./ReservationSummary";

/**
 * The summary panel is presentational: it must show current known values and a
 * clearly-labelled estimate, or an explicit "unavailable" state — never a
 * fabricated total, and never a claim that a time is held.
 */
function renderPanel(service: typeof cartService, selectionOverrides = {}) {
  const state = createFreshState();
  state.selection = {
    serviceId: service.id,
    itemQuantities: {},
    addonIds: [],
    answers: {},
    ...selectionOverrides,
  };
  render(
    <CheckoutProvider initialState={state}>
      <ReservationSummary service={service} selection={state.selection!} slot={null} />
    </CheckoutProvider>,
  );
}

describe("ReservationSummary", () => {
  it("shows the offering and an explicit unavailable estimate for an incomplete selection", () => {
    renderPanel(configurableService);

    expect(screen.getByText("Reservation summary")).toBeVisible();
    expect(screen.getByText(configurableService.name)).toBeVisible();
    expect(screen.getByText("Schedule")).toBeVisible();
    expect(screen.getByText("Not chosen yet")).toBeVisible();
    // No honest estimate exists yet, so none is shown as a number.
    expect(screen.getByText(/Unavailable — finish your choices to see an estimate/i)).toBeVisible();
    expect(screen.queryByText("Estimated total")).not.toBeNull();
  });

  it("labels the live amount as an estimate and never claims a hold", () => {
    renderPanel(cartService, {
      itemQuantities: { "item-small": 2, "item-large": 1 },
      addonIds: ["addon-carry"],
    });

    expect(screen.getByText("Estimated total")).toBeVisible();
    expect(screen.getByText("$151.55")).toBeVisible();
    expect(screen.getByText("Subtotal")).toBeVisible();
    expect(screen.getByText("$140.00")).toBeVisible();
    // Honesty notes: estimate wording + no reservation claim.
    expect(
      screen.getByText(/Estimates update as you choose/i),
    ).toBeVisible();
    expect(screen.getByText(/does not reserve it/i)).toBeVisible();
  });

  it("lists only choices actually made, never the question prompts of unanswered ones", () => {
    renderPanel(configurableService);

    // The required question is unanswered, so its prompt must not appear as a
    // chosen value anywhere in the panel.
    expect(screen.queryByText(/How large is the space?/)).toBeNull();
  });
});
