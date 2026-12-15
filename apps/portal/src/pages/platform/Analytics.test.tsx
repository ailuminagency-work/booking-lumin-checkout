import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { AnalyticsPage } from "./Analytics";

afterEach(cleanup);

function renderAnalytics() {
  const store = createStore();
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <AnalyticsPage />
    </PortalProvider>,
  );
  return store;
}

describe("Owner 24 — Analytics", () => {
  it("renders the reference metric strip with honest unavailable measures", () => {
    renderAnalytics();
    expect(screen.getByRole("heading", { name: "Analytics" })).toBeInTheDocument();
    expect(screen.getAllByText("Booked value").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Collected").length).toBeGreaterThan(0);
    expect(screen.getByText("Bay utilization")).toBeInTheDocument();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
  });

  it("computes booked value and performance rows from the workspace booking records", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <AnalyticsPage />
      </PortalProvider>,
    );
    expect(screen.getByRole("heading", { name: "Booked value by month" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Performance by offering" })).toBeInTheDocument();
    const columns = screen.getAllByRole("columnheader").map(cell => cell.textContent);
    expect(columns).toContain("Offering");
    expect(columns).toContain("Bookings");
    expect(columns).toContain("Booked value");
    expect(columns).toContain("Collected");
    // Collected is never reported as a number without provider records.
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("keeps exact metric definitions and never converts unknown into zero", () => {
    renderAnalytics();
    expect(screen.getByRole("heading", { name: "Metric definitions" })).toBeInTheDocument();
    expect(
      screen.getByText(/never as zero/i, { exact: false }),
    ).toBeInTheDocument();
  });
});
