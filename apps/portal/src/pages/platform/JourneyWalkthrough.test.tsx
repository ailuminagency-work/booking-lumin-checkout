import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JourneyDocument, type JourneyArrangement } from "@lumin/workflow";
import { setServiceAvailablePerDay } from "../../data/api";
import { createStore, demoContext } from "../../data/mockTenant";
import { rememberDemoDailyBooking, resetDemoDailyBookingMemory } from "../../demo-onboarding/dailyAvailabilityShare";
import { defaultJourneyFor, listJourneyBookings } from "../../demo-onboarding/demoJourney";
import { JourneyWalkthrough } from "./JourneyWalkthrough";

const day = "2027-02-10";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-02T18:00:00Z"));
});
afterEach(() => {
  cleanup();
  localStorage.removeItem("lumin.demo.journey-bookings.v1");
  document.cookie = "booking-lumin-demo-daily-availability=; Path=/; Max-Age=0";
  resetDemoDailyBookingMemory();
  vi.useRealTimers();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function start(arrangement: JourneyArrangement) {
  const store = createStore();
  const service = store.services.find((row) => row.name === "Premium Detail Package")!;
  const draft = defaultJourneyFor(service)!;
  draft.steps.splice(draft.steps.findIndex((row) => row.kind === "review"), 0, {
    kind: "question", id: "custom_111111111111", label: "Drop-off instructions", required: true, condition: null,
  });
  const onBooked = vi.fn();
  const session = (layout: JourneyArrangement) => (
    <JourneyWalkthrough ctx={demoContext} store={store} service={service} onBooked={onBooked} saved={[]}
      document={JourneyDocument.parse({ ...draft, arrangement: layout })} />
  );
  const view = render(session(arrangement));
  click("Follow journey");
  return { store, service, onBooked, change: (layout: JourneyArrangement) => view.rerender(session(layout)) };
}

it("validates all fields on a single demo card and forgets add-ons hidden by a new arrangement", () => {
  const { change, onBooked } = start({ layout: "single" });
  fireEvent.click(screen.getByLabelText(/Ceramic top coat/));
  change({ layout: "single", hideAddons: true });
  click("Follow journey");
  expect(screen.queryByText(/^Step \d+ of/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  expect(screen.queryByLabelText(/Ceramic top coat/)).toBeNull();
  expect(screen.getByText(/^Total /)).toBeVisible();
  click(/^Pay /);
  expect(screen.getByRole("alert")).toHaveTextContent("Choose an answer");
  fireEvent.click(screen.getByLabelText("Compact"));
  fill("Day", day);
  click("9:00 AM");
  fill("Full name", "Example Customer");
  fill("Email", "visitor@example.test");
  click(/^Pay /);
  expect(screen.getByRole("alert")).toHaveTextContent("Drop-off instructions — Answer this question");
  expect(onBooked).not.toHaveBeenCalled();
  expect(listJourneyBookings()).toHaveLength(0);
  fill("Drop-off instructions", "Use the east entrance");
  click(/^Pay /);
  expect(onBooked).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent("Booking confirmed");
  expect(listJourneyBookings()[0]?.booking.selection.addonIds).toEqual([]);
  expect(listJourneyBookings()[0]?.answers["Drop-off instructions"]).toBe("Use the east entrance");
});

it("keeps selections across grouped screens and rechecks capacity before confirming", () => {
  const { service, store, onBooked } = start({ layout: "guided" });
  setServiceAvailablePerDay(demoContext, service.id, 1, store);
  expect(screen.getByText("Step 1 of 4")).toBeVisible();
  fireEvent.click(screen.getByLabelText("Compact"));
  fireEvent.click(screen.getByLabelText(/Ceramic top coat/));
  click("Continue");
  fill("Day", day);
  click("9:00 AM");
  click("Continue");
  fill("Full name", "Example Customer");
  fill("Email", "visitor@example.test");
  fill("Drop-off instructions", "Call first");
  click("Back");
  expect(screen.getByLabelText("Day")).toHaveValue(day);
  click("Continue");
  expect(screen.getByLabelText("Drop-off instructions")).toHaveValue("Call first");
  click("Continue");
  expect(screen.getByText("Step 4 of 4")).toBeVisible();
  rememberDemoDailyBooking(service.id, day, "other-customer");
  click(/^Pay /);
  expect(screen.getByRole("alert")).toHaveTextContent("fully booked");
  expect(screen.getByText("Step 2 of 4")).toBeVisible();
  expect(onBooked).not.toHaveBeenCalled();
  expect(listJourneyBookings()).toHaveLength(0);
});
