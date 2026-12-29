import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import {
  AnalyticsView, STANDING_RULES,
  type AnalyticsBooking, type AnalyticsOffering, type AnalyticsOpen, type AnalyticsRules, type AnalyticsWording,
} from "./AnalyticsView";

// The rules of the Analytics measures, tested on the view alone: it is what both the demo page
// and the connected page render, and it needs no store, provider or router.

afterEach(cleanup);
beforeEach(() => { serial = 0; });

const INVALID = "Enter a valid date range with the end on or after the start.";
const HELP = "Scheduled slot dates in UTC, not payment dates. The offering filter applies to every figure, chart and table on this page.";
const WORDING: AnalyticsWording = {
  scope: "Test scope note.",
  snapshot: "Test snapshot",
  snapshotName: "test snapshot",
  bookedHint: "test booked hint",
  booked: "Booked value: test definition.",
  excluded: "Excluded test states",
  states: "Test state subtitle",
  records: "Records in scope: test definition.",
  contribution: "Contribution: test definition.",
  collected: { hint: "collected is not computed", unsupported: "Collected is not computed in this test.", definition: "Collected: not computed." },
  utilization: { hint: "utilization is not computed", unsupported: "Utilization is not computed in this test.", definition: "Utilization: not computed." },
  source: "Test source sentence.",
};
/** Every state but drafts and cancellations, as the demo page counts them. */
const ALL_BUT_DRAFTS_AND_CANCELLATIONS: AnalyticsRules = {
  booked: ["pending_payment", "confirmed", "completed", "refunded", "failed"], reversedRange: "withhold",
};

let serial = 0;
type Fact = Partial<Omit<AnalyticsBooking, "total" | "state">> & { currency?: string };
function fact(state: AnalyticsBooking["state"], amount: number, { currency = "USD", ...rest }: Fact = {}): AnalyticsBooking {
  serial += 1;
  return {
    id: `booking-${serial}`, reference: `REF-${serial}`, start: "2026-12-10T12:00:00.000Z", serviceId: "wash", serviceName: "Wash",
    ...rest, state, total: { amount, currency },
  };
}
type Options = { timezone?: string; rules?: AnalyticsRules; catalog?: AnalyticsOffering[]; open?: AnalyticsOpen; now?: string };
function view(bookings: AnalyticsBooking[], { timezone = "UTC", rules = STANDING_RULES, catalog = [], open, now = "2026-12-15T14:02:00.000Z" }: Options = {}) {
  return <AnalyticsView bookings={bookings} catalog={catalog} timezone={timezone} now={now} rules={rules} wording={WORDING}
    open={open ?? { kind: "drawer", onOpen: () => undefined }} />;
}
const show = (bookings: AnalyticsBooking[], options: Options = {}) => render(view(bookings, options));

const spaced = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim();
/** The metric tile with this label. */
const tile = (label: string) => screen.getAllByText(label).find(node => node.classList.contains("lx-stat-label"))!.parentElement!;
const panel = (name: string) => screen.getByRole("region", { name });
const cells = (table: HTMLElement) => [...table.querySelectorAll("tbody tr")].map(row => [...row.children].map(cell => spaced(cell.textContent)));
/** Each month of the chart as [month, value]. */
const points = () => within(screen.getByRole("list", { name: /by month\. Choose a month/ })).getAllByRole("button")
  .map(button => [spaced(button.querySelector("span")!.textContent), spaced(button.querySelector("strong")!.textContent)]);
/** Each offering row as [name, bookings, booked value, collected]. */
const offerings = () => cells(within(panel("Performance by offering")).getByRole("table")).map(row => row.slice(0, 4));
/** Each matching record as [reference, slot, state, total]. */
const records = () => cells(within(panel("Matching records")).getByRole("table")).map(row => row.slice(0, 4));
const results = () => document.querySelector(".owp-results > [role]") as HTMLElement;
/** Every distinct money figure on the page. */
const amounts = () => [...new Set(spaced(document.body.textContent).match(/[A-Z]{3} -?[\d,]+(?:\.\d+)?/g) ?? [])];
const footnote = () => spaced(screen.getByText(/never as zero/).textContent);
const from = () => screen.getByLabelText("Slot date from");
const to = () => screen.getByLabelText("Slot date to");
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const tabs = () => within(screen.getByRole("tablist", { name: "Chart measure" }));
/** An exact accessible name. Intl writes a no-break space between a currency code and its amount. */
const exactly = (text: string) => new RegExp("^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s") + "$");

describe("booked value counts only bookings that stand", () => {
  it("sums confirmed and completed bookings and leaves every other state out of the tile, the chart, the offerings and the records", () => {
    show([
      fact("confirmed", 5000), fact("completed", 7000),
      fact("cancelled", 11000), fact("refunded", 13000), fact("failed", 17000), fact("pending_payment", 19000), fact("draft", 23000),
    ]);
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
    expect(points()).toEqual([["Dec 2026", "USD 120.00"]]);
    expect(offerings()).toEqual([["Wash", "2", "USD 120.00", "Unavailable"]]);
    expect(within(panel("Booked value by month")).getByText("2 counted")).toBeInTheDocument();
    expect(results()).toHaveTextContent(/^7 booking records in scope · 2 counted in booked value$/);
    expect(tile("Completed")).toHaveTextContent(/^Completed1/);
    // The state panel still lists every record, as counts.
    expect(within(screen.getByRole("list", { name: "Booking records by state" })).getAllByRole("listitem").map(item => spaced(item.textContent)))
      .toEqual(["Draft 1", "Pending payment 1", "Confirmed 1", "Completed 1", "Cancelled 1", "Refunded 1", "Failed 1"]);
    expect(screen.getByText("State counts, not money. Excluded test states are listed here and excluded from booked value.")).toBeInTheDocument();
    // The records behind the month are the two that stand.
    fireEvent.click(screen.getByRole("button", { name: exactly("Dec 2026 USD 120.00") }));
    expect(records().map(([reference, , state]) => [reference, state])).toEqual([["REF-1", "Confirmed"], ["REF-2", "Completed"]]);
    // Nothing else is formed from the five records that are left out.
    expect(amounts()).toEqual(["USD 120.00", "USD 50.00", "USD 70.00"]);
  });

  it.each(["cancelled", "refunded", "failed", "pending_payment", "draft"] as const)("a %s booking alone is a record in scope but no booked value", state => {
    show([fact(state, 12990)]);
    expect(tile("Booked value")).toHaveTextContent("No counted bookings");
    expect(results()).toHaveTextContent(/^1 booking record in scope · 0 counted in booked value$/);
    expect(within(panel("Booked value by month")).getByText("No counted bookings in scope")).toBeInTheDocument();
    expect(within(panel("Performance by offering")).getByText("No offerings in scope")).toBeInTheDocument();
    expect(amounts()).toEqual([]);
  });

  it("the reported case: a day whose only record is a failed payment of USD 129.90 has no booked value", () => {
    show([
      fact("failed", 12990, { start: "2026-08-23T16:00:00.000Z" }),
      fact("confirmed", 9500, { start: "2026-09-02T16:00:00.000Z" }),
    ], { timezone: "America/Chicago" });
    expect(tile("Booked value")).toHaveTextContent("USD 95.00");
    change(from(), "2026-08-23"); change(to(), "2026-08-23");
    expect(tile("Booked value")).toHaveTextContent("No counted bookings");
    expect(results()).toHaveTextContent(/^1 booking record in scope · 0 counted in booked value$/);
    expect(amounts()).toEqual([]);
  });

  it("feeds the tile, the chart, the offerings and the records from one set, whatever states a container counts", () => {
    show([fact("confirmed", 5000), fact("failed", 7000), fact("refunded", 1000), fact("cancelled", 900), fact("draft", 800)],
      { rules: ALL_BUT_DRAFTS_AND_CANCELLATIONS });
    expect(tile("Booked value")).toHaveTextContent("USD 130.00");
    expect(points()).toEqual([["Dec 2026", "USD 130.00"]]);
    expect(offerings()).toEqual([["Wash", "3", "USD 130.00", "Unavailable"]]);
    expect(screen.getByText("Rows reconcile to the metric strip: USD 130.00 across 3 counted bookings in 1 offering.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show 3 counted booking records for Wash" }));
    expect(records().map(([reference]) => reference)).toEqual(["REF-1", "REF-2", "REF-3"]);
  });
});

describe("an invalid date range", () => {
  const dated = () => [
    fact("confirmed", 5000, { start: "2026-12-05T12:00:00.000Z" }),
    fact("completed", 7000, { start: "2026-12-20T12:00:00.000Z" }),
  ];
  /** Everything the page computes, as one comparable value. */
  const figures = () => ({
    booked: spaced(tile("Booked value").textContent), completed: spaced(tile("Completed").textContent),
    months: points(), offerings: offerings(),
  });

  it("keeps the figures of the last valid range, marks the field to correct and says so politely, once", () => {
    show(dated());
    change(from(), "2026-12-10");
    const lastValid = figures();
    expect(lastValid.booked).toContain("USD 70.00");
    expect(lastValid.completed).toContain("Completed1");

    change(to(), "2026-12-01"); // the end is now before the start
    expect(figures()).toEqual(lastValid);
    expect(to()).toHaveAttribute("aria-invalid", "true");
    expect(from()).toHaveAttribute("aria-invalid", "false");
    expect(to()).toHaveAccessibleDescription(`${HELP} ${INVALID}`);
    expect(from()).toHaveAccessibleDescription(HELP);

    const region = results();
    expect(region).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).toBeNull();
    // The message says which range the figures still belong to.
    expect(region).toHaveTextContent(`${INVALID} Still showing dates from Dec 10, 2026: 1 booking record in scope · 1 counted in booked value`);

    // A polite region speaks when it changes. Further invalid keystrokes do not change it.
    const observer = new MutationObserver(() => {});
    observer.observe(region, { subtree: true, childList: true, characterData: true, attributes: true });
    change(to(), "2026-12-02"); change(to(), "2026-12-03"); change(from(), "2026-12-15");
    expect(observer.takeRecords()).toEqual([]);
    observer.disconnect();
    expect(results()).toBe(region);
    expect(figures()).toEqual(lastValid);
    // Both dates have now been edited since the last valid range, and they contradict each other.
    expect(from()).toHaveAttribute("aria-invalid", "true");
    expect(to()).toHaveAttribute("aria-invalid", "true");

    change(from(), "2026-12-01"); // Dec 1 to Dec 3 is valid, and holds no record
    expect(screen.queryByText(INVALID)).toBeNull();
    expect(from()).toHaveAttribute("aria-invalid", "false");
    expect(to()).toHaveAttribute("aria-invalid", "false");
    expect(results()).toHaveTextContent(/^No booking records in this period\.$/);
    expect(tile("Booked value")).toHaveTextContent("No counted bookings");
    change(to(), "2026-12-06");
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");
  });

  it.each([["keep", STANDING_RULES], ["withhold", ALL_BUT_DRAFTS_AND_CANCELLATIONS]] as const)(
    "treats a half-typed year the same way under the %s rule: all dates stay shown and only that field is marked", (_rule, rules) => {
      show(dated(), { rules });
      const allDates = figures();
      expect(allDates.booked).toContain("USD 120.00");

      change(from(), "0002-12-10");
      expect(from()).toHaveValue("0002-12-10");
      expect(figures()).toEqual(allDates);
      expect(from()).toHaveAttribute("aria-invalid", "true");
      expect(to()).toHaveAttribute("aria-invalid", "false");
      const region = results();
      expect(region).toHaveAttribute("role", "status");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(region).toHaveTextContent(`${INVALID} Still showing all dates: 2 booking records in scope · 2 counted in booked value`);

      const observer = new MutationObserver(() => {});
      observer.observe(region, { subtree: true, childList: true, characterData: true, attributes: true });
      change(from(), "0020-12-10"); change(from(), "0202-12-10");
      expect(observer.takeRecords()).toEqual([]);
      observer.disconnect();
      expect(figures()).toEqual(allDates);

      change(from(), "2026-12-10"); // the year is complete
      expect(screen.queryByText(INVALID)).toBeNull();
      expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    });

  it("under the withhold rule, two whole dates with the end first empty every figure behind an alert", () => {
    show(dated(), { rules: ALL_BUT_DRAFTS_AND_CANCELLATIONS });
    change(from(), "2026-12-10"); change(to(), "2026-12-01");
    expect(screen.getByRole("alert")).toHaveTextContent(INVALID);
    expect(to()).toHaveAccessibleDescription(`${HELP} ${INVALID}`);
    expect(tile("Booked value")).toHaveTextContent("No counted bookings");
    expect(within(panel("Performance by offering")).queryByRole("table")).toBeNull();
    change(to(), "2026-12-31");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
  });

  it("is left with Clear filters, which hands the keyboard to the first filter instead of the page body", () => {
    show(dated());
    change(from(), "2026-12-10"); change(to(), "2026-12-01");
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(from()).toHaveValue("");
    expect(to()).toHaveValue("");
    expect(screen.queryByText(INVALID)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(from()).toHaveFocus();
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
  });
});

describe("the offering filter", () => {
  const catalog: AnalyticsOffering[] = [
    { id: "wash", name: "Wash", active: true }, { id: "detail", name: "Detail", active: false }, { id: "polish", name: "Polish", active: true },
  ];

  it("offers the catalog, inactive offerings marked, and an offering known only from its bookings", () => {
    show([fact("confirmed", 5000), fact("confirmed", 3000, { serviceId: "old", serviceName: "Retired coat" })], { catalog });
    expect(within(screen.getByLabelText("Offering")).getAllByRole("option").map(option => option.textContent))
      .toEqual(["All offerings", "Detail (inactive)", "Polish", "Retired coat", "Wash"]);
  });

  it("applies to every figure, the state counts and the drill-downs, and Clear filters lets it go", () => {
    show([
      fact("confirmed", 5000), fact("cancelled", 900),
      fact("completed", 3000, { serviceId: "detail", serviceName: "Detail" }), fact("refunded", 700, { serviceId: "detail", serviceName: "Detail" }),
    ], { catalog });
    change(screen.getByLabelText("Offering"), "detail");
    expect(tile("Booked value")).toHaveTextContent("USD 30.00");
    expect(tile("Completed")).toHaveTextContent(/^Completed1/);
    expect(points()).toEqual([["Dec 2026", "USD 30.00"]]);
    expect(offerings()).toEqual([["Detail", "1", "USD 30.00", "Unavailable"]]);
    expect(within(screen.getByRole("list", { name: "Booking records by state" })).getAllByRole("listitem").map(item => spaced(item.textContent)))
      .toEqual(["Completed 1", "Refunded 1"]);
    expect(results()).toHaveTextContent(/^2 booking records in scope · 1 counted in booked value$/);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByLabelText("Offering")).toHaveValue("");
    expect(tile("Booked value")).toHaveTextContent("USD 80.00");
    expect(from()).toHaveFocus();
  });
});

describe("the currency footnote", () => {
  const SHARED = "Measures that cannot be verified are shown as unavailable, never as zero.";
  const NO_CURRENCY = `${SHARED} Mixed currencies are never combined without a supported conversion. ${WORDING.source}`;
  const named = (currency: string) => `${SHARED} Amounts are single-currency values in ${currency}; mixed currencies are never combined without a supported conversion. ${WORDING.source}`;

  it("names the currency of the amounts that are shown, and none when there are no amounts or they are mixed", () => {
    show([
      fact("confirmed", 5000, { currency: "EUR", start: "2026-11-10T12:00:00.000Z" }),
      fact("completed", 7000, { currency: "USD", start: "2026-12-10T12:00:00.000Z" }),
      fact("cancelled", 900, { currency: "JPY", start: "2026-12-11T12:00:00.000Z" }), // not an amount that is shown
    ]);
    expect(footnote()).toBe(NO_CURRENCY); // EUR and USD are both shown

    change(from(), "2026-12-01");
    expect(amounts()).toEqual(["USD 70.00"]);
    expect(footnote()).toBe(named("USD"));

    change(from(), ""); change(to(), "2026-11-30");
    expect(amounts()).toEqual(["EUR 50.00"]);
    expect(footnote()).toBe(named("EUR"));

    change(to(), "2026-10-31");
    expect(amounts()).toEqual([]);
    expect(footnote()).toBe(NO_CURRENCY);
  });

  it("names a currency without minor units as it is shown", () => {
    show([fact("confirmed", 12000, { currency: "JPY" })]);
    expect(amounts()).toEqual(["JPY 12,000"]);
    expect(footnote()).toBe(named("JPY"));
  });
});

describe("amounts in different currencies are never put on one scale", () => {
  it("withholds the monthly chart when one month is all USD and another all EUR, with no combined figure", () => {
    show([
      fact("confirmed", 5000, { currency: "USD", start: "2026-11-10T12:00:00.000Z", serviceId: "n", serviceName: "November offer" }),
      fact("completed", 7000, { currency: "EUR", start: "2026-12-10T12:00:00.000Z", serviceId: "d", serviceName: "December offer" }),
    ]);
    const chart = panel("Booked value by month");
    expect(within(chart).getByText("Chart unavailable")).toBeInTheDocument();
    expect(within(chart).getByText("The period mixes currencies without a supported conversion, so no combined value is shown.")).toBeInTheDocument();
    expect(within(chart).queryByRole("list")).toBeNull(); // no month values
    expect(chart.querySelector(".owp-chart")).toBeNull(); // and no bars
    expect(within(chart).queryByText(/Nov 2026|Dec 2026/)).toBeNull();
    expect(tile("Booked value")).toHaveTextContent("Unavailable (mixed currencies)");
    // 50.00 and 70.00 are each shown in their own currency and never added.
    expect(offerings()).toEqual([
      ["December offer", "1", "EUR 70.00", "Unavailable"],
      ["November offer", "1", "USD 50.00", "Unavailable"],
    ]);
    expect(screen.getByText("Rows reconcile to the metric strip: Unavailable (mixed currencies) across 2 counted bookings in 2 offerings.")).toBeInTheDocument();
    expect(amounts()).toEqual(["EUR 70.00", "USD 50.00"]);
    expect(document.body).not.toHaveTextContent("120.00");

    // Counting completed bookings needs no common currency.
    fireEvent.click(tabs().getByRole("tab", { name: "Completed bookings" }));
    expect(points()).toEqual([["Nov 2026", "0 completed"], ["Dec 2026", "1 completed"]]);
    fireEvent.click(tabs().getByRole("tab", { name: "Booked value" }));

    change(from(), "2026-12-01"); // a period with one currency has a chart again
    expect(points()).toEqual([["Dec 2026", "EUR 70.00"]]);
    expect(within(chart).queryByText("Chart unavailable")).toBeNull();
  });

  it("names each month's value with its formatted amount and currency, never raw minor units, and keeps the bars out of the reading order", () => {
    show([
      fact("confirmed", 75608, { start: "2026-08-10T12:00:00.000Z" }),
      fact("completed", 113068, { start: "2026-09-10T12:00:00.000Z" }),
    ]);
    const chart = panel("Booked value by month");
    const [august, september] = within(within(chart).getByRole("list", { name: /^Booked value by month\./ })).getAllByRole("button");
    expect(august).toHaveAccessibleName(/^Aug 2026 USD\s756\.08$/);
    // The words are apart in the text itself, whatever a browser makes of the layout.
    expect(spaced(august!.textContent)).toBe("Aug 2026 USD 756.08");
    expect(september).toHaveAccessibleName(/^Sep 2026 USD\s1,130\.68$/);
    expect(chart.querySelector(".owp-chart")).toHaveAttribute("aria-hidden", "true");
    expect(document.body.textContent).not.toMatch(/75608|113068/);
  });

  it("draws the chart when a record in another currency is not booked value", () => {
    show([
      fact("confirmed", 5000, { start: "2026-11-10T12:00:00.000Z" }),
      fact("completed", 7000, { start: "2026-12-10T12:00:00.000Z" }),
      fact("refunded", 900, { currency: "EUR", start: "2026-12-11T12:00:00.000Z" }),
    ]);
    expect(points()).toEqual([["Nov 2026", "USD 50.00"], ["Dec 2026", "USD 70.00"]]);
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
  });

  it("shows each offering its own total, withholds one that would mix currencies, and orders a mixed scope by bookings, then name", () => {
    const zeta = { serviceId: "z", serviceName: "Zeta" };
    const mixed = { serviceId: "m", serviceName: "Mixed" };
    show([
      fact("confirmed", 100, zeta), fact("confirmed", 100, zeta), fact("completed", 100, zeta), // most bookings, smallest amount
      fact("confirmed", 900000, { serviceId: "a", serviceName: "Alpha", currency: "EUR" }), // one booking, largest amount
      fact("confirmed", 500, mixed), fact("completed", 700, { ...mixed, currency: "EUR" }),
      fact("confirmed", 800, { serviceId: "b", serviceName: "Beta" }),
      fact("cancelled", 999900, { serviceId: "c", serviceName: "Cancelled only" }),
    ]);
    expect(offerings()).toEqual([
      ["Zeta", "3", "USD 3.00", "Unavailable"],
      ["Mixed", "2", "Unavailable (mixed currencies)", "Unavailable"],
      ["Alpha", "1", "EUR 9,000.00", "Unavailable"],
      ["Beta", "1", "USD 8.00", "Unavailable"],
    ]);
    // 5.00 + 7.00 of the mixed offering is never formed.
    expect(amounts()).toEqual(["USD 3.00", "EUR 9,000.00", "USD 8.00"]);
  });

  it("orders offerings by booked value while every amount is in one currency", () => {
    const zeta = { serviceId: "z", serviceName: "Zeta" };
    show([
      fact("confirmed", 100, zeta), fact("confirmed", 100, zeta), fact("completed", 100, zeta),
      fact("confirmed", 500, { serviceId: "a", serviceName: "Alpha" }),
      fact("confirmed", 800, { serviceId: "b", serviceName: "Beta" }),
    ]);
    expect(offerings().map(([name, , value]) => [name, value])).toEqual([["Beta", "USD 8.00"], ["Alpha", "USD 5.00"], ["Zeta", "USD 3.00"]]);
  });
});

describe("drill-downs", () => {
  const facts = () => [
    fact("confirmed", 5000, { start: "2026-11-10T12:00:00.000Z" }),
    fact("completed", 7000, { start: "2026-12-10T12:00:00.000Z" }),
    fact("confirmed", 2000, { start: "2026-12-12T12:00:00.000Z", serviceId: "polish", serviceName: "Polish" }),
    fact("cancelled", 900, { start: "2026-12-11T12:00:00.000Z" }),
  ];

  it("lists the records behind a month and gives the keyboard back to that month when the selection is cleared", () => {
    show(facts());
    expect(screen.getByText("No data point selected")).toBeInTheDocument();
    const december = screen.getByRole("button", { name: exactly("Dec 2026 USD 90.00") });
    fireEvent.click(december);
    expect(december).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Counted booking records behind Dec 2026")).toBeInTheDocument();
    expect(records()).toEqual([["REF-2", "Thu, Dec 10, 2026", "Completed", "USD 70.00"], ["REF-3", "Sat, Dec 12, 2026", "Confirmed", "USD 20.00"]]);
    expect(within(panel("Matching records")).getByText("2")).toBeInTheDocument();

    const clear = screen.getByRole("button", { name: "Clear selection" });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.getByText("No data point selected")).toBeInTheDocument();
    expect(december).toHaveAttribute("aria-pressed", "false");
    expect(december).toHaveFocus();
  });

  it("lists an offering's records from its row, and a second press lets it go", () => {
    show(facts());
    const wash = screen.getByRole("button", { name: "Show 2 counted booking records for Wash" });
    fireEvent.click(wash);
    expect(screen.getByText("Counted booking records behind Wash")).toBeInTheDocument();
    expect(records().map(([reference]) => reference)).toEqual(["REF-1", "REF-2"]);
    fireEvent.click(wash);
    expect(screen.getByText("No data point selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show 1 counted booking record for Polish" })).toHaveAttribute("aria-pressed", "false");
  });

  it("drills a completed-bookings month to its completed records only", () => {
    show(facts());
    fireEvent.click(tabs().getByRole("tab", { name: "Completed bookings" }));
    expect(screen.getByRole("heading", { name: "Completed bookings by month" })).toBeInTheDocument();
    expect(points()).toEqual([["Nov 2026", "0 completed"], ["Dec 2026", "1 completed"]]);
    fireEvent.click(screen.getByRole("button", { name: "Dec 2026 1 completed" }));
    expect(screen.getByText("Counted booking records behind Dec 2026 (completed only)")).toBeInTheDocument();
    expect(records().map(([reference, , state]) => [reference, state])).toEqual([["REF-2", "Completed"]]);
  });

  it("lets a selection go when the figures it was chosen from change", () => {
    show(facts());
    fireEvent.click(screen.getByRole("button", { name: exactly("Dec 2026 USD 90.00") }));
    change(from(), "0002-12-01"); // a half-typed year: the figures stay, and so does the selection
    expect(records()).toHaveLength(2);
    change(from(), "2026-12-11");
    expect(screen.getByText("No data point selected")).toBeInTheDocument();
  });

  it("opens a record through the drawer the container provides", () => {
    const onOpen = vi.fn();
    show(facts(), { open: { kind: "drawer", onOpen } });
    fireEvent.click(screen.getByRole("button", { name: "Show 2 counted booking records for Wash" }));
    fireEvent.click(screen.getByRole("button", { name: "Open booking REF-2" }));
    expect(onOpen).toHaveBeenCalledWith("booking-2");
    expect(screen.queryByRole("link", { name: "Open booking REF-2" })).toBeNull();
  });

  it("opens a record on its booking page when the container gives a link", () => {
    const bookings = facts();
    function BookingPage() {
      return <h1>Booking page {useParams().bookingId}</h1>;
    }
    render(<MemoryRouter initialEntries={["/analytics"]}>
      <Routes>
        <Route path="/analytics" element={view(bookings, { open: { kind: "link", href: id => `/bookings/${id}` } })} />
        <Route path="/bookings/:bookingId" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: exactly("Dec 2026 USD 90.00") }));
    const link = screen.getByRole("link", { name: "Open booking REF-3" });
    expect(link).toHaveAttribute("href", `/bookings/${bookings[2]!.id}`);
    expect(screen.queryByRole("button", { name: /^Open booking/ })).toBeNull();
    fireEvent.click(link);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(`Booking page ${bookings[2]!.id}`);
  });
});

describe("the measure tabs", () => {
  it("move with the arrow keys, Home and End, keeping one tab in the tab order", () => {
    show([fact("confirmed", 5000)]);
    const [booked, completed, collected, utilization] = tabs().getAllByRole("tab");
    expect(tabs().getAllByRole("tab").map(tab => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    booked!.focus();
    fireEvent.keyDown(booked!, { key: "ArrowRight" });
    expect(completed).toHaveAttribute("aria-selected", "true");
    expect(completed).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Completed bookings");
    fireEvent.keyDown(completed!, { key: "End" });
    expect(utilization).toHaveFocus();
    fireEvent.keyDown(utilization!, { key: "ArrowRight" });
    expect(booked).toHaveFocus();
    fireEvent.keyDown(booked!, { key: "ArrowLeft" });
    expect(utilization).toHaveFocus();
    fireEvent.keyDown(utilization!, { key: "Home" });
    expect(booked).toHaveFocus();
    expect(tabs().getAllByRole("tab").map(tab => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(collected).toHaveAttribute("aria-selected", "false");
    expect(spaced(collected!.textContent)).toBe("Collected Unavailable");
  });

  it("explain an unavailable measure in the container's words, and Show booked value returns to the booked value tab", () => {
    show([fact("confirmed", 5000)]);
    fireEvent.click(tabs().getByRole("tab", { name: /Collected/ }));
    expect(screen.getByRole("heading", { name: "Collected by month" })).toBeInTheDocument();
    expect(screen.getByText("Unsupported metric · Collected")).toBeInTheDocument();
    expect(screen.getByText("Collected is not computed in this test. This measure is never reported as zero.")).toBeInTheDocument();
    fireEvent.click(tabs().getByRole("tab", { name: /Bay utilization/ }));
    expect(screen.getByText("Utilization is not computed in this test. This measure is never reported as zero.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show booked value" }));
    expect(tabs().getByRole("tab", { name: "Booked value" })).toHaveAttribute("aria-selected", "true");
    expect(tabs().getByRole("tab", { name: "Booked value" })).toHaveFocus();
    expect(points()).toEqual([["Dec 2026", "USD 50.00"]]);
  });
});

describe("the words of the container", () => {
  it("are each shown where they belong", () => {
    show([fact("confirmed", 5000), fact("cancelled", 900)], { timezone: "America/Chicago" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Analytics$/);
    expect(screen.getByText("Test scope note.")).toHaveAttribute("role", "note");
    expect(screen.getByText("Test snapshot: Dec 15, 2026, 8:02 AM GMT-6 · 1 counted of 2 booking records in scope.")).toHaveAttribute("role", "note");
    expect(tile("Booked value")).toHaveTextContent("test booked hint");
    expect(tile("Collected")).toHaveTextContent(/^CollectedUnavailablecollected is not computed$/);
    expect(tile("Bay utilization")).toHaveTextContent(/^Bay utilizationUnavailableutilization is not computed$/);
    expect(screen.getByText("Test state subtitle")).toBeInTheDocument();
    for (const definition of ["Booked value: test definition.", "Collected: not computed.", "Utilization: not computed.",
      "Contribution: test definition.", "Records in scope: test definition."]) {
      expect(screen.getByText(definition).tagName).toBe("DD");
    }
    expect(footnote()).toMatch(/Test source sentence\.$/);
  });

  it("add the container's filter help, and name its snapshot when the end date is past it", () => {
    render(<AnalyticsView bookings={[fact("confirmed", 5000)]} catalog={[]} timezone="UTC" now="2026-12-15T14:02:00.000Z"
      rules={STANDING_RULES} wording={{ ...WORDING, filterHelp: "One more test sentence." }} open={{ kind: "drawer", onOpen: () => undefined }} />);
    expect(from()).toHaveAccessibleDescription(`${HELP} One more test sentence.`);
    expect(screen.queryByText(/after the test snapshot/)).toBeNull();
    change(to(), "2026-12-31");
    expect(screen.getByText("The selected end date is after the test snapshot (2026-12-15). Future scheduled bookings may appear, but this snapshot cannot report later changes or outcomes.")).toHaveAttribute("role", "note");
  });
});
