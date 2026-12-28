import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { getBookingHistory, listBookings } from "../data/api";
import { holdEmbedBooking } from "../demo-embed/catalog";
import { createStore, demoContext, otherContext } from "../data/mockTenant";
import { rememberJourneyBooking } from "../demo-onboarding/demoJourney";
import { BookingDrawer } from "./BookingDrawer";
import { PortalProvider } from "./PortalProvider";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderDrawer() {
  const store = createStore();
  // Only confirmed bookings have manual actions to confirm.
  const [first, second] = listBookings(demoContext, { state: "confirmed" }, store);
  if (!first || !second) throw new Error("The seeded demo data needs two confirmed bookings");
  const drawerFor = (bookingId: string) => (
    <PortalProvider ctx={demoContext} store={store}>
      <BookingDrawer bookingId={bookingId} onClose={() => {}} />
    </PortalProvider>
  );
  const view = render(drawerFor(first.id));
  /** The same drawer instance is handed another booking: no key, no remount. */
  const show = (bookingId: string) => view.rerender(drawerFor(bookingId));
  return { store, first, second, show };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("BookingDrawer pending confirmation", () => {
  it("drops the question when the same drawer is given another booking", () => {
    const { store, first, second, show } = renderDrawer();
    const historyOfSecond = getBookingHistory(demoContext, second.id, store).length;

    fireEvent.click(button("Mark cancelled"));
    expect(screen.getByRole("alert")).toHaveTextContent(`Mark ${first.reference} as cancelled?`);

    show(second.id);

    expect(screen.getByRole("dialog", { name: `Booking ${second.reference}` })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Yes, mark/ })).toBeNull();
    expect(button("Mark cancelled")).toBeInTheDocument();
    expect(second.state).toBe("confirmed");
    expect(getBookingHistory(demoContext, second.id, store)).toHaveLength(historyOfSecond);
  });

  it("does not bring the question back when the first booking returns", () => {
    const { first, second, show } = renderDrawer();

    fireEvent.click(button("Mark cancelled"));
    show(second.id);
    show(first.id);

    expect(screen.getByRole("dialog", { name: `Booking ${first.reference}` })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(first.state).toBe("confirmed");
  });

  it("still asks about, and changes, only the booking it is showing", () => {
    const { store, first, second, show } = renderDrawer();

    show(second.id);
    fireEvent.click(button("Mark completed"));
    expect(screen.getByRole("alert")).toHaveTextContent(`Mark ${second.reference} as completed?`);
    fireEvent.click(button("Yes, mark completed"));

    expect(second.state).toBe("completed");
    expect(first.state).toBe("confirmed");
    const history = getBookingHistory(demoContext, second.id, store);
    expect(history[history.length - 1]).toMatchObject({ from: "confirmed", to: "completed" });
  });
});

describe("BookingDrawer focus after answering the confirmation", () => {
  it("puts focus on the safe answer when the confirmation is asked", () => {
    renderDrawer();
    fireEvent.click(button("Mark cancelled"));
    // Holding Enter must not cancel the booking: the least destructive answer takes focus.
    expect(button("Keep as is")).toHaveFocus();
    expect(button("Yes, mark cancelled")).not.toHaveFocus();
  });

  it("returns focus to the button that asked when the owner keeps the booking as is", () => {
    renderDrawer();

    fireEvent.click(button("Mark cancelled"));
    fireEvent.click(button("Keep as is"));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("Mark cancelled")).toHaveFocus();
  });

  it("keeps focus in the drawer, not on the page body, after the transition is confirmed", () => {
    const { first } = renderDrawer();

    fireEvent.click(button("Mark completed"));
    fireEvent.click(button("Yes, mark completed"));

    expect(first.state).toBe("completed");
    expect(screen.getByText(/No manual actions are available/)).toBeInTheDocument();
    expect(document.body).not.toHaveFocus();
    expect(screen.getByRole("dialog", { name: `Booking ${first.reference}` })).toHaveFocus();
  });
});

describe("BookingDrawer journey answers", () => {
  it("ignores browser-only customer answers when a second tenant has a matching reference", () => {
    const store = createStore();
    const [booking] = listBookings(otherContext, {}, store);
    if (!booking) throw new Error("A second workspace is needed to test answer isolation");
    holdEmbedBooking({
      id: booking.reference, serviceId: booking.selection.serviceId, date: "2026-12-22",
      time: "09:00", durationMinutes: 90, optionName: "Tour", totalLabel: "$75",
      customerName: "Local visitor", email: "local@example.test", state: "failed",
      journeyAnswers: { "Pickup hotel": "Harbor Hotel" },
    });
    render(<PortalProvider ctx={otherContext} store={store}>
      <BookingDrawer bookingId={booking.id} onClose={() => {}} />
    </PortalProvider>);
    expect(screen.getByRole("dialog", {name: "Booking " + booking.reference})).toBeVisible();
    expect(screen.queryByText("Harbor Hotel")).toBeNull();
  });

  it("shows saved custom answers on the owner booking", () => {
    const store = createStore();
    const [booking] = listBookings(demoContext, { state: "confirmed" }, store);
    if (!booking) throw new Error("The seeded demo data needs a confirmed booking");
    rememberJourneyBooking({
      bookingId: booking.id,
      reference: booking.reference,
      serviceId: booking.selection.serviceId,
      serviceName: "Family Tour Bus",
      date: "2026-12-28",
      time: "09:00",
      customerName: booking.customer.name,
      email: booking.customer.email,
      phone: "",
      totalLabel: "$249.00",
      answers: { "Hotel room number": "412", "Pickup hotel": "Harbor Hotel" },
      booking,
    });
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <BookingDrawer bookingId={booking.id} onClose={() => {}} />
      </PortalProvider>,
    );
    expect(screen.getByRole("heading", { name: "Booking answers" })).toBeInTheDocument();
    expect(screen.getByText("Hotel room number")).toBeInTheDocument();
    expect(screen.getByText("412")).toBeInTheDocument();
    expect(screen.getByText("Harbor Hotel")).toBeInTheDocument();
  });
});
