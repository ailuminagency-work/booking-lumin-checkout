import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PortalRoutes } from "../../components/PortalRoutes";
import { PortalProvider } from "../../components/PortalProvider";
import { listBookings, listCustomers } from "../../data/api";
import { createStore, demoContext } from "../../data/mockTenant";

afterEach(cleanup);
function demo(store: ReturnType<typeof createStore>, path: string) {
  render(<MemoryRouter initialEntries={[path]}><PortalProvider store={store} ctx={demoContext}>
    <PortalRoutes mode="demo" />
  </PortalProvider></MemoryRouter>);
}

it("drills into demo booking status without turning it into a provider outcome and opens the actual booking", async () => {
  const store = createStore(), linked = listBookings(demoContext, {}, store).filter(row => row.paymentId);
  const confirmed = linked.filter(row => row.state === "confirmed").slice(0, 2), booking = confirmed[0]!;
  const bookings = [...confirmed, linked.find(row => row.state !== "confirmed")!];
  store.bookings = bookings;
  demo(store, "/payments");
  const metric = await screen.findByRole("link", { name: "Filter to confirmed bookings" });
  expect(screen.queryByRole("heading", { name: "Payment snapshot" })).toBeNull();
  expect(screen.getByRole("link", { name: "View demo integrations" })).toHaveAttribute("href", "/integrations");
  fireEvent.click(within(metric).getByText("Confirmed bookings"));
  expect(screen.getByText(`${confirmed.length} of ${bookings.length} payment records`)).toBeVisible();
  expect(screen.getByLabelText("Booking state")).toHaveValue("booking-confirmed");
  expect(screen.queryByLabelText("Provider state")).toBeNull();
  fireEvent.change(screen.getByLabelText("Search payments"), { target: { value: booking.reference } });
  const table = within(screen.getByRole("table"));
  const mobile = within(screen.getByRole("list", { name: "Payment references" }));
  for (const view of [table, mobile]) {
    expect(view.getByRole("link", { name: "Open booking " + booking.reference })).toHaveAttribute("href", "/bookings/" + booking.id);
  }
  fireEvent.click(table.getByRole("link", { name: "Open payment information for " + booking.reference }));
  expect(await screen.findByRole("heading", { name: "Booking price" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Payment details" })).toHaveFocus();
  expect(screen.getByText("Reference only")).toBeVisible();
  expect(screen.queryByText("Recorded amount")).toBeNull();
  expect(screen.getByRole("link", { name: /Back to payments/ })).toHaveAttribute("href", "/payments?bucket=booking-confirmed&search=" + booking.reference);
  fireEvent.click(screen.getByRole("link", { name: "Open related booking" }));
  expect(await screen.findByRole("dialog", { name: "Booking " + booking.reference }, { timeout: 4000 })).toBeVisible();
});

it("only opens a uniquely matched demo customer in the current workspace", async () => {
  const store = createStore(), booking = listBookings(demoContext, {}, store).find(row => row.paymentId)!;
  const customer = listCustomers(demoContext, store).find(item => item.details.email === booking.customer.email)!;
  const path = "/payments/" + booking.paymentId;
  demo(store, path);
  fireEvent.click(await screen.findByRole("link", { name: "Open customer profile" }));
  expect(await screen.findByRole("dialog", { name: "Customer " + customer.details.name }, { timeout: 4000 })).toBeVisible();
  cleanup();
  store.customers.push({ ...customer, id: "another-profile" });
  demo(store, path);
  await screen.findByRole("heading", { name: "Payment record" });
  expect(screen.queryByRole("link", { name: "Open customer profile" })).toBeNull();
});
