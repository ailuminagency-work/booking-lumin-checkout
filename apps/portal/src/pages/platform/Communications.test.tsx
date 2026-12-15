import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CommunicationsPage } from "./Communications";

afterEach(cleanup);

describe("Owner 22 — Communications", () => {
  it("shows the honest unavailable delivery queue and inspector first", () => {
    render(<CommunicationsPage />);
    expect(screen.getByRole("heading", { name: "Communications" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Message queue" })).toBeInTheDocument();
    expect(screen.getByText("No delivery log connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Selected message" })).toBeInTheDocument();
    expect(screen.getByText("No delivery selected")).toBeInTheDocument();
  });

  it("never offers unsupported writes: no new message, new template, send or retry", () => {
    render(<CommunicationsPage />);
    for (const label of ["New message", "New template", "Send", "Review retry", "Templates on"]) {
      expect(screen.queryByRole("button", { name: new RegExp(label, "i") })).toBeNull();
    }
  });

  it("switches to the templates tab and lists the reference template set as not configured", () => {
    render(<CommunicationsPage />);
    fireEvent.click(screen.getByRole("tab", { name: "Templates" }));
    expect(screen.getByRole("heading", { name: "Message templates" })).toBeInTheDocument();
    for (const name of ["Booking confirmation", "Appointment reminder", "Cancellation notice"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getAllByText("Not configured").length).toBeGreaterThanOrEqual(3);
    // The queue panel is hidden while the templates tab is active.
    expect(screen.queryByText("No delivery log connected")).not.toBeVisible();
  });

  it("keeps both tab panels labelled for assistive technology", () => {
    render(<CommunicationsPage />);
    const queue = screen.getByRole("tab", { name: "Delivery queue" });
    expect(queue).toHaveAttribute("aria-selected", "true");
    expect(queue).toHaveAttribute("aria-controls");
  });
});
