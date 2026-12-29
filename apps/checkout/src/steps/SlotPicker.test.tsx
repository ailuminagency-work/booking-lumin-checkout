import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BookingRecord, Slot } from "@lumin/contracts";
import { carDetailingService, simpleService, TENANT_ID } from "../config/demoTenant";
import * as engines from "../engines";
import * as resources from "../lib/resources";
import {
  CheckoutProvider,
  createFreshState,
  emptySelection,
  useCheckout,
  type CheckoutState,
} from "../state/checkout";
import { SlotPicker } from "./SlotPicker";

/** Three hourly times on one tenant-local day: Mon, Feb 4 2030, 10 AM to 1 PM CST. */
const ten: Slot = { start: "2030-02-04T16:00:00.000Z", end: "2030-02-04T17:00:00.000Z", remainingCapacity: 1 };
const eleven: Slot = { start: "2030-02-04T17:00:00.000Z", end: "2030-02-04T18:00:00.000Z", remainingCapacity: 1 };
const noon: Slot = { start: "2030-02-04T18:00:00.000Z", end: "2030-02-04T19:00:00.000Z", remainingCapacity: 1 };
/** One time in the following month: Mon, Mar 4 2030, 10 AM CST. */
const march: Slot = { start: "2030-03-04T16:00:00.000Z", end: "2030-03-04T17:00:00.000Z", remainingCapacity: 1 };

function Probe() {
  const { state } = useCheckout();
  return (
    <>
      <output data-testid="chosen-slot">{state.slot ? state.slot.start : "none"}</output>
      <output data-testid="booking">{state.booking ? state.booking.reference : "none"}</output>
      <output data-testid="idempotency-key">{state.idempotencyKey}</output>
    </>
  );
}

/** The pending booking the Payment step prepares for a chosen time. */
function preparedBooking(state: CheckoutState, slot: Slot): BookingRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    tenantId: TENANT_ID,
    reference: "LMN-HOLD01",
    state: "pending_payment",
    selection: state.selection!,
    pricing: {
      lines: [],
      subtotal: { amount: 7500, currency: "USD" },
      tax: { amount: 0, currency: "USD" },
      deposit: { amount: 0, currency: "USD" },
      total: { amount: 7500, currency: "USD" },
    },
    slotStart: slot.start,
    slotEnd: slot.end,
    customer: { name: "Test", email: "test@example.test" },
    paymentId: null,
    idempotencyKey: state.idempotencyKey,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
  };
}

function renderSlotStep(
  serviceId: string,
  slots: Slot[],
  chosen: Slot | null = null,
  { booked = false }: { booked?: boolean } = {},
): CheckoutState {
  vi.spyOn(engines, "listExistingHolds").mockResolvedValue([]);
  vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue(slots);
  const initialState: CheckoutState = {
    ...createFreshState(),
    step: "slot",
    selection: emptySelection(serviceId),
    slot: chosen,
  };
  if (booked && chosen) initialState.booking = preparedBooking(initialState, chosen);
  render(
    <CheckoutProvider initialState={initialState}>
      <SlotPicker />
      <Probe />
    </CheckoutProvider>,
  );
  return initialState;
}

/** Make the resource check refuse exactly the given start times. */
function blockTimes(...starts: string[]) {
  vi.spyOn(resources, "resourceStatusForSlot").mockImplementation((_serviceId, slot) => {
    const blocked = starts.includes(slot.start);
    return {
      resourceBacked: true,
      satisfiable: !blocked,
      remaining: blocked ? 0 : 2,
      capacity: 2,
      resourceName: "Detailing bay",
      shortfalls: [],
    };
  });
}

const timeButtons = () =>
  within(screen.getByRole("group", { name: "Choose a start time" })).getAllByRole("button");
const dayButtons = () =>
  within(screen.getByRole("group", { name: "Choose a date" })).getAllByRole("button");
const arrow = (name: "Next month" | "Previous month") => screen.getByRole("button", { name });

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
});

describe("SlotPicker — daily availability", () => {
  it("blocks another checkout booking on a day that has reached the portal count", async () => {
    document.cookie = `booking-lumin-demo-daily-availability=${encodeURIComponent(
      JSON.stringify({
        limits: { "car-detailing": 1 },
        booked: { [`${carDetailingService.id}:2030-02-04`]: 1 },
      }),
    )}; Path=/`;
    renderSlotStep(carDetailingService.id, [ten, eleven, march]);

    expect(await screen.findByRole("alert")).toHaveTextContent("This service is fully booked for that day.");
    expect(screen.getByText("No times available on this day")).toBeVisible();
    for (const button of timeButtons()) expect(button).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getByRole("button", { name: "Mon, Mar 4" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("1 time available")).toBeVisible();
  });
});

describe("SlotPicker — times available count", () => {
  it("counts only the times a customer can select when the resource check blocks one", async () => {
    blockTimes(ten.start);
    renderSlotStep(carDetailingService.id, [ten, eleven, noon]);

    expect(await screen.findByText("2 times available")).toBeVisible();
    expect(screen.queryByText("3 times available")).toBeNull();
    // The blocked time is still listed, but disabled and marked unavailable.
    const [first, second, third] = timeButtons();
    expect(first).toBeDisabled();
    expect(first).toHaveClass("unavailable");
    expect(second).toBeEnabled();
    expect(third).toBeEnabled();
  });

  it("uses the singular when exactly one time is left", async () => {
    blockTimes(ten.start, noon.start);
    renderSlotStep(carDetailingService.id, [ten, eleven, noon]);

    expect(await screen.findByText("1 time available")).toBeVisible();
    expect(timeButtons().filter((button) => !(button as HTMLButtonElement).disabled)).toHaveLength(1);
  });

  it("says none are available when the demo's seeded resource holds block every near time", async () => {
    // No stub here: the real resource picture holds both detailing bays for the
    // next ~20 hours, so any time starting in the next few hours is blocked.
    const inHours = (hours: number): Slot => ({
      start: new Date(Date.now() + hours * 3_600_000).toISOString(),
      end: new Date(Date.now() + (hours + 1) * 3_600_000).toISOString(),
      remainingCapacity: 1,
    });
    renderSlotStep(carDetailingService.id, [inHours(2), inHours(3)]);

    expect(await screen.findByText("No times available on this day")).toBeVisible();
    expect(screen.queryByText(/^\d+ times? available$/)).toBeNull();
    for (const button of timeButtons()) expect(button).toBeDisabled();
  });

  it("still counts every time for a service with no resource requirement", async () => {
    renderSlotStep(simpleService.id, [ten, eleven, noon]);

    expect(await screen.findByText("3 times available")).toBeVisible();
    for (const button of timeButtons()) expect(button).toBeEnabled();
  });
});

describe("SlotPicker — month arrows", () => {
  it("change only the month on show; the selected day's times stay and say which day they are for", async () => {
    renderSlotStep(simpleService.id, [ten, eleven, march]);

    expect(await screen.findByText("February 2030")).toBeVisible();
    expect(screen.getByText("Times on Mon, Feb 4")).toBeVisible();
    expect(screen.getByText("2 times available")).toBeVisible();
    expect(dayButtons()[0]).toHaveAccessibleName("Mon, Feb 4");
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(arrow("Next month"));

    // The calendar shows March, where nothing is selected...
    expect(screen.getByText("March 2030")).toBeVisible();
    const days = dayButtons();
    expect(days).toHaveLength(1);
    expect(days[0]).toHaveAccessibleName("Mon, Mar 4");
    expect(days[0]).toHaveAttribute("aria-pressed", "false");
    // ...and the times under it are still those of Feb 4, which they name.
    expect(screen.getByText("Times on Mon, Feb 4")).toBeVisible();
    expect(screen.getByText("2 times available")).toBeVisible();
    expect(timeButtons()).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Choose a start time" })).toHaveAccessibleDescription(
      // The hidden full stop is a pause when read aloud; jsdom and Chromium both space it out ("Feb 4 . 2").
      /^Times on Mon, Feb 4 ?\. 2 times available$/,
    );

    fireEvent.click(arrow("Previous month"));
    expect(screen.getByText("February 2030")).toBeVisible();
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");
    expect(timeButtons()).toHaveLength(2);
  });

  it("keep a chosen time, its booking and the idempotency key while months are browsed", async () => {
    const initial = renderSlotStep(simpleService.id, [ten, eleven, march], ten, { booked: true });
    await screen.findByText("February 2030");
    const unchanged = () => {
      expect(screen.getByTestId("chosen-slot")).toHaveTextContent(ten.start);
      expect(screen.getByTestId("booking")).toHaveTextContent("LMN-HOLD01");
      expect(screen.getByTestId("idempotency-key")).toHaveTextContent(initial.idempotencyKey);
      expect(screen.getByText("Times on Mon, Feb 4")).toBeVisible();
      expect(timeButtons()[0]).toHaveAttribute("aria-pressed", "true");
      // The summary panel still shows the chosen time.
      expect(screen.queryByText("Not chosen yet")).toBeNull();
    };
    unchanged();

    fireEvent.click(arrow("Next month"));
    expect(screen.getByText("March 2030")).toBeVisible();
    unchanged();

    fireEvent.click(arrow("Previous month"));
    expect(screen.getByText("February 2030")).toBeVisible();
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");
    unchanged();
  });

  it("open on the chosen time's month and mark its day only while that month is on show", async () => {
    renderSlotStep(simpleService.id, [ten, eleven, march], march);

    expect(await screen.findByText("March 2030")).toBeVisible();
    expect(dayButtons()[0]).toHaveAccessibleName("Mon, Mar 4");
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Times on Mon, Mar 4")).toBeVisible();

    fireEvent.click(arrow("Previous month"));
    expect(screen.getByText("February 2030")).toBeVisible();
    expect(dayButtons()[0]).toHaveAccessibleName("Mon, Feb 4");
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Times on Mon, Mar 4")).toBeVisible();
    expect(screen.getByText("1 time available")).toBeVisible();
    expect(screen.getByTestId("chosen-slot")).toHaveTextContent(march.start);

    fireEvent.click(arrow("Next month"));
    expect(screen.getByText("March 2030")).toBeVisible();
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");
  });

  it("still clear a time chosen on another day when a date in the month on show is picked", async () => {
    const initial = renderSlotStep(simpleService.id, [ten, eleven, march], ten, { booked: true });
    await screen.findByText("February 2030");

    fireEvent.click(arrow("Next month"));
    expect(screen.getByTestId("chosen-slot")).toHaveTextContent(ten.start);

    // Picking a date is a real change of plan, exactly as before: the time on
    // Feb 4 and the booking prepared for it are dropped, and the key rotates.
    fireEvent.click(screen.getByRole("button", { name: "Mon, Mar 4" }));
    expect(screen.getByTestId("chosen-slot")).toHaveTextContent("none");
    expect(screen.getByTestId("booking")).toHaveTextContent("none");
    expect(screen.getByTestId("idempotency-key")).not.toHaveTextContent(initial.idempotencyKey);
    expect(dayButtons()[0]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Times on Mon, Mar 4")).toBeVisible();
    expect(screen.getByText("1 time available")).toBeVisible();
    expect(timeButtons()).toHaveLength(1);
    expect(timeButtons()[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("keep counting only the selected day's selectable times while another month is on show", async () => {
    blockTimes(ten.start);
    renderSlotStep(carDetailingService.id, [ten, eleven, noon, march]);
    expect(await screen.findByText("2 times available")).toBeVisible();

    fireEvent.click(arrow("Next month"));
    expect(screen.getByText("March 2030")).toBeVisible();
    expect(screen.getByText("Times on Mon, Feb 4")).toBeVisible();
    expect(screen.getByText("2 times available")).toBeVisible();
    const [first, second, third] = timeButtons();
    expect(first).toBeDisabled();
    expect(second).toBeEnabled();
    expect(third).toBeEnabled();
  });

  it("keep focus on the pressed arrow, also when it reaches the last month", async () => {
    renderSlotStep(simpleService.id, [ten, march]);
    await screen.findByText("February 2030");
    const next = arrow("Next month");
    const previous = arrow("Previous month");
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveAttribute("aria-disabled", "false");
    // Focus stays on the arrow, so the month it opens is announced instead.
    expect(screen.getByText("February 2030")).toHaveAttribute("aria-live", "polite");

    next.focus();
    fireEvent.click(next);

    // A browser moves focus to the page body when a focused button becomes
    // `disabled`, so the arrow must stay enabled and only announce the limit.
    expect(screen.getByText("March 2030")).toBeVisible();
    expect(next).not.toBeDisabled();
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveFocus();
    expect(previous).toHaveAttribute("aria-disabled", "false");

    // Pressing it again has nothing further to open and changes nothing.
    fireEvent.click(next);
    expect(screen.getByText("March 2030")).toBeVisible();
    expect(screen.getByText("Times on Mon, Feb 4")).toBeVisible();
    expect(next).toHaveFocus();

    previous.focus();
    fireEvent.click(previous);
    expect(screen.getByText("February 2030")).toBeVisible();
    expect(previous).not.toBeDisabled();
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(previous).toHaveFocus();

    fireEvent.click(previous);
    expect(screen.getByText("February 2030")).toBeVisible();
    expect(previous).toHaveFocus();
  });
});
