import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Subscriptions from "./Subscriptions";
import { PLATFORM_DATASET } from "../data/platformData";

function shownCount() {
  return Number(
    (screen.getByText(/^[\d,]+ shown$/).textContent ?? "").match(/[\d,]+/)?.[0]?.replace(/,/g, ""),
  );
}

describe("Subscriptions", () => {
  it("renders the recorded plan assignment for every business", () => {
    render(
      <MemoryRouter>
        <Subscriptions />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Subscriptions & plans" })).toBeInTheDocument();
    for (const tenant of PLATFORM_DATASET.tenants) {
      expect(screen.getByText(tenant.name)).toBeInTheDocument();
    }
  });

  it("marks renewal dates unavailable rather than inventing them", () => {
    render(
      <MemoryRouter>
        <Subscriptions />
      </MemoryRouter>,
    );
    expect(
      screen.getAllByText(/Renewal dates are not recorded in this dataset./i).length,
    ).toBe(PLATFORM_DATASET.tenants.length);
  });

  it("filters by plan and state and can clear filters", () => {
    render(
      <MemoryRouter>
        <Subscriptions />
      </MemoryRouter>,
    );
    const planSelect = screen.getByLabelText("Plan");
    const firstPlan = PLATFORM_DATASET.tenants[0]?.planMinorUnits;
    if (typeof firstPlan !== "number") throw new Error("fixture plan missing");
    fireEvent.change(planSelect, { target: { value: String(firstPlan) } });
    expect(shownCount()).toBe(
      PLATFORM_DATASET.tenants.filter((t) => t.planMinorUnits === firstPlan).length,
    );
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "active" } });
    expect(shownCount()).toBe(
      PLATFORM_DATASET.tenants.filter(
        (t) => t.planMinorUnits === firstPlan && t.status === "active",
      ).length,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(shownCount()).toBe(PLATFORM_DATASET.tenants.length);
  });

  it("offers no plan-change or billing actions", () => {
    const { container } = render(
      <MemoryRouter>
        <Subscriptions />
      </MemoryRouter>,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/change plan now|charge|cancel subscription|upgrade/i);
    expect(
      screen.getByText(/No authorized billing workflow exists in this Command Center./i),
    ).toBeInTheDocument();
  });
});
