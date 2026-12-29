import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createDemoJourneyBooking, journeyDayIsFull, journeyPrice, setServiceAvailablePerDay, transitionBooking } from "../../data/api";
import { readDemoDailyShare } from "../../demo-onboarding/dailyAvailabilityShare";
import { createStore, demoContext } from "../../data/mockTenant";
import { rememberDemoDailyBooking, resetDemoDailyBookingMemory } from "../../demo-onboarding/dailyAvailabilityShare";
import { listJourneyBookings, questionIdForStep, rememberJourneyBooking, restoreJourneyBookings } from "../../demo-onboarding/demoJourney";
import { applyDemoServiceScope } from "../../demo-onboarding/scopeStore";
import { DEMO_ONBOARDING_KEY, saveDemoOnboarding } from "../../demo-onboarding/choice";
import { DemoBookingJourneyPage } from "./DemoBookingJourneyPage";

beforeEach(() => {
  // Journey date fields reject days before today. These cases book December 22.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("lumin.demo.booking-journey.v1");
  localStorage.removeItem("lumin.demo.journey-bookings.v1");
  localStorage.removeItem(DEMO_ONBOARDING_KEY);
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetDemoDailyBookingMemory();
  vi.useRealTimers();
});

function renderJourney(serviceKey = "car-detailing") {
  const store = createStore();
  applyDemoServiceScope(store, serviceKey);
  const view = render(
    <MemoryRouter>
      <PortalProvider ctx={demoContext} store={store}>
        <DemoBookingJourneyPage />
      </PortalProvider>
    </MemoryRouter>,
  );
  return { store, view };
}

describe("owner booking journey", () => {
  it("undoes only the grouping and allows a manual reset without losing an unsaved label", () => {
    renderJourney();
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    const label = () => within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Label");
    fireEvent.change(label(), { target: { value: "My existing draft" } });
    function apply() {
      click("Arrange with AI");
      click("All in one card");
      click("Suggest arrangements");
      click("Use selected arrangement");
    }
    apply();
    click("Undo arrangement");
    expect(label()).toHaveValue("My existing draft");
    expect(screen.queryByRole("combobox", { name: "Layout" })).toBeNull();
    apply();
    const layout = screen.getByRole("combobox", { name: "Layout" });
    fireEvent.change(layout, { target: { value: "compact" } });
    expect(layout).toHaveDisplayValue("Compact steps");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show add-ons" }));
    expect(screen.getByRole("checkbox", { name: "Show add-ons" })).not.toBeChecked();
    fireEvent.change(layout, { target: { value: "legacy" } });
    expect(label()).toHaveValue("My existing draft");
    expect(screen.queryByRole("combobox", { name: "Layout" })).toBeNull();
    expect(localStorage.getItem("lumin.demo.booking-journey.v1")).toBeNull();
  });

  it("retains separate unsaved drafts across service links and rejects an unknown link", () => {
    const store = createStore();
    const page = (serviceId?: string) => (
      <MemoryRouter><PortalProvider ctx={demoContext} store={store}>
        <DemoBookingJourneyPage serviceId={serviceId} />
      </PortalProvider></MemoryRouter>
    );
    const view = render(page());
    const ids = Array.from((screen.getByLabelText("Service") as HTMLSelectElement).options, item => item.value);
    expect(ids.length).toBeGreaterThan(1);
    const label = () => within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Label");
    fireEvent.change(label(), { target: { value: "Unpublished service label" } });
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    view.rerender(page(ids[1]));
    expect(label()).not.toHaveValue("Unpublished service label");
    view.rerender(page(ids[0]));
    expect(label()).toHaveValue("Unpublished service label");
    expect(localStorage.getItem("lumin.demo.booking-journey.v1")).toBeNull();
    view.rerender(page("other-business"));
    expect(screen.getByText(/This service is unavailable/)).toBeVisible();
    expect(screen.queryByLabelText("Service")).toBeNull();
  });

  it("uses the saved detailing service and keeps an edited journey after reload", () => {
    const { view } = renderJourney();
    expect(screen.getByLabelText("Service")).toHaveDisplayValue("Premium Detail Package");
    expect(screen.queryByText("Example detailing service")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Adopt a template" })).toBeNull();
    const inspector = screen.getByRole("region", { name: "Step inspector" });
    fireEvent.change(within(inspector).getByLabelText("Label"), { target: { value: "Premium Detail Package edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Add question" }));
    fireEvent.change(within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Label"), {
      target: { value: "Anything we should know?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save journey" }));
    expect(screen.getByText("Journey saved in this browser.")).toBeVisible();
    view.unmount();
    renderJourney();
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Premium Detail Package edit");
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Anything we should know?");
  });

  it("follows the saved journey and keeps the created booking", () => {
    renderJourney();
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("Compact"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    expect(within(follow).getByRole("status")).toHaveTextContent("Booking confirmed");
    expect(within(follow).getByRole("status")).toHaveTextContent("Alex Rivera");
    cleanup();
    renderJourney();
    expect(screen.getByLabelText("Bookings created from this journey")).toHaveTextContent("Alex Rivera");
  });

  it("prices SUV from deltas first, then the multiplier and half-up tax", () => {
    const store = createStore();
    const service = store.services.find((row) => row.name === "Premium Detail Package")!;
    const priced = journeyPrice(service, { "q-size": { choiceIds: ["c-suv"] } }, [], {});
    expect(priced.amount).toBe(19690);
    expect(priced.tax).toBe(1624);
    expect(priced.total).toBe(21314);
  });

  it("does not charge a cart service's display price twice", () => {
    const store = createStore();
    const service = store.services.find((row) => row.name === "Bulk Item Pickup")!;
    const priced = journeyPrice(service, {}, [], { "it-large": 1 });
    expect(priced.amount).toBe(15500);
  });

  it("keeps a cancelled journey booking cancelled after reload", () => {
    const { store } = renderJourney();
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("Compact"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    const booking = store.bookings.find((row) => row.customer.email === "alex.rivera@example.com")!;
    transitionBooking(demoContext, booking.id, "cancelled", "Owner cancelled", store);
    cleanup();
    const next = createStore();
    applyDemoServiceScope(next, "car-detailing");
    restoreJourneyBookings(next);
    expect(next.bookings.find((row) => row.id === booking.id)?.state).toBe("cancelled");
  });

  it("treats a checkout booking on the shared daily count as using the day", () => {
    const { store } = renderJourney();
    setServiceAvailablePerDay(demoContext, "5e601001-0000-4000-a000-000000000002", 1, store);
    rememberDemoDailyBooking("5e601001-0000-4000-a000-000000000002", "2026-12-22", "checkout-hold");
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("Compact"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByRole("alert")).toHaveTextContent("fully booked");
  });

  it("maps catalog steps by question id when prompts match", () => {
    const store = createStore();
    const service = store.services.find((row) => row.name === "Premium Detail Package")!;
    const copy = {
      ...service,
      questions: [
        service.questions[0]!,
        { ...service.questions[0]!, id: "q-size-again", prompt: "Vehicle size" },
      ],
    };
    expect(questionIdForStep(copy, "catalog_q-size")).toBe("q-size");
    expect(questionIdForStep(copy, "catalog_q-size-again")).toBe("q-size-again");
  });

  it("blocks a required phone step and an out-of-range quantity", () => {
    renderJourney("housekeeping");
    const inspector = screen.getByRole("region", { name: "Step inspector" });
    fireEvent.click(within(screen.getByRole("region", { name: "Journey steps" })).getByRole("button", { name: /Phone number/ }));
    fireEvent.click(within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Required"));
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Bedrooms"), { target: { value: "-1" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByRole("alert")).toHaveTextContent("quantity");
    fireEvent.change(within(follow).getByLabelText("Bedrooms"), { target: { value: "2" } });
    for (let step = 0; step < 8; step += 1) {
      const phone = within(follow).queryByLabelText("Phone number");
      if (phone) break;
      if (within(follow).queryByLabelText("Day")) {
        fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
        fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
      }
      if (within(follow).queryByLabelText("Full name")) {
        fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
      }
      if (within(follow).queryByLabelText("Email")) {
        fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
      }
      fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    }
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByRole("alert")).toHaveTextContent("phone");
    expect(inspector).toBeTruthy();
  });

  it("books a rental for the chosen dates and keeps the deposit separate", () => {
    const { store } = renderJourney("equipment-rental");
    expect(screen.getByLabelText("Service")).toHaveDisplayValue("Floor Sander Rental");
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup location"), { target: { value: "Shop" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup date"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Return date"), { target: { value: "2026-12-24" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Renter name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByText(/Deposit/)).toBeVisible();
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    const booking = store.bookings.find((row) => row.customer.email === "alex.rivera@example.com")!;
    expect(booking.selection.rentalPeriods).toBe(2);
    expect(booking.pricing.deposit.amount).toBe(10000);
    expect(booking.pricing.subtotal.amount).toBe(13000);
    const created = createDemoJourneyBooking(demoContext, {
      serviceId: booking.selection.serviceId,
      day: "2026-12-23",
      minuteOfDay: 9 * 60,
      customer: { name: "Alex Rivera", email: "alex.rivera@example.com" },
      addonIds: [],
      answers: {},
      rentalPeriods: 1,
    }, store);
    expect(created.ok).toBe(true);
  });

  it("lets an optional quantity stay blank when its minimum is above zero", () => {
    const store = createStore();
    applyDemoServiceScope(store, "housekeeping");
    const question = store.services.find((row) => row.name === "Deep Clean Visit")!.questions[0]!;
    question.required = false;
    question.minQty = 1;
    render(
      <MemoryRouter>
        <PortalProvider ctx={demoContext} store={store}>
          <DemoBookingJourneyPage />
        </PortalProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByLabelText("Bedrooms")).toHaveValue(null);
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    const booking = store.bookings.find((row) => row.customer.email === "alex.rivera@example.com")!;
    expect(booking.selection.answers["q-bedrooms"]?.quantity).toBeUndefined();
  });

  it("keeps pickup and return times apart on an hourly rental", () => {
    const store = createStore();
    applyDemoServiceScope(store, "equipment-rental");
    store.services.find((row) => row.name === "Floor Sander Rental")!.rental!.periodMinutes = 60;
    render(
      <MemoryRouter>
        <PortalProvider ctx={demoContext} store={store}>
          <DemoBookingJourneyPage />
        </PortalProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup location"), { target: { value: "Shop" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup date"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Return date"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "11:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Back" }));
    expect(within(follow).getByRole("button", { name: "11:00 AM" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(follow).getByRole("button", { name: "Back" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Back" }));
    expect(within(follow).getByRole("button", { name: "9:00 AM" })).toHaveAttribute("aria-pressed", "true");
    for (let step = 0; step < 12; step += 1) {
      if (within(follow).queryByRole("button", { name: /^Pay / })) break;
      if (within(follow).queryByLabelText("Renter name")) {
        fireEvent.change(within(follow).getByLabelText("Renter name"), { target: { value: "Alex Rivera" } });
      }
      if (within(follow).queryByLabelText("Email")) {
        fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
      }
      fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    }
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    const booking = store.bookings.find((row) => row.customer.email === "alex.rivera@example.com")!;
    expect(booking.selection.rentalPeriods).toBe(2);
    expect(booking.slotStart).toBe("2026-12-22T15:00:00.000Z");
  });

  it("returns to a step that became required before payment", () => {
    renderJourney();
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("Compact"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(screen.getByRole("region", { name: "Journey steps" })).getByRole("button", { name: /Phone number/ }));
    fireEvent.click(within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Required"));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    expect(within(follow).getByRole("alert")).toHaveTextContent("phone");
    expect(within(follow).getByLabelText("Phone number")).toBeVisible();
    expect(within(follow).queryByRole("button", { name: /^Pay / })).toBeNull();
  });

  it("counts an uncounted journey booking beside a checkout booking", () => {
    const { store } = renderJourney();
    const serviceId = "5e601001-0000-4000-a000-000000000002";
    const created = createDemoJourneyBooking(demoContext, {
      serviceId,
      day: "2026-12-22",
      minuteOfDay: 9 * 60,
      customer: { name: "Alex Rivera", email: "alex.rivera@example.com" },
      addonIds: [],
      answers: { "q-size": { choiceIds: ["c-compact"] } },
    }, store);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    rememberJourneyBooking({
      bookingId: created.booking.id,
      reference: created.booking.reference,
      serviceId,
      serviceName: "Premium Detail Package",
      date: "2026-12-22",
      time: "9:00 AM",
      customerName: "Alex Rivera",
      email: "alex.rivera@example.com",
      phone: "",
      totalLabel: "$0.00",
      answers: {},
      booking: created.booking,
    });
    document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
    resetDemoDailyBookingMemory();
    rememberDemoDailyBooking(serviceId, "2026-12-22", "checkout-hold");
    setServiceAvailablePerDay(demoContext, serviceId, 2, store);
    expect(journeyDayIsFull(demoContext, serviceId, "2026-12-22", store)).toBe(true);
    expect(listJourneyBookings()[0]?.dailyCounted).toBeUndefined();
  });

  it("does not free a checkout booking when an uncounted journey booking is cancelled", () => {
    const { store } = renderJourney();
    const serviceId = "5e601001-0000-4000-a000-000000000002";
    const created = createDemoJourneyBooking(demoContext, {
      serviceId,
      day: "2026-12-22",
      minuteOfDay: 9 * 60,
      customer: { name: "Alex Rivera", email: "alex.rivera@example.com" },
      addonIds: [],
      answers: { "q-size": { choiceIds: ["c-compact"] } },
    }, store);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    rememberJourneyBooking({
      bookingId: created.booking.id,
      reference: created.booking.reference,
      serviceId,
      serviceName: "Premium Detail Package",
      date: "2026-12-22",
      time: "9:00 AM",
      customerName: "Alex Rivera",
      email: "alex.rivera@example.com",
      phone: "",
      totalLabel: "$0.00",
      answers: {},
      booking: created.booking,
    });
    document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
    resetDemoDailyBookingMemory();
    rememberDemoDailyBooking(serviceId, "2026-12-22", "checkout-hold");
    transitionBooking(demoContext, created.booking.id, "cancelled", "Owner cancelled", store);
    expect(readDemoDailyShare().booked[`${serviceId}:2026-12-22`]).toBe(1);
  });

  it("arranges Tours using the current composer, saves it and preserves the vacation fields", () => {
    saveDemoOnboarding({ ownerName: "Owner", email: "owner@example.test", serviceKey: "tours-experiences" });
    const {view} = renderJourney("tours-experiences");
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    click("Arrange with AI");
    click("All in one card");
    click("Suggest arrangements");
    click("Use selected arrangement");
    const preview = within(screen.getByRole("region", { name: "Customer form preview" }));
    expect(preview.getByLabelText("Vacation start", {selector: "input"})).toBeVisible();
    expect(preview.getByLabelText("Vacation end", {selector: "input"})).toBeVisible();
    expect(preview.getByLabelText("Pickup hotel")).toBeVisible();
    click("Undo arrangement");
    expect(screen.queryByRole("combobox", {name: "Layout"})).toBeNull();
    click("Arrange with AI");
    click("All in one card");
    click("Suggest arrangements");
    click("Use selected arrangement");
    click("Save journey");
    expect(screen.getByText("Journey saved in this browser.")).toBeVisible();
    view.unmount();
    renderJourney("tours-experiences");
    click("Follow journey");
    const follow = within(screen.getByRole("region", { name: "Follow booking journey" }));
    expect(follow.getByLabelText("Vacation start")).toBeVisible();
    expect(follow.getByLabelText("Vacation end")).toBeVisible();
    expect(follow.getByLabelText("Pickup hotel")).toBeVisible();
    expect(follow.getByLabelText("4 travelers")).toBeVisible();
    expect(follow.getByRole("button", {name:/^Pay /})).toBeVisible();
  });

  it("lets a tours owner follow a family tour-bus vacation journey", () => {
    saveDemoOnboarding({
      ownerName: "Jonathan Wong",
      email: "jonathan.wong@example.test",
      serviceKey: "tours-experiences",
    });
    const { store } = renderJourney("tours-experiences");
    expect(screen.getByLabelText("Service")).toHaveDisplayValue("Family Tour Bus");
    expect(screen.queryByText("Vehicle size")).toBeNull();
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Pickup hotel");
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Vacation start");
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Vacation end");
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("4 travelers"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup hotel"), { target: { value: "Harbor Hotel" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Vacation start"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Vacation end"), { target: { value: "2026-12-24" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Maya Family" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "maya.family@example.test" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    expect(within(follow).getByRole("status")).toHaveTextContent("Booking confirmed");
    expect(within(follow).getByRole("status")).toHaveTextContent("Maya Family");
    const booking = store.bookings.find((row) => row.customer.email === "maya.family@example.test");
    expect(booking).toBeTruthy();
    expect(Date.parse(booking!.slotEnd) - Date.parse(booking!.slotStart)).toBeGreaterThan(24 * 60 * 60 * 1000);
    expect(listJourneyBookings()[0]?.returnDate).toBe("2026-12-24");
  });

  it("blocks a tours vacation when a later day in the range is full", () => {
    saveDemoOnboarding({
      ownerName: "Jonathan Wong",
      email: "jonathan.wong@example.test",
      serviceKey: "tours-experiences",
    });
    const { store } = renderJourney("tours-experiences");
    const serviceId = "5e601001-0000-4000-a000-00000000000d";
    setServiceAvailablePerDay(demoContext, serviceId, 1, store);
    const created = createDemoJourneyBooking(demoContext, {
      serviceId,
      day: "2026-12-23",
      minuteOfDay: 9 * 60,
      customer: { name: "Casey Hold", email: "casey.hold@example.test" },
      addonIds: [],
      answers: { "q-family": { choiceIds: ["c-four"] } },
    }, store);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    rememberJourneyBooking({
      bookingId: created.booking.id,
      reference: created.booking.reference,
      serviceId,
      serviceName: "Family Tour Bus",
      date: "2026-12-23",
      time: "09:00",
      customerName: "Casey Hold",
      email: "casey.hold@example.test",
      phone: "",
      totalLabel: "$249.00",
      answers: {},
      booking: created.booking,
      dailyCounted: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("4 travelers"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Pickup hotel"), { target: { value: "Harbor Hotel" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Vacation start"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Vacation end"), { target: { value: "2026-12-24" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByText("This day is fully booked.")).toBeInTheDocument();
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    expect(within(follow).getByRole("alert")).toHaveTextContent("fully booked");
  });
});
