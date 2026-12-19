import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createDemoJourneyBooking, journeyPrice, setServiceAvailablePerDay, transitionBooking } from "../../data/api";
import { createStore, demoContext } from "../../data/mockTenant";
import { rememberDemoDailyBooking, resetDemoDailyBookingMemory } from "../../demo-onboarding/dailyAvailabilityShare";
import { questionIdForStep, restoreJourneyBookings } from "../../demo-onboarding/demoJourney";
import { applyDemoServiceScope } from "../../demo-onboarding/scopeStore";
import { DemoBookingJourneyPage } from "./DemoBookingJourneyPage";

afterEach(() => {
  cleanup();
  localStorage.removeItem("lumin.demo.booking-journey.v1");
  localStorage.removeItem("lumin.demo.journey-bookings.v1");
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetDemoDailyBookingMemory();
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
});
