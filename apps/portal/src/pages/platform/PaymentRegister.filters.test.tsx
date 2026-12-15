import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { PortalProvider } from "../../components/PortalProvider";
import { listBookings } from "../../data/api";
import { createStore, demoContext } from "../../data/mockTenant";
import { PaymentsPage } from "./Payments";
import { PaymentRegister, type PaymentRow } from "./PaymentRegister";
import { DATE_SETTLE_MS } from "./shared";

const money = { amount: 5000, currency: "USD" };
const rows: PaymentRow[] = [
  { id: "pay-0001", bookingReference: "LMN-AAAAAA", start: "2027-10-14T15:00:00.000Z", href: "/payments/pay-0001", amount: money, provider: "mock", state: "succeeded" },
  { id: "pay-0002", bookingReference: "LMN-BBBBBB", start: "2027-10-15T15:00:00.000Z", href: "/payments/pay-0002", amount: money, provider: "mock", state: "processing" },
  { id: "pay-0003", bookingReference: "LMN-CCCCCC", start: "2027-10-16T15:00:00.000Z", href: "/payments/pay-0003", amount: money, provider: "mock", state: "failed" },
];

/** Every location the router rendered, in order: one entry per applied URL change. */
let visited: string[] = [];
function Harness() {
  const location = useLocation(), navigate = useNavigate();
  useEffect(() => { visited.push(location.pathname + location.search); }, [location]);
  return <p>
    <button type="button" onClick={() => navigate(-1)}>test back</button>
    <button type="button" onClick={() => navigate(1)}>test forward</button>
    <button type="button" onClick={() => navigate("/payments")}>test open payments</button>
    <button type="button" onClick={() => navigate("/payments?search=LMN-C", { replace: true })}>test replace elsewhere</button>
  </p>;
}
function renderRegister(entries: string[] = ["/payments"], initialIndex = entries.length - 1) {
  visited = [];
  render(<MemoryRouter initialEntries={entries} initialIndex={initialIndex}>
    <Routes>
      <Route path="/payments" element={<PaymentRegister rows={rows} timezone="America/Chicago" scope="Fixture records" />} />
      <Route path="*" element={<h1>Somewhere else</h1>} />
    </Routes>
    <Harness />
  </MemoryRouter>);
}
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const result = () => document.querySelector(".payments-results p")!.textContent;

/**
 * One key press as Chrome reports it on a date input: keydown, then input/change only when the key
 * changed the control's value, then keyup. The values below were recorded from Chrome while typing.
 */
function press(input: HTMLInputElement, key: string, value?: string) {
  fireEvent.keyDown(input, { key });
  if (value !== undefined) fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key });
}
/** 10/15/2027 typed into an empty date field: nothing is reported until every part has a digit. */
function typeIntoEmptyDate(input: HTMLInputElement) {
  for (const key of "1015") press(input, key);
  press(input, "2", "0002-10-15");
  press(input, "0", "0020-10-15");
  press(input, "2", "0202-10-15");
  press(input, "7", "2027-10-15");
}
const rest = (ms = DATE_SETTLE_MS) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("payments register: typing a date", () => {
  it("keeps what is typed in the field and applies the finished date exactly once", () => {
    renderRegister();
    const from = field("Booking date from");
    typeIntoEmptyDate(from);
    // Still being typed: the field is not blanked, and nothing has been filtered, written or flagged.
    expect(from).toHaveValue("2027-10-15");
    expect(visited).toEqual(["/payments"]);
    expect(result()).toBe("3 of 3 payment records");
    expect(screen.queryByRole("alert")).toBeNull();
    rest();
    expect(visited).toEqual(["/payments", "/payments?from=2027-10-15"]);
    expect(from).toHaveValue("2027-10-15");
    expect(result()).toBe("2 of 3 payment records");
    // Leaving the field afterwards does not write the same value again.
    fireEvent.blur(from);
    rest();
    expect(visited).toHaveLength(2);
  });

  it("shows each half-typed year in the field without treating it as a filter", () => {
    renderRegister();
    const from = field("Booking date from");
    for (const key of "1015") press(from, key);
    for (const [key, value] of [["2", "0002-10-15"], ["0", "0020-10-15"], ["2", "0202-10-15"]] as const) {
      press(from, key, value);
      expect(from).toHaveValue(value);
      rest();
      expect(visited).toEqual(["/payments"]);
      expect(result()).toBe("3 of 3 payment records");
    }
    press(from, "7", "2027-10-15");
    rest();
    expect(visited).toEqual(["/payments", "/payments?from=2027-10-15"]);
  });

  it("applies a typed date at once on Enter and on leaving the field", () => {
    renderRegister();
    const from = field("Booking date from"), to = field("Booking date to");
    typeIntoEmptyDate(from);
    fireEvent.keyDown(from, { key: "Enter" });
    expect(visited).toEqual(["/payments", "/payments?from=2027-10-15"]);
    typeIntoEmptyDate(to);
    fireEvent.blur(to);
    expect(visited).toEqual(["/payments", "/payments?from=2027-10-15", "/payments?from=2027-10-15&to=2027-10-15"]);
    expect(result()).toBe("1 of 3 payment records");
    rest();
    expect(visited).toHaveLength(3);
  });

  it("does not apply the dates a retyped field passes through", () => {
    renderRegister(["/payments?from=2027-10-14"]);
    const from = field("Booking date from");
    expect(from).toHaveValue("2027-10-14");
    // Chrome reports a complete date after every key when the field already holds one.
    press(from, "1", "2027-01-14");
    press(from, "0", "2027-10-14");
    press(from, "1", "2027-10-01");
    press(from, "6", "2027-10-16");
    for (const [key, value] of [["2", "0002-10-16"], ["0", "0020-10-16"], ["2", "0202-10-16"], ["7", "2027-10-16"]] as const) press(from, key, value);
    expect(visited).toEqual(["/payments?from=2027-10-14"]);
    rest();
    expect(visited).toEqual(["/payments?from=2027-10-14", "/payments?from=2027-10-16"]);
    expect(result()).toBe("1 of 3 payment records");
  });

  it("applies a date chosen without the keyboard immediately", () => {
    renderRegister();
    fireEvent.change(field("Booking date to"), { target: { value: "2027-10-14" } });
    expect(visited).toEqual(["/payments", "/payments?to=2027-10-14"]);
    expect(result()).toBe("1 of 3 payment records");
  });

  it("removes a date filter when its field is cleared", () => {
    renderRegister(["/payments?from=2027-10-16&state=failed"]);
    const from = field("Booking date from");
    press(from, "Backspace", "");
    rest();
    expect(visited).toEqual(["/payments?from=2027-10-16&state=failed", "/payments?state=failed"]);
    expect(from).toHaveValue("");
  });

  it("reports a date the user left unfinished instead of applying it", () => {
    renderRegister(["/payments?state=processing"]);
    const from = field("Booking date from");
    for (const key of "1015") press(from, key);
    press(from, "2", "0002-10-15");
    press(from, "0", "0020-10-15");
    fireEvent.blur(from);
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date range with the end on or after the start.");
    expect(from).toHaveAttribute("aria-invalid", "true");
    expect(from).toHaveValue("0020-10-15");
    expect(visited).toEqual(["/payments?state=processing"]);
    // Finishing the year applies it and clears the message.
    press(from, "2", "0202-10-15");
    press(from, "7", "2027-10-15");
    fireEvent.keyDown(from, { key: "Enter" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(visited).toEqual(["/payments?state=processing", "/payments?state=processing&from=2027-10-15"]);
    expect(result()).toBe("1 of 3 payment records");
  });

  it("still composes filters and shows the chronology message for an end before the start", () => {
    renderRegister();
    fireEvent.change(field("Provider state"), { target: { value: "processing" } });
    fireEvent.change(field("Booking date from"), { target: { value: "2027-10-15" } });
    fireEvent.change(field("Booking date to"), { target: { value: "2027-10-15" } });
    fireEvent.change(field("Search payments"), { target: { value: "pay-0002" } });
    expect(result()).toBe("1 of 3 payment records");
    expect(visited.at(-1)).toBe("/payments?state=processing&from=2027-10-15&to=2027-10-15&search=pay-0002");
    fireEvent.change(field("Booking date from"), { target: { value: "2027-10-16" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid date range with the end on or after the start.");
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("payments register: search", () => {
  it("leaves the caret where the user is typing", () => {
    renderRegister();
    const search = field("Search payments");
    fireEvent.change(search, { target: { value: "LMN-AC" } });
    // Insert "X" before "AC", the way a browser does: new value, caret after the insertion, then the event.
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(search, "LMN-XAC");
      search.setSelectionRange(5, 5);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(search).toHaveValue("LMN-XAC");
    expect(search.selectionStart).toBe(5);
    expect(visited.at(-1)).toBe("/payments?search=LMN-XAC");
  });

  it("writes each keystroke to the same history entry", () => {
    renderRegister(["/elsewhere", "/payments"]);
    const search = field("Search payments");
    for (const value of ["L", "LM", "LMN", "LMN-", "LMN-B"]) fireEvent.change(search, { target: { value } });
    typeIntoEmptyDate(field("Booking date from"));
    rest();
    expect(visited.at(-1)).toBe("/payments?search=LMN-B&from=2027-10-15");
    expect(result()).toBe("1 of 3 payment records");
    // One step back leaves the register: no entry was added while typing.
    click("test back");
    expect(screen.getByRole("heading", { name: "Somewhere else" })).toBeVisible();
  });
});

describe("payments register: the URL stays the source of truth", () => {
  it("starts from the filters in the URL", () => {
    renderRegister(["/payments?state=processing&from=2027-10-15&to=2027-10-16&search=LMN-B"]);
    expect(field("Search payments")).toHaveValue("LMN-B");
    expect(field("Provider state")).toHaveValue("processing");
    expect(field("Booking date from")).toHaveValue("2027-10-15");
    expect(field("Booking date to")).toHaveValue("2027-10-16");
    expect(result()).toBe("1 of 3 payment records");
  });

  it("restores the filters on Back and Forward while the register stays on screen", () => {
    renderRegister(["/payments?state=failed&from=2027-10-16&search=LMN-C", "/payments"]);
    expect(field("Search payments")).toHaveValue("");
    expect(result()).toBe("3 of 3 payment records");
    click("test back");
    expect(field("Search payments")).toHaveValue("LMN-C");
    expect(field("Provider state")).toHaveValue("failed");
    expect(field("Booking date from")).toHaveValue("2027-10-16");
    expect(result()).toBe("1 of 3 payment records");
    click("test forward");
    expect(field("Search payments")).toHaveValue("");
    expect(field("Provider state")).toHaveValue("");
    expect(field("Booking date from")).toHaveValue("");
    expect(result()).toBe("3 of 3 payment records");
  });

  it("drops a half-typed date when Back changes the URL underneath it", () => {
    renderRegister(["/payments?from=2027-10-16", "/payments"]);
    const from = field("Booking date from");
    for (const key of "1015") press(from, key);
    press(from, "2", "0002-10-15");
    click("test back");
    expect(from).toHaveValue("2027-10-16");
    rest();
    expect(visited).toEqual(["/payments", "/payments?from=2027-10-16"]);
    expect(result()).toBe("1 of 3 payment records");
  });

  it("follows a link back to the unfiltered register and a replacement made elsewhere", () => {
    renderRegister(["/payments?search=LMN-A"]);
    expect(field("Search payments")).toHaveValue("LMN-A");
    click("test open payments");
    expect(field("Search payments")).toHaveValue("");
    expect(result()).toBe("3 of 3 payment records");
    click("test replace elsewhere");
    expect(field("Search payments")).toHaveValue("LMN-C");
    expect(result()).toBe("1 of 3 payment records");
    // The next filter builds on the URL that was taken over, not on what this screen last wrote.
    fireEvent.change(field("Provider state"), { target: { value: "failed" } });
    expect(visited.at(-1)).toBe("/payments?search=LMN-C&state=failed");
  });

  it("keeps the filters when a payment is opened and the user comes back", () => {
    vi.useRealTimers();
    const store = createStore();
    const booking = listBookings(demoContext, {}, store).find(row => row.paymentId)!;
    visited = [];
    render(<MemoryRouter initialEntries={["/payments"]}>
      <PortalProvider ctx={demoContext} store={store}><Routes>
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/payments/:paymentId" element={<PaymentsPage />} />
      </Routes></PortalProvider>
      <Harness />
    </MemoryRouter>);
    const day = booking.slotStart.slice(0, 10);
    fireEvent.change(field("Search payments"), { target: { value: booking.reference } });
    fireEvent.change(field("Booking date to"), { target: { value: day } });
    const filtered = `?search=${booking.reference}&to=${day}`;
    expect(result()).toMatch(/^1 of \d+ payment records$/);
    fireEvent.click(screen.getAllByRole("link", { name: `Open payment information for ${booking.reference}` })[0]!);
    expect(screen.getByRole("heading", { name: "Payment record" })).toBeVisible();
    expect(visited.at(-1)).toBe(`/payments/${booking.paymentId}${filtered}`);
    // The page's own link returns to the filtered register …
    fireEvent.click(screen.getByRole("link", { name: /Back to payments/ }));
    expect(field("Search payments")).toHaveValue(booking.reference);
    expect(field("Booking date to")).toHaveValue(day);
    expect(result()).toMatch(/^1 of \d+ payment records$/);
    // … and so do the browser's Back and Forward, in both directions.
    click("test back");
    expect(screen.getByRole("heading", { name: "Payment record" })).toBeVisible();
    click("test back");
    expect(field("Search payments")).toHaveValue(booking.reference);
    expect(field("Booking date to")).toHaveValue(day);
    click("test forward");
    expect(screen.getByRole("heading", { name: "Payment record" })).toBeVisible();
    expect(visited.at(-1)).toBe(`/payments/${booking.paymentId}${filtered}`);
  });
});

describe("payments register: Clear filters", () => {
  it("resets every filter and moves focus to the search field", () => {
    renderRegister(["/payments?state=processing&from=2027-10-15&to=2027-10-15&search=pay-0002"]);
    expect(result()).toBe("1 of 3 payment records");
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(visited.at(-1)).toBe("/payments");
    expect(result()).toBe("3 of 3 payment records");
    for (const name of ["Search payments", "Provider state", "Booking date from", "Booking date to"]) expect(field(name)).toHaveValue("");
    // The button is gone, and focus did not fall back to the page.
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(field("Search payments")).toHaveFocus();
  });

  it("also discards a date that was still being typed", () => {
    renderRegister();
    const from = field("Booking date from");
    for (const key of "1015") press(from, key);
    press(from, "2", "0002-10-15");
    click("Clear filters");
    expect(from).toHaveValue("");
    expect(field("Search payments")).toHaveFocus();
    rest();
    expect(visited).toEqual(["/payments"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });
});

describe("payments register: snapshot groups and the drafts", () => {
  const link = (name: string) => screen.getByRole("link", { name });

  it("follows a group link like any other navigation: a chosen state and a half-typed date give way", () => {
    renderRegister(["/elsewhere", "/payments"]);
    fireEvent.change(field("Provider state"), { target: { value: "processing" } });
    fireEvent.change(field("Search payments"), { target: { value: "LMN" } });
    const from = field("Booking date from");
    for (const key of "1015") press(from, key);
    press(from, "2", "0002-10-15");
    expect(visited.at(-1)).toBe("/payments?state=processing&search=LMN");
    fireEvent.click(link("Filter to failed records"));
    // The group replaces the provider state; the search stays, as it does for any other filter.
    expect(visited.at(-1)).toBe("/payments?search=LMN&bucket=failed");
    expect(field("Provider state")).toHaveValue("");
    expect(field("Search payments")).toHaveValue("LMN");
    expect(from).toHaveValue("");
    expect(result()).toBe("1 of 3 payment records");
    expect(link("Stop filtering failed records")).toHaveAttribute("aria-current", "true");
    // The half-typed date went with the navigation and is not applied afterwards.
    rest();
    expect(visited.at(-1)).toBe("/payments?search=LMN&bucket=failed");
    expect(screen.queryByRole("alert")).toBeNull();
    // Every change replaced the same history entry: one step back leaves the register.
    click("test back");
    expect(screen.getByRole("heading", { name: "Somewhere else" })).toBeVisible();
  });

  it("drops the group when a provider state is chosen", () => {
    renderRegister(["/payments?bucket=failed"]);
    expect(result()).toBe("1 of 3 payment records");
    expect(link("Stop filtering failed records")).toHaveAttribute("aria-current", "true");
    fireEvent.change(field("Provider state"), { target: { value: "processing" } });
    expect(visited.at(-1)).toBe("/payments?state=processing");
    expect(result()).toBe("1 of 3 payment records");
    expect(within(screen.getByRole("table")).getByText("LMN-BBBBBB")).toBeVisible();
    expect(link("Filter to failed records")).not.toHaveAttribute("aria-current");
  });

  it("clears a group with the other filters and keeps focus in the filters", () => {
    renderRegister(["/payments?bucket=failed&search=LMN"]);
    expect(result()).toBe("1 of 3 payment records");
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(visited.at(-1)).toBe("/payments");
    expect(result()).toBe("3 of 3 payment records");
    expect(link("Filter to failed records")).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(field("Search payments")).toHaveFocus();
  });

  it("restores a group filter on Back and Forward", () => {
    renderRegister(["/payments?bucket=failed", "/payments?state=processing"]);
    expect(field("Provider state")).toHaveValue("processing");
    click("test back");
    expect(field("Provider state")).toHaveValue("");
    expect(result()).toBe("1 of 3 payment records");
    expect(link("Stop filtering failed records")).toHaveAttribute("aria-current", "true");
    click("test forward");
    expect(field("Provider state")).toHaveValue("processing");
    expect(link("Filter to failed records")).not.toHaveAttribute("aria-current");
    expect(result()).toBe("1 of 3 payment records");
  });
});
