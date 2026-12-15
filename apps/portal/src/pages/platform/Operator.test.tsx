import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { OperatorPage } from "./Operator";

afterEach(cleanup);

describe("Owner 28 — Booking Lumin Operator AI", () => {
  it("reports the missing capability instead of simulating an assistant", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <OperatorPage />
      </PortalProvider>,
    );
    expect(screen.getByRole("heading", { name: "Booking Lumin Operator AI" })).toBeInTheDocument();
    expect(screen.getByText(/Missing capability · the operator service is not connected/i)).toBeInTheDocument();
    expect(screen.getByText("No operator conversation")).toBeInTheDocument();
    // No simulated conversation controls.
    for (const label of ["Send", "New conversation", "Stop", "Review proposal"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
  });

  it("shows the verified business context with no authorized operator authority", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <OperatorPage />
      </PortalProvider>,
    );
    expect(screen.getByRole("heading", { name: "Context and evidence" })).toBeInTheDocument();
    expect(screen.getByText(store.tenants.find(t => t.id === demoContext.tenantId)!.name)).toBeInTheDocument();
    expect(screen.getByText("None authorized")).toBeInTheDocument();
    expect(screen.getByText("No proposal")).toBeInTheDocument();
  });
});
