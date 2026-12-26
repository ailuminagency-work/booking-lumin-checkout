import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { AnalyticsView, STANDING_RULES, type AnalyticsBooking, type AnalyticsWording } from "./AnalyticsView";

// The bar charts must draw each bar at its share of the largest value. jsdom has no layout, so this checks the
// structure that guarantees it in a browser, with the page's own stylesheet applied: every bar stands alone in a
// track, the tracks share one grid row and the labels sit in the next row, and the bar is taken out of flow and
// sized against its track, so neither a label nor flex shrinking can change its drawn height.

const WORDING: AnalyticsWording = {
  scope: "Test scope note.",
  snapshot: "Test snapshot",
  snapshotName: "test snapshot",
  bookedHint: "test booked hint",
  booked: "Booked value: test definition.",
  excluded: "Excluded test states",
  states: "Test state subtitle",
  records: "Records in scope: test definition.",
  contribution: "Contribution: test definition.",
  collected: { hint: "collected is not computed", unsupported: "Collected is not computed in this test.", definition: "Collected: not computed." },
  utilization: { hint: "utilization is not computed", unsupported: "Utilization is not computed in this test.", definition: "Utilization: not computed." },
  source: "Test source sentence.",
};

let serial = 0;
function fact(state: AnalyticsBooking["state"], amount: number, start: string): AnalyticsBooking {
  serial += 1;
  return { id: `booking-${serial}`, reference: `REF-${serial}`, start, serviceId: "wash", serviceName: "Wash", state, total: { amount, currency: "USD" } };
}

beforeAll(() => {
  const style = document.createElement("style");
  style.textContent = readFileSync(join(import.meta.dirname, "owner-pages.css"), "utf8");
  document.head.appendChild(style);
});
afterEach(cleanup);

function show(bookings: AnalyticsBooking[]) {
  render(<AnalyticsView bookings={bookings} catalog={[]} timezone="UTC" now="2026-12-15T14:02:00.000Z" rules={STANDING_RULES}
    wording={WORDING} open={{ kind: "drawer", onOpen: () => undefined }} />);
}

/** Each bar of the chart in a panel as [label, inline height], after checking how it is built. */
function bars(panelName: string) {
  const chart = screen.getByRole("region", { name: panelName }).querySelector<HTMLElement>(".owp-chart")!;
  expect(chart).toHaveAttribute("aria-hidden", "true");
  expect(getComputedStyle(chart).display).toBe("grid");
  expect(getComputedStyle(chart).gridAutoFlow).toBe("column");
  // Row 1 is every track and row 2 every label, so all tracks have one height whatever the labels need.
  expect(getComputedStyle(chart).gridTemplateRows).toBe("minmax(0, 1fr) auto");
  return [...chart.children].map(column => {
    expect(column).toHaveClass("owp-chart-col");
    expect(getComputedStyle(column).display).toBe("contents");
    const [track, label] = [...column.children] as HTMLElement[];
    expect(column.children).toHaveLength(2);
    expect(track).toHaveClass("owp-chart-track");
    expect(label).toHaveClass("owp-chart-label");
    expect(track!.contains(label!)).toBe(false);
    // The track holds the bar alone and is its containing block; the bar stands on the track's foot.
    expect(track!.children).toHaveLength(1);
    expect(getComputedStyle(track!).position).toBe("relative");
    const bar = track!.firstElementChild as HTMLElement;
    expect(bar).toHaveClass("owp-chart-bar");
    const drawn = getComputedStyle(bar);
    expect(drawn.position).toBe("absolute");
    expect([drawn.bottom, drawn.left, drawn.right]).toEqual(["0px", "0px", "0px"]);
    expect(drawn.top).toBe("");
    return [label!.textContent, bar.style.height] as const;
  });
}

const share = (value: number, max: number) => `${Math.round((value / max) * 100)}%`;

describe("bar chart geometry", () => {
  it("draws each month at its share of the largest month, so 62% is not drawn like 72%", () => {
    show([
      fact("confirmed", 98098, "2026-08-10T12:00:00.000Z"),
      fact("completed", 157882, "2026-09-10T12:00:00.000Z"),
      fact("confirmed", 39200, "2026-10-10T12:00:00.000Z"),
    ]);
    expect(bars("Booked value by month")).toEqual([
      ["Aug 2026", share(98098, 157882)],
      ["Sep 2026", "100%"],
      ["Oct 2026", share(39200, 157882)],
    ]);
    expect(share(98098, 157882)).toBe("62%");
  });

  it("uses exact booking counts as segment lengths, including cancellations, with no overlap or gaps", () => {
    show([
      ...Array.from({ length: 9 }, (_, i) => fact("confirmed", 5000, `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00.000Z`)),
      ...Array.from({ length: 8 }, (_, i) => fact("completed", 5000, `2026-11-${String(i + 11).padStart(2, "0")}T12:00:00.000Z`)),
      fact("cancelled", 5000, "2026-11-25T12:00:00.000Z"),
    ]);
    const ring = screen.getByRole("region", { name: "Bookings by state" }).querySelector(".analytics-ring")!;
    expect(ring).toHaveAttribute("aria-hidden", "true");
    expect(ring).toHaveTextContent("18bookings");
    expect([...ring.querySelectorAll("circle")].map(segment =>
      ["data-state", "pathLength", "stroke-dasharray", "stroke-dashoffset"].map(attribute => segment.getAttribute(attribute))
    )).toEqual([
      ["confirmed", "18", "9 9", "0"],
      ["completed", "18", "8 10", "-9"],
      ["cancelled", "18", "1 17", "-17"],
    ]);
  });

  it("distinguishes near values on the same scale and preserves zeroes", () => {
    show([
      fact("confirmed", 9000, "2026-08-10T12:00:00.000Z"),
      fact("completed", 8000, "2026-09-10T12:00:00.000Z"),
      fact("confirmed", 0, "2026-10-10T12:00:00.000Z"),
    ]);
    expect(bars("Booked value by month")).toEqual([
      ["Aug 2026", "100%"],
      ["Sep 2026", "89%"],
      ["Oct 2026", "0%"],
    ]);
  });
});
