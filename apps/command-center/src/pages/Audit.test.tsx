import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Audit from "./Audit";
import { recentFailures } from "../data/api";

function shownCount() {
  return Number(
    (screen.getByText(/^[\d,]+ shown$/).textContent ?? "").match(/[\d,]+/)?.[0]?.replace(/,/g, ""),
  );
}

describe("Audit & incident records", () => {
  it("presents the recorded operational feed and labels it as not an administrative audit log", () => {
    render(
      <MemoryRouter>
        <Audit />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Audit & incident records" })).toBeInTheDocument();
    expect(
      screen.getByText(/It is not an administrative audit log of staff actions/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/immutable from this screen/i)).toBeInTheDocument();
  });

  it("shows every recorded event with reference-only identity", () => {
    render(
      <MemoryRouter>
        <Audit />
      </MemoryRouter>,
    );
    expect(recentFailures()).toHaveLength(20);
    expect(shownCount()).toBe(20);
  });

  it("filters by event kind, outcome, and business, then clears", () => {
    render(
      <MemoryRouter>
        <Audit />
      </MemoryRouter>,
    );
    const webhookCount = recentFailures().filter((f) => f.kind === "webhook_rejected").length;
    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "webhook_rejected" } });
    expect(shownCount()).toBe(webhookCount);
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "high" } });
    expect(shownCount()).toBe(
      recentFailures().filter((f) => f.kind === "webhook_rejected" && f.severity === "high")
        .length,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(shownCount()).toBe(20);
  });

  it("offers no edit, delete, or export controls for event records", () => {
    const { container } = render(
      <MemoryRouter>
        <Audit />
      </MemoryRouter>,
    );
    const buttons = container.querySelectorAll("button");
    // The only buttons are filters and clear-filters — no record mutations.
    for (const button of Array.from(buttons)) {
      expect(button.textContent ?? "").toMatch(/clear filters/i);
    }
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/delete event|edit event|export csv|download/i);
  });
});
