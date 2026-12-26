import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Service } from "@lumin/contracts";
import { carDetailingService, tentRentalService, TENANT_ID } from "../config/demoTenant";
import { checkoutReducer, CheckoutProvider, createFreshState } from "../state/checkout";
import { Configurator } from "./Configurator";

function renderOptions(service: Service) {
  let state = createFreshState();
  state = checkoutReducer(state, { type: "SELECT_SERVICE", service });
  render(
    <CheckoutProvider initialState={state}>
      <Configurator />
    </CheckoutProvider>,
  );
  return state;
}

describe("Configurator — what the flow adds is named, not shown as an id (D-CKD-11)", () => {
  it("names an automatically included add-on and shows it ticked and locked", () => {
    renderOptions(carDetailingService);
    fireEvent.click(screen.getByLabelText(/Deluxe interior \+ exterior/));
    fireEvent.click(screen.getByLabelText(/Truck \/ van/));

    expect(screen.getByTestId("flow-effects")).toHaveTextContent(
      "Included automatically for your choices: Engine bay cleaning",
    );
    expect(screen.queryByText(/engine-bay/)).toBeNull();
    const engineBay = screen.getByRole("checkbox", { name: /Engine bay cleaning/ });
    expect(engineBay).toBeChecked();
    expect(engineBay).toBeDisabled();

    // A sedan does not trigger it: the add-on is optional again.
    fireEvent.click(screen.getByLabelText(/^Sedan/));
    expect(screen.queryByTestId("flow-effects")).toBeNull();
    expect(engineBay).not.toBeChecked();
    expect(engineBay).toBeEnabled();
  });

  it("shows an attached mock photo by its file name and announces it", async () => {
    const state = renderOptions(tentRentalService);
    const photos = screen.getByRole("group", { name: /Photos of the site/ });
    const status = within(photos).getByRole("status");
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(within(photos).getByRole("button", { name: /Attach a photo/ }));

    expect(await within(photos).findByText("site-photo-1.png")).toBeVisible();
    expect(status).toHaveTextContent("site-photo-1.png attached.");
    // The storage key held the tenant id and this checkout's idempotency key.
    const list = screen.getByTestId("media-list").textContent ?? "";
    expect(list).not.toContain(TENANT_ID);
    expect(list).not.toContain(state.idempotencyKey);
    expect(list).not.toMatch(/assets\/|original\.png/);
  });
});
