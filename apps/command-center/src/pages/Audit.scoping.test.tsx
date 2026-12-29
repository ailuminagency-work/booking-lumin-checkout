import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import Audit from "./Audit";
import { recentFailures } from "../data/api";
import { PLATFORM_DATASET } from "../data/platformData";
import { formatTimestamp } from "../lib/format";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.search}</span>;
}

function renderAudit(entry = "/audit") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Audit />
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** Body rows of the event table as { business, event, severity } records. */
function eventRows() {
  const table = screen.getByRole("table", { name: "Sample operational events" });
  const headers = within(table).getAllByRole("columnheader").map((th) => th.textContent);
  return within(table).getAllByRole("row").slice(1).map((row) => {
    const cells = within(row).getAllByRole("cell").map((td) => td.textContent ?? "");
    return Object.fromEntries(headers.map((header, i) => [header, cells[i] ?? ""]));
  });
}

const feed = recentFailures();
const tenantByName = (name: string) => PLATFORM_DATASET.tenants.find((t) => t.name === name)!;
// The business with the most sample events, so a scoping bug cannot hide behind a count of 1.
const busiest = Object.entries(
  feed.reduce<Record<string, number>>((counts, f) => ({ ...counts, [f.tenantName]: (counts[f.tenantName] ?? 0) + 1 }), {}),
).sort((a, b) => b[1] - a[1])[0]!;

describe("Audit business scoping from ?business=<id> (N-CC-12)", () => {
  it("shows only the events of the business named by the id in the link", () => {
    const [name, count] = busiest;
    expect(count).toBeGreaterThan(1);
    const tenant = tenantByName(name);
    renderAudit(`/audit?business=${tenant.id}`);

    const rows = eventRows();
    expect(rows).toHaveLength(count);
    for (const row of rows) expect(row.Business).toBe(name);
    expect(screen.getByText(`${count} shown`)).toBeInTheDocument();
    expect((screen.getByLabelText("Business") as HTMLSelectElement).value).toBe(name);
    // The timeline is scoped the same way.
    const timeline = screen.getByRole("heading", { name: "Event timeline" }).closest("article")!;
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(count);
  });

  it("writes the chosen business id into the link and scopes the rows", () => {
    renderAudit();
    const name = "Willow Massage Studio";
    const tenant = tenantByName(name);
    const expected = feed.filter((f) => f.tenantName === name);
    expect(expected.length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Business"), { target: { value: name } });
    expect(screen.getByTestId("location").textContent).toBe(`?business=${tenant.id}`);
    expect(eventRows().map((row) => row.Business)).toEqual(expected.map(() => name));
  });

  it("states an unknown business id instead of widening the feed", () => {
    renderAudit("/audit?business=00000000-0000-4000-8000-000000000000");
    expect(screen.getByText("0 shown")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Business not found" })).toBeInTheDocument();
    expect(screen.getByText("No sample events match the current filters.")).toBeInTheDocument();
  });

  it("drops the business scope when filters are cleared", () => {
    const tenant = tenantByName(busiest[0]);
    renderAudit(`/audit?business=${tenant.id}`);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("location").textContent).toBe("");
    expect(eventRows()).toHaveLength(feed.length);
  });
});

describe("Audit filters with distinct non-zero counts (CC-16)", () => {
  it("filters by event kind, severity and business and asserts the rows themselves", () => {
    renderAudit();
    const bookingFailed = feed.filter((f) => f.kind === "booking_failed");
    expect(bookingFailed.length).toBeGreaterThan(0);
    expect(bookingFailed.length).toBeLessThan(feed.length);
    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "booking_failed" } });
    let rows = eventRows();
    expect(rows).toHaveLength(bookingFailed.length);
    for (const row of rows) expect(row.Event).toBe("booking failed");

    const high = bookingFailed.filter((f) => f.severity === "high");
    expect(high.length).toBeGreaterThan(0);
    expect(high.length).toBeLessThan(bookingFailed.length);
    // The severity filter is still labelled "Outcome" (pinned by Audit.test.tsx).
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "high" } });
    rows = eventRows();
    expect(rows).toHaveLength(high.length);
    for (const row of rows) {
      expect(row.Event).toBe("booking failed");
      expect(row.Severity).toBe("high");
    }

    const name = high[0]!.tenantName;
    fireEvent.change(screen.getByLabelText("Business"), { target: { value: name } });
    rows = eventRows();
    expect(rows).toHaveLength(high.filter((f) => f.tenantName === name).length);
    for (const row of rows) expect(row.Business).toBe(name);
  });

  it("lists every known event kind with its count, and a kind the feed lacks as 0", () => {
    renderAudit();
    const options = within(screen.getByLabelText("Event")).getAllByRole("option").map((o) => o.textContent);
    expect(feed.some((f) => f.kind === "webhook_rejected")).toBe(false);
    expect(options).toEqual([
      "All events",
      `Booking failed (${feed.filter((f) => f.kind === "booking_failed").length})`,
      "Webhook rejected (0)",
      `Function error (${feed.filter((f) => f.kind === "function_error").length})`,
    ]);
    expect(screen.queryByText(/webhook receipts/i)).not.toBeInTheDocument();
  });
});

const KINDS = ["booking_failed", "webhook_rejected", "function_error"] as const;
const SEVERITIES = ["all", "high", "medium", "low"] as const;

/** The Event options after "All events", as their value and the count in their label. */
function kindOptions() {
  return within(screen.getByLabelText("Event")).getAllByRole("option").slice(1).map((option) => ({
    value: (option as HTMLOptionElement).value,
    count: Number(/\((\d+)\)$/.exec(option.textContent ?? "")?.[1]),
  }));
}

/** Rows the table shows: its body rows, or none when it shows the empty state. */
function shownRows() {
  return screen.queryByText("No sample events match the current filters.") ? [] : eventRows();
}

describe("Audit Event counts follow the business and severity filters (COM-02)", () => {
  it("counts only the events of the business the page is narrowed to", () => {
    // A business whose events are all of one kind, so a feed-wide count would show.
    const tenant = PLATFORM_DATASET.tenants.find((t) => {
      const own = feed.filter((f) => f.tenantName === t.name);
      return own.length > 0 && new Set(own.map((f) => f.kind)).size === 1;
    })!;
    expect(tenant).toBeDefined();
    const own = feed.filter((f) => f.tenantName === tenant.name);
    renderAudit(`/audit?business=${tenant.id}`);
    expect(screen.getByText(`${own.length} shown`)).toBeInTheDocument();

    const expected = KINDS.map((kind) => ({ value: kind, count: own.filter((f) => f.kind === kind).length }));
    expect(kindOptions()).toEqual(expected);
    // The feed-wide count of the kind this business lacks is not offered for it.
    const missing = expected.find((option) => option.count === 0 && feed.some((f) => f.kind === option.value))!;
    expect(missing).toBeDefined();

    // Choosing each kind shows exactly the rows its option promised.
    for (const { value, count } of kindOptions()) {
      fireEvent.change(screen.getByLabelText("Event"), { target: { value } });
      expect(screen.getByLabelText("Event")).toHaveValue(value);
      expect(screen.getByText(`${count} shown`)).toBeInTheDocument();
      expect(shownRows()).toHaveLength(count);
    }
  });

  it("matches the rows each kind shows for every business and severity", () => {
    renderAudit();
    for (const business of ["all", ...PLATFORM_DATASET.tenants.map((t) => t.name)]) {
      fireEvent.change(screen.getByLabelText("Business"), { target: { value: business } });
      for (const severity of SEVERITIES) {
        fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: severity } });
        fireEvent.change(screen.getByLabelText("Event"), { target: { value: "all" } });
        const scope = feed.filter(
          (f) => (business === "all" || f.tenantName === business) && (severity === "all" || f.severity === severity),
        );
        expect(kindOptions()).toEqual(KINDS.map((kind) => ({ value: kind, count: scope.filter((f) => f.kind === kind).length })));
        for (const { value, count } of kindOptions()) {
          fireEvent.change(screen.getByLabelText("Event"), { target: { value } });
          expect(shownRows()).toHaveLength(count);
        }
      }
    }
  });

  it("keeps a chosen kind selected, with a count of 0, when a narrower scope has none of it", () => {
    const tenant = PLATFORM_DATASET.tenants.find(
      (t) => feed.some((f) => f.tenantName === t.name) && !feed.some((f) => f.tenantName === t.name && f.kind === "booking_failed"),
    )!;
    expect(tenant).toBeDefined();
    renderAudit();
    const event = screen.getByLabelText("Event") as HTMLSelectElement;
    fireEvent.change(event, { target: { value: "booking_failed" } });
    fireEvent.change(screen.getByLabelText("Business"), { target: { value: tenant.name } });
    expect(event).toHaveValue("booking_failed");
    expect(event.selectedOptions[0]).toHaveTextContent("Booking failed (0)");
    expect(screen.getByText("0 shown")).toBeInTheDocument();
  });
});

describe("the original Event filter step reaches a real state (Audit.test.tsx)", () => {
  it("really selects Webhook rejected, as 'filters by event kind, outcome, and business' does", () => {
    renderAudit();
    const event = screen.getByLabelText("Event") as HTMLSelectElement;
    // The exact step of the original test.
    fireEvent.change(event, { target: { value: "webhook_rejected" } });
    expect(event).toHaveValue("webhook_rejected");
    expect(event.selectedOptions[0]).toHaveTextContent("Webhook rejected (0)");
    expect(within(event).getByRole("option", { name: "Webhook rejected (0)" })).toBeEnabled();
    expect(screen.getByText("0 shown")).toBeInTheDocument();
    expect(screen.getByText("No sample events match the current filters.")).toBeInTheDocument();
    // A real filter is active, so it can be cleared.
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });
});

describe("Audit labels the failure feed for what it is (CC-04)", () => {
  it("names columns Business and Severity, not Actor and Outcome, and shows the year", () => {
    renderAudit();
    const table = screen.getByRole("table", { name: "Sample operational events" });
    const headers = within(table).getAllByRole("columnheader").map((th) => th.textContent);
    expect(headers).toEqual(["Time (UTC)", "Business", "Event", "Code", "Booking ref", "Severity"]);
    expect(screen.queryByText("Incident timeline")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Event timeline" })).toBeInTheDocument();
    expect(screen.getByText(/not audit or incident records/)).toBeInTheDocument();
    const first = feed[0]!;
    expect(formatTimestamp(first.timestamp)).toMatch(/\b2026\b/);
    expect(within(table).getAllByText(formatTimestamp(first.timestamp)).length).toBeGreaterThanOrEqual(1);
  });

  it("describes the footer link as the directory it is", () => {
    renderAudit();
    expect(screen.getByRole("link", { name: "business directory" })).toHaveAttribute("href", "/businesses");
    expect(screen.queryByText(/link each event context/i)).not.toBeInTheDocument();
  });
});
