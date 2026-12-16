import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Health from "./Health";
import { adapterHealthSnapshots, recentFailures } from "../data/api";
import { formatTimestamp } from "../lib/format";

function renderHealth() {
  return render(
    <MemoryRouter>
      <Health />
    </MemoryRouter>,
  );
}

describe("Health", () => {
  it("shows a tile per recorded adapter observation with the recorded check time", () => {
    renderHealth();
    expect(screen.getByRole("heading", { name: "System health" })).toBeInTheDocument();
    const adapters = adapterHealthSnapshots();
    for (const a of adapters) {
      expect(screen.getAllByText(`${a.kind} adapter`).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(a.provider).length).toBeGreaterThanOrEqual(1);
    }
    expect(
      screen.getByText(new RegExp(`Observed ${formatTimestamp(adapters[0]!.checkedAt)} UTC`)),
    ).toBeInTheDocument();
  });

  it("filters the service inventory by recorded state and restores it", () => {
    renderHealth();
    const adapters = adapterHealthSnapshots();
    const ok = adapters.filter((a) => a.status === "ok").length;

    expect(screen.getAllByRole("link", { name: /^Investigate .+ adapter$/ })).toHaveLength(adapters.length);
    expect(
      screen.getByText(`${adapters.length} of ${adapters.length} shown`),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("State"), { target: { value: "ok" } });
    expect(screen.getAllByRole("link", { name: /^Investigate .+ adapter$/ })).toHaveLength(ok);
    expect(screen.getByText(`${ok} of ${adapters.length} shown`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getAllByRole("link", { name: /^Investigate .+ adapter$/ })).toHaveLength(adapters.length);
  });

  it("scopes each inventory drilldown to that row's provider", () => {
    renderHealth();
    for (const a of adapterHealthSnapshots()) {
      expect(
        screen.getByRole("link", { name: `Investigate ${a.provider} ${a.kind} adapter` }),
      ).toHaveAttribute("href", `/integrations?provider=${encodeURIComponent(a.provider)}`);
    }
  });

  it("marks environment and revision as not recorded instead of inventing them", () => {
    renderHealth();
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThanOrEqual(
      adapterHealthSnapshots().length * 2,
    );
    expect(
      (screen.getByLabelText("Environment") as HTMLSelectElement).disabled,
    ).toBe(true);
    expect(screen.queryByText(/^production$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^staging$/i)).not.toBeInTheDocument();
  });

  it("keeps liveness and readiness distinct and unavailable, never inferred", () => {
    renderHealth();
    expect(screen.getByText("Liveness (process up)")).toBeInTheDocument();
    expect(screen.getByText("Readiness (dependencies usable)")).toBeInTheDocument();
    expect(
      screen.getByText(/a separate liveness probe result is not recorded/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Readiness requires dependency probes, which are not recorded/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 distinct check time/i)).toBeInTheDocument();
  });

  it("links the release gates to the release screen and offers no restart or deploy control", () => {
    renderHealth();
    expect(screen.getByRole("link", { name: "Open release" })).toHaveAttribute("href", "/release");
    expect(screen.getByText(/Schema parity/i)).toBeInTheDocument();
    expect(
      screen.getByText(/No restart, deploy, or remediation controls are offered/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /restart|deploy|refresh|retry/i })).toBeNull();
  });

  it("scopes the header action to provider investigation and lists recorded failures", () => {
    renderHealth();
    expect(screen.getByRole("link", { name: "Investigate providers" })).toHaveAttribute(
      "href",
      "/integrations",
    );
    const failures = recentFailures();
    expect(screen.getByText(new RegExp(`Last ${failures.length} platform failures`))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Audit & incidents/i })).toHaveAttribute(
      "href",
      "/audit",
    );
    // Booking references only — never customer identity.
    for (const f of failures.filter((e) => e.bookingReference)) {
      expect(screen.getAllByText(f.bookingReference as string).length).toBeGreaterThanOrEqual(1);
    }
    // No customer identity is available anywhere in the dataset or the screen.
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  });
});
