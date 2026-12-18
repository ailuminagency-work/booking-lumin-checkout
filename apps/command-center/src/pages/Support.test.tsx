import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Support from "./Support";
import { adapterHealthSnapshots, recentFailures } from "../data/api";
import { formatCount, formatTimestamp } from "../lib/format";

function renderSupport() {
  return render(
    <MemoryRouter>
      <Support />
    </MemoryRouter>,
  );
}

describe("Support", () => {
  it("labels the screen a proposal with no case register, form, or write control", () => {
    const { container } = renderSupport();
    expect(screen.getByRole("heading", { name: "Support management" })).toBeInTheDocument();
    expect(
      screen.getByText("Proposed screen — no support backend is connected."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Support case records are not available" }),
    ).toBeInTheDocument();
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    // No invented case identifiers or sample case rows.
    expect(container.textContent ?? "").not.toMatch(/case-\d|CS-\d{3,}|ticket-\d/i);
  });

  it("lists the fields a connected backend would need as unavailable", () => {
    renderSupport();
    for (const label of [
      "Case register",
      "Case notes / timeline",
      "Priority and state",
      "Assignment and resolution",
      "Support action audit trail",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText("Not available")).toHaveLength(5);
  });

  it("points to the recorded read-only alternatives instead of a fake case workflow", () => {
    renderSupport();
    const failures = recentFailures();
    const adapters = adapterHealthSnapshots();
    expect(screen.getByRole("link", { name: /Audit & incidents/i })).toHaveAttribute(
      "href",
      "/audit",
    );
    expect(screen.getByRole("link", { name: /integration monitoring/i })).toHaveAttribute(
      "href",
      "/integrations",
    );
    expect(screen.getByRole("link", { name: /system health/i })).toHaveAttribute("href", "/health");
    expect(screen.getByRole("link", { name: /businesses/i })).toHaveAttribute("href", "/businesses");

    expect(
      screen.getByText(
        new RegExp(
          `${formatCount(failures.length)} events in the platform feed · most recent ${formatTimestamp(failures[0]!.timestamp)} UTC`,
        ),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`${adapters.length} adapter observations, platform-wide`)),
    ).toBeInTheDocument();
  });

  it("states that case-level states are not modelled without a backend", () => {
    renderSupport();
    expect(
      screen.getByText(/Missing-permission and duplicate-case states are not modelled here/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No “New case” form or “Record note” control/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/No assignment or resolution controls exist/i)).toBeInTheDocument();
  });
});
