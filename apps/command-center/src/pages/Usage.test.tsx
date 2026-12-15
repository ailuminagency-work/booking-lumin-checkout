import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Usage from "./Usage";
import { apiUsageTotals } from "../data/api";

describe("Usage & limits", () => {
  it("shows recorded platform-wide API traffic and per-business booking volume", () => {
    render(
      <MemoryRouter>
        <Usage />
      </MemoryRouter>,
    );
    const api = apiUsageTotals();
    expect(screen.getByText("API requests (12mo)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Usage & limits" })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(api.requests.toLocaleString("en-US")))).toBeInTheDocument();
    expect(screen.getByText("Usage by business")).toBeInTheDocument();
  });

  it("marks per-business API counters and limit warnings unavailable, never zero", () => {
    const { container } = render(
      <MemoryRouter>
        <Usage />
      </MemoryRouter>,
    );
    expect(
      screen.getAllByText(/API counters are recorded platform-wide, not per business./i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText(
        /No meter limits or quota definitions are recorded, so no warning can be raised./i,
      ).length,
    ).toBeGreaterThanOrEqual(1);
    // Limit definition rows stay unavailable — no quota is invented as zero.
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/quota:\s*0|limit:\s*0/i);
  });

  it("offers no quota or limit change controls", () => {
    const { container } = render(
      <MemoryRouter>
        <Usage />
      </MemoryRouter>,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/increase quota|set limit|edit limit/i);
  });
});
