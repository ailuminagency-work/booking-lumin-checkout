import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { createStore, demoContext } from "../data/mockTenant";
import { getBooking, listRecentEvents, listServices } from "../data/api";
import { AvailabilityPage } from "./Availability";
import { BookingsPage } from "./Bookings";
import { CheckoutConfigPage } from "./CheckoutConfig";
import { CommunicationsPage } from "./platform/Communications";
import { DemoCalendarPage } from "./platform/DemoCalendar";
import { ServiceDetailPage } from "./Services";
import { WorkforcePage } from "./platform/Workforce";

afterEach(() => {cleanup(); localStorage.clear();});

function visit(path: string, store = createStore()) {
  return render(<PortalProvider ctx={demoContext} store={store}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/calendar/availability" element={<AvailabilityPage />} />
      <Route path="/calendar" element={<DemoCalendarPage />} />
      <Route path="/workers" element={<WorkforcePage />} />
      <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
      <Route path="/embed" element={<CheckoutConfigPage />} />
      <Route path="/communications" element={<CommunicationsPage />} />
      <Route path="/bookings/:bookingId" element={<BookingsPage />} />
    </Routes>
  </MemoryRouter></PortalProvider>);
}

it("lands on the requested section after client-side navigation", () => {
  const store = createStore();
  const service = listServices(demoContext, store)[0]!;
  const first = visit("/calendar/availability?serviceId=" + service.id, store);
  fireEvent.click(screen.getByText("Edit daily availability"));
  expect(screen.getByRole("region", {name:"Scheduling"})).toHaveFocus();
  first.unmount();
  visit("/communications#comms-events-heading", store);
  expect(screen.getByRole("heading", {name:"Recorded domain events"})).toHaveFocus();
});

it("filters by service, applies weekday precedence and opens the exact exception day", async () => {
  const store = createStore();
  const service = listServices(demoContext, store).find(s => s.name === "Express Appointment")!;
  visit("/calendar/availability", store);
  fireEvent.change(screen.getByLabelText("Filter by service"), {target:{value:service.id}});
  const day = screen.getByRole("listitem", {name:/Wednesday/});
  expect(day).toHaveTextContent("Express Appointment");
  expect(day).not.toHaveTextContent("9:00 AM");
  expect(screen.getByText("Edit daily availability")).toHaveAttribute("href", "/services/" + service.id + "?section=scheduling#service-scheduling");
  expect(screen.getByText("Manage resources")).toHaveAttribute("href", "/services/resources?serviceId=" + service.id);
  fireEvent.click(screen.getByText("2026-09-07"));
  expect(await screen.findByLabelText("Calendar date")).toHaveValue("2026-09-07");
});

it("withholds the schedule for an unknown service, with a way back to all services", () => {
  visit("/calendar/availability?serviceId=missing");
  expect(screen.getByRole("alert")).toHaveTextContent("Service not found");
  expect(screen.queryByText("Weekly windows")).toBeNull();
  fireEvent.click(screen.getByText("Show all services"));
  expect(screen.getByText("Weekly windows")).toBeVisible();
});

it("updates the card, real customer form and service links together without surfacing inactive services", () => {
  const store = createStore();
  const service = listServices(demoContext, store).find(s => s.name === "Premium Detail Package")!;
  visit("/embed", store);
  expect(screen.queryByRole("option", {name:"Seasonal Maintenance"})).toBeNull();
  fireEvent.change(screen.getByLabelText("Booking service"), {target:{value:service.id}});
  const url = window.location.origin + "/book/" + service.id;
  expect(screen.getByText("Open booking form")).toHaveAttribute("href", url);
  expect(screen.getByText("Open customer embed")).toHaveAttribute("href", url);
  expect(screen.getByTitle("Customer booking embed")).toHaveAttribute("src", url);
  expect(screen.getByTestId("checkout-preview")).toHaveTextContent(service.name);
  expect(screen.getByText("Edit booking journey")).toHaveAttribute("href", "/booking-journey?service=" + service.id);
  fireEvent.click(screen.getByText("Review availability"));
  expect(screen.getByLabelText("Filter by service")).toHaveValue(service.id);
});

it("avoids silently opening a different booking form when a requested service is unavailable", () => {
  visit("/embed?service=missing");
  expect(screen.getByRole("alert")).toHaveTextContent("unavailable");
  expect(screen.queryByText("Open booking form")).toBeNull();
  expect(screen.queryByTitle("Customer booking embed")).toBeNull();
});

it("filters workforce by role and email and provides the directory address without sending", () => {
  visit("/workers");
  fireEvent.change(screen.getByLabelText("Access role"), {target:{value:"BUSINESS_STAFF"}});
  expect(screen.queryByText("Alex Demo")).toBeNull();
  fireEvent.change(screen.getByLabelText("Search members"), {target:{value:"sam@"}});
  expect(screen.queryByText("Jo Office")).toBeNull();
  expect(screen.getByText("sam@demo-services.example.com")).toHaveAttribute("href","mailto:sam@demo-services.example.com");
  fireEvent.click(screen.getByText("Clear filters"));
  expect(screen.getByText("Alex Demo")).toBeVisible();
  expect(screen.queryByText("Beta Basic Visit")).toBeNull();
});

it("opens the verified booking from its recorded event, and never exposes unrelated bookings", async () => {
  const store = createStore();
  const event = listRecentEvents(demoContext,100,store).find(e => typeof e.data.bookingId === "string")!;
  const booking = getBooking(demoContext, event.data.bookingId as string, store)!;
  const before = visit("/communications",store);
  const link = screen.getAllByRole("link",{name:booking.reference})[0]!;
  expect(link).toHaveAttribute("href", "/bookings/" + booking.id);
  fireEvent.click(within(link.closest("tr")!).getByRole("button"));
  const detail = screen.getByRole("region", {name:"Selected event"});
  expect(detail).toHaveFocus();
  fireEvent.click(within(detail).getByText("Open booking " + booking.reference));
  expect(await screen.findByRole("dialog", {name:"Booking " + booking.reference})).toBeVisible();
  before.unmount();
  event.data.bookingId = store.bookings.find(row => row.tenantId !== demoContext.tenantId)!.id;
  event.data.reference = "unverified";
  visit("/communications",store);
  expect(screen.getByText("unverified").closest("a")).toBeNull();
  fireEvent.click(screen.getByText("Review templates and providers"));
  expect(screen.getByText("View upcoming bookings")).toHaveAttribute("href", "/bookings?period=upcoming");
  expect(screen.getByText("Review integrations")).toHaveAttribute("href", "/integrations");
});
