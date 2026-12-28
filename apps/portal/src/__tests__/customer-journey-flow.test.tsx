import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setServiceAvailablePerDay } from "../data/api";
import { appStore, createStore, demoContext } from "../data/mockTenant";
import {
  getEmbedBooking,
  getSavedEmbedService,
  holdEmbedBooking,
  listEmbedBookings,
  publishEmbedService,
  resetDemoEmbedCatalogMemory,
  syncEmbedCatalogFromStore,
} from "../demo-embed/catalog";
import { clearEmbedCatalogShare } from "../demo-embed/catalogShare";
import { saveDemoOnboarding } from "../demo-onboarding/choice";
import { listJourneyBookings, saveJourney, tourVacationJourney } from "../demo-onboarding/demoJourney";
import { restoreEmbedBookings } from "../demo-onboarding/demoEmbedBookings";
import { readDemoDailyShare, resetDemoDailyBookingMemory } from "../demo-onboarding/dailyAvailabilityShare";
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
  setServiceAvailablePerDay(demoContext, FAMILY_TOUR, null, appStore);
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
  it.each([["single", 1], ["compact", 2], ["guided", 4]] as const)("honors the saved %s arrangement at checkout", (layout, count) => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    saveJourney({ ...tourVacationJourney(service)!, arrangement: { layout } });
    renderBook();
    expect(screen.getByText("Step 1 of " + count)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("4 travelers"));
    fireEvent.change(screen.getByRole("textbox", { name: "Pickup hotel" }), { target: { value: "Harbor Hotel" } });
    if (layout === "guided") continueStep();
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-22" } });
    fireEvent.change(screen.getByLabelText("Vacation end", { selector: "input" }), { target: { value: "2026-12-24" } });
    fireEvent.click(screen.getByRole("button", { name: "9:00 AM" }));
    if (layout !== "single") continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Full name" }), { target: { value: "Riley Family" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "riley.family@example.test" } });
    if (layout === "guided") continueStep();
    fireEvent.click(screen.getByRole("button", { name: /^Pay / }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    expect(listEmbedBookings()).toMatchObject([{
      state: "confirmed", date: "2026-12-22", returnDate: "2026-12-24", customerName: "Riley Family",
      journeyAnswers: { "Pickup hotel": "Harbor Hotel", "Family size": "4 travelers" },
    }]);
  });

  it("walks the saved vacation steps and keeps the date range", () => {
    renderBook();
    expect(screen.getByText("Step 1 of 14")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Family Tour Bus" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book now" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    expect(screen.getByText("Step 2 of 14")).toBeInTheDocument();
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
    expect(screen.getByText("Step 14 of 14")).toBeInTheDocument();
    expect(screen.getByText(/2026-12-22 to 2026-12-24/)).toBeInTheDocument();
    const saved = listEmbedBookings().find((row) => row.customerName === "Riley Family");
    expect(saved?.journeyAnswers?.["Pickup hotel"]).toBe("Harbor Hotel");
    expect(saved?.journeyAnswers?.["Family size"]).toBe("4 travelers");
  });

  it("keeps a custom question answer on the restored owner booking", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    const document = tourVacationJourney(service)!;
    const steps = [...document.steps];
    const phoneAt = steps.findIndex((step) => step.kind === "phone");
    steps.splice(phoneAt + 1, 0, {
      id: "custom_a1b2c3d4e5f6",
      kind: "question",
      label: "Hotel room number",
      required: true,
      condition: null,
    });
    saveJourney({ ...document, steps });
    renderBook();
    expect(screen.getByText("Step 1 of 15")).toBeInTheDocument();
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
    fireEvent.change(screen.getByRole("textbox", { name: "Hotel room number" }), { target: { value: "412" } });
    continueStep();
    continueStep();
    fireEvent.click(screen.getByRole("button", { name: /^Pay / }));
    expect(screen.getByRole("heading", { name: "Booking confirmed" })).toBeInTheDocument();
    const saved = listEmbedBookings().find((row) => row.customerName === "Riley Family");
    expect(saved?.id).toBeTruthy();
    expect(getEmbedBooking(saved!.id)?.journeyAnswers?.["Hotel room number"]).toBe("412");

    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    restoreEmbedBookings(store);
    expect(listJourneyBookings().find((row) => row.reference === saved!.id)?.answers["Hotel room number"]).toBe("412");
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

  it("keeps a required written card question and its answer", () => {
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        questions: [
          ...saved.draft.questions,
          { id: "written-pickup-notes", name: "Pickup notes", kind: "text", required: true, answers: [] },
        ],
        enabled: { ...saved.draft.enabled, questions: true },
      },
    });
    renderBook();
    expect(screen.getByLabelText("Pickup notes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book now" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Pickup notes"), { target: { value: "Meet at the lobby" } });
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
    const savedBooking = listEmbedBookings().find((row) => row.customerName === "Riley Family");
    expect(savedBooking?.journeyAnswers?.["Pickup notes"]).toBe("Meet at the lobby");
    const store = createStore();
    applyDemoServiceScope(store, "tours-experiences");
    restoreEmbedBookings(store);
    expect(listJourneyBookings().find((row) => row.reference === savedBooking!.id)?.answers["Pickup notes"]).toBe("Meet at the lobby");
  });

  it("charges a card-only add-on in the journey total", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    saveJourney(tourVacationJourney(service)!);
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    const lunch = {
      ...saved.draft.groups[0]!.items[0]!,
      id: "addon-lunch",
      name: "Harbor lunch",
      price: "20",
      durationMinutes: "0",
      needsStaff: false,
    };
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        groups: [saved.draft.groups[0]!, { id: "extra", name: "Add-ons", mode: "many", items: [lunch] }],
        enabled: { ...saved.draft.enabled, extras: true },
      },
    });
    renderBook();
    fireEvent.click(screen.getByLabelText("Harbor lunch"));
    expect(screen.getByRole("button", { name: "Book now" }).closest(".be-card") ?? document.body).toHaveTextContent("$269");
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
    expect(screen.getByRole("button", { name: "Pay $269.00" })).toBeInTheDocument();
  });

  it("blocks a vacation range when a later day is full", () => {
    setServiceAvailablePerDay(demoContext, FAMILY_TOUR, 1, appStore);
    holdEmbedBooking({
      id: "LMN-FULL23",
      serviceId: FAMILY_TOUR,
      date: "2026-12-23",
      time: "09:00",
      durationMinutes: 180,
      optionName: "Family Tour Bus",
      totalLabel: "$249.00",
      customerName: "Casey Hold",
      email: "casey.hold@example.test",
      state: "confirmed",
    });
    renderBook();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByLabelText("4 travelers"));
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Pickup hotel" }), { target: { value: "Harbor Hotel" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-22" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation end", { selector: "input" }), { target: { value: "2026-12-24" } });
    continueStep();
    expect(screen.getByText(/Daily availability for this service is used up/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent("fully booked");
  });

  it("lets a held vacation booking finish when daily availability is one", () => {
    setServiceAvailablePerDay(demoContext, FAMILY_TOUR, 1, appStore);
    renderBook();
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
    expect(listEmbedBookings().find((row) => row.customerName === "Riley Family")?.state).toBe("confirmed");
  });

  it("moves the daily count when a held vacation start changes", () => {
    setServiceAvailablePerDay(demoContext, FAMILY_TOUR, 1, appStore);
    renderBook();
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByLabelText("4 travelers"));
    continueStep();
    fireEvent.change(screen.getByRole("textbox", { name: "Pickup hotel" }), { target: { value: "Harbor Hotel" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-22" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation end", { selector: "input" }), { target: { value: "2026-12-23" } });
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
    expect(screen.getByRole("button", { name: /^Pay / })).toBeInTheDocument();
    expect(readDemoDailyShare().booked[`${FAMILY_TOUR}:2026-12-22`]).toBe(1);
    for (let step = 0; step < 12; step += 1) {
      if (screen.queryByLabelText("Vacation start", { selector: "input" })) break;
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    }
    fireEvent.change(screen.getByLabelText("Vacation start", { selector: "input" }), { target: { value: "2026-12-26" } });
    continueStep();
    fireEvent.change(screen.getByLabelText("Vacation end", { selector: "input" }), { target: { value: "2026-12-27" } });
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
    expect(screen.getByRole("button", { name: /^Pay / })).toBeInTheDocument();
    expect(readDemoDailyShare().booked[`${FAMILY_TOUR}:2026-12-22`] ?? 0).toBe(0);
    expect(readDemoDailyShare().booked[`${FAMILY_TOUR}:2026-12-26`]).toBe(1);
  });

  it("drops a cleared optional card answer after Back", () => {
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        questions: [
          ...saved.draft.questions,
          { id: "written-pickup-notes", name: "Pickup notes", kind: "text", required: false, answers: [] },
        ],
        enabled: { ...saved.draft.enabled, questions: true },
      },
    });
    renderBook();
    fireEvent.change(screen.getByLabelText("Pickup notes"), { target: { value: "Meet at the lobby" } });
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Pickup notes")).toHaveValue("Meet at the lobby");
    fireEvent.change(screen.getByLabelText("Pickup notes"), { target: { value: "" } });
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
    const savedBooking = listEmbedBookings().find((row) => row.customerName === "Riley Family");
    expect(savedBooking?.journeyAnswers?.["Pickup notes"]).toBeUndefined();
  });

  it("drops a cleared card add-on from the journey total after Back", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    saveJourney(tourVacationJourney(service)!);
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    const lunch = {
      ...saved.draft.groups[0]!.items[0]!,
      id: "addon-lunch",
      name: "Harbor lunch",
      price: "20",
      durationMinutes: "0",
      needsStaff: false,
    };
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        groups: [saved.draft.groups[0]!, { id: "extra", name: "Add-ons", mode: "many", items: [lunch] }],
        enabled: { ...saved.draft.enabled, extras: true },
      },
    });
    renderBook();
    fireEvent.click(screen.getByLabelText("Harbor lunch"));
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Harbor lunch")).toBeChecked();
    fireEvent.click(screen.getByLabelText("Harbor lunch"));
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
    expect(screen.getByRole("button", { name: "Pay $249.00" })).toBeInTheDocument();
  });

  it("keeps a card add-on quantity after Back", () => {
    const service = appStore.services.find((row) => row.id === FAMILY_TOUR)!;
    saveJourney(tourVacationJourney(service)!);
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    const lunch = {
      ...saved.draft.groups[0]!.items[0]!,
      id: "addon-lunch",
      name: "Harbor lunch",
      price: "20",
      durationMinutes: "0",
      needsStaff: false,
    };
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        groups: [saved.draft.groups[0]!, { id: "extra", name: "Add-ons", mode: "qty", items: [lunch] }],
        enabled: { ...saved.draft.enabled, extras: true },
      },
    });
    renderBook();
    fireEvent.click(screen.getByRole("button", { name: "More Harbor lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "More Harbor lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Fewer Harbor lunch" }).parentElement).toHaveTextContent("2");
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
    expect(screen.getByRole("button", { name: "Pay $289.00" })).toBeInTheDocument();
  });

  it("keeps a customer-set card price after Back", () => {
    const saved = getSavedEmbedService(FAMILY_TOUR)!;
    publishEmbedService({
      ...saved,
      draft: {
        ...saved.draft,
        groups: [
          {
            ...saved.draft.groups[0]!,
            items: saved.draft.groups[0]!.items.map((item, index) => (index === 0 ? { ...item, pricing: "ask" as const } : item)),
          },
          ...saved.draft.groups.slice(1),
        ],
      },
    });
    renderBook();
    fireEvent.change(screen.getByLabelText("Your price for Family Tour Bus"), { target: { value: "300" } });
    fireEvent.click(screen.getByRole("button", { name: "Book now" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Your price for Family Tour Bus")).toHaveValue("300");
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
    expect(screen.getByRole("button", { name: "Pay $300.00" })).toBeInTheDocument();
  });
});
