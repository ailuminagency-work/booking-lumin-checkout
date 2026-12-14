import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServicesPage, TemplatesPage } from "../pages/Services";
import { adoptTemplate } from "../data/api";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

/** templates wiring: the Services page can preview any @lumin/templates
 *  archetype configured for this tenant. */
describe("Services template catalog", () => {
  it("renders template previews for multiple verticals", () => {
    render(
      <PortalProvider ctx={demoContext} store={createStore()}>
        <MemoryRouter>
          <ServicesPage />
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByTestId("template-catalog")).toBeInTheDocument();
    // Two distinct verticals, different archetypes, straight from the registry.
    expect(screen.getByTestId("template-car-detailing")).toBeInTheDocument();
    expect(screen.getByTestId("template-tent-event-rental")).toBeInTheDocument();
    expect(screen.getByText("Car Detailing")).toBeInTheDocument();
  });

  it("adopts a template into this tenant's catalog exactly once", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter>
          <TemplatesPage />
        </MemoryRouter>
      </PortalProvider>,
    );

    const card = screen.getByTestId("template-car-detailing");
    fireEvent.click(within(card).getByRole("button", { name: "Adopt template" }));

    const adopted = store.services.filter(
      (s) => s.tenantId === demoContext.tenantId && s.name === "Car Detailing",
    );
    expect(adopted).toHaveLength(1);
    expect(within(card).getByRole("link", { name: /Added/ })).toHaveAttribute(
      "href",
      `/services/${adopted[0]!.id}`,
    );

    // The card no longer offers adoption, and the data layer re-uses the service.
    expect(within(card).queryByRole("button", { name: "Adopt template" })).toBeNull();
    adoptTemplate(demoContext, "car-detailing", store);
    adoptTemplate(demoContext, "car-detailing", store);
    expect(
      store.services.filter((s) => s.tenantId === demoContext.tenantId && s.name === "Car Detailing"),
    ).toHaveLength(1);
  });
});
