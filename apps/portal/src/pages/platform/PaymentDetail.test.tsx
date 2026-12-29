import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PaymentDetail, type PaymentDetailRow } from "./PaymentDetail";

afterEach(cleanup);
const unknown: PaymentDetailRow = {
  id: "pay-4", bookingReference: "LMN-004", start: "2026-12-11T10:00:00.000Z", href: "/payments/pay-4",
  bookingHref: "/bookings/booking-4#payment", amount: { amount: 5000, currency: "USD" }, provider: "stripe", state: "unknown",
};
function renderDetail(row: PaymentDetailRow | undefined, props: Partial<Parameters<typeof PaymentDetail>[0]> = {}, path = "/payments/pay-4") {
  return render(<MemoryRouter initialEntries={[path]}>
    <PaymentDetail paymentId="pay-4" row={row} scope="Staging · booking-linked records only." {...props} />
  </MemoryRouter>);
}

it("preserves filtered navigation, heading focus and refresh when embedded", () => {
  const refresh = vi.fn();
  renderDetail({ ...unknown, state: "processing" }, { embedded: true, refresh }, "/payments/pay-4?tab=transactions&state=processing");
  expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  expect(screen.getByRole("heading", { level: 2, name: "Payment details" })).toHaveFocus();
  expect(screen.getByRole("link", { name: /Back to payments/ })).toHaveAttribute("href", "/payments?tab=transactions&state=processing");
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.getByText(/processing result is not final/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /retry|charge/i })).toBeNull();
});

it("cannot show another payment's facts while the detail route changes", () => {
  renderDetail({ ...unknown, id: "pay-5" });
  expect(screen.getByRole("status")).toHaveTextContent("This payment was not found");
  expect(screen.queryByText("LMN-004")).toBeNull();
  expect(screen.queryByRole("link", { name: "Open related booking" })).toBeNull();
});

it("exposes only read-only refund and payout information without extrapolating from an original payment", () => {
  renderDetail({ ...unknown, state: "partially_refunded" });
  fireEvent.click(screen.getByText("Refund information"));
  fireEvent.click(screen.getByText("Provider payouts"));
  expect(screen.getByText(/Canceling a booking does not issue a refund/)).toBeVisible();
  expect(screen.getByText(/recorded payment amount is the original amount/)).toBeVisible();
  expect(screen.getAllByText(/USD\s50\.00/)).toHaveLength(1);
  expect(screen.getByText(/Payout status, dates and destination are unavailable/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /refund|payout/i })).toBeNull();
  expect(screen.queryByRole("link", { name: /dashboard|payout/i })).toBeNull();
});

it("shows the recorded amount, state and refund authority once, with no refund or retry action", () => {
  renderDetail(unknown);
  expect(screen.getByRole("heading", { name: "Payment record" })).toBeVisible();
  expect(screen.getAllByText(/USD\s50\.00/)).toHaveLength(1);
  expect(screen.getAllByText("Unknown")).toHaveLength(2);
  expect(screen.getByText("Refund authority")).toBeVisible();
  expect(screen.getByText("Not supported on this screen")).toBeVisible();
  expect(screen.getByText("Recorded state: Unknown")).toBeVisible();
  expect(screen.getByText(/do not start another charge to resolve an unknown result/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /refund|export|charge|retry|payout/i })).toBeNull();
  expect(screen.queryByRole("link", { name: /refund|export|charge|retry|payout/i })).toBeNull();
});

it("expands the single recorded observation without inventing provider evidence", () => {
  renderDetail(unknown);
  expect(screen.getByText("Source: Staging · booking-linked records only.")).toBeVisible();
  const summary = screen.getByText("Show observation detail");
  const details = summary.closest("details")!;
  expect(details).not.toHaveAttribute("open");
  fireEvent.click(summary);
  expect(details).toHaveAttribute("open");
  expect(screen.getAllByText("Not included in this record")).toHaveLength(2);
  expect(screen.getByText("Never shown on this screen")).toBeVisible();
  expect(screen.queryByText(/4[0-9]{3} ?[0-9]{4} ?[0-9]{4} ?[0-9]{4}/)).toBeNull();
});

it("links the exact related booking and returns to the filtered register", () => {
  renderDetail(unknown, {}, "/payments/pay-4?state=unknown&bucket=unknown");
  expect(screen.getByRole("link", { name: "Open related booking" })).toHaveAttribute("href", "/bookings/booking-4#payment");
  expect(screen.getByRole("link", { name: /Back to payments/ })).toHaveAttribute("href", "/payments?state=unknown&bucket=unknown");
});

it("states unavailable reconciliation facts instead of implying they were checked", () => {
  renderDetail(unknown);
  expect(screen.getByText("Amount against booking total")).toBeVisible();
  expect(screen.getByText(/Unavailable; the booking total is not part of this record\./)).toBeVisible();
  expect(screen.getByText("Duplicate receipt check")).toBeVisible();
  expect(screen.getByText("Provider timeout")).toBeVisible();
  expect(screen.getByText(/Recorded provider facts only/)).toBeVisible();
});

it("marks an unavailable booking destination and a refunded observation explicitly", () => {
  renderDetail({ ...unknown, bookingHref: undefined, state: "partially_refunded" });
  expect(screen.queryByRole("link", { name: "Open related booking" })).toBeNull();
  expect(screen.getByText("No booking destination is available for this reference in this workspace.")).toBeVisible();
  expect(screen.getByText("Recorded provider state only; amount and receipt are not included.")).toBeVisible();
});

it("refreshes the recorded status without starting a payment and withholds a stale record", () => {
  const refresh = vi.fn();
  renderDetail(unknown, { refresh, loading: true });
  const button = screen.getByRole("button", { name: "Refresh status" });
  expect(button).toBeDisabled();
  cleanup();
  renderDetail(unknown, { refresh, loading: false });
  fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  expect(refresh).toHaveBeenCalledOnce();
  cleanup();
  renderDetail(undefined, { status: "Payment records could not be verified. Refresh records to try again." });
  expect(screen.getByRole("alert")).toHaveTextContent("Payment records could not be verified.");
  expect(screen.queryByRole("heading", { name: "Payment record" })).toBeNull();
  cleanup();
  renderDetail(undefined);
  expect(screen.getByRole("status")).toHaveTextContent("This payment was not found in the current workspace records.");
});

it("compares the recorded amount to booking total plus deposit without certifying settlement", () => {
  renderDetail({ ...unknown, bookingTotal: { amount: 4000, currency: "USD" }, deposit: { amount: 1000, currency: "USD" } });
  expect(screen.getByText("Booking total")).toBeVisible();
  expect(screen.getByText("USD 40.00")).toBeVisible();
  expect(screen.getByText("USD 10.00")).toBeVisible();
  expect(screen.getByText(/Matches recorded booking total plus deposit.*does not establish settlement/)).toBeVisible();
});
it("does not convert currencies or hide a discrepancy", () => {
  renderDetail({ ...unknown, bookingTotal: { amount: 3500, currency: "USD" }, deposit: { amount: 1000, currency: "USD" } });
  expect(screen.getByText(/Recorded amount differs from booking total plus deposit/)).toBeVisible();
  cleanup();
  renderDetail({ ...unknown, bookingTotal: { amount: 4000, currency: "EUR" }, deposit: { amount: 1000, currency: "USD" } });
  expect(screen.getByText(/Unavailable; recorded currencies differ/)).toBeVisible();
});
