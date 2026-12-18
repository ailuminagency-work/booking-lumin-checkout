import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformAggregateAccessError } from "@lumin/runtime-client";
import { ConnectedCommandCenter, formatAggregateMoney, statusTone } from "./ConnectedCommandCenter";

/**
 * The connected staff screen against a fake runtime client: every aggregate
 * row below is a synthetic fixture, and each client call can be held open to
 * observe the screen mid-transition.
 */

type Rows = Array<Record<string, unknown>>;
type Tables = Record<"platform_business_stats" | "platform_booking_stats" | "platform_economics" | "platform_integration_health", Rows>;

const fake = vi.hoisted(() => ({
  client: {
    signIn: vi.fn<(email: string, password: string, signal?: AbortSignal) => Promise<void>>(),
    isPlatformAdmin: vi.fn<(signal?: AbortSignal) => Promise<boolean>>(),
    aggregates: vi.fn<(signal?: AbortSignal) => Promise<Record<string, Array<Record<string, unknown>>>>>(),
    signOut: vi.fn<() => void>(),
  },
}));

vi.mock("@lumin/runtime-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lumin/runtime-client")>()),
  createRuntimeClient: () => fake.client,
}));

const config = { url: "https://staging.example.test", publishableKey: "sb_publishable_fixture", tenantId: "", allowMembershipDiscovery: true };

const tables: Tables = {
  platform_business_stats: [
    { month: "2030-02-01", status: "active", tenants_created: 2, tenants_total_to_date: 12 },
    { month: "2030-02-01", status: "suspended", tenants_created: 1, tenants_total_to_date: 1 },
  ],
  platform_booking_stats: [{ month: "2030-02-01", state: "confirmed", booking_count: 4 }],
  platform_economics: [
    // The view hard-codes both revenue columns to 0 until billing exists; the
    // non-zero values here prove the screen never prints them as amounts.
    { month: "2030-02-01", currency: "USD", merchant_gmv: 1234567, refunded_amount: 5000, subscription_revenue: 987654, transaction_revenue: 4321 },
    { month: "2030-02-01", currency: "JPY", merchant_gmv: 250000, refunded_amount: 0, subscription_revenue: 0, transaction_revenue: 0 },
    { month: "2030-02-01", currency: "KWD", merchant_gmv: 1234, refunded_amount: 5, subscription_revenue: 0, transaction_revenue: 0 },
    { month: "2030-01-01", currency: "EUR", merchant_gmv: "90000", refunded_amount: "5000", subscription_revenue: "0", transaction_revenue: "0" },
    { month: "2030-01-01", currency: "???", merchant_gmv: 777, refunded_amount: 0, subscription_revenue: 0, transaction_revenue: 0 },
  ],
  platform_integration_health: [
    { kind: "payment", provider: "stripe", status: "error", connection_count: 2 },
    { kind: "payment", provider: "paypal", status: "revoked", connection_count: 1 },
    { kind: "calendar", provider: "google", status: "not_connected", connection_count: 3 },
    { kind: "notification", provider: "postmark", status: "connected", connection_count: 5 },
  ],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  fake.client.signIn.mockReset().mockResolvedValue(undefined);
  fake.client.isPlatformAdmin.mockReset().mockResolvedValue(true);
  fake.client.aggregates.mockReset().mockResolvedValue(tables);
  fake.client.signOut.mockReset();
});

afterEach(() => {
  cleanup();
});

/** Sign in the way a keyboard user does: focus in the form, then submit. */
async function signIn() {
  render(<ConnectedCommandCenter config={config} />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "platform-admin@example.test" } });
  const password = screen.getByLabelText("Password");
  password.focus();
  fireEvent.change(password, { target: { value: "synthetic-test-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  return screen.findByRole("heading", { name: "Business growth" });
}

/** Activate Refresh the way a keyboard user does: focus it, then press it. */
function pressRefresh() {
  const refresh = screen.getByRole("button", { name: "Refresh" });
  refresh.focus();
  fireEvent.click(refresh);
  return refresh;
}

function openView(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("heading", { name });
}

describe("connected Economics money display (N-CC-01, N-CC-02)", () => {
  it("shows each amount in major units of its own row's currency", async () => {
    await signIn();
    openView("Economics by currency");
    const table = screen.getByRole("table", { name: "Economics by currency aggregate rows" });
    const rowText = (currency: string) => {
      const cell = within(table).getAllByRole("cell").find((td) => td.textContent === currency);
      if (!cell) throw new Error(`no ${currency} row`);
      return within(cell.closest("tr")!).getAllByRole("cell").map((td) => td.textContent?.replace(/\s+/g, " "));
    };
    expect(rowText("USD")).toEqual(["Feb 2030", "USD", "USD 12,345.67", "USD 50.00"]);
    // JPY has no minor unit; KWD has three decimals.
    expect(rowText("JPY")).toEqual(["Feb 2030", "JPY", "JPY 250,000", "JPY 0"]);
    expect(rowText("KWD")).toEqual(["Feb 2030", "KWD", "KWD 1.234", "KWD 0.005"]);
    // PostgREST may return bigint sums as decimal strings.
    expect(rowText("EUR")).toEqual(["Jan 2030", "EUR", "EUR 900.00", "EUR 50.00"]);
    // An unknown currency is never scaled by a guessed exponent.
    expect(rowText("???")).toEqual(["Jan 2030", "???", "777 minor units", "0 minor units"]);
    // Raw minor units are never printed as if they were major units.
    expect(table).not.toHaveTextContent("1,234,567");
    expect(table).not.toHaveTextContent("250,000.00");
  });

  it("never sums amounts across currencies", async () => {
    await signIn();
    openView("Economics by currency");
    const table = screen.getByRole("table", { name: "Economics by currency aggregate rows" });
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(tables.platform_economics.length);
    for (const row of bodyRows) {
      const cells = within(row).getAllByRole("cell").map((td) => td.textContent ?? "");
      const currency = cells[1];
      // Every amount in a row is in that row's currency, and no row is a total.
      for (const amount of cells.slice(2)) {
        expect(amount.startsWith(currency === "???" ? "" : `${currency}`)).toBe(true);
      }
    }
    expect(screen.queryByText(/total/i, { selector: "td, th" })).not.toBeInTheDocument();
  });

  it("shows platform revenue as not connected instead of the view's placeholder figures", async () => {
    await signIn();
    const heading = openView("Economics by currency");
    const panel = heading.closest("section")!;
    expect(within(panel).queryByRole("columnheader", { name: /revenue/i })).not.toBeInTheDocument();
    expect(within(panel).getByText(/Platform revenue is not connected/)).toBeInTheDocument();
    expect(within(panel).getByText(/fixed placeholders, not amounts/)).toBeInTheDocument();
    // The purpose line no longer promises platform revenue.
    expect(within(panel).getByText(/^Merchant volume and external refunds per month and currency/)).not.toHaveTextContent(/platform revenue/i);
    // Neither the placeholder zeros nor any revenue value is printed as money.
    expect(document.body).not.toHaveTextContent("9,876.54");
    expect(document.body).not.toHaveTextContent("43.21");
    expect(within(panel).getByRole("table")).not.toHaveTextContent(/USD 0\.00/);
  });
});

describe("connected status tones, read time and labels (N-CC-07, N-CC-08, N-CC-09)", () => {
  it("gives a connection in 'error' the failing tone, like 'revoked'", async () => {
    await signIn();
    openView("Connection records");
    const pill = (status: string) => screen.getByText(status, { selector: ".pill" });
    expect(pill("error")).toHaveClass("pill-down");
    expect(pill("revoked")).toHaveClass("pill-down");
    expect(pill("not_connected")).toHaveClass("pill-muted");
    expect(pill("connected")).toHaveClass("pill-ok");
    expect(statusTone("error")).toBe("down");
    expect(statusTone("suspended")).toBe("down");
    expect(statusTone("inactive")).toBe("muted");
  });

  it("removes the read time when a Refresh fails and leaves no aggregates", async () => {
    await signIn();
    expect(screen.getByText(/^Aggregates read /)).toBeInTheDocument();
    fake.client.aggregates.mockRejectedValueOnce(new Error("503"));
    pressRefresh();
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load aggregates. Refresh to try again.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/Aggregates read/)).not.toBeInTheDocument();

    pressRefresh();
    await screen.findByRole("heading", { name: "Business growth" });
    expect(screen.getByText(/^Aggregates read /)).toBeInTheDocument();
  });

  it("shows no internal blueprint codes or demo screen names on any view", async () => {
    await signIn();
    for (const name of ["Business growth", "Requests by state", "Economics by currency", "Connection records"]) {
      openView(name);
      expect(document.body).not.toHaveTextContent(/COMMAND \d/);
      expect(document.body).not.toHaveTextContent(/System health/i);
    }
  });
});

describe("connected keyboard focus (N-CC-03, N-CC-11)", () => {
  it("moves focus to the active view heading after a successful sign-in", async () => {
    const heading = await signIn();
    expect(heading).toHaveFocus();
  });

  it("keeps Refresh focusable while reading, ignores repeat presses, then focuses the reloaded view", async () => {
    await signIn();
    openView("Connection records");
    const pending = deferred<Tables>();
    fake.client.aggregates.mockReturnValueOnce(pending.promise);
    const refresh = pressRefresh();
    expect(screen.getByRole("status")).toHaveTextContent("Loading aggregates");
    expect(refresh).toHaveAttribute("aria-disabled", "true");
    expect(refresh).not.toBeDisabled();
    expect(refresh).toHaveFocus();
    fireEvent.click(refresh);
    expect(fake.client.aggregates).toHaveBeenCalledTimes(2);

    await act(async () => { pending.resolve(tables); });
    expect(screen.getByRole("heading", { name: "Connection records" })).toHaveFocus();
    expect(refresh).not.toHaveAttribute("aria-disabled");
  });

  it("keeps focus on Refresh after a failed read so it can be retried", async () => {
    await signIn();
    fake.client.aggregates.mockRejectedValueOnce(new Error("503"));
    const refresh = pressRefresh();
    await screen.findByRole("alert");
    expect(refresh).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    // jest-dom's toBeEnabled() ignores aria-disabled, so check it directly:
    // a failed read must leave Refresh pressable, not dimmed and ignoring clicks.
    expect(refresh).not.toHaveAttribute("aria-disabled");
  });

  it("returns focus to the cleared password when the session expires during Refresh", async () => {
    await signIn();
    fake.client.aggregates.mockRejectedValueOnce(new PlatformAggregateAccessError("AUTH_REQUIRED"));
    pressRefresh();
    expect(await screen.findByRole("alert")).toHaveTextContent("Please sign in again.");
    expect(screen.getByLabelText("Password")).toHaveFocus();
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.getByLabelText("Email")).toHaveValue("platform-admin@example.test");
  });

  it("returns focus to Email when administrator access is revoked during Refresh", async () => {
    await signIn();
    fake.client.aggregates.mockRejectedValueOnce(new PlatformAggregateAccessError("ADMIN_REQUIRED"));
    pressRefresh();
    expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("returns focus to Email when sign-in succeeds for an account that is not an administrator", async () => {
    fake.client.isPlatformAdmin.mockResolvedValueOnce(false);
    render(<ConnectedCommandCenter config={config} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "staff@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "synthetic-test-password" } });
    screen.getByRole("button", { name: "Sign in" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
    expect(screen.getByLabelText("Email")).toHaveFocus();
  });

  it("moves focus to Email after Sign out", async () => {
    await signIn();
    const signOut = screen.getByRole("button", { name: "Sign out" });
    signOut.focus();
    fireEvent.click(signOut);
    expect(screen.getByLabelText("Email")).toHaveFocus();
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  it("never pulls focus away from a control the administrator moved to during a read", async () => {
    await signIn();
    const pending = deferred<Tables>();
    fake.client.aggregates.mockReturnValueOnce(pending.promise);
    pressRefresh();
    const signOut = screen.getByRole("button", { name: "Sign out" });
    signOut.focus();
    await act(async () => { pending.resolve(tables); });
    await screen.findByRole("heading", { name: "Business growth" });
    expect(signOut).toHaveFocus();
  });

  it("moves focus to the first filter when Clear filters removes itself", async () => {
    await signIn();
    openView("Connection records");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "error" } });
    expect(screen.getByText("Showing 1 of 4 rows")).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Clear filters" });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Kind")).toHaveFocus();
    expect(screen.getByText("Showing 4 of 4 rows")).toBeInTheDocument();
  });
});

describe("formatAggregateMoney", () => {
  it("formats exact minor units per currency and refuses to guess an exponent", () => {
    expect(formatAggregateMoney(1234567, "USD").replace(/\s/g, " ")).toBe("USD 12,345.67");
    expect(formatAggregateMoney(250000, "JPY").replace(/\s/g, " ")).toBe("JPY 250,000");
    expect(formatAggregateMoney(1234, "KWD").replace(/\s/g, " ")).toBe("KWD 1.234");
    expect(formatAggregateMoney("-5000", "USD").replace(/\s/g, " ")).toBe("-USD 50.00");
    expect(formatAggregateMoney(777, "???")).toBe("777 minor units");
    expect(formatAggregateMoney(777, "usd")).toBe("777 minor units");
    expect(formatAggregateMoney("123456789012345678901", "USD")).toBe("123456789012345678901 minor units");
    expect(formatAggregateMoney(null, "USD")).toBe("—");
  });

  it("does not round away a minor unit on large safe integers", () => {
    expect(formatAggregateMoney(9007199254740991, "USD").replace(/\s/g, " ")).toBe("USD 90,071,992,547,409.91");
  });
});
