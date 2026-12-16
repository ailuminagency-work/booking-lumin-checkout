import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axisTicks, Chart } from "./Chart";
import { apiFailureRateByMonth } from "../data/api";

/** The y-axis gridlines of a rendered chart, bottom first: label and drawn y. */
function yAxis(container: HTMLElement) {
  return Array.from(container.querySelectorAll("svg > g")).map((g) => ({
    label: g.querySelector("text")?.textContent ?? "",
    y: Number(g.querySelector("line")?.getAttribute("y1")),
  }));
}

const percent2 = (v: number, digits: number) => `${v.toFixed(Math.max(2, digits))}%`;

describe("Chart y-axis on small ranges (CC-03)", () => {
  it("labels every gridline of the sample API failure rate distinctly", () => {
    const rates = apiFailureRateByMonth().map((r) => r.ratePct);
    const { container } = render(
      <Chart variant="line" series={[{ name: "API failure rate", values: rates }]} formatValue={percent2} ariaLabel="failure rate" />,
    );
    const labels = yAxis(container).map((t) => t.label);
    // Before the fix this axis read 0.00%, 1.00%, 1.00%.
    expect(labels).toEqual(["0.00%", "0.50%", "1.00%", "1.50%"]);
    expect(Math.max(...rates)).toBeLessThanOrEqual(1.5);
  });

  it("draws each gridline at the value its label states", () => {
    const { container } = render(
      <Chart variant="line" series={[{ name: "rate", values: [0.5, 1.5, 1, 0] }]} formatValue={percent2} ariaLabel="rate" />,
    );
    const axis = yAxis(container);
    expect(axis.map((t) => t.label)).toEqual(["0.00%", "0.50%", "1.00%", "1.50%"]);
    const gaps = axis.slice(1).map((t, i) => axis[i]!.y - t.y);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!, 6);
    // The plotted points sit on the gridlines that carry their values.
    const pointYs = (container.querySelector("polyline")?.getAttribute("points") ?? "")
      .split(" ")
      .map((pair) => Number(pair.split(",")[1]));
    const yOf = (label: string) => axis.find((t) => t.label === label)!.y;
    expect(pointYs[0]).toBeCloseTo(yOf("0.50%"), 0);
    expect(pointYs[1]).toBeCloseTo(yOf("1.50%"), 0);
    expect(pointYs[3]).toBeCloseTo(yOf("0.00%"), 0);
  });

  it("asks the formatter for more decimals when a range is far below 1", () => {
    const { container } = render(
      <Chart variant="line" series={[{ name: "rate", values: [0.011, 0.034, 0.02] }]} formatValue={percent2} ariaLabel="tiny" />,
    );
    expect(yAxis(container).map((t) => t.label)).toEqual(["0.00%", "0.01%", "0.02%", "0.03%", "0.04%"]);
  });

  it("keeps whole-number axes on whole numbers", () => {
    const { container } = render(<Chart variant="bar" series={[{ name: "n", values: [3, 7, 5] }]} ariaLabel="counts" />);
    expect(yAxis(container).map((t) => t.label)).toEqual(["0", "2", "4", "6", "8"]);
    expect(axisTicks(926, true)).toEqual({ ticks: [0, 500, 1000], fractionDigits: 0 });
    expect(axisTicks(1, true)).toEqual({ ticks: [0, 1], fractionDigits: 0 });
    expect(axisTicks(0, true)).toEqual({ ticks: [0, 1], fractionDigits: 0 });
  });

  it("never repeats a label for any range", () => {
    for (const max of [0.004, 0.09, 0.6, 1.148, 3.3, 9.9, 47, 926, 27_110_903]) {
      const { ticks, fractionDigits } = axisTicks(max, false);
      const labels = ticks.map((t) => t.toFixed(fractionDigits));
      expect(new Set(labels).size).toBe(labels.length);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(5);
    }
  });
});
