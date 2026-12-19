import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServicesPage, TemplatesPage } from "../pages/Services";
import { adoptTemplate } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

describe("Services template catalog", () => {
  it("does not show template cards or an adopt action on Services", () => {
    render(
      <PortalProvider ctx={demoContext} store={createStore()}>
        <MemoryRouter>
          <ServicesPage />
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.queryByRole("link", { name: "Templates" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Adopt a template" })).toBeNull();
    expect(screen.queryByTestId("template-catalog")).toBeNull();
    expect(screen.queryByTestId("template-car-detailing")).toBeNull();
    expect(screen.queryByTestId("template-tent-event-rental")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adopt template" })).toBeNull();
  });

  it("sends the templates route back to services without a catalog", () => {
    render(
      <PortalProvider ctx={demoContext} store={createStore()}>
        <MemoryRouter initialEntries={["/services/templates"]}>
          <Routes>
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/services/templates" element={<TemplatesPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByRole("heading", { name: "Services & Pricing" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Templates" })).toBeNull();
    expect(screen.queryByTestId("template-catalog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Adopt template" })).toBeNull();
  });

  it("does not adopt a template into the demo catalog", () => {
    const store = createStore();
    expect(adoptTemplate(demoContext, "car-detailing", store)).toBeNull();
    expect(
      store.services.filter((service) => service.tenantId === demoContext.tenantId && service.name === "Car Detailing"),
    ).toHaveLength(0);
  });
});
