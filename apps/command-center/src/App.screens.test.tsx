import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { PLATFORM_DATASET } from "./data/platformData";

afterEach(() => {
  vi.unstubAllEnvs();
});

function openDemoAt(path: string) {
  vi.stubEnv("VITE_RUNTIME_ENV", "demo");
  vi.stubEnv("VITE_RUNTIME_MODE", "demo");
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

const business = PLATFORM_DATASET.tenants[3]!;

describe("every demo route mounts its own screen through App (CC-18)", () => {
  it.each([
    ["/", "Platform overview"],
    ["/businesses", "Businesses"],
    [`/businesses/${business.id}`, business.name],
    ["/bookings", "Bookings"],
    ["/economics", "Economics"],
    ["/subscriptions", "Subscriptions & plans"],
    ["/usage", "Usage & limits"],
    ["/health", "System health"],
    ["/integrations", "Integration monitoring"],
    ["/support", "Support management"],
    ["/audit", "Audit & incident records"],
    ["/permissions", "Administrative permissions"],
    ["/release", "Release & environments"],
    ["/no-such-screen", "Not found"],
  ])("%s renders %s under the sample-data banner", (path, heading) => {
    openDemoAt(path);
    const main = screen.getByRole("main");
    const headings = within(main).getAllByRole("heading", { level: 1 });
    expect(headings.map((h) => h.textContent)).toEqual([heading]);
    expect(main.querySelector(".demo-scope-bar [role=status]")).toHaveTextContent("DEMO · SAMPLE DATA — not connected to business records.");
  });
});

describe("phone navigation menu focus (N-CC-11)", () => {
  it("moves focus to the page when the current page is chosen from the menu", () => {
    openDemoAt("/release");
    const toggle = screen.getByRole("button", { name: "Navigation menu" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const current = within(nav).getByRole("link", { name: "Release" });
    expect(current).toHaveAttribute("aria-current", "page");
    current.focus();
    fireEvent.click(current);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("main")).toHaveFocus();
  });

  it("moves focus to the page when the current page is chosen again with a query string", () => {
    openDemoAt("/bookings?month=2026-08");
    const toggle = screen.getByRole("button", { name: "Navigation menu" });
    fireEvent.click(toggle);
    const link = within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Bookings" });
    link.focus();
    fireEvent.click(link);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("main")).toHaveFocus();
    expect(screen.getByRole("heading", { level: 1, name: "Bookings" })).toBeInTheDocument();
  });

  it("moves focus to the new page when another page is chosen from the menu", () => {
    openDemoAt("/release");
    fireEvent.click(screen.getByRole("button", { name: "Navigation menu" }));
    const link = within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Audit & incidents" });
    link.focus();
    fireEvent.click(link);
    expect(screen.getByRole("heading", { level: 1, name: "Audit & incident records" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveFocus();
  });
});

describe("the space reserved above focus follows the sticky banner (COM-01)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("writes the banner's measured height on the page content and follows its resizes", () => {
    let bannerHeight = 97.25;
    const resized = new Map<Element, () => void>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element) {
          resized.set(target, () => this.callback([], this as unknown as ResizeObserver));
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const measure = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (!this.classList.contains("demo-scope-bar")) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: bannerHeight, width: 360, height: bannerHeight, toJSON: () => ({}) } as DOMRect;
    });
    openDemoAt("/usage");
    const main = screen.getByRole("main");
    const banner = main.querySelector(".demo-scope-bar")!;
    expect(main).toHaveClass("demo-content");
    // Rounded up, so the reserved space is never short of the banner.
    expect(main.style.getPropertyValue("--demo-bar-h")).toBe("98px");

    // The banner rewraps to one line on a wider window.
    bannerHeight = 51.5;
    act(() => resized.get(banner)!());
    expect(main.style.getPropertyValue("--demo-bar-h")).toBe("52px");
  });

  it("reserves it with a scroll margin inside the content, never with html scroll-padding", () => {
    const css = ["./journey.css", "./styles.css"]
      .map((file) => readFileSync(new URL(file, import.meta.url), "utf8"))
      .join("\n")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    // scroll-padding on html also applies to the sticky, separately scrolling
    // sidebar, so Shift+Tab through its links would scroll the page.
    expect(css).not.toMatch(/scroll-padding/);
    expect(css).toMatch(/\.demo-content \* \{scroll-margin-top:calc\(var\(--demo-bar-h,\d+px\) \+ \d+px\)\}/);
  });
});
