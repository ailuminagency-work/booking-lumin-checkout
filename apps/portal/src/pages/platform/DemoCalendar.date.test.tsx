import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { PortalProvider } from "../../components/PortalProvider";
import { createStore, demoContext, type PortalStore } from "../../data/mockTenant";
import { DemoCalendarPage } from "./DemoCalendar";
import { DATE_SETTLE_MS } from "./shared";

/** Every location the router rendered, in order: one entry per applied URL change. */
let visited: string[] = [];
function Harness() {
  const location = useLocation(), navigate = useNavigate();
  useEffect(() => { visited.push(location.pathname + location.search); }, [location]);
  return <p>
    <button type="button" onClick={() => navigate(-1)}>test back</button>
    <button type="button" onClick={() => navigate(1)}>test forward</button>
  </p>;
}
function renderCalendar(entries: string[] = ["/calendar"], store: PortalStore = createStore()) {
  visited = [];
  render(<MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
    <PortalProvider ctx={demoContext} store={store}><Routes>
      <Route path="/calendar" element={<DemoCalendarPage />} />
      <Route path="*" element={<h1>Somewhere else</h1>} />
    </Routes></PortalProvider>
    <Harness />
  </MemoryRouter>);
}
const dateField = () => screen.getByLabelText("Calendar date") as HTMLInputElement;
const heading = () => screen.getByRole("heading", { level: 2 }).textContent;
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

/**
 * One key press as Chrome reports it on a date input: keydown, then input/change only when the key
 * changed the control's value, then keyup.
 */
function press(input: HTMLInputElement, key: string, value?: string) {
  fireEvent.keyDown(input, { key });
  if (value !== undefined) fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key });
}
/**
 * 10/15/2027 typed over 09/01/2026, as recorded from Chrome: every key that changes a part reports a
 * complete date, first for unintended days and then for years that are not finished.
 */
function typeOctober15(input: HTMLInputElement) {
  press(input, "1", "2026-01-01");
  press(input, "0", "2026-10-01");
  press(input, "1");
  press(input, "5", "2026-10-15");
  press(input, "2", "0002-10-15");
  press(input, "0", "0020-10-15");
  press(input, "2", "0202-10-15");
  press(input, "7", "2027-10-15");
}
const rest = (ms = DATE_SETTLE_MS) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("demo calendar: typing a date", () => {
  it("moves once, to the date that was typed, without visiting the dates on the way", () => {
    renderCalendar(["/elsewhere", "/calendar"]);
    const input = dateField();
    expect(input).toHaveValue("2026-09-01");
    typeOctober15(input);
    // Still being typed: the field shows it, the calendar has not moved.
    expect(input).toHaveValue("2027-10-15");
    expect(heading()).toBe("Tue, Sep 1, 2026");
    expect(visited).toEqual(["/calendar"]);
    rest();
    expect(visited).toEqual(["/calendar", "/calendar?date=2027-10-15"]);
    expect(heading()).toBe("Fri, Oct 15, 2027");
    expect(input).toHaveValue("2027-10-15");
    // Nothing more happens afterwards, and typing added no history entry: Back leaves the calendar.
    fireEvent.blur(input);
    rest();
    expect(visited).toHaveLength(2);
    click("test back");
    expect(screen.getByRole("heading", { name: "Somewhere else" })).toBeVisible();
  });

  it("does not move for a date that is still on its way, however long each key takes", () => {
    renderCalendar();
    const input = dateField();
    press(input, "1", "2026-01-01");
    press(input, "0", "2026-10-01");
    press(input, "1");
    press(input, "5", "2026-10-15");
    for (const [key, value] of [["2", "0002-10-15"], ["0", "0020-10-15"], ["2", "0202-10-15"]] as const) {
      press(input, key, value);
      rest(DATE_SETTLE_MS - 1);
      expect(visited).toEqual(["/calendar"]);
    }
    press(input, "7", "2027-10-15");
    rest();
    expect(visited).toEqual(["/calendar", "/calendar?date=2027-10-15"]);
  });

  it("moves at once on Enter and on leaving the field", () => {
    renderCalendar();
    const input = dateField();
    typeOctober15(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(visited).toEqual(["/calendar", "/calendar?date=2027-10-15"]);
    press(input, "1", "2027-01-15");
    press(input, "1", "2027-11-15");
    fireEvent.blur(input);
    expect(visited).toEqual(["/calendar", "/calendar?date=2027-10-15", "/calendar?date=2027-11-15"]);
    expect(heading()).toBe("Mon, Nov 15, 2027");
  });

  it("moves at once for a date chosen without the keyboard", () => {
    renderCalendar();
    fireEvent.change(dateField(), { target: { value: "2026-09-12" } });
    expect(visited).toEqual(["/calendar", "/calendar?date=2026-09-12"]);
    expect(heading()).toBe("Sat, Sep 12, 2026");
  });

  it("keeps the seven-day view when a date is typed", () => {
    renderCalendar(["/calendar?date=2026-09-01&view=week"]);
    typeOctober15(dateField());
    rest();
    expect(visited.at(-1)).toBe("/calendar?date=2027-10-15&view=week");
    expect(heading()).toBe("7 days from Fri, Oct 15, 2027");
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(7);
  });

  it("puts the current date back when the field is left unfinished", () => {
    renderCalendar();
    const input = dateField();
    press(input, "1", "2026-01-01");
    press(input, "0", "2026-10-01");
    press(input, "1");
    press(input, "5", "2026-10-15");
    press(input, "2", "0002-10-15");
    press(input, "0", "0020-10-15");
    fireEvent.blur(input);
    expect(input).toHaveValue("2026-09-01");
    expect(heading()).toBe("Tue, Sep 1, 2026");
    press(input, "Backspace", "");
    rest();
    expect(input).toHaveValue("");
    fireEvent.blur(input);
    expect(input).toHaveValue("2026-09-01");
    rest();
    expect(visited).toEqual(["/calendar"]);
  });

  it("follows the buttons and Back/Forward, which still add and walk history entries", () => {
    renderCalendar();
    const input = dateField();
    typeOctober15(input);
    rest();
    click("Next");
    expect(input).toHaveValue("2027-10-16");
    expect(visited.at(-1)).toBe("/calendar?date=2027-10-16");
    // A date that was still being typed gives way to the button.
    press(input, "1", "2027-01-16");
    click("Previous");
    expect(input).toHaveValue("2027-10-15");
    rest();
    expect(visited.at(-1)).toBe("/calendar?date=2027-10-15");
    click("test back");
    expect(input).toHaveValue("2027-10-16");
    expect(heading()).toBe("Sat, Oct 16, 2027");
    click("test back");
    expect(input).toHaveValue("2027-10-15");
    click("test forward");
    expect(input).toHaveValue("2027-10-16");
    click("Today");
    expect(input).toHaveValue("2026-09-01");
  });
});

describe("demo calendar: a booking that runs past midnight", () => {
  it("shows its start time on the day it starts and says it continues on the next day", () => {
    const store = createStore();
    const booking = store.bookings.find(row => row.tenantId === demoContext.tenantId)!;
    // 22:00 on September 1 to 02:00 on September 2 in the demo workspace's timezone (America/Chicago).
    booking.slotStart = "2026-09-02T03:00:00.000Z";
    booking.slotEnd = "2026-09-02T07:00:00.000Z";
    renderCalendar(["/calendar?date=2026-09-01"], store);
    const event = () => screen.getByRole("button", { name: new RegExp(booking.reference) });
    expect(event()).toHaveTextContent("22:00");
    expect(event()).not.toHaveTextContent("Continues from");
    click("Next");
    expect(heading()).toBe("Wed, Sep 2, 2026");
    expect(event()).toHaveTextContent("Continues from Tue, Sep 1, 2026");
    expect(event()).not.toHaveTextContent("22:00");
    // In the seven-day view the same booking reads differently on each of its two days.
    click("Previous");
    click("Week");
    const [first, second] = screen.getAllByRole("button", { name: new RegExp(booking.reference) });
    expect(first).toHaveTextContent("22:00");
    expect(second).toHaveTextContent("Continues from Tue, Sep 1, 2026");
  });
});
