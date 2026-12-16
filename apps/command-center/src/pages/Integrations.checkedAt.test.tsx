import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Integrations from "./Integrations";
import Health from "./Health";
import { adapterHealthSnapshots } from "../data/api";
import { formatTimestamp } from "../lib/format";

// Every sample adapter shares one check time, which hides a row printing another
// adapter's time. Give each adapter its own time for this file only.
const TIMES = ["2026-09-01T07:05:00.000Z", "2026-09-01T06:40:00.000Z", "2026-08-31T22:15:00.000Z", "2026-09-01T07:30:00.000Z"];
vi.mock("../data/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../data/api")>();
  return {
    ...actual,
    adapterHealthSnapshots: () => actual.adapterHealthSnapshots().map((a, i) => ({ ...a, checkedAt: TIMES[i] ?? a.checkedAt })),
  };
});

describe("per-adapter check times (CC-10)", () => {
  it("prints each row's own check time and the latest time in the page header", () => {
    render(<MemoryRouter><Integrations /></MemoryRouter>);
    const adapters = adapterHealthSnapshots();
    expect(new Set(adapters.map((a) => a.checkedAt)).size).toBe(adapters.length);
    const table = screen.getByRole("table", { name: "Sample provider observations" });
    for (const a of adapters) {
      const row = within(table).getAllByRole("row").find((tr) => within(tr).queryByText(a.provider))!;
      expect(within(row).getByText(formatTimestamp(a.checkedAt))).toBeInTheDocument();
    }
    expect(screen.getByText(`Observed ${formatTimestamp("2026-09-01T07:30:00.000Z")} UTC · sample snapshot`)).toBeInTheDocument();
  });

  it("reports the latest observation on System health, not the first adapter's", () => {
    render(<MemoryRouter><Health /></MemoryRouter>);
    expect(screen.getByText(`Observed ${formatTimestamp("2026-09-01T07:30:00.000Z")} UTC · sample snapshot`)).toBeInTheDocument();
    expect(screen.getByText(/4 distinct check times/)).toBeInTheDocument();
  });
});
