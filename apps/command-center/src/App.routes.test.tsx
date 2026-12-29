import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";

afterEach(() => {
  vi.unstubAllEnvs();
});

function openDemoCommandCenter() {
  vi.stubEnv("VITE_RUNTIME_ENV", "demo");
  vi.stubEnv("VITE_RUNTIME_MODE", "demo");
  render(
    <MemoryRouter initialEntries={["/"]}>
      <App />
    </MemoryRouter>,
  );
}

describe("Command Center reference routes", () => {
  it("exposes all 13 reference screens in the navigation", () => {
    openDemoCommandCenter();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    for (const label of [
      "Overview",
      "Businesses",
      "Bookings",
      "Economics",
      "Subscriptions",
      "Usage & limits",
      "System health",
      "Integrations",
      "Support",
      "Audit & incidents",
      "Permissions",
      "Release",
    ]) {
      expect(nav).toHaveTextContent(label);
    }
    // 12 nav destinations + the business record detail route.
    expect(screen.getAllByRole("link").length).toBeGreaterThanOrEqual(12);
  });

  it("renders the honest unsupported states for screens without backing records", () => {
    openDemoCommandCenter();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    fireEvent.click(within(nav).getByRole("link", { name: "Support" }));
    expect(
      screen.getByRole("heading", { name: "Support management" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/No “New case” form or “Record note” control/i)).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole("link", { name: "Permissions" }));
    expect(
      screen.getByRole("heading", { name: "Administrative permissions" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No invite, change, or revoke controls are rendered/i),
    ).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole("link", { name: "Release" }));
    expect(screen.getByRole("heading", { name: "Release & environments" })).toBeInTheDocument();
    expect(
      screen.getByText(/No promote or rollback buttons exist/i),
    ).toBeInTheDocument();
  });
});
