import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServicesPage } from "../pages/Services";
import { createStore, demoContext, DEMO_TENANT_ID } from "../data/mockTenant";
import { DEMO_ONBOARDING_KEY, saveDemoOnboarding } from "./choice";
import { DemoOnboarding } from "./DemoOnboarding";
import { applyDemoServiceScope } from "./scopeStore";
import { listTemplates } from "./lumin-templates";

afterEach(() => {
  cleanup();
  localStorage.removeItem(DEMO_ONBOARDING_KEY);
});

describe("demo onboarding service choice", () => {
  it("records the chosen service in the browser", () => {
    const onComplete = vi.fn();
    render(<DemoOnboarding onComplete={onComplete} />);
    fireEvent.change(screen.getByLabelText("Business owner name"), { target: { value: "Alex Owner" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "car-detailing" } });
    fireEvent.click(screen.getByRole("button", { name: "Open portal" }));
    expect(onComplete).toHaveBeenCalledWith({
      ownerName: "Alex Owner",
      email: "alex@example.test",
      serviceKey: "car-detailing",
    });
    expect(JSON.parse(localStorage.getItem(DEMO_ONBOARDING_KEY) ?? "null")).toEqual({
      ownerName: "Alex Owner",
      email: "alex@example.test",
      serviceKey: "car-detailing",
    });
  });

  it("shows only the chosen service type in the portal catalog and templates", () => {
    saveDemoOnboarding({
      ownerName: "Alex Owner",
      email: "alex@example.test",
      serviceKey: "car-detailing",
    });
    const store = createStore();
    applyDemoServiceScope(store, "car-detailing");
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter>
          <ServicesPage />
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByText("Premium Detail Package")).toBeInTheDocument();
    expect(screen.queryByText("Deep Clean Visit")).toBeNull();
    expect(screen.queryByText("Bulk Item Pickup")).toBeNull();
    expect(screen.queryByText("Floor Sander Rental")).toBeNull();
    expect(screen.getByTestId("template-car-detailing")).toBeInTheDocument();
    expect(screen.queryByTestId("template-tent-event-rental")).toBeNull();
    expect(screen.queryByTestId("template-housekeeping")).toBeNull();
    expect(listTemplates().map((template) => template.key)).toEqual(["car-detailing"]);
  });

  it("keeps only customers who still have a booking for the chosen type", () => {
    const store = createStore();
    const seededCustomers = store.customers.filter((customer) => customer.tenantId === DEMO_TENANT_ID).length;
    applyDemoServiceScope(store, "car-detailing");
    const customers = store.customers.filter((customer) => customer.tenantId === DEMO_TENANT_ID);
    expect(customers.length).toBeGreaterThan(0);
    expect(customers.length).toBeLessThan(seededCustomers);
    for (const customer of customers) {
      const bookings = store.bookings.filter(
        (booking) =>
          booking.tenantId === DEMO_TENANT_ID && booking.customer.email === customer.details.email,
      );
      expect(bookings.length).toBeGreaterThan(0);
      expect(
        bookings.every((booking) =>
          store.services.some((service) => service.id === booking.selection.serviceId),
        ),
      ).toBe(true);
    }
    expect(store.customers.some((customer) => customer.tenantId !== DEMO_TENANT_ID)).toBe(true);
  });
});
