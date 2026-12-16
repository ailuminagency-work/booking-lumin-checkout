import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { getBookingHistory, listBookings } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import { BookingDrawer } from "./BookingDrawer";
import { PortalProvider } from "./PortalProvider";

afterEach(cleanup);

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
