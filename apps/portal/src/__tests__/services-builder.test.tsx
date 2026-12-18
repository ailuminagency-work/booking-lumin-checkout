import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServiceBuilderPage } from "../pages/ServiceBuilder";
import { ServicesPage } from "../pages/Services";
import { createService, listServices } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

function renderCatalog(store = createStore()) {
  return render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter initialEntries={["/services"]}>
        <Routes>
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/services/new" element={<ServiceBuilderPage />} />
        </Routes>
      </MemoryRouter>
    </PortalProvider>,
  );
}

describe("services and pricing builder", () => {
  it("lists services and prices in columns", () => {
    renderCatalog();
    expect(screen.getByRole("heading", { name: "Services & Pricing" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Price" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Standard Consultation" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("not saved to a server");
  });

  it("creates a service through setup, details, and review, then shows it on the list", () => {
    const store = createStore();
    const before = listServices(demoContext, store).length;
    renderCatalog(store);

    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByText("Which services need staff?")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Staff available").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));

    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
    expect(screen.getByLabelText("Selection for Service options")).toHaveValue("one");
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Vacuum, wipe, and glass." } });
    fireEvent.click(screen.getByText("Additional settings"));
    expect(screen.getByLabelText("Availability")).toBeInTheDocument();
    expect(screen.getByLabelText("Daily sales limit (optional)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Express Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Pet hair removal" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit (0)" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "What needs attention?" } });
    fireEvent.change(screen.getByLabelText("Answer 1"), { target: { value: "Seats" } });
    expect(screen.getByRole("heading", { name: "Customer photo" })).toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Interior Detail");
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$145.00");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));

    expect(screen.getByRole("heading", { name: "Review selection" })).toBeInTheDocument();
    expect(screen.getByText("This workspace only. Not saved to a server.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("heading", { name: "Services & Pricing" })).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Interior Detail/ });
    expect(within(row).getByText("from $95.00")).toBeInTheDocument();
    expect(listServices(demoContext, store)).toHaveLength(before + 1);
  });

  it("opens the same builder from the pricing button", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Pricing" }));
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toBeInTheDocument();
  });

  it("rejects an invalid price and keeps customer-set pricing on the list", () => {
    const store = createStore();
    renderCatalog(store);
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Open price" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "$40" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid price");
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "ask" } });
    fireEvent.change(screen.getByLabelText("Suggested (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const row = screen.getByRole("row", { name: /Open price/ });
    expect(within(row).getByText("Customer sets price")).toBeInTheDocument();
  });

  it("keeps a created service on this tenant only", () => {
    const store = createStore();
    const created = createService(
      demoContext,
      { name: "Shop visit", description: "Local visit", basePrice: 8000, durationMinutes: 45, addons: [] },
      store,
    );
    expect(created.tenantId).toBe(demoContext.tenantId);
    expect(listServices(demoContext, store).some((service) => service.id === created.id)).toBe(true);
  });
});
