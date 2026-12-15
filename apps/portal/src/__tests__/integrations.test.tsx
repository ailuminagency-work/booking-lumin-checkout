import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { IntegrationsPage } from "../pages/Integrations";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

function renderIntegrations() {
  const store = createStore();
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <IntegrationsPage />
    </PortalProvider>,
  );
}

describe("Owner 25 — Integrations", () => {
  it("groups providers per the reference: payments, calendar, communications, website, developer access", () => {
    renderIntegrations();
    expect(screen.getByRole("heading", { name: "Payments" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Calendar" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Communications" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Website" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Developer access" })).toBeInTheDocument();
    // The Website group has no adapter in this workspace and says so honestly.
    expect(screen.getByText("No website integration configured")).toBeInTheDocument();
  });

  it("keeps every connection not connected and reports connection health without invented evidence", () => {
    renderIntegrations();
    expect(screen.getByRole("heading", { name: "Connection health" })).toBeInTheDocument();
    const columns = screen.getAllByRole("columnheader").map(cell => cell.textContent);
    expect(columns).toEqual(expect.arrayContaining(["Provider", "Capability", "State", "Last verified"]));
    // All seeded connections start not connected (SI-12/SI-13).
    const badges = screen.getAllByText("Not connected");
    expect(badges.length).toBeGreaterThan(0);
    expect(screen.queryByText("Connected")).toBeNull();
  });

  it("never offers an inert Add connection action", () => {
    renderIntegrations();
    expect(screen.queryByRole("button", { name: /add connection/i })).toBeNull();
  });
});
