import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import Usage from "./Usage";
import { apiUsageTotals, latestMonth, totalsForMonth } from "../data/api";
import { PLATFORM_DATASET } from "../data/platformData";
import { formatCount } from "../lib/format";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-search">{location.search}</span>;
}

function renderUsage(entry = "/usage") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Usage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("Usage & limits", () => {
  it("shows recorded platform-wide API traffic and per-business booking volume", () => {
    renderUsage();
    const api = apiUsageTotals();
    expect(screen.getByText("API requests (12mo)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Usage & limits" })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(api.requests.toLocaleString("en-US")))).toBeInTheDocument();
    expect(screen.getByText("Usage by business")).toBeInTheDocument();
  });

  it("marks per-business API counters and limit warnings unavailable, never zero", () => {
    const { container } = renderUsage();
    expect(
      screen.getAllByText(/API counters are recorded platform-wide, not per business./i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText(
        /No meter limits or quota definitions are recorded, so no warning can be raised./i,
      ).length,
    ).toBeGreaterThanOrEqual(1);
    // Limit definition rows stay unavailable — no quota is invented as zero.
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/quota:\s*0|limit:\s*0/i);
  });

  it("re-reads the recorded counters for the selected period", () => {
    renderUsage();
    const month = latestMonth();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: month } });
    const totals = totalsForMonth(month);
    const table = screen.getByRole("table");
    const headerRow = within(table).getAllByRole("row")[0];
    if (!headerRow) throw new Error("table header missing");
    expect(within(headerRow).getByText(/^Bookings \(/)).toBeInTheDocument();
    // The period total equals the sum of the recorded per-business counters.
    const bookingsTotal = screen
      .getByRole("heading", { name: /^Bookings \(/ })
      .closest("article");
    if (!bookingsTotal) throw new Error("bookings tile missing");
    expect(within(bookingsTotal).getByText(formatCount(totals.bookings))).toBeInTheDocument();
    // Single-month API counters are not recorded, so they are unavailable.
    expect(
      screen.getByText(
        /API counters are recorded only as platform-wide 12-month totals, so a single-month count cannot be shown./i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("location-search").textContent).toBe(`?month=${month}`);
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "12mo" } });
    expect(screen.getByTestId("location-search").textContent).toBe("");
  });

  it("reports an unrecognised month in the link instead of substituting one", () => {
    renderUsage("/usage?month=2024-01");
    expect(
      screen.getByText(/No recorded month matches “2024-01”/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Period")).toHaveValue("12mo");
  });

  it("focuses one business's recorded usage from the business id in the link", () => {
    const tenant = PLATFORM_DATASET.tenants[0];
    if (!tenant) throw new Error("fixture tenant missing");
    renderUsage(`/usage?business=${tenant.id}`);
    expect(screen.getByText(/^Scoped to/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: new RegExp(`Scoped usage — ${tenant.name}`) }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: tenant.name })).toHaveAttribute(
      "href",
      `/businesses/${tenant.id}`,
    );
    expect(
      screen.getByRole("link", { name: new RegExp(`Subscription record for ${tenant.name}`) }),
    ).toHaveAttribute("href", `/subscriptions?business=${tenant.id}`);
    // The directory table is filtered to the same business.
    const table = screen.getByRole("table");
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(1);
  });

  it("states an unknown business scope instead of inventing a record", () => {
    renderUsage("/usage?business=00000000-0000-4000-8000-000000000000");
    expect(
      screen.getAllByText(/No recorded usage matches the business reference in this link./i).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("scopes each row's usage and record links to that row's business id", () => {
    renderUsage();
    const ids = new Set(PLATFORM_DATASET.tenants.map((t) => t.id));
    const usageLinks = screen
      .getAllByRole("link", { name: /^Scoped usage for / })
      .map((link) => link.getAttribute("href") ?? "");
    expect(usageLinks).toHaveLength(PLATFORM_DATASET.tenants.length);
    for (const href of usageLinks) {
      expect(ids.has(href.replace("/usage?business=", ""))).toBe(true);
    }
  });

  it("offers no quota or limit change controls", () => {
    const { container } = renderUsage();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/increase quota|set limit|edit limit/i);
  });
});
