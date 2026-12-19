import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { applyDemoServiceScope } from "../../demo-onboarding/scopeStore";
import { DemoBookingJourneyPage } from "./DemoBookingJourneyPage";

afterEach(() => {
  cleanup();
  localStorage.removeItem("lumin.demo.booking-journey.v1");
  localStorage.removeItem("lumin.demo.journey-bookings.v1");
});

function renderJourney() {
  const store = createStore();
  applyDemoServiceScope(store, "car-detailing");
  return render(
    <MemoryRouter>
      <PortalProvider ctx={demoContext} store={store}>
        <DemoBookingJourneyPage />
      </PortalProvider>
    </MemoryRouter>,
  );
}

describe("owner booking journey", () => {
  it("uses the saved detailing service and keeps an edited journey after reload", () => {
    const view = renderJourney();
    expect(screen.getByLabelText("Service")).toHaveDisplayValue("Premium Detail Package");
    expect(screen.queryByText("Example detailing service")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Adopt a template" })).toBeNull();
    const inspector = screen.getByRole("region", { name: "Step inspector" });
    fireEvent.change(within(inspector).getByLabelText("Label"), { target: { value: "Premium Detail Package edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Add question" }));
    fireEvent.change(within(screen.getByRole("region", { name: "Step inspector" })).getByLabelText("Label"), {
      target: { value: "Anything we should know?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save journey" }));
    expect(screen.getByText("Journey saved in this browser.")).toBeVisible();
    view.unmount();
    renderJourney();
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Premium Detail Package edit");
    expect(screen.getByRole("region", { name: "Journey steps" })).toHaveTextContent("Anything we should know?");
  });

  it("follows the saved journey and keeps the created booking", () => {
    renderJourney();
    fireEvent.click(screen.getByRole("button", { name: "Follow journey" }));
    const follow = screen.getByRole("region", { name: "Follow booking journey" });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByLabelText("Compact"));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Day"), { target: { value: "2026-12-22" } });
    fireEvent.click(within(follow).getByRole("button", { name: "9:00 AM" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Full name"), { target: { value: "Alex Rivera" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.change(within(follow).getByLabelText("Email"), { target: { value: "alex.rivera@example.com" } });
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: "Continue" }));
    fireEvent.click(within(follow).getByRole("button", { name: /^Pay / }));
    expect(within(follow).getByRole("status")).toHaveTextContent("Booking confirmed");
    expect(within(follow).getByRole("status")).toHaveTextContent("Alex Rivera");
    cleanup();
    renderJourney();
    expect(screen.getByLabelText("Bookings created from this journey")).toHaveTextContent("Alex Rivera");
  });
});
