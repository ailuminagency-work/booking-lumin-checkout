import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import type { Slot } from "@lumin/contracts";
import * as engines from "./engines";
import App from "./App";
import { ConnectedCheckout } from "./connected/ConnectedCheckout";

/** Two times on Mon, Feb 4 2030 (tenant time 10 and 11 AM CST). */
const ten: Slot = { start: "2030-02-04T16:00:00.000Z", end: "2030-02-04T17:00:00.000Z", remainingCapacity: 1 };
const eleven: Slot = { start: "2030-02-04T17:00:00.000Z", end: "2030-02-04T18:00:00.000Z", remainingCapacity: 1 };

/** Availability that answers only when the test says so (one release per read). */
function holdAvailability() {
  const releases: (() => void)[] = [];
  vi.spyOn(engines, "listExistingHolds").mockImplementation(
    () => new Promise((resolve) => releases.push(() => resolve([]))),
  );
  vi.spyOn(engines.availabilityEngine, "getSlots").mockReturnValue([ten, eleven]);
  return async () => {
    await act(async () => {
      for (const release of releases.splice(0)) release();
    });
  };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubEnv("VITE_RUNTIME_ENV", "demo");
  vi.stubEnv("VITE_RUNTIME_MODE", "demo");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("demo wizard — focus follows the step (D-CKD-03)", () => {
  it("keeps focus on the Date & time heading once availability has loaded", async () => {
    const releaseAvailability = holdAvailability();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Select Standard Consultation" }));
    const heading = await screen.findByRole("heading", { name: "Choose your date and time" });
    // Focus lands on the heading while the times are still loading...
    await waitFor(() => expect(heading).toHaveFocus());

    await releaseAvailability();
    await screen.findByRole("group", { name: "Choose a date" });

    // ...and stays there: the heading is the same element, not a replacement.
    expect(screen.getByRole("heading", { name: "Choose your date and time" })).toBe(heading);
    expect(heading).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("announces Review by its own heading and restores Date & time focus on Back", async () => {
    const releaseAvailability = holdAvailability();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Select Standard Consultation" }));
    await releaseAvailability();
    const times = await screen.findByRole("group", { name: "Choose a start time" });
    fireEvent.click(within(times).getAllByRole("button")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const review = await screen.findByRole("heading", { level: 2, name: "Review: Standard Consultation" });
    await waitFor(() => expect(review).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const heading = await screen.findByRole("heading", { name: "Choose your date and time" });
    await waitFor(() => expect(heading).toHaveFocus());
    await releaseAvailability();
    await screen.findByRole("group", { name: "Choose a date" });
    expect(heading).toHaveFocus();
  });

  it("moves focus to the Options heading after a service is chosen", async () => {
    holdAvailability();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Select Deep Clean Package" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Make it yours" });
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe("demo-only styling hook", () => {
  it("marks the demo wizard, and only the demo wizard, as .demo-wizard", async () => {
    holdAvailability();
    const demo = render(<App />);
    const shell = demo.container.querySelector("main");
    expect(shell).toHaveClass("checkout-shell", "demo-wizard");
    demo.unmount();

    // The real connected request page shares .checkout-shell but never gets
    // the demo's 15px text, mint gradient or dark button label.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const connected = render(
      <ConnectedCheckout
        config={{
          url: "https://example.supabase.co",
          publishableKey: "sb_publishable_synthetic_fixture",
          tenantId: "11111111-1111-4111-8111-111111111111",
        }}
      />,
    );
    const page = connected.container.querySelector("main");
    expect(page).toHaveClass("checkout-shell", "connected-request");
    expect(page).not.toHaveClass("demo-wizard");
  });
});
