import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Service } from "@lumin/contracts";
import { CheckoutProvider, createFreshState } from "../state/checkout";
import { Summary } from "./Summary";

/**
 * The demo catalogue has no rental service, so the only priced deposit comes
 * from a rental template added to the catalogue for this test: 2 periods of
 * $60.00, no tax, a $200.00 deposit.
 */
const { RENTAL_ID } = vi.hoisted(() => ({ RENTAL_ID: "8e2c9a33-3c4d-4e5f-8a6b-808080808008" }));

vi.mock("../config/demoTenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/demoTenant")>();
  const { getTemplate } = await import("@lumin/templates");
  const rental: Service = getTemplate("vehicle-rental").build({
    tenantId: actual.TENANT_ID,
    currency: actual.tenant.currency,
    timezone: actual.tenant.timezone,
    serviceId: RENTAL_ID,
  });
  return {
    ...actual,
    getService: (id: string | null | undefined) => (id === RENTAL_ID ? rental : actual.getService(id)),
  };
});

describe("Summary — a deposit is part of the amount due (CK-13)", () => {
  it("lists the deposit and a total the rows above add up to", () => {
    render(
      <CheckoutProvider
        initialState={{
          ...createFreshState(),
          step: "summary",
          selection: { serviceId: RENTAL_ID, itemQuantities: {}, addonIds: [], answers: {}, rentalPeriods: 2 },
        }}
      >
        <Summary />
      </CheckoutProvider>,
    );

    expect(screen.getByTestId("summary-subtotal")).toHaveTextContent("$120.00");
    expect(screen.getByTestId("summary-tax")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("summary-deposit")).toHaveTextContent("$200.00");
    // Subtotal + tax + deposit: the same amount the Pay button and receipt show.
    expect(screen.getByTestId("summary-total")).toHaveTextContent("$320.00");

    fireEvent.click(screen.getByRole("button", { name: "How fees and tax are calculated" }));
    expect(screen.getByText(/The total includes a deposit of \$200\.00/)).toBeVisible();
  });
});
