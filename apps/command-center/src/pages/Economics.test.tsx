import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Economics from "./Economics";
import {
  latestMonth,
  months,
  platformRevenueForMonth,
  tenantBreakdown,
  tenantDetail,
  totalsForMonth,
} from "../data/api";
import { PLATFORM_DATASET } from "../data/platformData";
import { formatCount, usd } from "../lib/format";

function renderEconomics() {
  return render(
    <MemoryRouter>
      <Economics />
    </MemoryRouter>,
  );
}

function tile(label: string) {
  const heading = screen.getByRole("heading", { name: label });
  const article = heading.closest("article");
  if (!article) throw new Error(`no tile for ${label}`);
  return within(article);
}

describe("Economics page", () => {
  it("renders GMV and platform revenue as separate, clearly labelled series", () => {
    renderEconomics();
    // Both labels present, as distinct elements — never a combined figure.
    expect(screen.getAllByText("GMV (merchant volume)").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Platform revenue (Lumin)").length).toBeGreaterThanOrEqual(1);
  });

  it("shows the explicit legend note that GMV is not Lumin revenue", () => {
    renderEconomics();
    expect(
      screen.getByText("GMV is merchant volume, not Lumin revenue — the two are never combined."),
    ).toBeInTheDocument();
  });

  it("never renders a label conflating GMV with revenue", () => {
    const { container } = renderEconomics();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/GMV\s*\+\s*(platform\s*)?revenue/i);
    expect(text).not.toMatch(/total\s+GMV\s+and\s+revenue/i);
  });

  it("renders subscription vs transaction split and average booking value", () => {
    renderEconomics();
    expect(screen.getByText("Average booking value")).toBeInTheDocument();
    expect(screen.getByText("Subscription revenue (12mo)")).toBeInTheDocument();
    expect(screen.getByText("Transaction revenue (12mo)")).toBeInTheDocument();
    // Pinned from the seeded dataset: average booking value is $261.92.
    expect(screen.getByText("$261.92")).toBeInTheDocument();
  });

  it("re-scopes recorded totals to a single month", () => {
    renderEconomics();
    const month = months()[4]!;
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: month } });

    const totals = totalsForMonth(month);
    expect(
      tile(`Merchant volume (${month})`).getByText(usd(totals.gmvMinorUnits)),
    ).toBeInTheDocument();
    const revenue = platformRevenueForMonth(month);
    expect(
      tile(`Platform revenue (${month})`).getByText(
        usd(revenue.subscriptionRevenueMinorUnits + revenue.transactionRevenueMinorUnits),
      ),
    ).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText(month)).toBeInTheDocument();
  });

  it("scopes merchant volume to one business and marks platform revenue unavailable", () => {
    renderEconomics();
    const row = tenantBreakdown().find((r) => r.bookings12mo > 0)!;
    fireEvent.change(screen.getByLabelText("Business"), { target: { value: row.tenant.id } });

    const detail = tenantDetail(row.tenant.id)!;
    expect(
      tile("Merchant volume (12mo)").getByText(usd(detail.gmv12moMinorUnits)),
    ).toBeInTheDocument();
    expect(
      tile("External refunds").getByText(formatCount(detail.refunds12mo)),
    ).toBeInTheDocument();
    // Revenue is platform-wide only — stated, never apportioned.
    expect(
      screen.getAllByText(/no per-business revenue attribution/).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("offers a table alternative to the charts with recorded monthly values", () => {
    renderEconomics();
    expect(screen.getByRole("heading", { name: /Monthly recorded values/ })).toBeInTheDocument();
    const table = screen.getByRole("table");
    const first = months()[0]!;
    const row = within(table).getByText(first).closest("tr")!;
    const revenue = platformRevenueForMonth(first);
    expect(within(row).getByText(usd(totalsForMonth(first).gmvMinorUnits))).toBeInTheDocument();
    expect(
      within(row).getByText(usd(revenue.subscriptionRevenueMinorUnits)),
    ).toBeInTheDocument();
    expect(within(row).getByText(usd(revenue.transactionRevenueMinorUnits))).toBeInTheDocument();
  });

  it("states unavailable costs, multicurrency and partial observation", () => {
    renderEconomics();
    expect(screen.getByText(/No non-USD amounts or exchange rates are recorded/)).toBeInTheDocument();
    expect(
      screen.getByText(/Operating costs are not recorded; profit and contribution cannot be computed./),
    ).toBeInTheDocument();
    const withActivity = PLATFORM_DATASET.tenants.filter((t) =>
      PLATFORM_DATASET.tenantMonthly.some((r) => r.tenantId === t.id && r.bookings > 0),
    ).length;
    expect(
      screen.getByText(
        new RegExp(
          `${withActivity} of ${PLATFORM_DATASET.tenants.length} recorded businesses have bookings`,
        ),
      ),
    ).toBeInTheDocument();
  });

  it("links the drilldown to booking aggregates for the selected period", () => {
    renderEconomics();
    expect(
      screen.getByRole("link", { name: `booking aggregates for ${latestMonth()}` }),
    ).toHaveAttribute("href", `/bookings?month=${latestMonth()}`);

    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2026-03" } });
    expect(
      screen.getByRole("link", { name: "booking aggregates for 2026-03" }),
    ).toHaveAttribute("href", "/bookings?month=2026-03");
  });

  it("renders no export or refresh control and never infers profit", () => {
    const { container } = renderEconomics();
    expect(screen.queryByRole("button", { name: /export|refresh/i })).not.toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(/profit\s*[:=]?\s*\$/i);
  });
});
