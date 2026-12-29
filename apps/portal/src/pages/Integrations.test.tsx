import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalIcon } from "../components/icons";
import { PortalProvider } from "../components/PortalProvider";
import { PortalRoutes } from "../components/PortalRoutes";
import { createStore, demoContext } from "../data/mockTenant";
import { IntegrationsPage } from "./Integrations";

afterEach(cleanup);

function renderIntegrations() {
  return render(<MemoryRouter><PortalProvider ctx={demoContext} store={createStore()}><IntegrationsPage /></PortalProvider></MemoryRouter>);
}
const glyph = (name: string) => render(<PortalIcon name={name} />).container.querySelector("svg")?.innerHTML;

describe("Demo integrations", () => {
  it("draws every group with its own icon, never the fallback grid", () => {
    renderIntegrations();
    const groups = screen.getByRole("group", { name: "Provider connections" });
    const cards = Array.from(groups.querySelectorAll<HTMLElement>("section.kit-card"));
    const icons = cards.map(card => card.querySelector(".kit-icon-tile svg")?.innerHTML);
    const fallback = glyph("dashboard");
    expect(cards.map(card => within(card).getByRole("heading", { level: 2 }).textContent))
      .toEqual(["Payments", "Calendar", "Communications", "Website", "Developer access"]);
    for (const icon of icons) expect(icon).not.toBe(fallback);
    expect(icons.at(-1)).toBe(glyph("send"));
  });

  it("provides a relevant destination in every group without authorizing providers", () => {
    renderIntegrations();
    const groups = screen.getByRole("group", { name: "Provider connections" });
    const links = Array.from(groups.querySelectorAll<HTMLElement>("section.kit-card")).map(card => {
      const link = within(card).getByRole("link");
      return [link.textContent, link.getAttribute("href")];
    });
    expect(links).toEqual([
      ["Open payment register", "/payments"], ["Open calendar", "/calendar"],
      ["Open Communications", "/communications"], ["Open Booking Form", "/embed"],
      ["Review recorded events", "/communications"],
    ]);
  });

  it("distinguishes a recorded check from successful verification", () => {
    const store = createStore();
    const stripe = store.integrations.find(row => row.tenantId === demoContext.tenantId && row.provider === "stripe")!;
    stripe.status = "error";
    stripe.lastCheckAt = "2026-01-02T15:04:05Z";
    render(<MemoryRouter><PortalProvider ctx={demoContext} store={store}><IntegrationsPage /></PortalProvider></MemoryRouter>);
    const row = screen.getByRole("row", { name: /Stripe/ });
    expect(row).toHaveTextContent("Not verified · Last check");
    expect(row.querySelector("time")).toHaveAttribute("dateTime", stripe.lastCheckAt);
  });

  it("gives every provider disclosure its own name", () => {
    renderIntegrations();
    const names = Array.from(document.querySelectorAll("summary")).map(summary => summary.getAttribute("aria-label"));
    expect(names.length).toBeGreaterThan(4);
    expect(new Set(names).size).toBe(names.length);
    // The mock adapter serves four groups, so its group is part of the name; single-group providers keep theirs.
    expect(names).toEqual(expect.arrayContaining([
      "View details for Mock Provider (Payments)", "View details for Mock Provider (Calendar)",
      "View details for Mock Provider (Communications)", "View details for Mock Provider (Developer access)",
      "View details for Stripe",
    ]));
    for (const name of names) expect(name).toMatch(/^View details/);
  });

  it("returns to the Operational settings card from Back to settings", async () => {
    const prototype = Element.prototype as { scrollIntoView?: Element["scrollIntoView"] };
    const original = prototype.scrollIntoView;
    const scrolled: string[] = [];
    prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
    try {
      render(<PortalProvider ctx={demoContext} store={createStore()}>
        <MemoryRouter initialEntries={["/integrations"]}><PortalRoutes mode="demo" /></MemoryRouter>
      </PortalProvider>);
      fireEvent.click(await screen.findByRole("link", { name: "Back to settings" }, { timeout: 10_000 }));
      expect(await screen.findByRole("heading", { level: 1, name: "Business settings" }, { timeout: 10_000 })).toBeInTheDocument();
      await waitFor(() => expect(scrolled).toEqual(["operations"]));
      expect(document.getElementById("operations")).toHaveTextContent("Operational settings");
    } finally {
      if (original) prototype.scrollIntoView = original;
      else delete prototype.scrollIntoView;
    }
  }, 25_000);
});
