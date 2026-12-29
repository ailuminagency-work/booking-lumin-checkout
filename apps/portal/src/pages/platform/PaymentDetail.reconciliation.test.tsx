import { afterEach, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PaymentDetail, type PaymentDetailRow } from "./PaymentDetail";

afterEach(cleanup);
const usd = (amount: number) => ({ amount, currency: "USD" });
const row: PaymentDetailRow = {
  id: "pay-7", bookingReference: "LMN-007", start: "2026-12-11T10:00:00.000Z", href: "/payments/pay-7",
  amount: usd(5000), provider: "stripe", state: "succeeded",
};
function view(detail?: PaymentDetailRow, status?: string) {
  return <MemoryRouter><PaymentDetail paymentId="pay-7" row={detail} status={status} scope="Fixture" /></MemoryRouter>;
}
const against = () => screen.getByText("Amount against booking total").nextElementSibling!.textContent;
/** jsdom, like a browser, reports an opened or closed details element with a toggle event after the click. */
const toggled = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

const byConstruction = "This snapshot only lists a payment whose recorded amount is its booking's total plus deposit, "
  + "whatever the payment's state, so this is a breakdown of that amount, not a separate check.";

it("breaks the recorded amount down into the booking total and deposit, and never presents it as a check that passed", () => {
  // The owner operations snapshot only lists a payment whose amount is total plus deposit, so every listed payment
  // reaches this screen with amounts that add up, whatever its state.
  for (const state of ["succeeded", "failed", "refunded", "processing"]) {
    render(view({ ...row, state, pricing: { total: usd(5000), deposit: usd(0) } }));
    expect(against()).toBe(`The booking total, with no deposit. ${byConstruction}`);
    expect(against()).not.toMatch(/match|differ|verified|passed/i);
    // Without a deposit no figure is repeated: the recorded amount is shown once.
    expect(screen.getAllByText(/USD\s50\.00/)).toHaveLength(1);
    cleanup();
  }
  render(view({ ...row, state: "failed", pricing: { total: usd(4000), deposit: usd(1000) } }));
  expect(against()).toMatch(new RegExp(`^The booking total of USD\\s40\\.00 plus the deposit of USD\\s10\\.00\\. ${byConstruction}$`));
  expect(against()).not.toMatch(/match|differ|verified|passed/i);
});

it("shows no breakdown that does not add up to the recorded amount", () => {
  render(view({ ...row, pricing: { total: usd(6000), deposit: usd(0) } }));
  expect(against()).toBe("Unavailable; the booking total and deposit in this record do not make up the recorded amount.");
  expect(screen.queryByText(/USD\s60\.00/)).toBeNull();
});

it("never adds across currencies, names the part in another currency, and says when there is nothing to break down", () => {
  render(view({ ...row, pricing: { total: { amount: 5000, currency: "EUR" }, deposit: { amount: 0, currency: "EUR" } } }));
  expect(against()).toBe("Unavailable; the booking total and deposit are recorded in EUR and the payment in USD.");
  cleanup();
  render(view({ ...row, pricing: { total: { amount: 5000, currency: "EUR" }, deposit: usd(0) } }));
  expect(against()).toBe("Unavailable; the booking total is recorded in EUR and the payment in USD.");
  cleanup();
  // Only the deposit differs: it is the deposit's currency that is named.
  render(view({ ...row, pricing: { total: usd(4000), deposit: { amount: 1000, currency: "EUR" } } }));
  expect(against()).toBe("Unavailable; the deposit is recorded in EUR and the payment in USD.");
  cleanup();
  render(view({ ...row, pricing: { total: { amount: 4000, currency: "GBP" }, deposit: { amount: 1000, currency: "EUR" } } }));
  expect(against()).toBe("Unavailable; the booking total is recorded in GBP, the deposit in EUR and the payment in USD.");
  cleanup();
  render(view({ ...row, amount: undefined, pricing: { total: usd(5000), deposit: usd(0) } }));
  expect(against()).toBe("Unavailable; no amount is recorded for this payment.");
  cleanup();
  render(view(row));
  expect(against()).toBe("Unavailable; the booking total is not part of this record.");
});

it("labels the observation detail by what activating it does next", async () => {
  const { rerender } = render(view(row));
  const summary = screen.getByText("Show observation detail");
  fireEvent.click(summary);
  await toggled();
  expect(summary.closest("details")).toHaveAttribute("open");
  expect(summary).toHaveTextContent("Hide observation detail");
  fireEvent.click(summary);
  await toggled();
  expect(summary.closest("details")).not.toHaveAttribute("open");
  expect(summary).toHaveTextContent("Show observation detail");
  // A record that goes away on a failed refresh and comes back starts closed, with the matching label.
  fireEvent.click(summary);
  await toggled();
  rerender(view(undefined, "Payment records could not be verified. Refresh records to try again."));
  rerender(view(row));
  const fresh = screen.getByText("Show observation detail");
  expect(fresh.closest("details")).not.toHaveAttribute("open");
});
