import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortalProvider } from "../components/PortalProvider";
import { confirmEmbedBooking, failEmbedBooking, holdEmbedBooking, publishEmbedService, remainingOnDay, resetDemoEmbedCatalogMemory, type SavedEmbedService } from "../demo-embed/catalog";
import { BookingEmbedCard } from "../demo-embed/BookingEmbedCard";
import { resetDemoDailyBookingMemory } from "../demo-onboarding/dailyAvailabilityShare";
import { clearEmbedCatalogShare } from "../demo-embed/catalogShare";
import { CheckoutConfigPage } from "../pages/CheckoutConfig";
import { CustomerEmbedPage } from "../pages/CustomerEmbed";
import { ServiceBuilderPage } from "../pages/ServiceBuilder";
import { ServicesPage } from "../pages/Services";
import { createStore, demoContext } from "../data/mockTenant";

beforeEach(() => {
  // Schedule days before today are disabled. These cases book December 21 and 22.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  resetDemoEmbedCatalogMemory();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  clearEmbedCatalogShare();
  resetDemoDailyBookingMemory();
  vi.useRealTimers();
});

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function sampleService(overrides: Partial<SavedEmbedService> = {}): SavedEmbedService {
  return {
    id: "svc-interior",
    savedAt: "2026-12-18T12:00:00.000Z",
    businessName: "Demo Services Co",
    currency: "USD",
    timezone: "America/Chicago",
    draft: {
      title: "Interior Detail",
      groups: [
        {
          id: "base",
          name: "Service options",
          mode: "one",
          items: [
            {
              id: "opt-interior",
              name: "Interior Detail",
              description: "Vacuum, wipe, and glass.",
              pricing: "paid",
              price: "145",
              plan: "month",
              image: PIXEL,
              discount: false,
              was: "",
              cap: "",
              state: "active",
              start: "",
              end: "",
              remaining: true,
              hide: false,
              durationMinutes: "60",
              needsStaff: true,
              unitsUsed: "1",
              min: "1",
              max: "",
              only: "",
            },
          ],
        },
        { id: "extra", name: "Add-ons", mode: "many", items: [] },
      ],
      questions: [],
      photoPrompt: "Upload a photo",
      photoRequired: false,
      notesLabel: "Notes",
      resource: "staff",
      staff: "1",
      slots: "1",
      overrides: [],
      layout: ["image", "name", "price", "description"],
      enabled: {
        image: true,
        price: true,
        description: true,
        extras: true,
        questions: true,
        request: false,
        notes: false,
      },
    },
    ...overrides,
  };
}

function scheduleDayButton(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const label = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1)));
  return screen.getByRole("button", { name: new RegExp(`^${label},`) });
}

function chooseScheduleDay(date: string) {
  fireEvent.click(scheduleDayButton(date));
}

function renderEmbed(path = "/book") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/book" element={<CustomerEmbedPage />} />
        <Route path="/book/:serviceId" element={<CustomerEmbedPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("customer embed", () => {
  it("shows the saved service card with image, title, price, duration, and availability", () => {
    publishEmbedService(sampleService());
    renderEmbed();
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Interior Detail" })).toBeInTheDocument();
    expect(screen.getByText("$145")).toBeInTheDocument();
    expect(screen.getByText("Vacuum, wipe, and glass.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book now" })).toBeInTheDocument();
    expect(document.querySelector(".be-hero img")).toHaveAttribute("src", PIXEL);
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument();
    expect(screen.queryByLabelText("Date")).toBeNull();
    expect(screen.getByRole("group", { name: "Choose a date" })).toBeInTheDocument();
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("60 minutes");
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("1 remaining");
  });

  it("lets a customer pick a time and complete the booking", () => {
    publishEmbedService(sampleService());
    renderEmbed("/book/svc-interior");
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-21");
    expect(screen.getByRole("heading", { name: "Choose a time" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alex Rivera" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Pay $145.00" }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(screen.getByText(/Alex Rivera/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Simulate failure" })).toBeNull();
  });

  it("hides times that are already inside the lead time on today", () => {
    publishEmbedService(sampleService());
    renderEmbed();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-18");
    expect(screen.queryByRole("button", { name: "9:00 AM" })).toBeNull();
    expect(screen.getByRole("button", { name: "2:00 PM" })).toBeEnabled();
  });

  it("blocks another booking after daily availability is used", () => {
    publishEmbedService(sampleService());
    renderEmbed();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-21");
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alex Rivera" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Pay $145.00" }));
    cleanup();
    renderEmbed();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-21");
    expect(scheduleDayButton("2026-12-21")).toHaveAttribute("data-mark", "full");
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("0 remaining");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    chooseScheduleDay("2026-12-22");
    expect(scheduleDayButton("2026-12-22")).toHaveAttribute("data-mark", "open");
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("1 remaining");
    expect(screen.getByRole("button", { name: "9:00 AM" })).toBeEnabled();
  });

  it("publishes the builder draft so the embed preview matches the saved service", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={["/services"]}>
          <Routes>
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/services/new" element={<ServiceBuilderPage />} />
            <Route path="/embed" element={<CheckoutConfigPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Create a service" }));
    fireEvent.change(screen.getByLabelText("Option name"), { target: { value: "Interior Detail" } });
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "145" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Vacuum, wipe, and glass." } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    cleanup();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter>
          <CheckoutConfigPage />
        </MemoryRouter>
      </PortalProvider>,
    );
    expect(screen.getByTestId("checkout-preview")).toHaveTextContent("Step 1 of 3");
    expect(screen.getByTestId("checkout-preview")).toHaveTextContent("Interior Detail");
    expect(screen.getByTestId("checkout-preview")).toHaveTextContent("$145");
    expect(screen.getByTestId("checkout-preview")).toHaveTextContent("Book now");
    expect(screen.getByRole("link", { name: "Open customer embed" })).toHaveAttribute("href", `${window.location.origin}/book`);
    expect(screen.getByRole("button", { name: "Book now" })).toBeDisabled();
  });

  it("keeps the list daily availability on the customer embed", () => {
    const store = createStore();
    render(
      <PortalProvider ctx={demoContext} store={store}>
        <MemoryRouter initialEntries={["/services"]}>
          <Routes>
            <Route path="/services" element={<ServicesPage />} />
          </Routes>
        </MemoryRouter>
      </PortalProvider>,
    );
    fireEvent.change(screen.getByLabelText("Premium Detail Package available per day"), { target: { value: "2" } });
    fireEvent.blur(screen.getByLabelText("Premium Detail Package available per day"));
    cleanup();
    renderEmbed("/book/5e601001-0000-4000-a000-000000000002");
    expect(screen.getByRole("heading", { name: "Premium Detail Package" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Compact"));
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("120 minutes");
    expect(screen.getByTestId("embed-availability")).toHaveTextContent("2 available on this date");
  });

  it("releases the day when the booking itself fails, and keeps a confirmed day after a later failed click", () => {
    const service = sampleService();
    publishEmbedService(service);
    holdEmbedBooking({
      id: "LMN-HOLD",
      serviceId: service.id,
      date: "2026-12-21",
      time: "09:00",
      durationMinutes: 60,
      optionName: "Interior Detail",
      totalLabel: "$145.00",
      customerName: "Alex Rivera",
      email: "alex@example.test",
      state: "pending_payment",
    });
    expect(remainingOnDay(service, "2026-12-21")).toBe(0);
    failEmbedBooking("LMN-HOLD");
    expect(remainingOnDay(service, "2026-12-21")).toBe(1);

    holdEmbedBooking({
      id: "LMN-PAID",
      serviceId: service.id,
      date: "2026-12-21",
      time: "10:00",
      durationMinutes: 60,
      optionName: "Interior Detail",
      totalLabel: "$145.00",
      customerName: "Alex Rivera",
      email: "alex@example.test",
      state: "pending_payment",
    });
    confirmEmbedBooking("LMN-PAID");
    expect(remainingOnDay(service, "2026-12-21")).toBe(0);
    failEmbedBooking("LMN-PAID");
    expect(remainingOnDay(service, "2026-12-21")).toBe(0);

    renderEmbed();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-21");
    expect(scheduleDayButton("2026-12-21")).toHaveAttribute("data-mark", "full");
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("0 remaining");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("prices a quantity option from the saved minimum and stops at the saved maximum", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    service.availablePerDay = null;
    service.draft.staff = "8";
    service.draft.groups[0]!.mode = "qty";
    option.min = "3";
    option.max = "4";
    option.price = "10";
    option.needsStaff = false;
    render(<BookingEmbedCard service={service} date="2026-12-21" actionLabel="Book now" />);
    fireEvent.click(screen.getByRole("button", { name: "More Interior Detail" }));
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("$30")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More Interior Detail" }));
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("$40")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More Interior Detail" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Fewer Interior Detail" }));
    expect(screen.getByText("3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fewer Interior Detail" }));
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("$0")).toBeInTheDocument();
  });

  it("keeps the plan period on the total only when the saved card would", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    option.pricing = "plan";
    option.plan = "month";
    option.price = "40";
    service.draft.groups[1]!.items = [
      {
        ...option,
        id: "addon-wax",
        name: "Wax",
        pricing: "paid",
        price: "15",
        needsStaff: false,
      },
    ];
    service.draft.questions = [
      {
        id: "q-scent",
        name: "Scent",
        kind: "many",
        answers: [{ id: "a-citrus", name: "Citrus", price: "5" }],
      },
    ];
    render(<BookingEmbedCard service={service} date="2026-12-21" />);
    expect(screen.getByText("$40/month")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Wax"));
    expect(screen.getByText("$55")).toBeInTheDocument();
    expect(screen.queryByText("$55/month")).toBeNull();
    fireEvent.click(screen.getByLabelText("Wax"));
    fireEvent.click(screen.getByLabelText("Citrus"));
    expect(screen.getByText("$45")).toBeInTheDocument();
    expect(screen.queryByText("$45/month")).toBeNull();
  });

  it("lets a customer enter a custom price for the service and a selected add-on", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    option.pricing = "ask";
    option.price = "145";
    service.draft.groups[1]!.items = [
      {
        ...option,
        id: "addon-custom",
        name: "Custom wax",
        pricing: "ask",
        price: "20",
        needsStaff: false,
      },
    ];
    render(<BookingEmbedCard service={service} date="2026-12-21" actionLabel="Book now" />);
    fireEvent.change(screen.getByLabelText("Your price for Interior Detail"), { target: { value: "160" } });
    expect(screen.getByText("$160")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Custom wax"));
    fireEvent.change(screen.getByLabelText("Your price for Custom wax"), { target: { value: "25" } });
    expect(screen.getByText("$185")).toBeInTheDocument();
  });

  it("lets a quantity add-on move between the saved minimum and maximum", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    service.draft.groups[1]!.mode = "qty";
    service.draft.groups[1]!.items = [
      {
        ...option,
        id: "addon-mats",
        name: "Mats",
        pricing: "paid",
        price: "10",
        min: "2",
        max: "3",
        needsStaff: false,
      },
    ];
    render(<BookingEmbedCard service={service} date="2026-12-21" />);
    fireEvent.click(screen.getByRole("button", { name: "More Mats" }));
    expect(screen.getByText("$165")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More Mats" }));
    expect(screen.getByText("$175")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More Mats" })).toBeDisabled();
  });

  it("hides a paused option the owner chose to hide when it is unavailable", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    service.draft.groups[0]!.items = [
      { ...option, id: "opt-paused", name: "Paused detail", state: "paused", hide: true },
      { ...option, id: "opt-open", name: "Open detail" },
      { ...option, id: "opt-plus", name: "Plus detail" },
    ];
    render(<BookingEmbedCard service={service} date="2026-12-21" actionLabel="Book now" />);
    expect(screen.queryByLabelText("Paused detail")).toBeNull();
    expect(screen.getByLabelText("Open detail")).toBeInTheDocument();
    expect(screen.getByLabelText("Plus detail")).toBeInTheDocument();
  });

  it("lets a customer book a service that opens after today, and blocks a date outside that window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
    try {
      const service = sampleService();
      service.draft.groups[0]!.items[0]!.start = "2026-12-21";
      publishEmbedService(service);
      renderEmbed();
      expect(screen.getByRole("button", { name: "Book now" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Book now" }));
      chooseScheduleDay("2026-12-18");
      expect(scheduleDayButton("2026-12-18")).toHaveAttribute("data-mark", "outside");
      expect(screen.getByRole("status")).toHaveTextContent("Outside available dates");
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
      chooseScheduleDay("2026-12-21");
      expect(scheduleDayButton("2026-12-21")).toHaveAttribute("data-mark", "open");
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("button", { name: "9:00 AM" })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("books the available option when the first choose-one option is sold out and hidden", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    service.draft.groups[0]!.items = [
      { ...option, id: "opt-sold", name: "Sold detail", cap: "0", hide: true },
      { ...option, id: "opt-open", name: "Open detail" },
    ];
    publishEmbedService(service);
    renderEmbed();
    expect(screen.queryByText("Sold detail")).toBeNull();
    expect(screen.getByRole("button", { name: "Book now" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("Open detail");
  });

  it("blocks Schedule when another selected option is outside the chosen date", () => {
    const service = sampleService();
    const option = service.draft.groups[0]!.items[0]!;
    service.draft.groups[0]!.mode = "many";
    service.draft.groups[0]!.items = [
      { ...option, id: "opt-open", name: "Open detail" },
      { ...option, id: "opt-later", name: "Later detail", end: "2026-12-20" },
    ];
    publishEmbedService(service);
    renderEmbed();
    fireEvent.click(screen.getByLabelText("Open detail"));
    fireEvent.click(screen.getByLabelText("Later detail"));
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    chooseScheduleDay("2026-12-21");
    expect(scheduleDayButton("2026-12-21")).toHaveAttribute("data-mark", "outside");
    expect(screen.getByRole("status")).toHaveTextContent("Outside available dates");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("marks Schedule days as open, full, or outside the saved date window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
    try {
      const service = sampleService();
      service.draft.groups[0]!.items[0]!.start = "2026-12-20";
      service.draft.groups[0]!.items[0]!.end = "2026-12-24";
      publishEmbedService(service);
      holdEmbedBooking({
        id: "LMN-FULL",
        serviceId: service.id,
        date: "2026-12-22",
        time: "09:00",
        durationMinutes: 60,
        optionName: "Interior Detail",
        totalLabel: "$145.00",
        customerName: "Alex Rivera",
        email: "alex@example.test",
        state: "confirmed",
      });
      renderEmbed();
      expect(screen.queryByRole("group", { name: "Choose a date" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Book now" }));
      expect(screen.queryByLabelText("Date")).toBeNull();
      expect(scheduleDayButton("2026-12-18")).toHaveAttribute("data-mark", "outside");
      expect(scheduleDayButton("2026-12-21")).toHaveAttribute("data-mark", "open");
      expect(scheduleDayButton("2026-12-22")).toHaveAttribute("data-mark", "full");
      expect(scheduleDayButton("2026-12-25")).toHaveAttribute("data-mark", "outside");
      expect(screen.getByText("Open")).toBeInTheDocument();
      expect(screen.getByText("Full")).toBeInTheDocument();
      expect(screen.getAllByText("Outside available dates").length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
