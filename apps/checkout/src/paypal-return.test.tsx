import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import App from "./App";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["return?", "return?cancel=1&", "return/invalid?"])(
  "keeps the PayPal %s tab separate from checkout and clears callback data",
  (path) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    const storage = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState(null, "", "/journey-paypal/" + path + "token=PRIVATE&PayerID=PRIVATE#PRIVATE");
    const view = render(<App />);
    expect(location.pathname + location.search + location.hash).toBe("/journey-paypal/return");
    expect(document.body.textContent).not.toMatch(/PRIVATE|payment succeeded|booking confirmed|cancelled/i);
    expect(screen.getByText("Check status")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(close).not.toHaveBeenCalled();
    view.unmount();
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Close this tab" }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toMatch(/using your browser/);
    expect(fetch).not.toHaveBeenCalled();
    expect(storage).not.toHaveBeenCalled();
  }
);
