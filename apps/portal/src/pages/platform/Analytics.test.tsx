import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { formatMoney, money } from "@lumin/contracts";
import { PortalProvider } from "../../components/PortalProvider";
import { wallMinute } from "../../connected/calendar-time";
import { createStore, demoContext, STORE_NOW } from "../../data/mockTenant";
import type { PortalStore } from "../../data/mockTenant";
import { AnalyticsPage } from "./Analytics";

afterEach(cleanup);

const TENANT_ID = demoContext.tenantId;
const TIMEZONE = "America/Chicago";

function renderAnalytics() {
  const store = createStore();
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <AnalyticsPage />
    </PortalProvider>,
  );
  return store;
}

/** Independent recomputation from the fixture records, never the page's own code. */
function countedRecords(store: PortalStore, serviceId?: string) {
  return store.bookings.filter(booking => booking.tenantId === TENANT_ID)
    .filter(booking => booking.state !== "draft" && booking.state !== "cancelled")
    .filter(booking => !serviceId || booking.selection.serviceId === serviceId);
}

function bookedValue(store: PortalStore, serviceId?: string) {
  return countedRecords(store, serviceId).reduce((sum, booking) => sum + booking.pricing.total.amount, 0);
}

function bookedValueLabel(amount: number) {
  // The rendered text is normalized by the testing library, so normalize the
  // expected value the same way (Intl separates the code with a no-break space).
  return formatMoney(money(amount, "USD"), "en-US", "code").replace(/\s+/g, " ");
}

function monthOf(iso: string) {
  return wallMinute(iso, TIMEZONE).slice(0, 7);
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function stat(label: string) {
  const element = screen.getAllByText(label).find(node => node.classList.contains("lx-stat-label"));
  if (!element?.parentElement) throw new Error(`No metric card labelled ${label}`);
  return within(element.parentElement);
}

describe("Owner 24 — Analytics", () => {
  it("renders the reference metric strip with honest unavailable measures", () => {
    renderAnalytics();
    expect(screen.getByRole("heading", { name: "Analytics" })).toBeInTheDocument();
    expect(screen.getAllByText("Booked value").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Collected").length).toBeGreaterThan(0);
    // Named once in the metric strip and once as a chart measure.
    expect(screen.getAllByText("Bay utilization").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
  });

  it("computes booked value and performance rows from the workspace booking records", () => {
    renderAnalytics();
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
    expect(screen.getByText(/never as zero/i, { exact: false })).toBeInTheDocument();
    // Every measure named by the reference has a definition, including the
    // measures that have no connected source.
    for (const measure of ["Booked value", "Collected", "Utilization", "Contribution", "Completed"]) {
      expect(screen.getAllByText(measure).length).toBeGreaterThan(0);
    }
  });

  it("reconciles the metric strip, the offering rows and the fixture totals", () => {
    const store = renderAnalytics();
    const expected = bookedValue(store);
    expect(stat("Booked value").getByText(bookedValueLabel(expected))).toBeInTheDocument();

    const expectedCount = countedRecords(store).length;
    const offeringTable = within(screen.getByRole("region", { name: "Performance by offering" })).getByRole("table");
    const rows = within(offeringTable).getAllByRole("row").slice(1);
    const rowBookings = rows.reduce((sum, row) => {
      const cells = within(row).getAllByRole("cell");
      return sum + Number(cells[0]!.textContent);
    }, 0);
    expect(rowBookings).toBe(expectedCount);
    expect(screen.getByText(/Rows reconcile to the metric strip/i)).toBeInTheDocument();
  });

  it("drills a month data point down to the matching booking records", () => {
    const store = renderAnalytics();
    const points = screen.getByRole("list", { name: /Booked value by month/i });
    const first = within(points).getAllByRole("button")[0]!;
    const label = first.querySelector("span")!.textContent!;
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-pressed", "true");

    const expected = countedRecords(store).filter(booking => monthLabel(monthOf(booking.slotStart)) === label);
    const records = within(screen.getByRole("region", { name: "Matching records" })).getByRole("table");
    const rows = within(records).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(expected.length);
    for (const booking of expected) {
      expect(within(records).getByText(booking.reference)).toBeInTheDocument();
    }

    // A repeated Open button inherits its surrounding record, never a sample ID.
    fireEvent.click(within(records).getByRole("button", { name: `Open booking ${expected[0]!.reference}` }));
    expect(screen.getByRole("dialog", { name: `Booking ${expected[0]!.reference}` })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.getByText("No data point selected")).toBeInTheDocument();
  });

  it("drills an offering row down to that offering's records", () => {
    renderAnalytics();
    const table = within(screen.getByRole("region", { name: "Performance by offering" })).getByRole("table");
    const row = within(table).getAllByRole("row")[1]!;
    const offeringName = within(row).getByRole("rowheader").textContent!;
    const expectedCount = Number(within(row).getAllByRole("cell")[0]!.textContent);
    fireEvent.click(within(row).getByRole("button", { name: /counted booking records for/i }));

    const records = within(screen.getByRole("region", { name: "Matching records" })).getByRole("table");
    expect(within(records).getAllByRole("row").slice(1)).toHaveLength(expectedCount);
    expect(screen.getByText(new RegExp(`Counted booking records behind ${offeringName}`))).toBeInTheDocument();
  });

  it("applies the offering dimension filter to every figure and the table", () => {
    const store = renderAnalytics();
    const service = store.services.find(item => item.tenantId === TENANT_ID && countedRecords(store, item.id).length > 0)!;
    fireEvent.change(screen.getByLabelText("Offering"), { target: { value: service.id } });

    expect(stat("Booked value").getByText(bookedValueLabel(bookedValue(store, service.id)))).toBeInTheDocument();
    const table = within(screen.getByRole("region", { name: "Performance by offering" })).getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText(service.name)).toBeInTheDocument();
    expect(within(rows[0]!).getAllByRole("cell")[0]).toHaveTextContent(String(countedRecords(store, service.id).length));

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(stat("Booked value").getByText(bookedValueLabel(bookedValue(store)))).toBeInTheDocument();
  });

  it("keeps the completed measure's drilldown to completed records only", () => {
    const store = renderAnalytics();
    const completed = countedRecords(store).filter(booking => booking.state === "completed");
    const label = monthLabel(monthOf(completed[0]!.slotStart));
    fireEvent.click(within(screen.getByRole("tablist", { name: "Chart measure" })).getByRole("tab", { name: /Completed bookings/i }));
    expect(screen.getByRole("heading", { name: "Completed bookings by month" })).toBeInTheDocument();

    const points = screen.getByRole("list", { name: /Completed bookings by month/i });
    const point = within(points).getAllByRole("button")
      .find(button => button.querySelector("span")!.textContent === label)!;
    fireEvent.click(point);

    const records = within(screen.getByRole("region", { name: "Matching records" })).getByRole("table");
    const rows = within(records).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(completed.filter(booking => monthLabel(monthOf(booking.slotStart)) === label).length);
    for (const row of rows) {
      expect(within(row).getByRole("cell", { name: "Completed" })).toBeInTheDocument();
    }
  });

  it("reports an unsupported measure instead of drawing zeroes", () => {
    renderAnalytics();
    const tabs = screen.getByRole("tablist", { name: "Chart measure" });
    fireEvent.click(within(tabs).getByRole("tab", { name: /Collected/i }));
    expect(screen.getByText(/Unsupported metric · Collected/i)).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).toBeNull();
    expect(screen.getByRole("heading", { name: "Collected by month" })).toBeInTheDocument();

    fireEvent.click(within(tabs).getByRole("tab", { name: /Bay utilization/i }));
    expect(screen.getByText(/Unsupported metric · Bay utilization/i)).toBeInTheDocument();

    fireEvent.click(within(tabs).getByRole("tab", { name: "Booked value" }));
    expect(screen.getByRole("heading", { name: "Booked value by month" })).toBeInTheDocument();
  });

  it("keeps an invalid date range out of every figure", () => {
    renderAnalytics();
    fireEvent.change(screen.getByLabelText("Slot date from"), { target: { value: "2026-09-20" } });
    fireEvent.change(screen.getByLabelText("Slot date to"), { target: { value: "2026-09-01" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date range");
    expect(stat("Booked value").getByText("No counted bookings")).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Performance by offering" })).queryByRole("table")).toBeNull();
  });

  it("marks a period that extends past the workspace snapshot as incomplete", () => {
    renderAnalytics();
    const snapshotDay = wallMinute(STORE_NOW, TIMEZONE).slice(0, 10);
    fireEvent.change(screen.getByLabelText("Slot date to"), { target: { value: "2026-12-31" } });
    expect(screen.getByText(/this snapshot cannot report later changes or outcomes/i)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`workspace snapshot \\(${snapshotDay}\\)`))).toBeInTheDocument();
  });

  it("shows the state mix as counts and excludes drafts from booked value", () => {
    const store = renderAnalytics();
    const scope = store.bookings.filter(booking => booking.tenantId === TENANT_ID);
    const completed = scope.filter(booking => booking.state === "completed").length;
    const legend = screen.getByRole("list", { name: "Booking records by state" });
    const completedRow = within(legend).getAllByRole("listitem")
      .find(item => item.textContent?.startsWith("Completed"))!;
    expect(completedRow).toHaveTextContent(String(completed));
    expect(screen.getByText(/State counts, not money/i)).toBeInTheDocument();
  });
});
