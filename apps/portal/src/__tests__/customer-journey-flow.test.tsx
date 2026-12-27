import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appStore, demoContext } from "../data/mockTenant";
import { resetDemoEmbedCatalogMemory, syncEmbedCatalogFromStore } from "../demo-embed/catalog";
import { clearEmbedCatalogShare } from "../demo-embed/catalogShare";
import { DEMO_ONBOARDING_KEY, saveDemoOnboarding } from "../demo-onboarding/choice";
import { saveJourney, tourVacationJourney } from "../demo-onboarding/demoJourney";
import { resetDemoDailyBookingMemory } from "../demo-onboarding/dailyAvailabilityShare";
import { applyDemoServiceScope } from "../demo-onboarding/scopeStore";
import { CustomerEmbedPage } from "../pages/CustomerEmbed";

const FAMILY_TOUR = "5e601001-0000-4000-a000-00000000000d";
const seededServices = appStore.services.slice();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T18:00:00.000Z"));
  appStore.services = seededServices.slice();
  saveDemoOnboarding({
    ownerName: "Jonathan Wong",
    email: "jonathan.wong@example.test",
    serviceKey: "tours-experiences",
  });
  applyDemoServiceScope(appStore, "tours-experiences");
  syncEmbedCatalogFromStore(demoContext, appStore);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  appStore.services = seededServices.slice();
  localStorage.clear();
  resetDemoEmbedCatalogMemory();
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  clearEmbedCatalogShare();
  resetDemoDailyBookingMemory();
});

function renderBook(path = `/book/${FAMILY_TOUR}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/book" element={<CustomerEmbedPage />} />
        <Route path="/book/:serviceId" element={<CustomerEmbedPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function continueStep() {
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

describe("customer tours journey", () => {
  it("walks the saved vacation steps and keeps the date range", () => {
    renderBook();
    expect(screen.getByRole("heading", { name: "Family Tour Bus" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book now" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByLabelText("4 travelers"));
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Pickup hotel" }), { target: { value: "Harbor Hotel" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-22" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation end", { selector: "input" }), { target: { value: "2026-12-24" } });
    continueStep();
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    continueStep();
    continueStep();
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Full name" }), { target: { value: "Riley Family" } });
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "riley.family@example.test" } });
    continueStep();
    continueStep();
    continueStep();
    fireEvent.click(screen.getByRole("button", { name: /^Pay / }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(screen.getByText(/2026-12-22 to 2026-12-24/)).toBeInTheDocument();
  });

  it("follows a customized saved journey label", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    const document = tourVacationJourney(service)!;
    saveJourney({
      ...document,
      steps: document.steps.map((step) => (step.kind === "pickup_location" ? { ...step, label: "Hotel pickup" } : step)),
    });
    renderBook();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByLabelText("4 travelers"));
    continueStep();
    expect(screen.getByRole("textbox", { name: "Hotel pickup" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Pickup hotel" })).toBeNull();
  });

  it("does not ask for a vacation end the owner removed", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    const document = tourVacationJourney(service)!;
    saveJourney({
      ...document,
      steps: document.steps.filter((step) => step.kind !== "return_date"),
    });
    renderBook();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByLabelText("4 travelers"));
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Pickup hotel" }), { target: { value: "Harbor Hotel" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-22" } });
    continueStep();
    expect(screen.queryByLabelText("Vacation end", { selector: "input" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Check availability" })).toBeInTheDocument();
  });
});
