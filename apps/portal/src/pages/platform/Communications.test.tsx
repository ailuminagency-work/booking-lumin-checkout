import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext } from "../../data/mockTenant";
import { CommunicationsPage } from "./Communications";

afterEach(cleanup);

function renderCommunications() {
  const store = createStore();
  render(
    <PortalProvider ctx={demoContext} store={store}>
      <MemoryRouter><CommunicationsPage /></MemoryRouter>
    </PortalProvider>,
  );
  return store;
}

describe("Owner 22 — Communications", () => {
  it("shows the honest unavailable delivery queue and inspector first", () => {
    renderCommunications();
    expect(screen.getByRole("heading", { name: "Communications" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Message queue" })).toBeInTheDocument();
    expect(screen.getByText("No delivery log connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Selected message" })).toBeInTheDocument();
    expect(screen.getByText("No delivery selected")).toBeInTheDocument();
    expect(screen.getByText(/Queue acceptance would not be delivery/)).toBeInTheDocument();
  });

  it("never offers unsupported writes: no new message, new template, send or retry", () => {
    renderCommunications();
    for (const label of ["New message", "New template", "Send", "Review retry", "Retry", "Send test", "Activate", "Templates on"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
  });

  it("reports every required delivery state as not reported instead of inventing a provider status", () => {
    renderCommunications();
    const states = screen.getByRole("heading", { name: "Delivery states" }).closest("section")!;
    for (const state of ["Queued", "Delivered", "Retryable", "Failed", "Dead-letter", "Uncertain"]) {
      expect(within(states).getByText(state)).toBeInTheDocument();
    }
    expect(within(states).getAllByText("Not reported")).toHaveLength(7);
  });

  it("lists the workspace's recorded domain events as read-only evidence, not as deliveries", () => {
    const store = renderCommunications();
    const events = screen.getByRole("heading", { name: "Recorded domain events" }).closest("section")!;
    const recorded = store.events.filter(event => event.tenantId === demoContext.tenantId);
    expect(within(events).getByText(`${Math.min(recorded.length, 100)} recorded`)).toBeInTheDocument();
    expect(within(events).getByRole("columnheader", { name: "Event" })).toBeInTheDocument();
    expect(within(events).getByRole("columnheader", { name: "Booking" })).toBeInTheDocument();
    expect(within(events).getByRole("columnheader", { name: "Recorded" })).toBeInTheDocument();
    expect(within(events).getAllByText("Booking confirmed").length).toBeGreaterThan(0);
    // Recorded events never claim a recipient, channel or delivery outcome.
    expect(within(events).queryByText(/delivered|recipient email|sent to/i)).toBeNull();
    expect(within(events).getByText(/No message was queued, sent or retried from them/)).toBeInTheDocument();
  });

  it("filters recorded events by event type and by search, with honest empty results", () => {
    renderCommunications();
    const events = screen.getByRole("heading", { name: "Recorded domain events" }).closest("section")!;
    fireEvent.change(within(events).getByLabelText("Event type"), { target: { value: "booking.confirmed" } });
    const rows = within(events).getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.textContent).toContain("booking.confirmed");

    fireEvent.change(within(events).getByLabelText("Search events"), { target: { value: "no-such-event-xyz" } });
    expect(within(events).getByRole("status")).toHaveTextContent("No recorded events match these filters.");
    expect(within(events).queryAllByRole("row")).toHaveLength(0);

    fireEvent.click(within(events).getByRole("button", { name: "Clear filters" }));
    expect(within(events).getByLabelText("Search events")).toHaveValue("");
    expect(within(events).getByLabelText("Event type")).toHaveValue("");
  });

  it("switches to the templates tab and lists the reference template set as not configured", () => {
    renderCommunications();
    fireEvent.click(screen.getByRole("tab", { name: "Templates" }));
    expect(screen.getByRole("heading", { name: "Message templates" })).toBeInTheDocument();
    for (const name of ["Booking confirmation", "Appointment reminder", "Cancellation notice"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getAllByText("Not configured").length).toBeGreaterThanOrEqual(4);
    // The queue panel is hidden while the templates tab is active.
    expect(screen.queryByText("No delivery log connected")).not.toBeVisible();
  });

  it("reports recorded channel providers with their connection status and no send control", () => {
    renderCommunications();
    fireEvent.click(screen.getByRole("tab", { name: "Templates" }));
    const channels = screen.getByRole("heading", { name: "Channel providers" }).closest("section")!;
    for (const provider of ["Built-in mock provider", "Email (SMTP)", "SMS gateway"]) {
      expect(within(channels).getByText(provider)).toBeInTheDocument();
    }
    expect(within(channels).getAllByText("Not connected")).toHaveLength(3);
    expect(within(channels).getAllByText("Never verified")).toHaveLength(3);
    expect(within(channels).getByText(/sends nothing by itself/)).toBeInTheDocument();
    expect(within(channels).queryByRole("button")).toBeNull();
  });

  it("keeps both tab panels labelled for assistive technology", () => {
    renderCommunications();
    const queue = screen.getByRole("tab", { name: "Delivery queue" });
    expect(queue).toHaveAttribute("aria-selected", "true");
    expect(queue).toHaveAttribute("aria-controls");
  });
});
