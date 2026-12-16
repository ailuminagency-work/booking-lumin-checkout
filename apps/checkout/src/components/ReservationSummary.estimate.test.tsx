import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Selection, Service } from "@lumin/contracts";
import { getTemplate } from "@lumin/templates";
import { carDetailingService, tenant, tentRentalService, TENANT_ID } from "../config/demoTenant";
import { ReservationSummary } from "./ReservationSummary";

function renderPanel(service: Service, patch: Partial<Selection> = {}) {
  const selection: Selection = { serviceId: service.id, itemQuantities: {}, addonIds: [], answers: {}, ...patch };
  render(<ReservationSummary service={service} selection={selection} slot={null} />);
}

/** Text of the value cell next to the row label `label`. */
const row = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? "";
const amount = (text: string) => Number(text.replace(/[^0-9.]/g, ""));

describe("ReservationSummary — the estimate (CK-13)", () => {
  it("shows no estimate for an empty cart, which cannot be booked", () => {
    renderPanel(tentRentalService);
    expect(screen.getByText(/Unavailable — finish your choices to see an estimate/)).toBeVisible();
    expect(screen.queryByText("$0.00")).toBeNull();
    expect(screen.queryByText("Subtotal")).toBeNull();
  });

  it("lists an add-on the flow includes on its own, with the estimate that charges it", () => {
    renderPanel(carDetailingService, {
      answers: { package: { choiceIds: ["deluxe"] }, vehicle: { choiceIds: ["truck"] } },
    });
    expect(row("Your choices")).toContain("Engine bay cleaning (included automatically)");
    // ($150.00 + $40.00) × 1.5 = $285.00, + 8.25% tax = $308.51.
    expect(row("Subtotal")).toBe("$285.00");
    expect(row("Estimated total")).toBe("$308.51");
  });

  it("shows a deposit, and an estimated total the rows above add up to", () => {
    const rental = getTemplate("vehicle-rental").build({
      tenantId: TENANT_ID,
      currency: tenant.currency,
      timezone: tenant.timezone,
      serviceId: "8e2c9a33-3c4d-4e5f-8a6b-808080808008",
    });
    renderPanel(rental, { rentalPeriods: 2 });
    expect(row("Subtotal")).toBe("$120.00");
    expect(row("Taxes & fees")).toBe("$0.00");
    expect(row("Deposit")).toBe("$200.00");
    expect(row("Estimated total")).toBe("$320.00");
    expect(amount(row("Subtotal")) + amount(row("Taxes & fees")) + amount(row("Deposit"))).toBe(
      amount(row("Estimated total")),
    );
  });
});
