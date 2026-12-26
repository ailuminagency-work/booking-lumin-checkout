import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { OwnerOperations, type OperationBooking } from "@lumin/contracts";
import { SettingsError } from "@lumin/runtime-client";
import { createSettingsClient } from "../../../../packages/runtime-client/src/settings";
import { ConnectedAnalytics } from "./ConnectedAnalytics";

// The connected page must not even load the demo store. Each factory only runs if
// something in the page's module graph imports that module.
const demoStore = vi.hoisted(() => ({ loaded: [] as string[] }));
vi.mock("../data/mockTenant", () => { demoStore.loaded.push("data/mockTenant"); return {}; });
vi.mock("../data/api", () => { demoStore.loaded.push("data/api"); return {}; });
vi.mock("../components/PortalProvider", () => { demoStore.loaded.push("components/PortalProvider"); return {}; });
vi.mock("../components/BookingDrawer", () => { demoStore.loaded.push("components/BookingDrawer"); return {}; });

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TENANT = id(1), OTHER_TENANT = id(2), WASH = id(4), DETAIL = id(5);
const PHASE = { confirmed: "UPCOMING", completed: "COMPLETED", cancelled: "CANCELLED", refunded: "CANCELLED" } as const;

type Fixture = {
  state?: OperationBooking["state"]; start?: string; total?: number; currency?: string; deposit?: number;
  paymentState?: string; serviceId?: string; serviceName?: string;
};
let serial = 0;
function booking({
  state = "confirmed", start = "2026-12-10T15:00:00.000Z", total = 5000, currency = "USD", deposit = 0,
  paymentState = "succeeded", serviceId = WASH, serviceName = "Exterior wash",
}: Fixture = {}): OperationBooking {
  const n = ++serial, money = (amount: number) => ({ amount, currency });
  return {
    id: id(1000 + n), reference: `REF-${n}`, revision: 0, state, phase: PHASE[state], actions: ["note"],
    customerId: id(3), customer: { name: "Private fixture", email: "guest@example.test", phone: null },
    serviceId, serviceName, mode: "TIME_SLOT_SERVICE", start, end: new Date(Date.parse(start) + 3_600_000).toISOString(),
    location: "", resourceId: null, resourceName: null, category: null, quantity: 1, answers: [],
    pricing: { lines: [], subtotal: money(total), tax: money(0), deposit: money(deposit), total: money(total) },
    // As the API records it: the original payment covers the total and the deposit.
    paymentState, paymentId: id(2000 + n), provider: "staging_mock", paid: total + deposit, quoteId: id(3000 + n), versionId: id(6),
    pickupAt: null, returnAt: null, startOdometer: null, endOdometer: null, odometer: null, maintenanceAt: null,
    maintenanceDue: false, turnaroundUntil: null, periods: 1, periodMinutes: null, maxPeriods: 1, history: [],
  };
}

/** Parsed with the contract, so every fixture is a snapshot the API could really return. */
function snapshot(bookings: OperationBooking[], extra: Partial<OwnerOperations> = {}): OwnerOperations {
  return OwnerOperations.parse({
    tenantId: TENANT, timezone: "America/New_York", now: "2026-12-15T14:02:00.000Z", receipt: null, leads: [], customers: [],
    services: [], bookings, ...extra,
  });
}

type Read = (tenantId: string) => Promise<OwnerOperations>;
// Every method of the real settings client other than the snapshot read. None of them may ever be called.
const OTHER_METHODS = Object.keys(
  createSettingsClient(undefined, vi.fn<typeof fetch>(), () => ({ generation: 0 }), () => undefined),
).filter(name => name !== "readOwnerOperations");
const standIns: Array<Record<string, ReturnType<typeof vi.fn>>> = [];
/** Answers the reads in order, and carries a spy for every other method of the settings client. */
function reader(...answers: Array<OwnerOperations | Error | Promise<OwnerOperations>>) {
  const readOwnerOperations = vi.fn<Read>(() => Promise.reject(new Error("No answer was prepared for this read.")));
  for (const answer of answers) {
    readOwnerOperations.mockImplementationOnce(() => answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer));
  }
  const others = Object.fromEntries(OTHER_METHODS.map(name => [name, vi.fn()]));
  standIns.push(others);
  const client: { readOwnerOperations: typeof readOwnerOperations } = { ...others, readOwnerOperations };
  return client;
}

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
/** Lets every promise that is already resolved reach the page. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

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
const records = () => cells(within(panel("Matching records")).getByRole("table")).map(row => row.slice(0, 4));
const results = () => document.querySelector(".owp-results > [role]") as HTMLElement;
const states = () => within(screen.getByRole("list", { name: "Booking records by state" })).getAllByRole("listitem").map(item => spaced(item.textContent));
/** Every distinct money figure on the page. */
const amounts = () => [...new Set(spaced(document.body.textContent).match(/[A-Z]{3} -?[\d,]+(?:\.\d+)?/g) ?? [])];
const from = () => screen.getByLabelText("Slot date from");
const to = () => screen.getByLabelText("Slot date to");
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const refresh = () => screen.getByRole("button", { name: "Refresh analytics" });
const loaded = () => screen.findByRole("button", { name: "Refresh analytics" });
/** Nothing that could be read as a measure: no digit, no tile, no "Unavailable". */
const NO_FIGURES = /\d|Unavailable|Booked value|Collected|Completed/;
const INVALID = "Enter a valid date range with the end on or after the start.";

beforeEach(() => { serial = 0; });
afterEach(() => {
  cleanup();
  for (const others of standIns.splice(0)) {
    for (const [name, method] of Object.entries(others)) expect(method, `${name} must never be called by Analytics`).not.toHaveBeenCalled();
  }
  expect(demoStore.loaded).toEqual([]);
});

describe("ConnectedAnalytics", () => {
  it("stands in for every method of the real settings client", () => {
    expect(OTHER_METHODS).toEqual(expect.arrayContaining(["saveOwnerOperation", "previewOwnerMove", "save", "saveCalendar", "saveInventory"]));
    expect(OTHER_METHODS).not.toContain("readOwnerOperations");
  });

  it("shows a status and no figures while the first read is in flight, then renders the snapshot without the demo provider", async () => {
    const first = deferred<OwnerOperations>();
    const client = reader(first.promise);
    render(<ConnectedAnalytics client={client} tenantId={TENANT} />); // no PortalProvider and no router around it

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Analytics$/);
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
    expect(screen.queryByRole("button")).toBeNull();
    expect(client.readOwnerOperations.mock.calls).toEqual([[TENANT]]);

    first.resolve(snapshot([booking({ total: 5000 }), booking({ state: "completed", total: 7000 })]));
    // It signals busy with aria-disabled, never with disabled, so toBeEnabled() could not fail here.
    expect(await loaded()).toHaveAttribute("aria-disabled", "false");
    expect(screen.getAllByRole("heading", { level: 1 }).map(heading => heading.textContent)).toEqual(["Analytics"]);
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
    expect(tile("Completed")).toHaveTextContent(/^Completed1/);
    expect(screen.getByText("Snapshot as of Dec 15, 2026, 9:02 AM GMT-5")).toHaveAttribute("role", "status");
    expect(screen.getByText("Operations snapshot: Dec 15, 2026, 9:02 AM GMT-5 · 2 counted of 2 booking records in scope.")).toHaveAttribute("role", "note");
    // The first answer does not move the keyboard.
    expect(document.body).toHaveFocus();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("says what the figures are computed from, which bookings that is, and that it is no financial report", async () => {
    render(<ConnectedAnalytics client={reader(snapshot([booking()]))} tenantId={TENANT} />);
    await loaded();
    const note = screen.getByText(/^Computed in this browser/);
    expect(note).toHaveAttribute("role", "note");
    expect(note).toHaveTextContent("Computed in this browser from the bookings in the current operations snapshot.");
    expect(note).toHaveTextContent("every booking made through your published website booking journey that is confirmed, completed, cancelled or refunded, with no date window and no row limit");
    expect(note).toHaveTextContent("earlier bookings made outside that journey are not in it");
    expect(note).toHaveTextContent("Booked value counts confirmed and completed bookings only.");
    expect(note).toHaveTextContent("This is not a financial report.");
    expect(document.body).not.toHaveTextContent(/demo/i);
  });

  it("counts confirmed and completed bookings in booked value, which equals the sum of their priced totals", async () => {
    render(<MemoryRouter><ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ state: "confirmed", total: 5000 }), booking({ state: "completed", total: 7000 }),
      booking({ state: "cancelled", total: 11000 }), booking({ state: "refunded", total: 13000 }),
    ]))} /></MemoryRouter>);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
    expect(tile("Booked value")).toHaveTextContent("priced totals of confirmed and completed bookings in scope");
    expect(points()).toEqual([["Dec 2026", "USD 120.00"]]);
    expect(offerings()).toEqual([["Exterior wash", "2", "USD 120.00", "Unavailable"]]);
    expect(results()).toHaveTextContent(/^4 booking records in scope · 2 counted in booked value$/);
    expect(tile("Completed")).toHaveTextContent(/^Completed1/);
    // The state panel counts all four, and says the two that are left out of booked value.
    expect(states()).toEqual(["Confirmed 1", "Completed 1", "Cancelled 1", "Refunded 1"]);
    expect(screen.getByText("State counts, not money. Cancelled and refunded bookings are listed here and excluded from booked value.")).toBeInTheDocument();
    expect(screen.getByText("Priced totals of confirmed and completed bookings whose slot falls in scope; cancelled and refunded bookings are excluded. Booked value is not collected money.").tagName).toBe("DD");
    // The records behind the month are the two that stand.
    fireEvent.click(screen.getByRole("button", { name: /^Dec 2026 USD\s120\.00$/ }));
    expect(records().map(([reference, , state, total]) => [reference, state, total])).toEqual([["REF-1", "Confirmed", "USD 50.00"], ["REF-2", "Completed", "USD 70.00"]]);
    // The cancelled 110.00 and the refunded 130.00 are in the snapshot and in no figure.
    expect(amounts()).toEqual(["USD 120.00", "USD 50.00", "USD 70.00"]);
  });

  it("uses words that are true for the snapshot: it never mentions drafts, payments awaited or failed", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ state: "confirmed" }), booking({ state: "completed" }), booking({ state: "cancelled" }), booking({ state: "refunded" }),
    ]))} />);
    await loaded();
    expect(screen.getByText("Every booking in scope: confirmed, completed, cancelled or refunded")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/draft|pending|awaiting|failed/i);
    // Nothing on the page says a measure is missing for good, or offers what the snapshot cannot do.
    expect(document.body.textContent).not.toMatch(/not available|export/i);
  });

  it("never adds or charts different currencies together", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ total: 5000, currency: "USD", start: "2026-11-10T15:00:00.000Z", serviceId: WASH, serviceName: "Exterior wash" }),
      booking({ total: 7000, currency: "EUR", start: "2026-12-10T15:00:00.000Z", serviceId: DETAIL, serviceName: "Full detail" }),
    ]))} />);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("Unavailable (mixed currencies)");
    const chart = panel("Booked value by month");
    expect(within(chart).getByText("Chart unavailable")).toBeInTheDocument();
    expect(chart.querySelector(".owp-chart")).toBeNull();
    expect(within(chart).queryByRole("list")).toBeNull();
    expect(offerings()).toEqual([
      ["Exterior wash", "1", "USD 50.00", "Unavailable"],
      ["Full detail", "1", "EUR 70.00", "Unavailable"],
    ]);
    expect(amounts()).toEqual(["USD 50.00", "EUR 70.00"]);
    expect(document.body).not.toHaveTextContent("120.00");
    expect(screen.getByText(/never as zero/)).not.toHaveTextContent(/single-currency|USD|EUR/);
  });

  it("names in the footnote the currency of the snapshot's counted bookings", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ total: 5000, currency: "EUR" }), booking({ total: 900, currency: "USD", state: "refunded" }),
    ]))} />);
    await loaded();
    expect(screen.getByText(/never as zero/)).toHaveTextContent(
      "Measures that cannot be verified are shown as unavailable, never as zero. Amounts are single-currency values in EUR; mixed currencies "
      + "are never combined without a supported conversion. Figures come from one operations snapshot and change only when Refresh analytics reads it again.");
  });

  it("groups months and filters dates in the business timezone, not in UTC, and keeps its figures through an invalid range", async () => {
    // Line Islands time is UTC+14. Both slots start on Nov 30 in UTC; there, one of them is already Dec 1.
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ total: 5000, start: "2026-11-30T10:30:00.000Z" }), // 12:30 AM on Dec 1 in Kiritimati
      booking({ total: 7000, start: "2026-11-30T09:30:00.000Z", state: "completed" }), // 11:30 PM on Nov 30 in Kiritimati
    ], { timezone: "Pacific/Kiritimati" }))} />);
    await loaded();
    expect(screen.getByText(/^Scheduled slot dates in Pacific\/Kiritimati, not payment dates\./)).toBeInTheDocument();
    expect(points()).toEqual([["Nov 2026", "USD 70.00"], ["Dec 2026", "USD 50.00"]]);

    change(from(), "2026-12-01");
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");
    expect(results()).toHaveTextContent(/^1 booking record in scope · 1 counted in booked value$/);
    expect(points()).toEqual([["Dec 2026", "USD 50.00"]]);

    change(from(), ""); change(to(), "2026-11-30");
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    expect(points()).toEqual([["Nov 2026", "USD 70.00"]]);

    change(from(), "2026-11-30"); change(to(), "2026-12-01"); // inclusive at both ends
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
    change(to(), "2026-11-29"); // the end before the start: the figures stay, and one polite status says so
    expect(results()).toHaveAttribute("role", "status");
    expect(results()).toHaveTextContent(`${INVALID} Still showing Nov 30, 2026 to Dec 1, 2026: 2 booking records in scope · 2 counted in booked value`);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
    expect(to()).toHaveAttribute("aria-invalid", "true");

    change(to(), ""); change(from(), "0002-11-30"); // a year typed in part
    expect(results()).toHaveTextContent(`${INVALID} Still showing dates from Nov 30, 2026: 2 booking records in scope · 2 counted in booked value`);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tile("Booked value")).toHaveTextContent("USD 120.00");
  });

  it("filters by offering from the snapshot's catalog and gives the keyboard to the first filter when the filters are cleared", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ serviceId: WASH, total: 5000 }), booking({ serviceId: DETAIL, serviceName: "Full detail", total: 3000, state: "completed" }),
    ], { services: [{ id: WASH, name: "Exterior wash", active: true, website: null }, { id: DETAIL, name: "Full detail", active: false, website: null }] }))} />);
    await loaded();
    expect(within(screen.getByLabelText("Offering")).getAllByRole("option").map(option => option.textContent))
      .toEqual(["All offerings", "Exterior wash", "Full detail (inactive)"]);
    change(screen.getByLabelText("Offering"), DETAIL);
    expect(tile("Booked value")).toHaveTextContent("USD 30.00");
    expect(offerings()).toEqual([["Full detail", "1", "USD 30.00", "Unavailable"]]);
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(from()).toHaveFocus();
    expect(tile("Booked value")).toHaveTextContent("USD 80.00");
  });

  it("keeps Collected and utilization unavailable even though the payments in the snapshot succeeded", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ total: 5000, deposit: 2000, paymentState: "succeeded" }),
      booking({ total: 5000, deposit: 2000, paymentState: "succeeded", state: "completed" }),
    ]))} />);
    await loaded();
    expect(tile("Collected")).toHaveTextContent(/^CollectedUnavailableno verified net-of-refunds total in the snapshot$/);
    expect(tile("Bay utilization")).toHaveTextContent(/^Bay utilizationUnavailableresource capacity is not in the snapshot$/);
    expect(offerings()).toEqual([["Exterior wash", "2", "USD 100.00", "Unavailable"]]);
    // Each payment was 70.00, the total and the deposit. Neither that nor 140.00 is shown as money collected.
    expect(amounts()).toEqual(["USD 100.00"]);
    expect(document.body).not.toHaveTextContent(/70\.00|140\.00/);
    expect(screen.getByText(/^Money captured by a payment provider, net of refunds\. Unavailable: the snapshot carries each booking's original payment amount and recorded payment state, but no verified net-of-refunds total, so those amounts are not added up here\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^Booked time as a share of resource capacity\. Unavailable: the snapshot has booked slots but no resource capacity or opening hours to measure them against\.$/)).toBeInTheDocument();

    const measures = within(screen.getByRole("tablist", { name: "Chart measure" }));
    fireEvent.click(measures.getByRole("tab", { name: /Collected/ }));
    expect(screen.getByText("The snapshot carries each booking's original payment amount and recorded payment state, but no verified net-of-refunds total, so captured money is not added up here. This measure is never reported as zero.")).toBeInTheDocument();
    fireEvent.click(measures.getByRole("tab", { name: /Bay utilization/ }));
    expect(screen.getByText("The snapshot has booked slots but no resource capacity or opening hours to measure them against, so occupancy cannot be computed. This measure is never reported as zero.")).toBeInTheDocument();
    expect(amounts()).toEqual(["USD 100.00"]);
  });

  it("labels an offering with its current catalog name, or else the name recorded with its bookings", async () => {
    render(<ConnectedAnalytics tenantId={TENANT} client={reader(snapshot([
      booking({ serviceId: WASH, serviceName: "Wash, as it was called last month", total: 5000 }),
      booking({ serviceId: WASH, serviceName: "Wash, as it was called last year", total: 5000 }),
      booking({ serviceId: DETAIL, serviceName: "Retired detail", total: 3000 }),
    ], { services: [{ id: WASH, name: "Exterior wash", active: true, website: null }] }))} />);
    await loaded();
    expect(offerings()).toEqual([
      ["Exterior wash", "2", "USD 100.00", "Unavailable"],
      ["Retired detail", "1", "USD 30.00", "Unavailable"],
    ]);
    expect(within(screen.getByLabelText("Offering")).getAllByRole("option").map(option => option.textContent))
      .toEqual(["All offerings", "Exterior wash", "Retired detail"]);
  });

  it("opens a record behind a figure on its booking page, without reading the snapshot again", async () => {
    const client = reader(snapshot([
      booking({ total: 5000, start: "2026-11-10T15:00:00.000Z" }), booking({ total: 7000, state: "completed" }), booking({ state: "cancelled" }),
    ]));
    function BookingPage() {
      return <h1>Booking {useParams().bookingId}</h1>;
    }
    render(<MemoryRouter initialEntries={["/analytics"]}><Routes>
      <Route path="/analytics" element={<ConnectedAnalytics client={client} tenantId={TENANT} />} />
      <Route path="/bookings/:bookingId" element={<BookingPage />} />
    </Routes></MemoryRouter>);
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 counted booking records for Exterior wash" }));
    expect(records().map(([reference]) => reference)).toEqual(["REF-1", "REF-2"]);
    const link = screen.getByRole("link", { name: "Open booking REF-2" });
    expect(link).toHaveAttribute("href", `/bookings/${id(1002)}`);
    fireEvent.click(link);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(`Booking ${id(1002)}`);
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("anchors inclusive date shortcuts to the business day across DST and retains the offering filter", async () => {
    const client = reader(snapshot([
      booking({ start: "2026-03-02T04:59:00.000Z", total: 2000 }),
      booking({ start: "2026-03-02T05:00:00.000Z", total: 5000 }),
      booking({ start: "2026-03-09T03:59:00.000Z", total: 1200 }),
      booking({ start: "2026-03-09T04:00:00.000Z", total: 9500 }),
      booking({ start: "2026-03-08T15:00:00.000Z", total: 8500, serviceId: DETAIL, serviceName: "Detail" }),
    ], { now: "2026-03-09T03:59:30.000Z" }));
    render(<ConnectedAnalytics tenantId={TENANT} client={client} />);
    await loaded();
    change(screen.getByLabelText("Offering"), WASH);
    fireEvent.click(screen.getByRole("button", { name: "Last 7 days" }));
    expect(from()).toHaveValue("2026-03-02");
    expect(to()).toHaveValue("2026-03-08");
    expect(points()).toEqual([["Mar 2026", "USD 62.00"]]);
    expect(states()).toEqual(["Confirmed 2"]);
    fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
    expect(from()).toHaveValue("2026-02-07");
    expect(offerings()).toEqual([["Exterior wash", "3", "USD 82.00", "Unavailable"]]);
    fireEvent.click(screen.getByRole("button", { name: "All dates" }));
    expect(from()).toHaveValue("");
    expect(to()).toHaveValue("");
    expect(tile("Booked value")).toHaveTextContent("USD 177.00");
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("opens cancelled records from their state without adding them to booked value", async () => {
    const client = reader(snapshot([booking({ state: "cancelled", total: 9000 }), booking({ total: 7000 })]));
    render(<MemoryRouter><ConnectedAnalytics tenantId={TENANT} client={client} /></MemoryRouter>);
    await loaded();
    const state = screen.getByRole("button", { name: "Cancelled 1" });
    fireEvent.click(state);
    expect(state).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Matching records" })).toHaveFocus();
    expect(records()).toEqual([["REF-1", "Thu, Dec 10, 2026", "Cancelled", "USD 90.00"]]);
    expect(screen.getByRole("link", { name: "Open booking REF-1" })).toHaveAttribute("href", `/bookings/${id(1001)}`);
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    expect(points()).toEqual([["Dec 2026", "USD 70.00"]]);
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(state).toHaveFocus();
    expect(screen.queryByText("REF-1")).toBeNull();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("withdraws every figure when a later read fails, reads again on Retry, and keeps the keyboard on the control that carries on", async () => {
    const client = reader(snapshot([booking({ total: 5000 })]), new Error("offline"), snapshot([booking({ total: 9000 })]));
    render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");

    refresh().focus();
    fireEvent.click(refresh());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Analytics could not be verified");
    expect(alert).toHaveTextContent("No figures are shown.");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Analytics$/);
    expect(screen.queryByRole("button", { name: "Refresh analytics" })).toBeNull();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
    // Refresh analytics left with the figures; the keyboard is on Retry, not on the page body.
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(client.readOwnerOperations.mock.calls).toEqual([[TENANT], [TENANT], [TENANT]]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
    await waitFor(() => expect(tile("Booked value")).toHaveTextContent("USD 90.00"));
    expect(document.body).not.toHaveTextContent("50.00");
    await waitFor(() => expect(refresh()).toHaveFocus());
  });

  it.each([
    ["an expired session", new SettingsError("session"), "An active business owner session is required to read the operations snapshot."],
    ["a missing owner role", new SettingsError("forbidden"), "An active business owner session is required to read the operations snapshot."],
    ["a workspace without the snapshot", new SettingsError("unsupported"), "The operations snapshot is unavailable in this workspace."],
    ["an unreachable service", new SettingsError("dependency"), "The operations snapshot could not be read, or it did not match this business."],
    ["an unexpected error", new Error("boom"), "The operations snapshot could not be read, or it did not match this business."],
  ])("says analytics could not be verified after %s on the first read", async (_name, error, reason) => {
    render(<ConnectedAnalytics client={reader(error)} tenantId={TENANT} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Analytics could not be verified");
    expect(alert).toHaveTextContent(`${reason} No figures are shown.`);
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    // Nobody asked for this read, so the keyboard stays where it was.
    expect(document.body).toHaveFocus();
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
  });

  it("treats a read that throws instead of rejecting as a failed read", async () => {
    const client = { readOwnerOperations: vi.fn<Read>(() => { throw new Error("not even a promise"); }) };
    render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics could not be verified");
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("treats a snapshot of another business as a failed read", async () => {
    const client = reader(snapshot([booking({ total: 5000 })], { tenantId: OTHER_TENANT }));
    render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Analytics could not be verified");
    expect(alert).toHaveTextContent("The operations snapshot could not be read, or it did not match this business.");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("treats a snapshot whose timezone cannot be used as a failed read, not as UTC", async () => {
    const unusable = { ...snapshot([booking({ total: 5000 })]), timezone: "Not/A_Zone" };
    render(<ConnectedAnalytics client={reader(unusable)} tenantId={TENANT} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics could not be verified");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
  });

  it("accepts the same business written in another letter case", async () => {
    const business = "abcdef00-0000-4000-8000-000000000001";
    render(<ConnectedAnalytics client={reader(snapshot([booking({ total: 5000 })], { tenantId: business }))} tenantId={business.toUpperCase()} />);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");
  });

  it("shows nothing of the previous business while the next one is being read, however early its answer arrives", async () => {
    const forFirst = deferred<OwnerOperations>(), forSecond = deferred<OwnerOperations>();
    const client = reader(forFirst.promise, forSecond.promise);
    const view = render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    view.rerender(<ConnectedAnalytics client={client} tenantId={OTHER_TENANT} />);
    expect(client.readOwnerOperations.mock.calls).toEqual([[TENANT], [OTHER_TENANT]]);

    forFirst.resolve(snapshot([booking({ total: 5000 })]));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);

    forSecond.resolve(snapshot([booking({ total: 7000 })], { tenantId: OTHER_TENANT }));
    await waitFor(() => expect(tile("Booked value")).toHaveTextContent("USD 70.00"));
    expect(document.body).not.toHaveTextContent("50.00");
  });

  it("ignores a response for the previous business that arrives late", async () => {
    const forFirst = deferred<OwnerOperations>(), forSecond = deferred<OwnerOperations>();
    const client = reader(forFirst.promise, forSecond.promise);
    const view = render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    view.rerender(<ConnectedAnalytics client={client} tenantId={OTHER_TENANT} />);
    forSecond.resolve(snapshot([booking({ total: 7000 })], { tenantId: OTHER_TENANT }));
    await waitFor(() => expect(tile("Booked value")).toHaveTextContent("USD 70.00"));

    forFirst.resolve(snapshot([booking({ total: 5000 })])); // the first business answers after all
    await settle();
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    expect(amounts()).toEqual(["USD 70.00"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
  });

  it("withdraws the figures at once when the business changes", async () => {
    const forSecond = deferred<OwnerOperations>();
    const client = reader(snapshot([booking({ total: 5000 })]), forSecond.promise);
    const view = render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");

    view.rerender(<ConnectedAnalytics client={client} tenantId={OTHER_TENANT} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
    expect(document.body.textContent).not.toMatch(NO_FIGURES);
    forSecond.resolve(snapshot([], { tenantId: OTHER_TENANT }));
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("No counted bookings");
  });

  it("ignores the answer to a read that a newer read has replaced", async () => {
    const older = deferred<OwnerOperations>(), newer = deferred<OwnerOperations>();
    const before = reader(older.promise), after = reader(newer.promise);
    const view = render(<ConnectedAnalytics client={before} tenantId={TENANT} />);
    view.rerender(<ConnectedAnalytics client={after} tenantId={TENANT} />);
    expect(before.readOwnerOperations).toHaveBeenCalledTimes(1);
    expect(after.readOwnerOperations).toHaveBeenCalledTimes(1);

    newer.resolve(snapshot([booking({ total: 7000 })]));
    await waitFor(() => expect(tile("Booked value")).toHaveTextContent("USD 70.00"));
    older.reject(new Error("the replaced read failed")); // neither its failure nor its data may land
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
  });

  it("reads exactly once more on Refresh analytics, keeping the verified figures and the filters meanwhile", async () => {
    const next = deferred<OwnerOperations>();
    const client = reader(
      snapshot([booking({ total: 5000, start: "2026-12-10T15:00:00.000Z" }), booking({ total: 7000, start: "2026-12-20T15:00:00.000Z" })]),
      next.promise,
    );
    render(<ConnectedAnalytics client={client} tenantId={TENANT} />);
    await loaded();
    change(from(), "2026-12-15");
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);

    refresh().focus();
    fireEvent.click(refresh());
    expect(client.readOwnerOperations.mock.calls).toEqual([[TENANT], [TENANT]]);
    // Busy, but still where the keyboard is.
    expect(refresh()).toHaveAttribute("aria-disabled", "true");
    expect(refresh()).toHaveFocus();
    // The earlier snapshot stays, and says of which moment it is.
    expect(screen.getByText("Refreshing analytics… Still showing the snapshot as of Dec 15, 2026, 9:02 AM GMT-5")).toHaveAttribute("role", "status");
    expect(tile("Booked value")).toHaveTextContent("USD 70.00");
    fireEvent.click(refresh()); // a second read cannot be started while one is in flight
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);

    next.resolve(snapshot([
      booking({ total: 9000, start: "2026-12-21T15:00:00.000Z" }), booking({ total: 1000, start: "2026-12-01T15:00:00.000Z" }),
    ], { now: "2026-12-15T15:30:00.000Z" }));
    await waitFor(() => expect(tile("Booked value")).toHaveTextContent("USD 90.00"));
    expect(from()).toHaveValue("2026-12-15");
    expect(refresh()).toHaveAttribute("aria-disabled", "false");
    expect(refresh()).toHaveFocus();
    expect(screen.getByText("Snapshot as of Dec 15, 2026, 10:30 AM GMT-5")).toBeInTheDocument();
    expect(screen.getByText(/^Operations snapshot: Dec 15, 2026, 10:30 AM GMT-5 · 1 counted of 1 booking record in scope\.$/)).toBeInTheDocument();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
  });

  it("only ever sends GET requests for the snapshot when given the real settings client", async () => {
    let status = 200;
    const data = snapshot([booking({ total: 5000 })]);
    const transport = vi.fn<typeof fetch>(async () => status === 200 ? Response.json({ ok: true, data }) : new Response(null, { status }));
    const settings = createSettingsClient("https://api.example.test", transport, () => ({ token: "synthetic", generation: 1 }), () => undefined);
    render(<ConnectedAnalytics client={settings} tenantId={TENANT} />);
    await loaded();
    expect(tile("Booked value")).toHaveTextContent("USD 50.00");
    fireEvent.click(refresh());
    await waitFor(() => expect(refresh()).toHaveAttribute("aria-disabled", "false"));
    status = 503;
    fireEvent.click(refresh());
    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics could not be verified");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics could not be verified");

    expect(transport).toHaveBeenCalledTimes(4);
    for (const [input, init] of transport.mock.calls) {
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe("https://api.example.test/api/owner-operations");
      expect([...url.searchParams]).toEqual([["tenantId", TENANT]]);
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
    }
  });
});
