import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PortalProvider } from "../../components/PortalProvider";
import { instantLabel } from "../../connected/calendar-time";
import { createStore, demoContext } from "../../data/mockTenant";
import { OperatorPage } from "./Operator";

afterEach(cleanup);

function renderOperator() {
  const store = createStore();
  render(
    <MemoryRouter>
      <PortalProvider ctx={demoContext} store={store}>
        <OperatorPage />
      </PortalProvider>
    </MemoryRouter>,
  );
  return store;
}

describe("Owner 28 — Booking Lumin Operator AI", () => {
  it("reports the missing capability instead of simulating an assistant", () => {
    renderOperator();
    expect(screen.getByRole("heading", { name: "Booking Lumin Operator AI" })).toBeInTheDocument();
    expect(screen.getByText(/Missing capability · the operator service is not connected/i)).toBeInTheDocument();
    expect(screen.getByText("No operator conversation")).toBeInTheDocument();
    // No simulated conversation controls, and no write control of any kind.
    for (const label of ["Send", "New conversation", "Stop", "Review proposal", "Approve", "Reject"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the explicit mode indicator with no execution authority", () => {
    renderOperator();
    expect(screen.getByText(/Mode: read-only preview/i)).toBeInTheDocument();
    expect(screen.getByText("None authorized")).toBeInTheDocument();
    expect(screen.getByText("No proposal")).toBeInTheDocument();
    expect(screen.getByText(/no request is accepted and no proposal is stored/i)).toBeInTheDocument();
  });

  it("shows the verified business context and workspace evidence", () => {
    const store = renderOperator();
    const tenant = store.tenants.find(item => item.id === demoContext.tenantId)!;
    expect(screen.getByRole("heading", { name: "Context and evidence" })).toBeInTheDocument();
    expect(screen.getByText(tenant.name)).toBeInTheDocument();
    expect(screen.getByText("Business owner")).toBeInTheDocument();
    expect(screen.getByText("Read-only preview")).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText("None allowlisted")).toBeInTheDocument();
    expect(screen.getByText("None configured")).toBeInTheDocument();
    // Connection counts come from the workspace records, not from a sample.
    const connections = store.integrations.filter(item => item.tenantId === demoContext.tenantId);
    expect(screen.getByText(`${connections.filter(item => item.status === "connected").length} of ${connections.length} connected`))
      .toBeInTheDocument();
    expect(screen.getByText(instantLabel(store.now, tenant.timezone))).toBeInTheDocument();
  });

  it("keeps manual portal operations reachable through their own screens", () => {
    renderOperator();
    expect(screen.getByRole("heading", { name: "Manual screens" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open manual bookings" })).toHaveAttribute("href", "/bookings");
    expect(screen.getAllByRole("link", { name: "Open" }).map(link => link.getAttribute("href")))
      .toEqual(["/bookings", "/calendar", "/payments", "/services"]);
    expect(screen.getByText(/Manual portal functionality is unchanged/i)).toBeInTheDocument();
  });

  it("keeps every action-path step behind the missing capability", () => {
    renderOperator();
    expect(screen.getByRole("heading", { name: "Proposed action" })).toBeInTheDocument();
    for (const step of ["Review proposed change", "Owner approval", "Readback"]) {
      expect(screen.getByText(step)).toBeInTheDocument();
    }
    expect(screen.getAllByText("Needs operator service")).toHaveLength(3);
  });
});
