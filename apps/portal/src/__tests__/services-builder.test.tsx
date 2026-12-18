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
    fireEvent.change(screen.getByLabelText("Card title"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));

    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Price ($)"), { target: { value: "145" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Vacuum, wipe, and glass." } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Interior Detail");
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$145.00");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));

    expect(screen.getByRole("heading", { name: "Review service" })).toBeInTheDocument();
    expect(screen.getByText("This workspace only. Not saved to a server.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("heading", { name: "Services & Pricing" })).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Interior Detail/ });
    expect(within(row).getByText("$145.00")).toBeInTheDocument();
    expect(listServices(demoContext, store)).toHaveLength(before + 1);
  });

  it("opens the same builder from the pricing button", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Pricing" }));
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toBeInTheDocument();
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
