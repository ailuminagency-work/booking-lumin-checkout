import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { ServiceBuilderPage } from "../pages/ServiceBuilder";
import { ServiceDetailPage, ServicesPage } from "../pages/Services";
import { createService, getBookingHistory, getService, listServices, serviceAvailablePerDay, serviceBookingsOnDay, serviceCustomerSetsPrice, serviceQuestionOrder, serviceWrittenQuestions, setServiceAvailablePerDay, updateService } from "../data/api";
import { builderDraftFromService } from "../pages/serviceBuilderDraft";
import { createStore, demoContext } from "../data/mockTenant";

afterEach(cleanup);

function renderCatalog(store = createStore()) {
  return render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter initialEntries={["/services"]}>
        <Routes>
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/services/new" element={<ServiceBuilderPage />} />
          <Route path="/services/:serviceId/edit" element={<ServiceBuilderPage />} />
          <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
        </Routes>
      </MemoryRouter>
    </PortalProvider>,
  );
}

describe("services and pricing builder", () => {
  it("shows the existing schedule controls on the selected service", () => {
    const store = createStore();
    const service = listServices(demoContext, store).find((row) => row.name === "Standard Consultation")!;
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={[`/services/${service.id}`]}>
          <Routes>
            <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    const scheduling = screen.getByRole("region", { name: "Scheduling" });
    expect(within(scheduling).getByText("Lead time")).toBeInTheDocument();
    expect(within(scheduling).getByRole("heading", { name: "Weekly windows" })).toBeInTheDocument();
    expect(within(scheduling).getByRole("heading", { name: "Date overrides" })).toBeInTheDocument();
    expect(scheduling).not.toHaveTextContent("until those editors");
    expect(screen.getByRole("link", { name: "Open Availability" })).toHaveAttribute("href", "/calendar/availability");
  });

  it("shows only the service windows and exceptions that booking uses", () => {
    const store = createStore();
    const express = listServices(demoContext, store).find((service) => service.name === "Express Appointment")!;
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={[`/services/${express.id}`]}>
          <Routes>
            <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByRole("listitem", { name: /Wednesday:/ })).toHaveAccessibleName(/5:00 PM–8:00 PM/);
    expect(screen.getByRole("listitem", { name: /Wednesday:/ })).not.toHaveAccessibleName(/9:00 AM–5:00 PM/);
    expect(screen.getByRole("listitem", { name: /Monday:/ })).toHaveAccessibleName(/9:00 AM–5:00 PM/);
  });

  it("lists services and prices in columns", () => {
    renderCatalog();
    expect(screen.getByRole("heading", { name: "Services" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Service" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Price" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Duration" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Availability" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Standard Consultation" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("not saved to a server");
  });

  it("lets the owner adjust price, duration, and daily availability from the list", () => {
    const store = createStore();
    renderCatalog(store);
    const row = screen.getByRole("row", { name: /Standard Consultation/ });
    expect(within(row).getByText("No image")).toBeInTheDocument();
    fireEvent.change(within(row).getByLabelText("Standard Consultation price"), { target: { value: "120" } });
    fireEvent.blur(within(row).getByLabelText("Standard Consultation price"));
    fireEvent.change(within(row).getByLabelText("Standard Consultation duration"), { target: { value: "75" } });
    fireEvent.blur(within(row).getByLabelText("Standard Consultation duration"));
    fireEvent.change(within(row).getByLabelText("Standard Consultation available per day"), { target: { value: "4" } });
    fireEvent.blur(within(row).getByLabelText("Standard Consultation available per day"));
    const saved = listServices(demoContext, store).find((service) => service.name === "Standard Consultation");
    expect(saved?.basePrice).toBe(12000);
    expect(saved?.durationMinutes).toBe(75);
    expect(within(screen.getByRole("row", { name: /Standard Consultation/ })).getByLabelText("Standard Consultation available per day")).toHaveValue("4");
  });

  it("blocks another booking once the daily availability is reached", () => {
    const store = createStore();
    const service = listServices(demoContext, store).find((row) => row.name === "Standard Consultation")!;
    const day = "2026-09-08";
    const alreadyBooked = serviceBookingsOnDay(demoContext, service.id, day, store).length;
    setServiceAvailablePerDay(demoContext, service.id, alreadyBooked + 1, store);
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={[`/services/${service.id}`]}>
          <Routes>
            <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    fireEvent.change(screen.getByLabelText("Booking day"), { target: { value: day } });
    fireEvent.click(screen.getByRole("button", { name: "Book this day" }));
    expect(screen.getByRole("status")).toHaveTextContent("Booked");
    expect(serviceBookingsOnDay(demoContext, service.id, day, store)).toHaveLength(alreadyBooked + 1);
    expect(screen.getByRole("alert")).toHaveTextContent("fully booked for that day");
    expect(screen.getByRole("button", { name: "Book this day" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Booking day"), { target: { value: "2026-09-09" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    const booked = serviceBookingsOnDay(demoContext, service.id, day, store).at(-1)!;
    expect(getBookingHistory(demoContext, booked.id, store).map((change) => change.to)).toEqual([
      "pending_payment",
      "confirmed",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Book this day" }));
    expect(serviceBookingsOnDay(demoContext, service.id, "2026-09-09", store).length).toBeGreaterThan(0);
  });

  it("keeps the previous price when the list price is cleared", () => {
    const store = createStore();
    renderCatalog(store);
    const price = screen.getByLabelText("Standard Consultation price");
    fireEvent.change(price, { target: { value: "" } });
    fireEvent.blur(price);
    const saved = listServices(demoContext, store).find((service) => service.name === "Standard Consultation");
    expect(saved?.basePrice).toBe(9500);
    expect(screen.getByLabelText("Standard Consultation price")).toHaveValue("95");
  });

  it("updates a rental rate from the list price", () => {
    const store = createStore();
    renderCatalog(store);
    const price = screen.getByLabelText("Floor Sander Rental price");
    fireEvent.blur(price);
    const unchanged = listServices(demoContext, store).find((service) => service.name === "Floor Sander Rental");
    expect(unchanged?.basePrice).toBe(0);
    expect(unchanged?.rental?.pricePerPeriod).toBe(6500);
    fireEvent.change(price, { target: { value: "80" } });
    fireEvent.blur(price);
    const saved = listServices(demoContext, store).find((service) => service.name === "Floor Sander Rental");
    expect(saved?.basePrice).toBe(0);
    expect(saved?.rental?.pricePerPeriod).toBe(8000);
    expect(screen.getByLabelText("Floor Sander Rental price")).toHaveValue("80");
  });

  it("updates every option that shares the starting price", () => {
    const store = createStore();
    createService(
      demoContext,
      {
        name: "Tied options",
        description: "",
        basePrice: 0,
        durationMinutes: 30,
        addons: [],
        options: [
          { name: "Morning", description: "", price: 5000 },
          { name: "Afternoon", description: "", price: 5000 },
        ],
      },
      store,
    );
    renderCatalog(store);
    const price = screen.getByLabelText("Tied options price");
    fireEvent.change(price, { target: { value: "60" } });
    fireEvent.blur(price);
    const saved = listServices(demoContext, store).find((service) => service.name === "Tied options");
    expect(saved?.items.map((item) => item.unitPrice)).toEqual([6000, 6000]);
    expect(screen.getByLabelText("Tied options price")).toHaveValue("60");
  });

  it("creates a service through setup, details, and review, then shows it on the list", () => {
    const store = createStore();
    const before = listServices(demoContext, store).length;
    renderCatalog(store);

    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByText("Which services need staff?")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Staff available").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));

    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
    expect(screen.getByLabelText("Selection for Service options")).toHaveValue("one");
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Daily slots per person"), { target: { value: "2" } });
    expect(screen.getByText("6 appointments per day across the checked services.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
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
    expect(screen.getByRole("heading", { name: "Review selection" }).closest("section")).toHaveTextContent("6 appointments");
    expect(screen.getByText("This workspace only. Not saved to a server.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("heading", { name: "Services" })).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Interior Detail/ });
    expect(within(row).getByLabelText("Interior Detail price")).toHaveValue("95");
    expect(within(row).getByLabelText("Interior Detail available per day")).toHaveValue("6");
    expect(listServices(demoContext, store)).toHaveLength(before + 1);
  });

  it("keeps Create a service and drops the Pricing and Resources header buttons", () => {
    renderCatalog();
    expect(screen.getByRole("link", { name: "Create a service" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pricing" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Resources" })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toBeInTheDocument();
  });

  it("rejects an invalid price and keeps customer-set pricing on the list", () => {
    const store = createStore();
    renderCatalog(store);
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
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
  }

  it("explains why the photo control is disabled in the service preview", () => {
    renderCatalog();
    openDetails();
    const upload = screen.getByRole("button", { name: /Upload a photo/ });
    expect(upload).toBeDisabled();
    expect(upload).toHaveAccessibleDescription("Photo uploads are unavailable in this preview.");
  });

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
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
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
    expect(within(row).getByLabelText("Club wash price")).toHaveValue("95");
    expect(within(row).getByText("/month")).toBeInTheDocument();
    const saved = listServices(demoContext, store).find((service) => service.name === "Club wash");
    expect(saved?.basePrice).toBe(9500);
    expect(saved?.questions.map((question) => question.kind)).toEqual(["single_choice"]);
    expect(serviceWrittenQuestions(saved!.id)).toEqual(["Anything else?"]);
    expect(getService(demoContext, saved!.id, store)?.name).toBe("Club wash");
  });

  it("shows availability from the preview date and keeps the photo when image moves down", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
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

  it("clears a choose-one add-on and keeps one add-on after a mode switch", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Pet hair" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Ozone" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "15" } });
    fireEvent.click(screen.getByLabelText("Pet hair"));
    fireEvent.click(screen.getByLabelText("Ozone"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$145.00");
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "one" } });
    expect(screen.getByLabelText("Pet hair")).toBeChecked();
    expect(screen.getByLabelText("Ozone")).not.toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$130.00");
    fireEvent.click(screen.getByLabelText("Pet hair"));
    expect(screen.getByLabelText("Pet hair")).not.toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$100.00");
  });

  it("keeps review and preview totals on the selected options", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Open price" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "ask" } });
    fireEvent.change(screen.getByLabelText("Suggested (USD)"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "many" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const emptyReview = screen.getByRole("heading", { name: "Review selection" }).closest("section");
    expect(emptyReview).toHaveTextContent("$0.00");
    expect(emptyReview).not.toHaveTextContent("Customer sets price");
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Express Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByLabelText("Open price"));
    fireEvent.click(screen.getByLabelText("Express Detail"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$135.00");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const mixedReview = screen.getByRole("heading", { name: "Review selection" }).closest("section");
    expect(mixedReview).toHaveTextContent("$135.00");
    expect(mixedReview).not.toHaveTextContent("Customer sets price");
  });

  it("drops a plan suffix and gated add-on when the chosen option becomes unavailable", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Wax" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "10" } });
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Offer with"), { target: { value: screen.getByRole("option", { name: "Club wash" }).getAttribute("value") ?? "" } });
    fireEvent.click(screen.getByLabelText("Club wash"));
    fireEvent.click(screen.getByLabelText("Wax"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$105.00");
    fireEvent.click(screen.getByRole("button", { name: /Club wash/ }));
    if (!screen.queryByLabelText("Availability")) fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "paused" } });
    expect(screen.queryByLabelText("Wax")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$40.00");
    expect(screen.getByLabelText("Live preview")).not.toHaveTextContent("Total$40.00/month");
  });

  it("labels mixed prices from the fixed or cheapest plan amount", () => {
    const store = createStore();
    renderCatalog(store);
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Open price" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "ask" } });
    fireEvent.change(screen.getByLabelText("Suggested (USD)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Fixed wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(within(screen.getByRole("row", { name: /Open price/ })).getByLabelText("Open price price")).toHaveValue("95");

    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Year wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Repeat every"), { target: { value: "year" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Month wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(within(screen.getByRole("row", { name: /Year wash/ })).getByLabelText("Year wash price")).toHaveValue("50");
    expect(within(screen.getByRole("row", { name: /Year wash/ })).getByText("/year")).toBeInTheDocument();
  });

  it("keeps written questions in the order they were saved", () => {
    const store = createStore();
    renderCatalog(store);
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit (0)" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Anything else?" } });
    fireEvent.change(screen.getByLabelText("Answer type"), { target: { value: "text" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getAllByLabelText("Question")[1]!, { target: { value: "Which finish?" } });
    fireEvent.change(screen.getAllByLabelText("Answer type")[1]!, { target: { value: "one" } });
    fireEvent.change(screen.getByLabelText("Answer 1"), { target: { value: "Matte" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const saved = listServices(demoContext, store).find((service) => service.name === "Club wash");
    expect(serviceQuestionOrder(saved!.id).map((entry) => (entry.kind === "written" ? entry.prompt : saved!.questions.find((question) => question.id === entry.id)?.prompt))).toEqual([
      "Anything else?",
      "Which finish?",
    ]);
    fireEvent.click(screen.getByRole("link", { name: "Club wash" }));
    const prompts = within(screen.getByRole("region", { name: "Questions" })).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(prompts[0]).toContain("Anything else?");
    expect(prompts[1]).toContain("Which finish?");
  });

  it("keeps a required written question required after the service is reopened", () => {
    const store = createStore();
    renderCatalog(store);
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Harbor notes" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit (0)" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add question" }));
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Pickup notes" } });
    fireEvent.change(screen.getByLabelText("Answer type"), { target: { value: "text" } });
    fireEvent.click(screen.getByLabelText("Required"));
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const saved = listServices(demoContext, store).find((service) => service.name === "Harbor notes")!;
    expect(builderDraftFromService(demoContext, saved, store).questions).toEqual([
      expect.objectContaining({ name: "Pickup notes", kind: "text", required: true }),
    ]);
    fireEvent.click(screen.getByRole("link", { name: "Harbor notes" }));
    fireEvent.click(screen.getByRole("link", { name: "Edit service" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    const editQuestions = screen.queryByRole("button", { name: /Edit \(\d+\)/ });
    if (editQuestions) fireEvent.click(editQuestions);
    expect(screen.getByLabelText("Required")).toBeChecked();
  });

  it("opens the preview on the tenant calendar day and leaves mixed selections unlabelled as recurring", () => {
    renderCatalog();
    openDetails();
    const tenantDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    expect(screen.getByLabelText("Preview date")).toHaveValue(tenantDay);
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "95" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "many" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByLabelText("Club wash"));
    fireEvent.click(screen.getByLabelText("Interior Detail"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$135.00");
    expect(screen.getByLabelText("Live preview")).not.toHaveTextContent("Total$135.00/month");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    const review = screen.getByRole("heading", { name: "Review selection" }).closest("section");
    expect(review).toHaveTextContent("$135.00");
    expect(review).not.toHaveTextContent("/month");
  });

  it("carries the current add-on selection across mode switches", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Wax" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Ozone" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "15" } });
    fireEvent.click(screen.getByLabelText("Wax"));
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "qty" } });
    fireEvent.click(screen.getByRole("button", { name: "More Ozone" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$125.00");
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "one" } });
    expect(screen.getByLabelText("Wax")).toBeChecked();
    expect(screen.getByLabelText("Ozone")).not.toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$110.00");
  });

  it("keeps an available add-on when choose one drops an unavailable selection", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Wax" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add add-on" }));
    fireEvent.change(screen.getByLabelText("Add-on name"), { target: { value: "Ozone" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "15" } });
    fireEvent.click(screen.getByLabelText("Wax"));
    fireEvent.click(screen.getByLabelText("Ozone"));
    fireEvent.click(screen.getByRole("button", { name: /Wax/ }));
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "paused" } });
    fireEvent.change(screen.getByLabelText("Selection for Add-ons"), { target: { value: "one" } });
    expect(screen.getByLabelText("Ozone")).toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Total$115.00");
  });

  it("omits a subscription suffix when tied starting prices bill differently", () => {
    const store = createStore();
    renderCatalog(store);
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Flat wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const row = screen.getByRole("row", { name: /Flat wash/ });
    expect(within(row).getByLabelText("Flat wash price")).toHaveValue("50");
    expect(within(row).queryByText("/month")).not.toBeInTheDocument();
  });

  it("validates Step 1 availability and hides daily counts when nothing is linked", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "two" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number from 0 to 999,999.");
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Untitled option" }));
    expect(screen.queryByLabelText("Staff available")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    expect(screen.getByRole("heading", { name: "Fill in details" })).toBeInTheDocument();
  });

  it("leaves subscriptions out of staff setup and closes linked services on a zero date", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Club wash" } });
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    expect(screen.queryByRole("checkbox", { name: "Club wash" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Pricing"), { target: { value: "paid" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.click(screen.getByText("Change for a date"));
    const day = (screen.getByLabelText("Preview date") as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: day } });
    fireEvent.change(screen.getAllByLabelText("Staff available")[1]!, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Set date" }));
    expect(screen.getByText("Set to 0 for this date")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    expect(screen.getByRole("heading", { name: "Review selection" }).closest("section")).toHaveTextContent("0 appointments");
  });

  it("shares ATV counts across checked packages in the preview", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getByLabelText("Shared daily resource"), { target: { value: "atv" } });
    expect(screen.getByText("Which packages use ATVs?")).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("ATVs available")[0]!, { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("ATVs per package for Untitled option"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Trail ride" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "qty" } });
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$80.00");
    expect(screen.getByRole("button", { name: "More Trail ride" })).toBeDisabled();
  });

  it("keeps setup validation on the preview review action", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "two" } });
    fireEvent.click(screen.getByRole("button", { name: "Review selection →" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number from 0 to 999,999.");
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "2" } });
    fireEvent.click(screen.getByText("Change for a date"));
    const day = (screen.getByLabelText("Preview date") as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: day } });
    fireEvent.change(screen.getAllByLabelText("Staff available")[1]!, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Review selection →" }));
    expect(screen.getByRole("heading", { name: "Review selection" })).toBeInTheDocument();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Unavailable");
  });

  it("frees shared capacity when a selected service is outside its dates", () => {
    renderCatalog();
    openDetails();
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Morning wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "many" } });
    fireEvent.click(screen.getByLabelText("Morning wash"));
    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Last date"), { target: { value: "2020-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add service option" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Evening wash" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "55" } });
    fireEvent.click(screen.getByLabelText("Evening wash"));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Outside available dates");
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$55.00");
    expect(screen.getByLabelText("Evening wash")).toBeChecked();
  });

  it("keeps preview selections while an option is only temporarily unavailable", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Trail ride" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "qty" } });
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$40.00");

    fireEvent.click(screen.getByText("Additional settings"));
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "paused" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Unavailable");
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$0.00");
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "active" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$40.00");

    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "hidden" } });
    expect(screen.queryByRole("button", { name: "More Trail ride" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "active" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$40.00");

    const day = (screen.getByLabelText("Preview date") as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText("Last date"), { target: { value: "2020-01-01" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Outside available dates");
    fireEvent.change(screen.getByLabelText("Last date"), { target: { value: day } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$40.00");

    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "" } });
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("Unavailable");
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$40.00");

    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "many" } });
    expect(screen.getByLabelText("Trail ride")).toBeChecked();
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "paused" } });
    expect(screen.getByLabelText("Trail ride")).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Availability"), { target: { value: "active" } });
    expect(screen.getByLabelText("Trail ride")).toBeChecked();
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$20.00");
  });

  it("lowers a quantity that no longer fits the shared daily limit", () => {
    renderCatalog();
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Trail ride" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Selection for Service options"), { target: { value: "qty" } });
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    fireEvent.click(screen.getByRole("button", { name: "More Trail ride" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$60.00");
    fireEvent.click(screen.getByRole("button", { name: "Step 1 · Setup" }));
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$20.00");
    expect(screen.getByLabelText("Live preview")).not.toHaveTextContent("$60.00");
    fireEvent.click(screen.getByRole("button", { name: "Fewer Trail ride" }));
    expect(screen.getByLabelText("Live preview")).toHaveTextContent("$0.00");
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

  it("reopens the same service id in the approved builder and keeps bookings", () => {
    const store = createStore();
    renderCatalog(store);
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Cabin clean" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "80" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const created = listServices(demoContext, store).find((service) => service.name === "Cabin clean")!;
    fireEvent.click(screen.getByRole("link", { name: "Cabin clean" }));
    expect(screen.getByRole("link", { name: "Setup" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Edit service" }));
    expect(screen.getByRole("heading", { name: "Setup" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const saved = listServices(demoContext, store).filter((service) => service.name === "Cabin clean");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.id).toBe(created.id);
    expect(saved[0]?.basePrice).toBe(9000);
  });

  it("keeps customer-set price, daily availability, quantity questions, cart limits, and rental rates on same-id save", () => {
    const store = createStore();
    const rental = listServices(demoContext, store).find((service) => service.name === "Floor Sander Rental")!;
    const rentalDraft = builderDraftFromService(demoContext, rental, store);
    expect(rentalDraft.groups[0]?.items[0]?.price).toBe("65.00");
    updateService(demoContext, rental.id, {
      name: rental.name,
      description: rental.description,
      basePrice: 7000,
      durationMinutes: rental.durationMinutes,
      addons: [],
      options: [{ id: rentalDraft.groups[0]!.items[0]!.id, name: rental.name, description: rental.description, price: 7000 }],
    }, store);
    expect(getService(demoContext, rental.id, store)?.rental?.pricePerPeriod).toBe(7000);
    expect(getService(demoContext, rental.id, store)?.basePrice).toBe(0);

    const clean = listServices(demoContext, store).find((service) => service.name === "Deep Clean Visit")!;
    const cleanDraft = builderDraftFromService(demoContext, clean, store);
    expect(cleanDraft.questions.some((question) => question.name === "Bedrooms")).toBe(false);
    updateService(demoContext, clean.id, {
      name: clean.name,
      description: clean.description,
      basePrice: clean.basePrice,
      durationMinutes: clean.durationMinutes,
      addons: clean.addons.map((addon) => ({ id: addon.id, name: addon.name, price: addon.price })),
      questions: [],
    }, store);
    expect(getService(demoContext, clean.id, store)?.questions).toEqual([
      expect.objectContaining({ id: "q-bedrooms", kind: "quantity", minQty: 1, maxQty: 6 }),
    ]);

    const cart = listServices(demoContext, store).find((service) => service.name === "Bulk Item Pickup")!;
    const cartDraft = builderDraftFromService(demoContext, cart, store);
    expect(cartDraft.groups[0]?.mode).toBe("qty");
    expect(cartDraft.groups[0]?.items.map((item) => [item.min, item.max])).toEqual([["0", "10"], ["0", "10"], ["0", "5"]]);
    const reversed = [...cart.items].reverse();
    updateService(demoContext, cart.id, {
      name: cart.name,
      description: cart.description,
      basePrice: 0,
      durationMinutes: cart.durationMinutes,
      addons: cart.addons.map((addon) => ({ id: addon.id, name: addon.name, price: addon.price })),
      options: reversed.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description ?? "",
        price: item.unitPrice,
        minQty: item.minQty,
        maxQty: item.maxQty,
      })),
    }, store);
    expect(getService(demoContext, cart.id, store)?.items.map((item) => item.id)).toEqual(reversed.map((item) => item.id));
    expect(getService(demoContext, cart.id, store)?.items.map((item) => item.maxQty)).toEqual([5, 10, 10]);

    const priced = createService(demoContext, {
      name: "Customer quote",
      description: "Ask",
      basePrice: 0,
      durationMinutes: 30,
      addons: [],
      customerSetsPrice: true,
      options: [{ name: "Customer quote", description: "Ask", price: 0, customerSetsPrice: true }],
    }, store);
    setServiceAvailablePerDay(demoContext, priced.id, 4, store);
    const pricedDraft = builderDraftFromService(demoContext, getService(demoContext, priced.id, store)!, store);
    expect(pricedDraft.enabled.price).toBe(true);
    expect(pricedDraft.groups[0]?.items[0]?.pricing).toBe("ask");
    expect(pricedDraft.staff).toBe("4");
    updateService(demoContext, priced.id, {
      name: priced.name,
      description: priced.description,
      basePrice: 0,
      durationMinutes: priced.durationMinutes,
      addons: [],
      customerSetsPrice: true,
      options: [{ id: pricedDraft.groups[0]!.items[0]!.id, name: priced.name, description: "Ask", price: 0, customerSetsPrice: true }],
    }, store);
    expect(serviceCustomerSetsPrice(priced.id)).toBe(true);
    expect(serviceAvailablePerDay(demoContext, priced.id, store)).toBe(4);
  });

  it("saves a new daily limit when an edited service had none", () => {
    const store = createStore();
    const service = createService(demoContext, {
      name: "Open consult",
      description: "No cap yet",
      basePrice: 4000,
      durationMinutes: 30,
      addons: [],
    }, store);
    expect(serviceAvailablePerDay(demoContext, service.id, store)).toBeNull();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={[`/services/${service.id}/edit`]}>
          <Routes>
            <Route path="/services/:serviceId/edit" element={<ServiceBuilderPage />} />
            <Route path="/services" element={<ServicesPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    fireEvent.change(screen.getAllByLabelText("Staff available")[0]!, { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Daily slots per person"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Review selection →" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(serviceAvailablePerDay(demoContext, service.id, store)).toBe(6);
  });

  it("shows the cart or rental list price in the read-only preview", () => {
    const store = createStore();
    const cart = listServices(demoContext, store).find((service) => service.name === "Bulk Item Pickup")!;
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={[`/services/${cart.id}?preview=1`]}>
          <Routes>
            <Route path="/services/:serviceId" element={<ServiceDetailPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByRole("region", { name: "Read-only preview" })).toHaveTextContent("$45.00");
  });
});
