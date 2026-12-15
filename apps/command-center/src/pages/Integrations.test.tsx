import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import Integrations from "./Integrations";
import { adapterHealthSnapshots } from "../data/api";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.search}</span>;
}

function renderIntegrations(entry = "/integrations") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Integrations />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("Integrations", () => {
  it("lists every recorded provider observation with status and check time", () => {
    renderIntegrations();
    expect(screen.getByRole("heading", { name: "Integration monitoring" })).toBeInTheDocument();
    for (const a of adapterHealthSnapshots()) {
      expect(screen.getAllByText(a.provider).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getAllByText(/UTC/).length).toBeGreaterThan(0);
  });

  it("filters by state and reflects the filtered count", () => {
    renderIntegrations();
    const degraded = adapterHealthSnapshots().filter((a) => a.status === "degraded").length;
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "degraded" } });
    expect(
      Number((screen.getByText(/^[\d,]+ shown$/).textContent ?? "").match(/[\d,]+/)?.[0]),
    ).toBe(degraded);
  });

  it("opens a redacted investigation panel with no credentials and no recovery actions", () => {
    renderIntegrations();
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0] ?? screen.getByRole("button", { name: "Viewing" }));
    expect(screen.getByText(/Investigation —/i)).toBeInTheDocument();
    expect(
      screen.getByText(/No credentials or secrets exist in this dataset/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Reconnect and retry are owner workflows/i),
    ).toBeInTheDocument();
    const text = document.body.textContent ?? "";
    // No credential-shaped values anywhere (the screen only names providers).
    expect(text).not.toMatch(/sk_live|sb_secret|whsec_|bearer\s+[a-z0-9]/i);
    expect(text).not.toMatch(/reconnect now|retry delivery/i);
  });

  it("states that per-business connection records do not exist", () => {
    renderIntegrations();
    expect(
      screen.getAllByText(/Per-business connection records are not part of this dataset/i).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("applies a scoped ?provider= drilldown from Overview to the filter and investigation", () => {
    renderIntegrations("/integrations?provider=mock-calendar");
    const providerSelect = screen.getByLabelText("Provider") as HTMLSelectElement;
    expect(providerSelect.value).toBe("mock-calendar");
    expect(screen.getByText("1 shown")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Investigation — mock-calendar (calendar)" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("mock-calendar").length).toBeGreaterThanOrEqual(1);
    // Only the scoped provider's row is rendered.
    expect(screen.queryByRole("row", { name: /mock-pay/ })).not.toBeInTheDocument();
    expect(screen.getByRole("row", { name: /mock-calendar/ })).toBeInTheDocument();
  });

  it("states an unknown ?provider= instead of silently widening the view", () => {
    renderIntegrations("/integrations?provider=not-a-real-provider");
    expect(screen.getByRole("status")).toHaveTextContent(
      /No recorded provider matches “not-a-real-provider”/,
    );
    expect(screen.getByText(/Recorded providers:/)).toBeInTheDocument();
    // All recorded observations are still shown, and the scope is explained.
    expect(screen.getByText(`${adapterHealthSnapshots().length} shown`)).toBeInTheDocument();
    expect(
      (screen.getByLabelText("Provider") as HTMLSelectElement).value,
    ).toBe("all");
  });

  it("writes the provider filter to the URL and clears it again", () => {
    renderIntegrations();
    expect(screen.getByTestId("location")).toHaveTextContent("");

    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "mock-pay" } });
    expect(screen.getByTestId("location").textContent).toBe("?provider=mock-pay");
    expect(
      screen.getByRole("heading", { name: "Investigation — mock-pay (payment)" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("location").textContent).toBe("");
    expect(
      screen.getByText(`${adapterHealthSnapshots().length} shown`),
    ).toBeInTheDocument();
  });

  it("marks revoked tokens and scope loss as unavailable rather than healthy", () => {
    renderIntegrations("/integrations?provider=mock-webhook-out");
    expect(screen.getByText("Revoked token")).toBeInTheDocument();
    expect(screen.getByText("Scope loss")).toBeInTheDocument();
    expect(
      screen.getByText(/cannot distinguish a revoked credential from any other outage/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Granted scopes are not recorded for this connection/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/does not confirm that provider delivery is currently succeeding/i)).toBeInTheDocument();
  });
});
