import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { IntegrationsPage } from "../pages/Integrations";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

function renderIntegrations(store = createStore()) {
  render(<MemoryRouter><PortalProvider ctx={demoContext} store={store}><IntegrationsPage /></PortalProvider></MemoryRouter>);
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

  it("shows recorded evidence only for the exact provider and offers no mock write", () => {
    const store = createStore();
    const stripe = store.integrations.find(row => row.provider === "stripe" && row.tenantId === demoContext.tenantId)!;
    stripe.status = "revoked";
    stripe.lastCheckAt = "2026-09-01T13:00:00Z";
    stripe.lastError = "Access was revoked";
    renderIntegrations(store);
    const detail = screen.getByLabelText("View details for Stripe");
    fireEvent.click(detail);
    expect(detail.closest("details")).toHaveAttribute("open");
    expect(within(detail.closest("details")!).getByText("Access was revoked")).toBeInTheDocument();
    const table = within(screen.getByRole("table"));
    const row = table.getByRole("row", { name: /stripe/i });
    expect(within(row).getByText("Revoked")).toBeInTheDocument();
    expect(row.querySelector("time")).toHaveAttribute("datetime", stripe.lastCheckAt);
    expect(screen.queryByRole("button", { name: /connect/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Booking Form" })).toHaveAttribute("href", "/embed");
  });
});
