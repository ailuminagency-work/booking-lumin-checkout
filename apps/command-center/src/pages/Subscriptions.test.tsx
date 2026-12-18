import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Subscriptions from "./Subscriptions";
import { PLATFORM_DATASET } from "../data/platformData";

const tenants = PLATFORM_DATASET.tenants;

function shownCount() {
  return Number(
    (screen.getByText(/^[\d,]+ shown$/).textContent ?? "").match(/[\d,]+/)?.[0]?.replace(/,/g, ""),
  );
}

function renderSubscriptions(entry = "/subscriptions") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Subscriptions />
    </MemoryRouter>,
  );
}

describe("Subscriptions", () => {
  it("renders the recorded plan assignment for every business", () => {
    renderSubscriptions();
    expect(screen.getByRole("heading", { name: "Subscriptions & plans" })).toBeInTheDocument();
    for (const tenant of tenants) {
      expect(screen.getByText(tenant.name)).toBeInTheDocument();
    }
  });

  it("marks renewal dates unavailable rather than inventing them", () => {
    renderSubscriptions();
    expect(
      screen.getAllByText(/Renewal dates are not recorded in this dataset./i).length,
    ).toBe(tenants.length);
  });

  it("filters by plan and state and can clear filters", () => {
    renderSubscriptions();
    const planSelect = screen.getByLabelText("Plan");
    const firstPlan = tenants[0]?.planMinorUnits;
    if (typeof firstPlan !== "number") throw new Error("fixture plan missing");
    fireEvent.change(planSelect, { target: { value: String(firstPlan) } });
    expect(shownCount()).toBe(tenants.filter((t) => t.planMinorUnits === firstPlan).length);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "active" } });
    expect(shownCount()).toBe(
      tenants.filter((t) => t.planMinorUnits === firstPlan && t.status === "active").length,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(shownCount()).toBe(tenants.length);
  });

  it("scopes the directory and plan detail to the business id in the link", () => {
    const tenant = tenants[1];
    if (!tenant) throw new Error("fixture tenant missing");
    renderSubscriptions(`/subscriptions?business=${tenant.id}`);

    expect(shownCount()).toBe(1);
    expect(
      screen.getByRole("heading", { name: `Plan details — ${tenant.name}` }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Scoped to/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: new RegExp(`Business record for ${tenant.name}`) }),
    ).toHaveAttribute("href", `/businesses/${tenant.id}`);
    expect(
      screen.getByRole("link", { name: new RegExp(`Recorded usage for ${tenant.name}`) }),
    ).toHaveAttribute("href", `/usage?business=${tenant.id}`);
  });

  it("clears the business scope back to the full directory", () => {
    const tenant = tenants[1];
    if (!tenant) throw new Error("fixture tenant missing");
    renderSubscriptions(`/subscriptions?business=${tenant.id}`);
    fireEvent.click(screen.getByRole("button", { name: "Show all businesses" }));
    expect(shownCount()).toBe(tenants.length);
    expect(screen.getByRole("heading", { name: "Plan details" })).toBeInTheDocument();
  });

  it("states an unknown business scope instead of showing a record", () => {
    renderSubscriptions("/subscriptions?business=00000000-0000-4000-8000-000000000000");
    expect(
      screen.getByText(/No recorded subscription matches the business reference in this link./i),
    ).toBeInTheDocument();
    expect(shownCount()).toBe(0);
  });

  it("reconciles recorded plan assignments with recorded subscription revenue", () => {
    renderSubscriptions();
    expect(
      screen.getByText(/plan assignments of businesses that recorded activity total/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/These agree, so no provider mismatch is indicated by the recorded data./i),
    ).toBeInTheDocument();
  });

  it("offers no plan-change or billing actions", () => {
    const { container } = renderSubscriptions();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/change plan now|charge|cancel subscription|upgrade/i);
    expect(
      screen.getByText(/No authorized billing workflow exists in this Command Center./i),
    ).toBeInTheDocument();
  });
});
