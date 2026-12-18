import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServiceBuilderPage } from "../pages/ServiceBuilder";
import { ServicesPage } from "../pages/Services";
import { createService, getService, listServices, serviceWrittenQuestions } from "../data/api";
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

  function openDetails() {
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
  }

  it("prices only the options the customer selected", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "many" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$0.00");
    fireEvent.click(screen.getByLabelText("Interior Detail"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$145.00");
  });

  it("lets a quantity minimum return to zero and keeps it when a service is chosen", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Clay bar" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "qty" } });
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Minimum per booking"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "More Clay bar" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$185.00");
    fireEvent.click(screen.getByRole("button", { name: "Fewer Clay bar" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$145.00");
    fireEvent.click(screen.getByRole("button", { name: "More Clay bar" }));
    fireEvent.click(screen.getByLabelText("Interior Detail"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$185.00");
  });

  it("keeps a choose-one add-on group to one selection and follows a typed add-on price", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Pet hair" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "ask" } });
    fireEvent.change(screen.getByLabelText("Suggested (USD)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Ozone" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "one" } });
    fireEvent.click(screen.getByLabelText("Pet hair"));
    fireEvent.change(screen.getByLabelText("Your price (USD)"), { target: { value: "40" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$140.00");
    fireEvent.click(screen.getByLabelText("Ozone"));
    expect(screen.getByLabelText("Pet hair")).not.toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$115.00");
  });

  it("blocks an invalid add-on price and an invalid question extra", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Price" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Open visit" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Wax" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid price for Wax");
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit (0)" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Any extras?" } });
    fireEvent.change(screen.getByLabelText("Answer 1"), { target: { value: "Wax" } });
    fireEvent.change(screen.getAllByLabelText("Extra (USD)")[0]!, { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid extra for Wax");
  });

  it("ignores a hidden add-on price when add-ons are turned off", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Wax" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Add-ons" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("heading", { name: "Review selection" })).toBeInTheDocument();
  });

  it("saves visible options, later questions, and subscription pricing", () => {
    const store = createStore();
    renderCatalog(store);
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Hidden wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "hidden" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit (0)" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Which finish?" } });
    fireEvent.change(screen.getByLabelText("Answer type"), { target: { value: "one" } });
    fireEvent.change(screen.getByLabelText("Answer 1"), { target: { value: "Matte" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    const questions = screen.getAllByLabelText("Question");
    fireEvent.change(questions[1]!, { target: { value: "Anything else?" } });
    const styles = screen.getAllByLabelText("Answer type");
    fireEvent.change(styles[1]!, { target: { value: "text" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$95.00/month");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const review = screen.getByRole("heading", { name: "Review selection" }).closest("section");
    expect(review).toHaveTextContent("$95.00/month");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const row = screen.getByRole("row", { name: /Club wash/ });
    expect(within(row).getByText("from $95.00/month")).toBeInTheDocument();
    const saved = listServices(demoContext, store).find((service) => service.name === "Club wash");
    expect(saved?.basePrice).toBe(9500);
    expect(saved?.questions.map((question) => question.kind)).toEqual(["single_choice"]);
    expect(serviceWrittenQuestions(saved!.id)).toEqual(["Anything else?"]);
    expect(getService(demoContext, saved!.id, store)?.name).toBe("Club wash");
  });

  it("shows availability from the preview date and keeps the photo when image moves down", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Image down" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Service photo");
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "paused" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Unavailable");
    expect(screen.getByLabelText("Interior Detail")).toBeDisabled();
  });

  it("includes selected extras in the review price", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Pet hair" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "25" } });
    fireEvent.click(screen.getByLabelText("Pet hair"));
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const review = screen.getByRole("heading", { name: "Review selection" }).closest("section");
    expect(review).toHaveTextContent("$125.00");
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
