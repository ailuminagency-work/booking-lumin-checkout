import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Audit from "./Audit";
import Bookings from "./Bookings";
import BusinessDetail from "./BusinessDetail";
import Businesses from "./Businesses";
import Economics from "./Economics";
import Health from "./Health";
import Integrations from "./Integrations";
import Overview from "./Overview";
import Subscriptions from "./Subscriptions";
import Usage from "./Usage";
import { DataTable } from "../components/PageKit";
import { adapterHealthSnapshots, recentFailures } from "../data/api";
import { PLATFORM_DATASET } from "../data/platformData";

// The first business with sample events, so the record's events table renders.
const business = PLATFORM_DATASET.tenants.find((t) => recentFailures().some((f) => f.tenantName === t.name))!;

function renderAt(element: ReactElement, entry = "/") {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/businesses/:businessId" element={element} />
        <Route path="*" element={element} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("every demo table has an accessible name (CC-14)", () => {
  it.each([
    ["Overview", <Overview />, undefined, 1],
    ["Businesses", <Businesses />, undefined, 1],
    ["Business record", <BusinessDetail />, `/businesses/${business.id}`, 1],
    ["Bookings", <Bookings />, undefined, 1],
    ["Economics", <Economics />, undefined, 1],
    ["Subscriptions", <Subscriptions />, undefined, 2],
    ["Usage", <Usage />, undefined, 1],
    ["System health", <Health />, undefined, 2],
    ["Integrations", <Integrations />, undefined, 1],
    ["Audit", <Audit />, undefined, 1],
  ] as Array<[string, ReactElement, string | undefined, number]>)("%s", (_name, element, entry, count) => {
    const { container } = renderAt(element, entry);
    const tables = Array.from(container.querySelectorAll("table"));
    expect(tables).toHaveLength(count);
    const names = tables.map((table) => table.getAttribute("aria-label") ?? "");
    for (const name of names) expect(name).toMatch(/\S/);
    expect(new Set(names).size).toBe(names.length);
    // aria-label is only meaningful on an element with a role.
    for (const element of container.querySelectorAll("div[aria-label]")) {
      expect(element.getAttribute("role")).not.toBeNull();
    }
  });
});

describe("row actions say which row they act on (CC-14)", () => {
  it("describes each Businesses Open link by its business name", () => {
    renderAt(<Businesses />);
    const links = screen.getAllByRole("link", { name: "Open" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      const row = link.closest("tr")!;
      const name = row.querySelector(".tenant-name")?.textContent ?? "";
      expect(name).not.toBe("");
      expect(link).toHaveAccessibleDescription(name);
    }
  });

  it("names each Usage record link with its business", () => {
    renderAt(<Usage />);
    for (const tenant of PLATFORM_DATASET.tenants) {
      expect(screen.getByRole("link", { name: `Open business record for ${tenant.name}` })).toHaveAttribute(
        "href",
        `/businesses/${tenant.id}`,
      );
    }
  });

  it.each([
    ["Audit", <Audit />, "Filter event records"],
    ["Integrations", <Integrations />, "Filter provider health"],
    ["System health", <Health />, "Filter service inventory"],
  ] as Array<[string, ReactElement, string]>)("names the %s filter toolbar as a group", (_name, element, label) => {
    renderAt(element);
    expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
  });

  it("keeps the compact Not available reason available to screen readers", () => {
    const { container } = renderAt(<Subscriptions />);
    const cells = Array.from(container.querySelectorAll("td .unavailable-compact"));
    expect(cells).toHaveLength(PLATFORM_DATASET.tenants.length);
    for (const cell of cells) {
      expect(cell.querySelector(".visually-hidden")).toHaveTextContent("Renewal dates are not recorded in this dataset.");
      expect(cell.querySelector(".unavailable-marker")).toHaveAttribute("title", "Renewal dates are not recorded in this dataset.");
    }
    // The reason is also stated once in visible text next to the table.
    expect(screen.getByText(/Renewal: not available for any business/)).toBeInTheDocument();
  });
});

describe("DataTable keeps every column reachable when it overflows", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is a plain wrapper while the table fits", () => {
    render(<DataTable label="Fits"><tbody><tr><td>1</td></tr></tbody></DataTable>);
    expect(screen.getByRole("table", { name: "Fits" })).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("table").parentElement).not.toHaveAttribute("tabindex");
  });

  it("becomes a named, focusable scroll region while the table overflows", () => {
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(900);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(360);
    render(<DataTable label="Too wide"><tbody><tr><td>1</td></tr></tbody></DataTable>);
    const region = screen.getByRole("region", { name: "Too wide (scrolls sideways)" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(within(region).getByRole("table", { name: "Too wide" })).toBeInTheDocument();
  });
});

describe("DataTable never drops focus to the page body when the table starts to fit", () => {
  /** A ResizeObserver whose callbacks the test runs, as a resize, zoom or rotation would. */
  const resized = new Map<Element, () => void>();
  let scrollWidth = 900;

  function renderOverflowingTable() {
    scrollWidth = 900;
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => scrollWidth);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(360);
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
    render(
      <>
        <DataTable label="Rotates"><tbody><tr><td>1</td></tr></tbody></DataTable>
        <button type="button">After the table</button>
      </>,
    );
    return screen.getByRole("region", { name: "Rotates (scrolls sideways)" });
  }

  /** The window widens until the table fits. */
  function widen(region: HTMLElement) {
    scrollWidth = 360;
    act(() => resized.get(region)!());
  }

  afterEach(() => {
    resized.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the focused region focusable after the table fits, until focus leaves it", () => {
    const region = renderOverflowingTable();
    act(() => region.focus());
    widen(region);
    expect(region).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveAttribute("role", "region");
    expect(region).toHaveAccessibleName("Rotates (scrolls sideways)");

    // Once focus moves on, the table that fits is a plain wrapper again.
    act(() => screen.getByRole("button", { name: "After the table" }).focus());
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Rotates" }).parentElement).not.toHaveAttribute("tabindex");
  });

  it("keeps the tab stop when the window, not the page, loses focus", () => {
    const region = renderOverflowingTable();
    act(() => region.focus());
    // Switching windows blurs the region but leaves it the active element.
    fireEvent.blur(region);
    widen(region);
    expect(region).toHaveFocus();
    expect(region).toHaveAttribute("tabindex", "0");
  });

  it("drops the region when the table fits while focus is elsewhere", () => {
    const region = renderOverflowingTable();
    widen(region);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Rotates" }).parentElement).not.toHaveAttribute("tabindex");
  });
});

describe("DataTable shows the start of a tall region when the keyboard focuses it (COM-01)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * An overflowing region whose top sits `top` px from the top of the window,
   * in a page that reserves 109px there (the demo banner plus room for the ring).
   */
  function renderTallRegion({ top, keyboard }: { top: number; keyboard: boolean }) {
    const position = { top };
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(900);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(360);
    render(
      <>
        <button type="button">Before the table</button>
        <DataTable label="Tall"><tbody><tr><td>1</td></tr></tbody></DataTable>
      </>,
    );
    const region = screen.getByRole("region", { name: "Tall (scrolls sideways)" });
    const scrollIntoView = vi.fn();
    const matches = region.matches.bind(region);
    Object.assign(region, {
      scrollIntoView,
      getBoundingClientRect: () => ({ ...position, bottom: position.top + 2000, left: 0, right: 360, x: 0, y: position.top, width: 360, height: 2000, toJSON: () => ({}) }),
      // :focus-visible matches keyboard focus, not a click.
      matches: (selector: string) => (selector === ":focus-visible" ? keyboard : matches(selector)),
    });
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      if (element !== region) return style;
      return new Proxy(style, { get: (target, key) => (key === "scrollMarginTop" ? "109px" : Reflect.get(target, key, target)) });
    });
    return { region, scrollIntoView, position, before: screen.getByRole("button", { name: "Before the table" }) };
  }

  it("brings a hidden start below the reserved space when Tab moves focus onto the region", () => {
    const { region, scrollIntoView, before } = renderTallRegion({ top: 20, keyboard: true });
    act(() => before.focus());
    act(() => region.focus());
    expect(region).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("leaves the page where it is when the region's start is already in view", () => {
    const { region, scrollIntoView, before } = renderTallRegion({ top: 150, keyboard: true });
    act(() => before.focus());
    act(() => region.focus());
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("never scrolls the page for a click inside the table", () => {
    const { region, scrollIntoView, before } = renderTallRegion({ top: 20, keyboard: false });
    act(() => before.focus());
    act(() => region.focus());
    expect(region).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("never scrolls the page when the window gives focus back to the region", () => {
    const { region, scrollIntoView, position, before } = renderTallRegion({ top: 150, keyboard: true });
    act(() => before.focus());
    act(() => region.focus());
    // The administrator scrolls the region's start under the banner, then
    // switches windows and back: that focus comes from no other control.
    position.top = 20;
    fireEvent.blur(region);
    fireEvent.focus(region);
    expect(region).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("Overview attention colours follow status, not position (N-CC-07)", () => {
  it("tones each integration item by its adapter's own status", () => {
    renderAt(<Overview />);
    for (const adapter of adapterHealthSnapshots().filter((a) => a.status !== "ok")) {
      const link = screen.getByText(`Integration issue — ${adapter.provider}`).closest("a")!;
      expect(link).toHaveClass(`tone-${adapter.status}`);
    }
    const high = screen.getByText("High-severity events").closest("a")!;
    expect(high).toHaveClass("tone-neutral");
    expect(high).toHaveTextContent(`${recentFailures().filter((f) => f.severity === "high").length} in the sample failure feed`);
  });

  it("keeps the monthly values table behind the disclosure named", () => {
    renderAt(<Overview />);
    fireEvent.click(screen.getByText("View monthly values"));
    expect(screen.getByRole("table", { name: /^Sample bookings and merchant volume by month/ })).toBeInTheDocument();
  });
});
