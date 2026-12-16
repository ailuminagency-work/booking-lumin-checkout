import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PortalProvider } from "../../components/PortalProvider";
import { updateTenantSettings } from "../../data/api";
import { createStore, demoContext, type PortalStore } from "../../data/mockTenant";
import { AnalyticsPage } from "./Analytics";

// The demo page's own rules beyond Analytics.test.tsx: what it says it counts, and the findings
// that apply to both modes (a year typed in part, the footnote currency, focus after Clear filters).

afterEach(cleanup);

const INVALID = "Enter a valid date range with the end on or after the start.";

function renderAnalytics(prepare?: (store: PortalStore) => void) {
  const store = createStore();
  prepare?.(store);
  render(<PortalProvider ctx={demoContext} store={store}><AnalyticsPage /></PortalProvider>);
  return store;
}
const spaced = (value: string | null) => (value ?? "").replace(/\s+/g, " ").trim();
const tile = (label: string) => screen.getAllByText(label).find(node => node.classList.contains("lx-stat-label"))!.parentElement!;
const results = () => document.querySelector(".owp-results > [role]") as HTMLElement;
const from = () => screen.getByLabelText("Slot date from");
const change = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

describe("demo Analytics", () => {
  it("says exactly which states its booked value counts", () => {
    renderAnalytics();
    expect(screen.getByText(/^Local demo · computed from this workspace's booking records\./)).toHaveAttribute("role", "note");
    expect(screen.getByText("Priced totals of bookings whose slot falls in scope, excluding drafts and cancellations; pending-payment, "
      + "failed and refunded bookings are included. Booked value is not collected money.").tagName).toBe("DD");
    expect(screen.getByText("Every record in scope, including drafts and cancellations")).toBeInTheDocument();
  });

  it("names the currency of the bookings in the footnote, not the workspace currency", () => {
    renderAnalytics(store => updateTenantSettings(demoContext, { currency: "EUR" }, store));
    expect(tile("Booked value")).toHaveTextContent(/USD/);
    const footnote = screen.getByText(/never as zero/);
    expect(footnote).toHaveTextContent("Amounts are single-currency values in USD;");
    expect(footnote).not.toHaveTextContent("EUR");
  });

  it("keeps the figures and one polite status while a year is typed in part", () => {
    renderAnalytics();
    const allDates = spaced(tile("Booked value").textContent);
    const completed = spaced(tile("Completed").textContent);

    for (const value of ["0002-09-01", "0020-09-01", "0202-09-01"]) {
      change(from(), value);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(results()).toHaveAttribute("role", "status");
      expect(results()).toHaveTextContent(new RegExp(`^${INVALID.replace(/\./g, "\\.")} Still showing all dates: 25 booking records in scope · 22 counted in booked value$`));
      expect(spaced(tile("Booked value").textContent)).toBe(allDates);
      expect(spaced(tile("Completed").textContent)).toBe(completed);
      expect(from()).toHaveAttribute("aria-invalid", "true");
    }

    change(from(), "2026-09-01"); // the year is complete
    expect(screen.queryByText(INVALID)).toBeNull();
    expect(spaced(tile("Booked value").textContent)).not.toBe(allDates);
  });

  it("gives the keyboard to the first filter when Clear filters leaves", () => {
    const store = renderAnalytics();
    const service = store.services.find(item => item.tenantId === demoContext.tenantId)!;
    change(screen.getByLabelText("Offering"), service.id);
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.keyDown(clear, { key: "Enter" });
    fireEvent.click(clear);
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(from()).toHaveFocus();
    expect(screen.getByLabelText("Offering")).toHaveValue("");
  });

  it("can leave a reversed range with Clear filters, which the alert leaves in place", () => {
    renderAnalytics();
    change(from(), "2026-09-20");
    change(screen.getByLabelText("Slot date to"), "2026-09-01");
    expect(screen.getByRole("alert")).toHaveTextContent(INVALID);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(results()).toHaveTextContent(/^25 booking records in scope · 22 counted in booked value$/);
    expect(from()).toHaveFocus();
  });
});
