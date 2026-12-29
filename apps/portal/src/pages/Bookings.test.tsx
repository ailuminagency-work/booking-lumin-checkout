import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { getBookingHistory, listBookings } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";
import { BookingsPage } from "./Bookings";

afterEach(cleanup);

function renderBookings() {
  const store = createStore();
  // Two bookings the owner can still act on (only confirmed bookings have manual actions).
  const [first, second] = listBookings(demoContext, { state: "confirmed" }, store);
  if (!first || !second) throw new Error("The seeded demo data needs two confirmed bookings");
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter>
        <BookingsPage />
      </MemoryRouter>
    </PortalProvider>,
  );
  return { store, first, second };
}

const openerOf = (reference: string) => screen.getByRole("button", { name: `Open booking ${reference}` });
const drawerOf = (reference: string) => screen.getByRole("dialog", { name: `Booking ${reference}` });
const searchBox = () => screen.getByRole("searchbox", { name: "Search bookings" });

/** A person opens a booking from its button: the button has focus when it is activated. */
function open(reference: string) {
  const opener = openerOf(reference);
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe("Bookings drawer: pending confirmation", () => {
  it("does not carry a pending confirmation over from one booking to another", () => {
    const { store, first, second } = renderBookings();
    const historyOfSecond = getBookingHistory(demoContext, second.id, store).length;

    open(first.reference);
    fireEvent.click(within(drawerOf(first.reference)).getByRole("button", { name: "Mark cancelled" }));
    expect(screen.getByRole("alert")).toHaveTextContent(`Mark ${first.reference} as cancelled?`);

    open(second.reference);

    // The second booking opens clean: no question about it, and no confirm button one click away.
    const drawer = drawerOf(second.reference);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(drawer).queryByRole("button", { name: /^Yes, mark/ })).toBeNull();
    expect(within(drawer).getByRole("button", { name: "Mark completed" })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Mark cancelled" })).toBeInTheDocument();
    expect(first.state).toBe("confirmed");
    expect(second.state).toBe("confirmed");
    expect(getBookingHistory(demoContext, second.id, store)).toHaveLength(historyOfSecond);
  });

  it("does not bring the old question back when the first booking is opened again", () => {
    const { first, second } = renderBookings();

    open(first.reference);
    fireEvent.click(within(drawerOf(first.reference)).getByRole("button", { name: "Mark cancelled" }));
    open(second.reference);
    open(first.reference);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(drawerOf(first.reference)).getByRole("button", { name: "Mark cancelled" })).toBeInTheDocument();
    expect(first.state).toBe("confirmed");
  });
});

describe("Bookings drawer: focus", () => {
  it("moves focus into the drawer when it opens and again when another booking is selected", () => {
    const { first, second } = renderBookings();

    open(first.reference);
    expect(drawerOf(first.reference)).toHaveFocus();

    open(second.reference);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawerOf(second.reference)).toHaveFocus();
  });

  it("moves focus back into the drawer when the booking already showing is opened again", () => {
    const { first } = renderBookings();

    const opener = open(first.reference);
    expect(drawerOf(first.reference)).toHaveFocus();

    // Back on the booking's own button (Shift+Tab), the owner activates it again.
    open(first.reference);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawerOf(first.reference)).toHaveFocus();

    // So Escape, pressed where focus now is, closes the drawer and focus goes back to that button.
    fireEvent.keyDown(drawerOf(first.reference), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("returns focus to the button of the booking that is showing when the drawer closes", () => {
    const { first, second } = renderBookings();

    open(first.reference);
    const secondOpener = open(second.reference);
    fireEvent.click(within(drawerOf(second.reference)).getByRole("button", { name: "Close booking detail" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(secondOpener).toHaveFocus();
  });

  it("does not take focus back from a control the owner has moved to", () => {
    const { first } = renderBookings();

    open(first.reference);
    searchBox().focus();
    // A pointer click on the close button that leaves focus where it was.
    fireEvent.click(within(drawerOf(first.reference)).getByRole("button", { name: "Close booking detail" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(searchBox()).toHaveFocus();
  });
});

describe("Bookings drawer: focus when the opened row leaves the list", () => {
  it("does not drop focus to the body after a booking is completed under the Confirmed filter", () => {
    const store = createStore();
    const first = listBookings(demoContext, { state: "confirmed" }, store)[0]!;
    // The portal shell renders pages inside a focusable main region.
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter>
          <main tabIndex={-1}>
            <BookingsPage />
          </main>
        </MemoryRouter>
      </PortalProvider>,
    );

    fireEvent.click(screen.getByRole("tab", { name: /^Confirmed/ }));
    open(first.reference);
    const drawer = drawerOf(first.reference);
    fireEvent.click(within(drawer).getByRole("button", { name: "Mark completed" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Yes, mark completed" }));

    // The booking is no longer confirmed, so its row (and the button that opened it) is gone.
    expect(first.state).toBe("completed");
    expect(screen.queryByRole("button", { name: `Open booking ${first.reference}` })).toBeNull();
    expect(drawerOf(first.reference)).toHaveFocus();

    fireEvent.keyDown(drawerOf(first.reference), { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body).not.toHaveFocus();
    expect(screen.getByRole("main")).toHaveFocus();
  });
});

describe("Bookings drawer: Escape", () => {
  it("leaves the drawer open when Escape is pressed in the search box", () => {
    const { first } = renderBookings();

    open(first.reference);
    searchBox().focus();
    fireEvent.change(searchBox(), { target: { value: first.reference } });
    fireEvent.keyDown(searchBox(), { key: "Escape" });

    expect(drawerOf(first.reference)).toBeInTheDocument();
    expect(searchBox()).toHaveFocus();
  });

  it("leaves the drawer open when Escape is pressed on another control outside it", () => {
    const { first } = renderBookings();

    open(first.reference);
    const tab = screen.getByRole("tab", { name: /^All/ });
    tab.focus();
    fireEvent.keyDown(tab, { key: "Escape" });

    expect(drawerOf(first.reference)).toBeInTheDocument();
    expect(tab).toHaveFocus();
  });

  it("closes the drawer when Escape is pressed inside it and returns focus to the opener", () => {
    const { first } = renderBookings();

    const opener = open(first.reference);
    const inside = within(drawerOf(first.reference)).getByRole("button", { name: "Mark completed" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("closes the drawer on Escape when no other control has focus", () => {
    const { first } = renderBookings();

    const opener = open(first.reference);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
});
