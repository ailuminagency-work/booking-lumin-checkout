import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { updateTenantSettings } from "../../data/api";
import { createStore, demoContext, type PortalStore } from "../../data/mockTenant";
import { CommunicationsPage } from "./Communications";

afterEach(cleanup);

function renderCommunications(store: PortalStore = createStore()) {
  render(<PortalProvider ctx={demoContext} store={store}><MemoryRouter><CommunicationsPage /></MemoryRouter></PortalProvider>);
  return screen.getByRole("heading", { name: "Recorded domain events" }).closest("section")!;
}
/** The demo seeds 81 events; every business profile save records one more, newer than all of them. */
function storeWith(saves: number) {
  const store = createStore();
  for (let i = 0; i < saves; i++) updateTenantSettings(demoContext, { name: `Demo business ${i}` }, store);
  return store;
}
const recorded = (store: PortalStore) => store.events.filter(event => event.tenantId === demoContext.tenantId);
/** The reference of the booking whose newest event is the oldest of all: never among the newest 100 once capped. */
function oldestReference(store: PortalStore) {
  const newest = new Map<string, string>();
  for (const event of recorded(store)) {
    const reference = event.data["reference"];
    if (typeof reference === "string" && reference && (newest.get(reference) ?? "") < event.at) newest.set(reference, event.at);
  }
  return [...newest].sort((a, b) => a[1].localeCompare(b[1]))[0]![0];
}

describe("Communications: recorded events beyond the newest 100", () => {
  it("says it lists only the newest 100 instead of presenting 100 as the total", () => {
    const store = storeWith(29);
    expect(recorded(store)).toHaveLength(110);
    const events = renderCommunications(store);
    expect(within(events).getByText("Newest 100")).toBeInTheDocument();
    expect(within(events).queryByText(/^1\d\d recorded$/)).toBeNull();
    expect(within(events).getByText("More than 100 events are recorded in this workspace. Only the newest 100 are listed and searched here."))
      .toBeInTheDocument();
    expect(within(events).getByRole("status")).toHaveTextContent("100 of the newest 100 recorded events");
    expect(within(events).getAllByRole("row").slice(1)).toHaveLength(100);
  });

  it("says a search covers only the newest 100 when an older booking has no event among them", () => {
    const store = storeWith(29);
    const reference = oldestReference(store);
    const events = renderCommunications(store);
    fireEvent.change(within(events).getByLabelText("Search events"), { target: { value: reference } });
    expect(within(events).getByRole("status")).toHaveTextContent("None of the newest 100 recorded events match these filters.");
    expect(within(events).queryAllByRole("row")).toHaveLength(0);
  });

  it("keeps the plain count, with no cap note, while every event is listed", () => {
    const store = storeWith(19);
    const events = renderCommunications(store);
    expect(within(events).getByText("100 recorded")).toBeInTheDocument();
    expect(within(events).getByRole("status")).toHaveTextContent("100 of 100 recorded events");
    expect(within(events).queryByText(/Only the newest/)).toBeNull();
  });

  it("describes the list as workspace events, since profile saves are listed too", () => {
    const events = renderCommunications(storeWith(1));
    expect(within(events).getAllByText("Tenant settings updated").length).toBeGreaterThan(0);
    expect(within(events).queryByText(/booking events/i)).toBeNull();
    expect(within(events).getByText("Events saved in this workspace, not delivery attempts")).toBeInTheDocument();
  });
});

describe("Communications: Clear filters", () => {
  it("hands the keyboard to the search field instead of dropping it to the page body", () => {
    const events = renderCommunications();
    fireEvent.change(within(events).getByLabelText("Event type"), { target: { value: "booking.confirmed" } });
    fireEvent.change(within(events).getByLabelText("Search events"), { target: { value: "LMN" } });
    const clear = within(events).getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(within(events).queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(within(events).getByLabelText("Search events")).toHaveValue("");
    expect(within(events).getByLabelText("Event type")).toHaveValue("");
    expect(within(events).getByLabelText("Search events")).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });
});
