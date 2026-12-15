import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Integrations from "./Integrations";
import { adapterHealthSnapshots } from "../data/api";

describe("Integrations", () => {
  it("lists every recorded provider observation with status and check time", () => {
    render(<Integrations />);
    expect(screen.getByRole("heading", { name: "Integration monitoring" })).toBeInTheDocument();
    for (const a of adapterHealthSnapshots()) {
      expect(screen.getAllByText(a.provider).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getAllByText(/UTC/).length).toBeGreaterThan(0);
  });

  it("filters by state and reflects the filtered count", () => {
    render(<Integrations />);
    const degraded = adapterHealthSnapshots().filter((a) => a.status === "degraded").length;
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "degraded" } });
    expect(
      Number((screen.getByText(/^[\d,]+ shown$/).textContent ?? "").match(/[\d,]+/)?.[0]),
    ).toBe(degraded);
  });

  it("opens a redacted investigation panel with no credentials and no recovery actions", () => {
    render(<Integrations />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0] ?? screen.getByRole("button", { name: "Viewing" }));
    expect(screen.getByText(/Investigation —/i)).toBeInTheDocument();
    expect(
      screen.getByText(/No credentials or secrets exist in this dataset/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Reconnect and retry are owner workflows/i),
    ).toBeInTheDocument();
    const { container } = render(<Integrations />);
    const text = container.textContent ?? "";
    // No credential-shaped values anywhere (the screen only names providers).
    expect(text).not.toMatch(/sk_live|sb_secret|whsec_|bearer\s+[a-z0-9]/i);
    expect(text).not.toMatch(/reconnect now|retry delivery/i);
  });

  it("states that per-business connection records do not exist", () => {
    render(<Integrations />);
    expect(
      screen.getByText(/Per-business connection records are not part of this dataset/i),
    ).toBeInTheDocument();
  });
});
