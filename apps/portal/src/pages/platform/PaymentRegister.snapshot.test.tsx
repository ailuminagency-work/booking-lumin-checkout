import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { OperationBooking, OwnerOperations } from "@lumin/contracts";
import { ConnectedPayments, type PaymentsClient } from "../../connected/ConnectedPayments";
import { PaymentRegister, type PaymentRow } from "./PaymentRegister";

afterEach(cleanup);

// Records shaped exactly as the owner-operations snapshot delivers them: every booking carries a provider
// state and `paid`, the payment's original amount. Nothing in the read model says how much was refunded.
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tenant = id(1);
function booking(n: number, paymentState: string, paid: number, currency = "USD"): OperationBooking {
  const money = (amount: number) => ({ amount, currency });
  return {
    id: id(10 + n), reference: `Fixture ${n}`, revision: 0, state: "confirmed", phase: "UPCOMING", actions: [],
    customerId: id(3), customer: { name: "Private fixture", email: "guest@example.test", phone: null },
    serviceId: id(4), serviceName: "Fixture offering", mode: "TIME_SLOT_SERVICE", start: "2026-12-11T01:00:00.000Z", end: "2026-12-11T02:00:00.000Z",
    location: "", resourceId: null, resourceName: null, category: null, quantity: 1, answers: [],
    pricing: { lines: [], subtotal: money(paid), tax: money(0), deposit: money(0), total: money(paid) },
    paymentState, paymentId: id(20 + n), provider: "mock", paid, quoteId: id(5), versionId: id(6),
    pickupAt: null, returnAt: null, startOdometer: null, endOdometer: null, odometer: null, maintenanceAt: null, maintenanceDue: false,
    turnaroundUntil: null, periods: 1, periodMinutes: null, maxPeriods: 1, history: [],
  };
}
const snapshot = (bookings: OperationBooking[]): OwnerOperations => ({
  tenantId: tenant, timezone: "America/New_York", now: "2026-12-11T02:00:00.000Z", receipt: null, leads: [], customers: [], services: [], bookings,
});
/** Eight records: one succeeded, two pending in two currencies, two failed, one unknown, a partial and a full refund. */
const eight = snapshot([
  booking(1, "succeeded", 5000), booking(2, "requires_payment", 5000), booking(3, "processing", 5000, "EUR"),
  booking(4, "failed", 5000), booking(5, "failed", 12000), booking(6, "unknown", 4000),
  booking(7, "partially_refunded", 10000), booking(8, "refunded", 3000),
]);
function renderConnected(read: () => Promise<OwnerOperations>, role = "BUSINESS_OWNER", productionOwner = false) {
  const client = { authContextRevision: () => 0, readPaymentAttention: vi.fn(), settings: { readOwnerOperations: vi.fn(read) } } as unknown as PaymentsClient;
  const payments = <ConnectedPayments client={client} tenantId={tenant} role={role} productionOwner={productionOwner} recordsEnabled attentionEnabled={false} acknowledgmentEnabled={false} />;
  render(<MemoryRouter initialEntries={["/payments"]}><Routes>
    <Route path="/payments" element={payments} />
    <Route path="/payments/:paymentId" element={payments} />
  </Routes></MemoryRouter>);
}
const card = (label: string) => within(screen.getByText(label, { selector: ".payments-metric-label" }).closest("li")!);
const count = (label: string) => Number(card(label).getByText(/^\d+$/).textContent);
const groups = ["Collected", "Pending", "Failed", "Unknown", "Refunds observed"];
const attention = () => screen.getByRole("complementary", { name: "Payment attention" });

describe("payment snapshot from connected records", () => {
  it.each([false, true])("labels the payment source for productionOwner=%s without claiming live processing", async productionOwner => {
    renderConnected(async () => eight, "BUSINESS_OWNER", productionOwner);
    await screen.findByText("8 of 8 payment records");
    expect(screen.getByText(productionOwner ? /^Website booking payments only/ : /^Staging · booking-linked/)).toBeVisible();
    if (productionOwner) expect(screen.queryByText(/Staging|Test environment|Live payments/)).toBeNull();
  });
  it("counts refunded records without presenting their original charges as refunds", async () => {
    renderConnected(async () => eight);
    await screen.findByText("8 of 8 payment records");
    const refunds = card("Refunds observed");
    expect(refunds.getByText("2")).toBeVisible();
    expect(refunds.getByText("Amounts unavailable")).toBeVisible();
    const details = screen.getByRole("button", { name:"Payment metric definitions" });
    expect(details).toHaveAttribute("aria-expanded","false");
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded","true");
    expect(refunds.getByText(/Refunded amounts are not in this snapshot, so no total is shown/)).toBeVisible();
    expect(refunds.getByText(/No refund is ever initiated from this screen/)).toBeVisible();
    // USD 100.00 + USD 30.00 are the original charges of the two refunded payments: never a refund figure.
    expect(refunds.queryByText(/USD/)).toBeNull();
    expect(screen.queryByText(/USD\s130\.00/)).toBeNull();
    // Each record still shows its own recorded amount in the register.
    const table = within(screen.getByRole("table"));
    expect(table.getByText(/USD\s100\.00/)).toBeVisible();
    expect(table.getByText(/USD\s30\.00/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /refund/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /^refund/i })).toBeNull();
  });

  it("adds up to the stated record count, failed payments included, and keeps currencies apart", async () => {
    renderConnected(async () => eight);
    await screen.findByText("8 of 8 payment records");
    expect(screen.getByText(/across the 8 booking-linked records in this snapshot\. Not a complete ledger/)).toBeVisible();
    expect(groups.map(count)).toEqual([1, 2, 2, 1, 2]);
    expect(groups.map(count).reduce((sum, value) => sum + value)).toBe(8);
    expect(card("Failed").getByText(/^USD\s170\.00$/)).toBeVisible();
    expect(card("Failed").getByRole("link", { name: "Filter to failed records" })).toBeVisible();
    // Two currencies in one group are listed side by side, never added.
    expect(card("Pending").getByText(/^USD\s50\.00 · EUR\s50\.00$/)).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Filter to failed records" }));
    expect(screen.getByText("2 of 8 payment records")).toBeVisible();
  });

  it("shows an empty group as a plain zero without a warning, an amount or a filter", async () => {
    renderConnected(async () => snapshot([booking(1, "succeeded", 5000), booking(2, "succeeded", 2500)]));
    await screen.findByText("2 of 2 payment records");
    expect(card("Collected").getByText(/^USD\s75\.00$/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", {name:"Payment metric definitions"}));
    for (const [label, records] of [["Pending", "pending records"], ["Failed", "failed records"], ["Unknown", "unknown-outcome records"], ["Refunds observed", "refunded records"]]) {
      const empty = card(label!);
      expect(empty.getByText("0")).toBeVisible();
      expect(empty.getByText(`No ${records} in this snapshot.`)).toBeVisible();
      expect(empty.queryByText("Amounts unavailable")).toBeNull();
      expect(empty.queryByRole("link")).toBeNull();
    }
    expect(screen.queryByText(/Refresh before any further action/)).toBeNull();
    expect(within(attention()).getByText("No unknown provider outcome is recorded in this snapshot.")).toBeVisible();
  });
});

describe("payment attention without a snapshot", () => {
  const silent = () => {
    expect(within(attention()).queryByText("Unknown provider outcome")).toBeNull();
    expect(within(attention()).queryByText(/snapshot/)).toBeNull();
    // The provider connection row does not depend on the records and stays.
    expect(within(attention()).getByText("Provider connection")).toBeVisible();
  };

  it("says nothing about the snapshot while it loads, after a failed read, or without access to the records", async () => {
    renderConnected(() => new Promise<OwnerOperations>(() => {}));
    expect(screen.getByRole("status")).toHaveTextContent("Loading payment records…");
    silent();
    cleanup();
    renderConnected(async () => { throw new Error("offline"); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Payment records could not be verified.");
    silent();
    cleanup();
    renderConnected(async () => eight, "BUSINESS_STAFF");
    expect(screen.getByText("Booking-linked payment records are unavailable in this workspace.")).toBeVisible();
    silent();
  });

  it("does not report an all-clear for records that carry no provider state", () => {
    const local: PaymentRow[] = [
      { id: "pay-1", bookingReference: "LMN-001", start: "2026-12-10T15:00:00.000Z", href: "/payments/pay-1" },
      { id: "pay-2", bookingReference: "LMN-002", start: "2026-12-11T15:00:00.000Z", href: "/payments/pay-2" },
    ];
    render(<MemoryRouter initialEntries={["/payments"]}><PaymentRegister rows={local} timezone="America/New_York" scope="Local demo" /></MemoryRouter>);
    expect(within(attention()).getByText("No provider state is recorded for these records, so an unknown outcome cannot be identified here.")).toBeVisible();
    expect(screen.queryByText("No unknown provider outcome is recorded in this snapshot.")).toBeNull();
    cleanup();
    render(<MemoryRouter initialEntries={["/payments"]}><PaymentRegister rows={[]} timezone="America/New_York" scope="Empty" /></MemoryRouter>);
    expect(within(attention()).getByText("No unknown provider outcome is recorded in this snapshot.")).toBeVisible();
  });
});

describe("snapshot and review links", () => {
  const rows: PaymentRow[] = [
    { id: "pay-1", bookingReference: "LMN-001", start: "2026-12-10T15:00:00.000Z", href: "/payments/pay-1", amount: { amount: 5000, currency: "USD" }, provider: "mock", state: "succeeded" },
    { id: "pay-2", bookingReference: "LMN-002", start: "2026-12-11T15:00:00.000Z", href: "/payments/pay-2", amount: { amount: 5000, currency: "USD" }, provider: "mock", state: "failed" },
    { id: "pay-3", bookingReference: "LMN-003", start: "2026-12-12T15:00:00.000Z", href: "/payments/pay-3", amount: { amount: 4000, currency: "USD" }, provider: "mock", state: "unknown" },
  ];
  let seen: string[] = [];
  function Probe() {
    const location = useLocation(), navigate = useNavigate();
    useEffect(() => { seen.push(location.pathname + location.search); }, [location]);
    return <p>
      <button type="button" onClick={() => navigate(-1)}>test back</button>
      <button type="button" onClick={() => navigate(`/payments${location.search}&view=compact`, { replace: true })}>test add a view parameter</button>
    </p>;
  }
  function renderLinks(entries: string[], register: PaymentRow[] = rows) {
    seen = [];
    render(<MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/payments" element={<PaymentRegister rows={register} timezone="America/New_York" scope="Fixture" />} />
        <Route path="*" element={<h1>Somewhere else</h1>} />
      </Routes>
      <Probe />
    </MemoryRouter>);
  }
  const result = () => document.querySelector(".payments-results p")!.textContent;

  it("replace the history entry, like every other filter change", () => {
    renderLinks(["/elsewhere", "/payments"]);
    fireEvent.click(screen.getByRole("link", { name: "Filter to failed records" }));
    fireEvent.click(screen.getByRole("link", { name: "Filter to succeeded records" }));
    fireEvent.click(screen.getByRole("link", { name: "Stop filtering succeeded records" }));
    fireEvent.click(screen.getByRole("link", { name: "Review 1 unknown provider outcome record" }));
    expect(seen.at(-1)).toBe("/payments?bucket=unknown");
    expect(result()).toBe("1 of 3 payment records");
    fireEvent.click(screen.getByRole("button", { name: "test back" }));
    expect(screen.getByRole("heading", { name: "Somewhere else" })).toBeVisible();
  });

  it("Review shows the records it counts, whatever search, dates or state were set", () => {
    renderLinks(["/payments?search=LMN-001&from=2026-12-10&to=2026-12-10&state=succeeded&view=compact"]);
    expect(result()).toBe("1 of 3 payment records");
    fireEvent.click(screen.getByRole("link", { name: "Review 1 unknown provider outcome record" }));
    // Parameters this screen does not own are kept.
    expect(seen.at(-1)).toBe("/payments?view=compact&bucket=unknown");
    expect(result()).toBe("1 of 3 payment records");
    expect(within(screen.getByRole("table")).getByText("LMN-003")).toBeVisible();
    for (const name of ["Search payments", "Provider state", "Booking date from", "Booking date to"]) expect(screen.getByLabelText(name)).toHaveValue("");
  });

  it("a group link keeps the search and dates it is combined with", () => {
    renderLinks(["/payments?search=LMN&to=2026-12-11"]);
    fireEvent.click(screen.getByRole("link", { name: "Filter to failed records" }));
    expect(seen.at(-1)).toBe("/payments?search=LMN&to=2026-12-11&bucket=failed");
    expect(result()).toBe("1 of 3 payment records");
    expect(screen.getByLabelText("Search payments")).toHaveValue("LMN");
  });

  it("builds each link on the URL as it is now, after a navigation that changed no filter", () => {
    renderLinks(["/payments?bucket=failed"]);
    expect(screen.getByRole("link", { name: "Filter to succeeded records" })).toHaveAttribute("href", "/payments?bucket=collected");
    fireEvent.click(screen.getByRole("button", { name: "test add a view parameter" }));
    expect(seen.at(-1)).toBe("/payments?bucket=failed&view=compact");
    expect(screen.getByRole("link", { name: "Filter to succeeded records" })).toHaveAttribute("href", "/payments?bucket=collected&view=compact");
    expect(screen.getByRole("link", { name: "Stop filtering failed records" })).toHaveAttribute("href", "/payments?view=compact");
    expect(screen.getByRole("link", { name: "Review 1 unknown provider outcome record" })).toHaveAttribute("href", "/payments?bucket=unknown&view=compact");
  });

  it("ignores a group key it does not know, and one that no record can match", () => {
    renderLinks(["/payments?bucket=nonsense"]);
    expect(result()).toBe("3 of 3 payment records");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    cleanup();
    // Records without any provider state have no snapshot and no groups: a group in the URL filters nothing.
    renderLinks(["/payments?bucket=collected"], rows.map(({ state: _state, amount: _amount, ...row }) => row));
    expect(screen.queryByRole("heading", { name: "Payment snapshot" })).toBeNull();
    expect(result()).toBe("3 of 3 payment records");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  // A group with no records keeps its "Stop filtering" link only while it is the active filter. When the filter goes,
  // the link goes with it: if it had focus, focus moves to the group's label, never to the page body.
  const groupLabel = (label: string) => screen.getByText(label, { selector: ".payments-metric-label" });
  const withoutFailed = rows.filter(row => row.state !== "failed");

  it("moves focus to an empty group's label when its Stop filtering link is activated", () => {
    renderLinks(["/payments?bucket=failed"], withoutFailed);
    expect(result()).toBe("No payments match these filters.");
    const stop = screen.getByRole("link", { name: "Stop filtering failed records" });
    stop.focus();
    fireEvent.click(stop);

    expect(seen.at(-1)).toBe("/payments");
    expect(result()).toBe("2 of 2 payment records");
    expect(screen.queryByRole("link", { name: /failed records/ })).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(groupLabel("Failed")).toHaveFocus();
    // The label is announced with its count and why the group is empty, not as a bare word.
    expect(groupLabel("Failed")).toHaveAccessibleDescription(/^0 No failed .+ in this snapshot\.$/);
    // The label takes focus only from code: like an empty group's missing link, it is not in the tab order.
    expect(groupLabel("Failed")).toHaveAttribute("tabindex", "-1");
  });

  it("moves focus to that label when Back takes the filter away while the link has focus", () => {
    renderLinks(["/payments", "/payments?bucket=failed"], withoutFailed);
    screen.getByRole("link", { name: "Stop filtering failed records" }).focus();
    // fireEvent leaves focus on the link, as Alt+Left would.
    fireEvent.click(screen.getByRole("button", { name: "test back" }));

    expect(seen.at(-1)).toBe("/payments");
    expect(screen.queryByRole("link", { name: /failed records/ })).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(groupLabel("Failed")).toHaveFocus();
  });

  it("leaves focus where it is when the group's link stays or focus has already moved on", () => {
    renderLinks(["/payments?bucket=failed"]);
    // A group with records keeps its link: stopping the filter changes only its words.
    const stop = screen.getByRole("link", { name: "Stop filtering failed records" });
    stop.focus();
    fireEvent.click(stop);
    expect(screen.getByRole("link", { name: "Filter to failed records" })).toHaveFocus();
    cleanup();

    renderLinks(["/payments?bucket=failed"], withoutFailed);
    screen.getByRole("link", { name: "Stop filtering failed records" }).focus();
    const search = screen.getByRole("searchbox", { name: "Search payments" });
    search.focus();
    // A provider state replaces the group filter and takes the empty group's link away; focus stays in the search field.
    fireEvent.change(screen.getByRole("combobox", { name: "Provider state" }), { target: { value: "succeeded" } });
    expect(screen.queryByRole("link", { name: /failed records/ })).toBeNull();
    expect(search).toHaveFocus();
  });
});

describe("focus after the refreshed records leave the filtered group empty", () => {
  it("moves focus to the Unknown label when Stop filtering is activated after the outcome was resolved", async () => {
    let resolved = false;
    // The unknown outcome (record 6) has since been recorded as succeeded.
    const settled = snapshot([booking(1, "succeeded", 5000), booking(6, "succeeded", 4000)]);
    renderConnected(async () => (resolved ? settled : eight));
    await screen.findByText("8 of 8 payment records");
    fireEvent.click(screen.getByRole("link", { name: "Filter to unknown-outcome records" }));
    expect(screen.getByText("1 of 8 payment records")).toBeVisible();

    resolved = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
    await screen.findByText("No payments match these filters.");
    expect(card("Unknown").getByText("0")).toBeVisible();
    const stop = screen.getByRole("link", { name: "Stop filtering unknown-outcome records" });
    stop.focus();
    fireEvent.click(stop);

    expect(screen.getByText("2 of 2 payment records")).toBeVisible();
    expect(card("Unknown").queryByRole("link")).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(screen.getByText("Unknown", { selector: ".payments-metric-label" })).toHaveFocus();
  });
});

it("opens the entire snapshot card, then the booking, matching customer, state and local booking day", async () => {
  renderConnected(async () => ({ ...eight, customers: [{ id: id(3), name: "Fixture", email: "customer@example.test", phone: null }] }));
  await screen.findByText("8 of 8 payment records");
  const pending = card("Pending").getByRole("link", { name: "Filter to pending records" });
  expect(pending).toHaveAccessibleDescription(/2 USD\s50\.00 · EUR\s50\.00/);
  fireEvent.click(within(pending).getByText("2"));
  expect(screen.getByRole("heading", { name: "Transactions" })).toHaveFocus();
  expect(screen.getByText("Filtered to pending records")).toBeVisible();
  const table = within(screen.getByRole("table"));
  expect(table.getByRole("link", { name: "Open booking Fixture 3" })).toHaveAttribute("href", `/bookings/${id(13)}#payment`);
  fireEvent.click(table.getByRole("link", { name: "Open payment information for Fixture 3" }));
  expect(await screen.findByRole("link", { name: "Open customer profile" })).toHaveAttribute("href", `/customers/${id(3)}`);
  expect(screen.getByText(/a breakdown of that amount, not a separate check/)).toBeVisible();
  expect(screen.getByRole("link", { name: /Back to payments/ })).toHaveAttribute("href", "/payments?bucket=pending");
  expect(screen.getByRole("link", { name: /same booking date/ })).toHaveAttribute("href", "/payments?from=2026-12-10&to=2026-12-10");
  fireEvent.click(screen.getByRole("link", { name: /this provider state/ }));
  expect(await screen.findByText("1 of 8 payment records")).toBeVisible();
  expect(screen.getByLabelText("Provider state")).toHaveValue("processing");
  expect(within(screen.getByRole("table")).getByText("Fixture 3")).toBeVisible();
});

it("keeps unrelated URL options on clearing filters and moves attention review into the register", () => {
  const rows: PaymentRow[] = [{ id: "pay-1", bookingReference: "LMN-001", start: "2026-12-10T15:00:00.000Z", href: "/payments/pay-1", state: "unknown" }];
  render(<MemoryRouter initialEntries={["/payments?view=compact&search=none"]}>
    <PaymentRegister rows={rows} timezone="America/New_York" scope="Fixture" />
  </MemoryRouter>);
  fireEvent.click(screen.getByRole("link", { name: "Review 1 unknown provider outcome record" }));
  expect(screen.getByRole("heading", { name: "Transactions" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByRole("link", { name: "Filter to unknown-outcome records" })).toHaveAttribute("href", "/payments?view=compact&bucket=unknown");
});

it("keeps bookings with shared payment references distinct and never guesses which one to show", async () => {
  const first = booking(1, "succeeded", 1000);
  const second = { ...booking(2, "processing", 1000), paymentId: first.paymentId };
  renderConnected(async () => snapshot([first, second]));
  await screen.findByText("2 of 2 payment records");
  const table = within(screen.getByRole("table"));
  for (const row of [first, second]) {
    expect(table.getByRole("link", { name: "Open booking " + row.reference })).toHaveAttribute("href", "/bookings/" + row.id + "#payment");
  }
  fireEvent.click(table.getByRole("link", { name: "Open payment information for Fixture 2" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The payment could not be matched to a single booking.");
  expect(screen.queryByRole("link", { name: "Open related booking" })).toBeNull();
});
