import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { cartService } from "../config/demoTenant";
import { checkoutReducer, CheckoutProvider, createFreshState, useCheckout } from "../state/checkout";
import { Summary } from "./Summary";

/**
 * The demo's only workflow config never disqualifies, so the "invalid" review
 * state (blueprint 04) is exercised here with a stubbed flow: the review step
 * must SAY why these choices can't be booked and route back to the options it
 * can actually change — never show a quote as if it were bookable.
 */
vi.mock("../lib/workflow", () => ({
  workflowView: (_service: unknown, selection: unknown) => ({
    hasFlow: true,
    hiddenQuestionIds: new Set<string>(),
    warnings: [],
    recommendations: [],
    disqualified: [
      { stepKey: "step-vehicle", message: "This vehicle is too large for the selected bay." },
    ],
    appliedEffects: [],
    effectiveSelection: selection,
  }),
}));

function StepProbe() {
  const { state } = useCheckout();
  return <output data-testid="step">{state.step}</output>;
}

describe("Summary — disqualified choices", () => {
  it("explains the invalid state and routes back to the options it can change", () => {
    let state = createFreshState();
    state = checkoutReducer(state, { type: "SELECT_SERVICE", service: cartService });
    state = checkoutReducer(state, {
      type: "SET_SELECTION",
      selection: {
        serviceId: cartService.id,
        itemQuantities: { "item-large": 1 },
        addonIds: [],
        answers: {},
      },
    });

    render(
      <CheckoutProvider initialState={{ ...state, step: "summary" }}>
        <Summary />
        <StepProbe />
      </CheckoutProvider>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      /These choices can't be booked as configured: This vehicle is too large for the selected bay\./i,
    );

    fireEvent.click(screen.getByRole("button", { name: "Review options" }));
    expect(screen.getByTestId("step")).toHaveTextContent("configure");
  });
});
