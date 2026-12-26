import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { BookingRecord } from "@lumin/contracts";
import { PortalProvider } from "../components/PortalProvider";
import { getTenant, listCustomerBookings, listCustomers } from "../data/api";
import { fmtSlot } from "../data/i18n";
import { createStore, demoContext, type PortalStore } from "../data/mockTenant";
import { CustomersPage } from "./Customers";

afterEach(cleanup);

function renderCustomers() {
  const store = createStore();
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter>
        <CustomersPage />
      </MemoryRouter>
    </PortalProvider>,
  );
  return store;
}

/** The booking with the latest slot, whatever its state and whether or not the slot has passed. */
function latestBooking(store: PortalStore, customerId: string): BookingRecord | null {
  return listCustomerBookings(demoContext, customerId, store).reduce<BookingRecord | null>(
    (latest, booking) => (!latest || Date.parse(booking.slotEnd) > Date.parse(latest.slotEnd) ? booking : latest),
    null,
  );
}

const columnHeaders = () => screen.getAllByRole("columnheader").map((header) => header.textContent);
const rowOf = (name: string) => {
  const row = screen.getByRole("button", { name: `Open customer ${name}` }).closest("tr");
  if (!row) throw new Error(`No table row for ${name}`);
  return row;
};
const searchBox = () => screen.getByRole("searchbox", { name: "Search customers" });

function open(name: string) {
  const opener = screen.getByRole("button", { name: `Open customer ${name}` });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe("Customers: latest booking", () => {
  it('names the column and the sort option "Latest booking", never "Most recent booking"', () => {
    renderCustomers();
    const sort = screen.getByRole("combobox", { name: "Sort customers" });

    expect(columnHeaders()).toContain("Latest booking");
    expect(within(sort).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Latest booking",
      "Name",
    ]);
    expect(within(sort).getByRole<HTMLOptionElement>("option", { name: "Latest booking" }).selected).toBe(true);
    expect(document.body.textContent).not.toMatch(/most recent booking/i);
  });

  it("shows the booking with the latest slot for every customer, upcoming bookings included", () => {
    const store = renderCustomers();
    const tenant = getTenant(demoContext, store);
    const column = columnHeaders().indexOf("Latest booking");
    let upcoming = 0;
    let withoutBookings = 0;

    for (const customer of listCustomers(demoContext, store)) {
      const cell = within(rowOf(customer.details.name)).getAllByRole("cell")[column]!;
      const latest = latestBooking(store, customer.id);
      if (!latest) {
        withoutBookings += 1;
        expect(cell).toHaveTextContent("No bookings yet.");
        continue;
      }
      expect(cell).toHaveTextContent(fmtSlot(tenant, latest.slotStart, latest.slotEnd));
      expect(cell.querySelector("time")).toHaveAttribute("datetime", latest.slotEnd);
      if (Date.parse(latest.slotEnd) > Date.parse(store.now)) upcoming += 1;
    }

    // The seeded data has customers whose latest booking is still ahead of the workspace clock:
    // the column is truthful for them because it says "latest", not "most recent".
    expect(upcoming).toBeGreaterThan(0);
    expect(withoutBookings).toBeLessThan(listCustomers(demoContext, store).length);
  });

  it("sorts customers by their latest booking, latest first, until Name is chosen", () => {
    const store = renderCustomers();
    const customers = listCustomers(demoContext, store);
    const latestEnd = (name: string) => {
      const customer = customers.find((candidate) => candidate.details.name === name);
      const latest = customer ? latestBooking(store, customer.id) : null;
      return latest ? Date.parse(latest.slotEnd) : 0;
    };
    const shownNames = () =>
      screen
        .getAllByRole("button", { name: /^Open customer / })
        .map((button) => (button.getAttribute("aria-label") ?? "").replace("Open customer ", ""));

    const byLatest = shownNames();
    expect(byLatest).toHaveLength(customers.length);
    for (let i = 1; i < byLatest.length; i++) {
      expect(latestEnd(byLatest[i - 1]!)).toBeGreaterThanOrEqual(latestEnd(byLatest[i]!));
    }

    fireEvent.change(screen.getByRole("combobox", { name: "Sort customers" }), { target: { value: "name" } });
    expect(shownNames()).toEqual([...byLatest].sort((a, b) => a.localeCompare(b)));

    fireEvent.change(screen.getByRole("combobox", { name: "Sort customers" }), { target: { value: "latest" } });
    expect(shownNames()).toEqual(byLatest);
  });
});

describe("Customers drawer", () => {
  it("moves focus into the drawer again when another customer is selected", () => {
    const store = renderCustomers();
    const [first, second] = listCustomers(demoContext, store);
    if (!first || !second) throw new Error("The seeded demo data needs two customers");

    open(first.details.name);
    expect(screen.getByRole("dialog", { name: `Customer ${first.details.name}` })).toHaveFocus();

    const secondOpener = open(second.details.name);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: `Customer ${second.details.name}` })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Close customer detail" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(secondOpener).toHaveFocus();
  });

  it("moves focus back into the drawer when the customer already showing is opened again", () => {
    const store = renderCustomers();
    const first = listCustomers(demoContext, store)[0]!;
    const drawer = () => screen.getByRole("dialog", { name: `Customer ${first.details.name}` });

    const opener = open(first.details.name);
    expect(drawer()).toHaveFocus();

    // Back on the customer's own button (Shift+Tab), the owner activates it again.
    open(first.details.name);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(drawer()).toHaveFocus();

    fireEvent.keyDown(drawer(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("stays open when Escape is pressed in the search box and closes on Escape inside it", () => {
    const store = renderCustomers();
    const first = listCustomers(demoContext, store)[0]!;

    const opener = open(first.details.name);
    searchBox().focus();
    fireEvent.keyDown(searchBox(), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: `Customer ${first.details.name}` })).toBeInTheDocument();
    expect(searchBox()).toHaveFocus();

    const close = screen.getByRole("button", { name: "Close customer detail" });
    close.focus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
});
