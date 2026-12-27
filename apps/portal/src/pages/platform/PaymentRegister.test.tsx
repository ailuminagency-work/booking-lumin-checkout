import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Money } from "@lumin/contracts";
import { PaymentRegister, type PaymentRow } from "./PaymentRegister";

afterEach(cleanup);
const money = (amount: number, currency: string): Money => ({ amount, currency });
// Two currencies, an unrecognised provider state, and a record with no amount:
// the register must never add currencies together or treat unknown as paid.
const rows: PaymentRow[] = [
  { id: "pay-1", bookingReference: "LMN-001", start: "2026-12-10T15:00:00.000Z", href: "/payments/pay-1", amount: money(5000, "USD"), provider: "mock", state: "succeeded" },
  { id: "pay-2", bookingReference: "LMN-002", start: "2026-12-10T16:00:00.000Z", href: "/payments/pay-2", amount: money(2500, "USD"), provider: "stripe", state: "succeeded" },
  { id: "pay-3", bookingReference: "LMN-003", start: "2026-12-11T09:00:00.000Z", href: "/payments/pay-3", amount: money(7000, "EUR"), provider: "stripe", state: "processing" },
  { id: "pay-4", bookingReference: "LMN-004", start: "2026-12-11T10:00:00.000Z", href: "/payments/pay-4", amount: money(1000, "USD"), provider: "stripe", state: "unknown" },
  { id: "pay-5", bookingReference: "LMN-005", start: "2026-12-11T11:00:00.000Z", href: "/payments/pay-5", provider: "stripe", state: "partially_refunded" },
  { id: "pay-6", bookingReference: "LMN-006", start: "2026-12-11T12:00:00.000Z", href: "/payments/pay-6", provider: "stripe", state: "declined" },
];
function renderRegister(props: Partial<Parameters<typeof PaymentRegister>[0]> = {}, path = "/payments") {
  return render(<MemoryRouter initialEntries={[path]}>
    <PaymentRegister rows={rows} timezone="America/New_York" scope="Fixture booking-linked records." {...props} />
  </MemoryRouter>);
}
const card = (label: string) => screen.getByText(label, { selector: ".payments-metric-label" }).closest("li")!;

it("keeps owner actions and the active tab when embedded in Payments", () => {
  const refresh = vi.fn();
  renderRegister({ embedded: true, refresh, canReview: true, providerSettings: true }, "/payments?tab=transactions&state=processing");
  expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  expect(screen.getByRole("heading", { level: 2, name: "Transactions" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
  expect(refresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Review attention" }));
  expect(screen.getByRole("heading", { name: "Payment attention" })).toHaveFocus();
  expect(screen.getByRole("link", { name: "Add payment processor" })).toHaveAttribute("href", "/settings/payments?add=processor");
  expect(screen.getByRole("link", { name: "Filter to succeeded records" })).toHaveAttribute("href", "/payments?tab=transactions&bucket=collected");
});

it("labels the original processor without exposing arbitrary provider strings as staff or account names", () => {
  renderRegister({ rows: [{ ...rows[0]!, provider: "Jamie Park" }, { ...rows[1]!, provider: "stripe_connect" }] });
  expect(screen.queryByText("Jamie Park")).toBeNull();
  for (const view of [within(screen.getByRole("table")), within(screen.getByRole("list", { name: "Transactions" }))]) {
    expect(view.getByText("Stripe Connect")).toBeVisible();
    expect(view.getByText("Unrecognized processor")).toBeVisible();
  }
});

it("summarises the loaded snapshot per currency and never adds currencies together", () => {
  renderRegister();
  expect(screen.getByRole("heading", { name: "Payment snapshot" })).toBeVisible();
  expect(screen.getByText(/Not a complete ledger, and never net revenue/)).toBeVisible();
  expect(within(card("Collected")).getByText("2")).toBeVisible();
  expect(within(card("Collected")).getByText("USD 75.00")).toBeVisible();
  expect(within(card("Pending")).getByText("1")).toBeVisible();
  expect(within(card("Pending")).getByText("EUR 70.00")).toBeVisible();
  // An unrecognised provider state is not counted as collected.
  expect(within(card("Unknown")).getByText("2")).toBeVisible();
  expect(within(card("Unknown")).getByText("USD 10.00")).toBeVisible();
  expect(within(card("Refunds observed")).getByText("1")).toBeVisible();
  expect(within(card("Refunds observed")).getByText("Amounts unavailable")).toBeVisible();
  expect(within(card("Refunds observed")).getByText(/1 record without a recorded amount/)).toBeVisible();
  expect(screen.queryByText("USD 145.00")).toBeNull();
  expect(screen.queryByText("USD 85.00")).toBeNull();
});

it("drills a metric into the register, replaces the state filter, and clears again", () => {
  renderRegister();
  expect(screen.getByText("6 of 6 payment records")).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Filter to pending records" }));
  expect(screen.getByText("1 of 6 payment records")).toBeVisible();
  expect(screen.getByRole("link", { name: "Stop filtering pending records" })).toHaveAttribute("aria-current", "true");
  expect(within(screen.getByRole("table")).getByText("LMN-003")).toBeVisible();
  expect(within(screen.getByRole("table")).queryByText("LMN-001")).toBeNull();
  // An explicit provider state replaces the group filter instead of contradicting it.
  fireEvent.change(screen.getByLabelText("Provider state"), { target: { value: "unknown" } });
  const table = () => within(screen.getByRole("table"));
  expect(table().getByText("LMN-004")).toBeVisible();
  expect(table().getByText("LMN-006")).toBeVisible();
  expect(screen.getByRole("link", { name: "Filter to succeeded records" })).not.toHaveAttribute("aria-current");
  fireEvent.click(screen.getByRole("link", { name: "Filter to succeeded records" }));
  expect(screen.getByLabelText("Provider state")).toHaveValue("");
  expect(table().getByText("LMN-001")).toBeVisible();
  expect(table().getByText("LMN-002")).toBeVisible();
  expect(screen.getByText("2 of 6 payment records")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByText("6 of 6 payment records")).toBeVisible();
});

it("reviews unknown provider outcomes from the attention panel without offering a refund or export", () => {
  renderRegister();
  expect(screen.getByText("2 records in this snapshot have no verified provider outcome.")).toBeVisible();
  expect(screen.getByText("Current provider connection health is not reported on this screen.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Manage processors" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Add payment processor" })).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "Review 2 unknown provider outcome records" }));
  expect(screen.getByText("2 of 6 payment records")).toBeVisible();
  expect(screen.queryByRole("button", { name: /export|refund|payout|charge/i })).toBeNull();
  expect(screen.queryByRole("link", { name: /^refund/i })).toBeNull();
});

it("links provider settings only when the workspace supports them", () => {
  renderRegister({ providerSettings: true });
  expect(screen.getByRole("link", { name: "Manage processors" })).toHaveAttribute("href", "/settings/payments");
  expect(screen.getByRole("link", { name: "Add payment processor" })).toHaveAttribute("href", "/settings/payments?add=processor");
});

it("keeps an empty snapshot and an unloaded snapshot distinct", () => {
  renderRegister({ rows: [] });
  expect(screen.getByText("No payment records in this snapshot.")).toBeVisible();
  expect(screen.getByText(/No unknown provider outcome is recorded/)).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Payment snapshot" })).toBeNull();
  cleanup();
  renderRegister({ rows: [{ ...rows[0]!, amount: undefined, state: undefined }] });
  expect(screen.queryByRole("heading", { name: "Payment snapshot" })).toBeNull();
  expect(screen.getByRole("table")).toBeVisible();
  expect(screen.getByText("No provider state is recorded for these records, so an unknown outcome cannot be identified here.")).toBeVisible();
  cleanup();
  renderRegister({ rows: undefined });
  expect(screen.queryByRole("heading", { name: "Payment snapshot" })).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByLabelText("Search payments")).toBeNull();
  // Nothing is claimed about a snapshot that was not read: no false absence either.
  expect(screen.queryByText("Unknown provider outcome")).toBeNull();
  expect(screen.queryByText(/No unknown provider outcome is recorded/)).toBeNull();
  expect(screen.getByText("Historical payment attention is unavailable in this workspace.")).toBeVisible();
});

it("reports a snapshot read failure without stale rows", () => {
  const refresh = vi.fn();
  renderRegister({ rows: undefined, status: "Payment records could not be verified. Refresh records to try again.", refresh, loading: false });
  expect(screen.getByRole("alert")).toHaveTextContent("Payment records could not be verified.");
  fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByRole("table")).toBeNull();
});
