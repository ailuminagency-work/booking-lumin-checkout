import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import Bookings from "./Bookings";
import {
  bookingStateTotals,
  tenantBreakdown,
  tenantDetail,
  totalsForMonth,
} from "../data/api";
import { PLATFORM_DATASET } from "../data/platformData";
import { formatCount, usd } from "../lib/format";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-search">{location.search}</span>;
}

function renderBookings(entry = "/bookings") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Bookings />
      <LocationProbe />
    </MemoryRouter>,
  );
}

function tile(label: string) {
  const heading = screen.getByRole("heading", { name: label });
  const article = heading.closest("article");
  if (!article) throw new Error(`no tile for ${label}`);
  return within(article);
}

function table() {
  return screen.getByRole("table");
}

describe("Bookings page", () => {
  it("shows recorded platform aggregates by default and no per-reservation controls", () => {
    renderBookings();
    const states = bookingStateTotals();
    expect(tile("Total bookings").getByText(formatCount(states.total))).toBeInTheDocument();
    expect(tile("Cancelled").getByText(formatCount(states.cancelled))).toBeInTheDocument();
    expect(tile("Refunded").getByText(formatCount(states.refunded))).toBeInTheDocument();
    // Every recorded business appears in the register.
    expect(within(table()).getByText(PLATFORM_DATASET.tenants[0]!.name)).toBeInTheDocument();
    // No reference search, status filter, or export control is rendered.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /export/i })).not.toBeInTheDocument();
  });

  it("scopes tiles and rows to ?month=YYYY-MM, the overview link target", () => {
    const month = "2026-08";
    renderBookings(`/bookings?month=${month}`);
    expect((screen.getByLabelText("Period") as HTMLSelectElement).value).toBe(month);
    const totals = totalsForMonth(month);
    expect(tile("Total bookings").getByText(formatCount(totals.bookings))).toBeInTheDocument();

    const tenant = PLATFORM_DATASET.tenants[0]!;
    const monthRow = PLATFORM_DATASET.tenantMonthly.find(
      (r) => r.tenantId === tenant.id && r.month === month,
    )!;
    const row = within(table()).getByText(tenant.name).closest("tr")!;
    expect(within(row).getByText(usd(monthRow.gmvMinorUnits))).toBeInTheDocument();
  });

  it("states a missing record for an unrecorded month instead of inventing one", () => {
    renderBookings("/bookings?month=2026-13");
    expect(screen.getByRole("status")).toHaveTextContent(/No recorded month matches/i);
    expect((screen.getByLabelText("Period") as HTMLSelectElement).value).toBe("all");
    expect(
      tile("Total bookings").getByText(formatCount(bookingStateTotals().total)),
    ).toBeInTheDocument();
  });

  it("writes the selected period into the URL and clears it again", () => {
    renderBookings();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2026-05" } });
    expect(screen.getByTestId("location-search").textContent).toBe("?month=2026-05");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("location-search").textContent).toBe("");
  });

  it("filters the register and tiles to one business", () => {
    renderBookings();
    const row = tenantBreakdown().find((r) => r.bookings12mo > 0)!;
    fireEvent.change(screen.getByLabelText("Business"), { target: { value: row.tenant.id } });

    expect(within(table()).getAllByRole("row")).toHaveLength(2);
    expect(within(table()).getByText(row.tenant.name)).toBeInTheDocument();

    const detail = tenantDetail(row.tenant.id)!;
    expect(tile("Total bookings").getByText(formatCount(detail.bookings12mo))).toBeInTheDocument();
    expect(
      tile("Cancelled").getByText(formatCount(detail.cancellations12mo)),
    ).toBeInTheDocument();
  });

  it("expands accessible details scoped to the surrounding business record", () => {
    renderBookings();
    const tenant = tenantBreakdown()[0]!.tenant;
    const toggle = screen.getByRole("button", { name: `Show details for ${tenant.name}` });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    const region = screen.getByRole("region", {
      name: new RegExp(`Recorded booking aggregates for ${tenant.name}`),
    });
    expect(
      within(region).getByText(/Payment state is not recorded per reservation/),
    ).toBeInTheDocument();
    expect(
      within(region).getByText(/Individual reservations are not recorded/),
    ).toBeInTheDocument();
    expect(
      within(region).getByRole("link", { name: `Open business record for ${tenant.name}` }),
    ).toHaveAttribute("href", `/businesses/${tenant.id}`);

    const hide = screen.getByRole("button", { name: `Hide details for ${tenant.name}` });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(hide);
    expect(
      screen.queryByRole("region", { name: new RegExp(tenant.name) }),
    ).not.toBeInTheDocument();
  });

  it("states why reference search, unknown payments and export are unavailable", () => {
    renderBookings();
    expect(screen.getByText(/Cross-tenant export is unauthorized/)).toBeInTheDocument();
    expect(
      screen.getByText(/no booking reference can be searched or resolved/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/an unknown payment is indistinguishable from a settled one/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /export|cancel booking|refund booking/i }),
    ).not.toBeInTheDocument();
  });
});
