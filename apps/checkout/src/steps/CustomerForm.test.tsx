import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Slot } from "@lumin/contracts";
import { simpleService } from "../config/demoTenant";
import { WizardControls } from "../components/WizardControls";
import { CheckoutProvider, createFreshState, emptySelection, useCheckout } from "../state/checkout";
import { CustomerForm } from "./CustomerForm";

const slot: Slot = { start: "2030-02-04T16:00:00.000Z", end: "2030-02-04T17:00:00.000Z", remainingCapacity: 1 };

function StepProbe() {
  const { state } = useCheckout();
  return <output data-testid="step">{state.step}</output>;
}

function renderDetails() {
  render(
    <CheckoutProvider
      initialState={{ ...createFreshState(), step: "customer", selection: emptySelection(simpleService.id), slot }}
    >
      <CustomerForm />
      <WizardControls />
      <StepProbe />
    </CheckoutProvider>,
  );
  const continueButton = screen.getByRole("button", { name: "Continue" });
  /** Press Continue from the keyboard position a user would be at. */
  const pressContinue = () => {
    continueButton.focus();
    fireEvent.click(continueButton);
  };
  return { pressContinue };
}

describe("CustomerForm — failed Continue (D-CKD-06)", () => {
  it("moves focus to the first invalid field on every failed attempt, not just the first", () => {
    const { pressContinue } = renderDetails();
    const name = screen.getByLabelText(/Full name/);
    const email = screen.getByLabelText(/^Email/);

    pressContinue();
    expect(name).toHaveFocus();

    fireEvent.change(name, { target: { value: "Test Person" } });
    fireEvent.change(email, { target: { value: "not-an-email" } });
    pressContinue();
    // The remaining error is announced with its field: focus, state and message.
    expect(email).toHaveFocus();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Please enter a valid email address.");
    expect(screen.getByTestId("step")).toHaveTextContent("customer");

    // A third failed attempt from the button still brings the user back.
    pressContinue();
    expect(email).toHaveFocus();

    fireEvent.change(email, { target: { value: "test@example.test" } });
    pressContinue();
    expect(screen.getByTestId("step")).toHaveTextContent("payment");
  });

  it("leaves focus alone while the customer is typing", () => {
    const { pressContinue } = renderDetails();
    pressContinue();
    const email = screen.getByLabelText(/^Email/);
    email.focus();
    fireEvent.change(email, { target: { value: "a" } });
    fireEvent.change(email, { target: { value: "ab@" } });
    expect(email).toHaveFocus();
  });
});
