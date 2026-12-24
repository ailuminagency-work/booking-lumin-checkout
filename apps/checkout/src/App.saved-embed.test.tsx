import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { publishEmbedService, remainingOnDay, resetDemoEmbedCatalogMemory, type SavedEmbedService } from "../../portal/src/demo-embed/catalog";
import { clearEmbedCatalogShare } from "../../portal/src/demo-embed/catalogShare";
import { resetDemoDailyBookingMemory } from "../../portal/src/demo-onboarding/dailyAvailabilityShare";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function sampleService(): SavedEmbedService {
  return {
    id: "svc-interior",
    savedAt: "2026-12-18T12:00:00.000Z",
    businessName: "Demo Services Co",
    currency: "USD",
    timezone: "America/Chicago",
    availablePerDay: 2,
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
      staff: "2",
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
  };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  resetDemoEmbedCatalogMemory();
  clearEmbedCatalogShare();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetDemoDailyBookingMemory();
  vi.stubEnv("VITE_RUNTIME_ENV", "demo");
  vi.stubEnv("VITE_RUNTIME_MODE", "demo");
  vi.stubGlobal("location", { protocol: "http:", pathname: "/", search: "", hostname: "localhost" });
  // The saved-embed calendar disables dates before today. Keep December 21 bookable.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("checkout saved service embed", () => {
  it("keeps the demo wizard when no saved catalog has been shared", () => {
    render(<App />);
    expect(screen.getByText("Demo checkout")).toBeVisible();
    expect(screen.getByRole("button", { name: "Select Standard Consultation" })).toBeInTheDocument();
  });

  it("shows the saved service card after the owner publishes a catalog", () => {
    publishEmbedService(sampleService());
    render(<App />);
    expect(screen.queryByText("Demo checkout")).toBeNull();
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Interior Detail" })).toBeInTheDocument();
    expect(screen.getByText("$145")).toBeInTheDocument();
    expect(document.querySelector(".be-hero img")).toHaveAttribute("src", PIXEL);
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("60 minutes");
    expect(screen.getByTestId("embed-duration")).toHaveTextContent("2 remaining");
  });

  it("lets a customer complete a booking, release a failed day, and keep a confirmed day", () => {
    const service = sampleService();
    publishEmbedService(service);
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.queryByLabelText("Date")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^December 21, 2026,/ }));
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alex Rivera" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alex@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Simulate failure" }));
    expect(screen.getByRole("alert")).toHaveTextContent("declined");
    expect(remainingOnDay(service, "2026-12-21")).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Pay $145.00" }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(remainingOnDay(service, "2026-12-21")).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Simulate failure" }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(remainingOnDay(service, "2026-12-21")).toBe(1);
  });

  it("still shows the saved card after the checkout catalog is reloaded from the shared cookie", () => {
    publishEmbedService(sampleService());
    localStorage.removeItem("lumin.demo.embed-catalog.v1");
    localStorage.removeItem("lumin.demo.embed-latest.v1");
    render(<App />);
    expect(screen.getByRole("heading", { name: "Interior Detail" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByTestId("embed-availability")).toHaveTextContent("2 available on this date");
  });
});
