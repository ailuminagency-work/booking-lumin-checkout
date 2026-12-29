import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BookingRecord, Slot } from "@lumin/contracts";
import { simpleService, TENANT_ID } from "../config/demoTenant";
import * as engines from "../engines";
import { checkoutDayIsFull, resetCheckoutDayBookingMemory } from "../lib/dailyAvailability";
import { dateKeyInTz } from "../lib/datetime";
import { WizardControls } from "../components/WizardControls";
import { CheckoutProvider, createFreshState, emptySelection, useCheckout } from "../state/checkout";
import { SlotPicker } from "./SlotPicker";
import { Payment } from "./Payment";
import { Confirmation } from "./Confirmation";

const first: Slot = { start: "2030-02-04T16:00:00.000Z", end: "2030-02-04T17:00:00.000Z", remainingCapacity: 1 };
const second: Slot = { ...first, start: "2030-02-05T16:00:00.000Z", end: "2030-02-05T17:00:00.000Z" };
const later: Slot = { ...first, start: "2030-02-06T16:00:00.000Z", end: "2030-02-06T17:00:00.000Z" };
function Probe() {
  const { state } = useCheckout();
  return <output data-testid="checkout-state">{JSON.stringify({ step: state.step, slot: state.slot })}</output>;
}
function ConditionalSlotStep() {
  const { state } = useCheckout();
  return <>{state.step === "slot" ? <SlotPicker /> : <p>Customer details</p>}<WizardControls /><Probe /></>;
}
function PaymentOrReceipt() {
  const { state } = useCheckout();
  return state.step === "confirmation" ? <Confirmation /> : <Payment />;
}
afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetCheckoutDayBookingMemory();
});

describe("checkout recovery", () => {
  it.each([false, true])("blocks Continue during delayed availability, then honors checked slot validity=%s", async valid => {
    let finish!: () => void;
    vi.spyOn(engines, "listExistingHolds").mockImplementation(() => new Promise(resolve => { finish = () => resolve([]); }));
    vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue(valid ? [first] : []);
    render(<CheckoutProvider initialState={{ ...createFreshState(), step: "slot", selection: emptySelection(simpleService.id), slot: first }}><ConditionalSlotStep /></CheckoutProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(JSON.parse(screen.getByTestId("checkout-state").textContent!).step).toBe("slot");
    await act(async () => finish());
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(JSON.parse(screen.getByTestId("checkout-state").textContent!)).toEqual(valid ? { step: "summary", slot: first } : { step: "slot", slot: null });
  });

  it("clears the previous day's hidden slot when choosing another date", async () => {
    vi.spyOn(engines, "listExistingHolds").mockResolvedValue([]);
    vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue([first, second]);
    render(<CheckoutProvider initialState={{ ...createFreshState(), step: "slot", selection: emptySelection(simpleService.id), slot: first }}><SlotPicker /><WizardControls /><Probe /></CheckoutProvider>);
    const dates = await screen.findByRole("group", { name: "Choose a date" });
    fireEvent.click(within(dates).getAllByRole("button")[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(JSON.parse(screen.getByTestId("checkout-state").textContent!)).toEqual({ step: "slot", slot: null });
    expect(screen.getByRole("alert")).toHaveTextContent(/choose a time/i);
    fireEvent.click(within(screen.getByRole("group", { name: "Choose a start time" })).getByRole("button"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(JSON.parse(screen.getByTestId("checkout-state").textContent!)).toEqual({ step: "summary", slot: second });
  });

  it("distinguishes a failed availability check from an empty calendar and can retry", async () => {
    vi.spyOn(engines, "listExistingHolds").mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue([]);
    vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue([first]);
    render(<CheckoutProvider initialState={{ ...createFreshState(), step: "slot", selection: emptySelection(simpleService.id) }}><ConditionalSlotStep /></CheckoutProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Availability could not be checked");
    expect(screen.queryByText("No times available")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry availability" }));
    expect(await screen.findByRole("group", { name: "Choose a start time" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears a restored slot that refreshed availability no longer contains", async () => {
    vi.spyOn(engines, "listExistingHolds").mockResolvedValue([]);
    vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue([]);
    render(<CheckoutProvider initialState={{ ...createFreshState(), step: "slot", selection: emptySelection(simpleService.id), slot: first }}><SlotPicker /><WizardControls /><Probe /></CheckoutProvider>);
    await screen.findByText("No times available");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(JSON.parse(screen.getByTestId("checkout-state").textContent!)).toEqual({ step: "slot", slot: null });
  });

  it("offers a working retry after booking preparation fails without a booking", async () => {
    const create = vi.spyOn(engines.bookingEngine, "createBooking").mockRejectedValue(new Error("temporary failure"));
    render(<CheckoutProvider initialState={{ ...createFreshState(), step: "payment", selection: emptySelection(simpleService.id), slot: first, customer: { name: "Test", email: "test@example.test" } }}><Payment /></CheckoutProvider>);
    const retry = await screen.findByRole("button", { name: "Retry payment setup" });
    fireEvent.click(retry);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Retry payment setup" })).toBeEnabled();
  });

  it("retires the failed demo reservation and shows only the verified replacement on retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-02-01T15:00:00Z"));
      const state = createFreshState();
      const attempts = () => engines.bookingEngine.listBookings(TENANT_ID)
        .filter(b => b.idempotencyKey === state.idempotencyKey);
      render(<CheckoutProvider initialState={{ ...state, step: "payment", selection: emptySelection(simpleService.id),
        slot: first, customer: { name: "Test", email: "test@example.test" } }}><PaymentOrReceipt /></CheckoutProvider>);
      const decline = await screen.findByRole("button", { name: "Simulate failure" });
      const pending = attempts()[0]!;
      expect(pending.state).toBe("pending_payment");
      expect(screen.getByText(pending.reference)).toBeVisible();
      fireEvent.click(decline);
      expect(await screen.findByText(/no longer reserved/i)).toBeVisible();
      expect(attempts()[0]?.state).toBe("failed");
      expect(screen.queryByText(/is reserved/)).toBeNull();
      expect(screen.queryByText(pending.reference)).toBeNull();
      expect(await engines.listExistingHolds()).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: /^Pay / }));
      expect(await screen.findByRole("heading", { name: "Booking confirmed" })).toBeVisible();
      expect(attempts()).toHaveLength(1);
      const replacement = attempts()[0]!;
      expect(replacement.id).not.toBe(pending.id);
      expect(replacement.reference).not.toBe(pending.reference);
      expect(replacement.state).toBe("confirmed");
      expect(screen.queryByText(pending.reference)).toBeNull();
      expect(screen.getByText(replacement.reference)).toBeVisible();
      expect(await engines.listExistingHolds()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the daily count when a declined click follows a payment the provider already accepted", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-02-01T15:00:00Z"));
      document.cookie = `booking-lumin-demo-daily-availability=${encodeURIComponent(JSON.stringify({
        limits: { "Standard Consultation": 1 },
        booked: {},
      }))}; Path=/`;
      const state = createFreshState();
      render(<CheckoutProvider initialState={{ ...state, step: "payment", selection: emptySelection(simpleService.id),
        slot: later, customer: { name: "Test", email: "test@example.test" } }}><PaymentOrReceipt /></CheckoutProvider>);
      const decline = await screen.findByRole("button", { name: "Simulate failure" });
      const pending = engines.bookingEngine.listBookings(TENANT_ID)
        .find(booking => booking.idempotencyKey === state.idempotencyKey);
      expect(pending?.state).toBe("pending_payment");
      const day = dateKeyInTz(later.start, "America/Chicago");
      expect(checkoutDayIsFull(simpleService, day)).toBe(true);
      const intentId = engines.bookingEngine.intentIdForBooking(pending!.id);
      expect(intentId).toBeTruthy();
      await Promise.resolve(engines.paymentProvider.completePayment(intentId!, "succeeded"));
      fireEvent.click(decline);
      expect(await screen.findByRole("heading", { name: "Booking confirmed" })).toBeVisible();
      expect(engines.bookingEngine.getBooking(pending!.id)?.state).toBe("confirmed");
      // A later checkout visit reads the cookie after the in-memory engine is gone.
      vi.spyOn(engines.bookingEngine, "listBookings").mockReturnValue([]);
      expect(checkoutDayIsFull(simpleService, day)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("includes the deposit in the receipt's paid amount, matching the payment button", () => {
    const state = createFreshState();
    const booking: BookingRecord = { id: "11111111-1111-4111-8111-111111111111", tenantId: TENANT_ID, reference: "LMN-TEST01", state: "confirmed", selection: emptySelection(simpleService.id), pricing: { lines: [], subtotal: { amount: 10000, currency: "USD" }, tax: { amount: 0, currency: "USD" }, deposit: { amount: 2500, currency: "USD" }, total: { amount: 10000, currency: "USD" } }, slotStart: first.start, slotEnd: first.end, customer: { name: "Test", email: "test@example.test" }, paymentId: "22222222-2222-4222-8222-222222222222", idempotencyKey: state.idempotencyKey, createdAt: first.start, updatedAt: first.start };
    render(<CheckoutProvider initialState={{ ...state, step: "confirmation", booking }}><Confirmation /></CheckoutProvider>);
    expect(screen.getByText("Paid").parentElement).toHaveTextContent("$125.00");
  });
});
