import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { OwnerBookingPeriodCounts, OwnerOperations, type OperationBooking } from "@lumin/contracts";
// Resolve the same SettingsError constructor as the Portal even in linked worktrees.
import { createSettingsClient } from "@lumin/runtime-client/src/settings";
import viewSource from "../pages/DashboardView.tsx?raw";
import { ConnectedDashboard } from "./ConnectedDashboard";

// The connected Dashboard must not even load the demo store. Each factory only
// runs if something in the Dashboard's module graph imports that module.
const demoStore = vi.hoisted(() => ({ loaded: [] as string[] }));
vi.mock("../data/mockTenant", () => { demoStore.loaded.push("data/mockTenant"); return {}; });
vi.mock("../data/api", () => { demoStore.loaded.push("data/api"); return {}; });
vi.mock("../data/i18n", () => { demoStore.loaded.push("data/i18n"); return {}; });
vi.mock("../components/PortalProvider", () => { demoStore.loaded.push("components/PortalProvider"); return {}; });

type Props = Parameters<typeof ConnectedDashboard>[0];

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tenant = id(1), otherTenant = id(2);

// A business far from UTC. At this instant it is Tuesday 10:30 AM there, while it
// is still Monday in UTC (8:30 PM) and in Los Angeles (12:30 PM).
const ZONE = "Pacific/Kiritimati";
const NOW = "2026-12-14T20:30:00.000Z";
const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;
const at = (fromNow: number) => new Date(Date.parse(NOW) + fromNow).toISOString();

type BookingFixture = Partial<OperationBooking> & { n: number; startsIn?: number; total?: number; currency?: string };
function booking({ n, startsIn = DAY, total = 5000, currency = "USD", ...rest }: BookingFixture): OperationBooking {
  const money = (amount: number) => ({ amount, currency });
  const start = at(startsIn);
  return {
    id: id(100 + n), reference: `REF-${n}`, revision: 0, state: "confirmed", phase: "UPCOMING", actions: ["note"],
    customerId: id(200 + n), customer: { name: `Customer ${n}`, email: `customer${n}@example.test`, phone: null },
    serviceId: id(4), serviceName: "Exterior wash", mode: "TIME_SLOT_SERVICE",
    start, end: new Date(Date.parse(start) + HOUR).toISOString(), location: "", resourceId: null, resourceName: null,
    category: null, quantity: 1, answers: [],
    pricing: { lines: [], subtotal: money(total), tax: money(0), deposit: money(0), total: money(total) },
    paymentState: "succeeded", paymentId: id(300 + n), provider: "staging_mock", paid: total, quoteId: id(400 + n), versionId: id(6),
    pickupAt: null, returnAt: null, startOdometer: null, endOdometer: null, odometer: null, maintenanceAt: null,
    maintenanceDue: false, turnaroundUntil: null, periods: 1, periodMinutes: null, maxPeriods: 1, history: [],
    ...rest,
  };
}

/** Parsed with the contract, so every fixture is a snapshot the API could really return. */
function snapshot(bookings: OperationBooking[], extra: Partial<OwnerOperations> = {}): OwnerOperations {
  return OwnerOperations.parse({
    tenantId: tenant, timezone: ZONE, now: NOW, receipt: null, leads: [], customers: [], services: [], bookings, ...extra,
  });
}

// A stand-in with every method the real settings client has. Only the snapshot
// read may be used; afterEach fails the test if anything else was called.
const SETTINGS_METHODS = Object.keys(
  createSettingsClient(undefined, vi.fn<typeof fetch>(), () => ({ generation: 0 }), () => undefined),
);
type Read = (tenantId: string) => Promise<OwnerOperations>;
type FakeClient = { readOwnerOperations: Mock<Read> };
const clients: Array<{ read: Mock<Read>; others: Record<string, Mock> }> = [];
function fakeClient(read: Read): FakeClient {
  const others: Record<string, Mock> = Object.fromEntries(
    SETTINGS_METHODS.filter((name) => name !== "readOwnerOperations").map((name) => [name, vi.fn()]),
  );
  const readOwnerOperations = vi.fn(read);
  clients.push({ read: readOwnerOperations, others });
  return { ...others, readOwnerOperations };
}

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function page(client: Props["client"], props: Partial<Omit<Props, "client">> = {}) {
  return (
    <MemoryRouter>
      <ConnectedDashboard client={client} tenantId={tenant} {...props} />
    </MemoryRouter>
  );
}

const card = (title: string) => screen.getByRole("heading", { level: 2, name: title }).closest("section") as HTMLElement;
const bookingLinks = () =>
  within(card("Next 5 upcoming")).getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/bookings/"));
const loaded = () => screen.findByRole("region", { name: "Today at a glance" });
const refreshButton = () => screen.getByRole("button", { name: "Refresh dashboard" });

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  for (const { read, others } of clients.splice(0)) {
    for (const [name, method] of Object.entries(others))
      expect(method, `${name} must never be called by the dashboard`).not.toHaveBeenCalled();
    for (const call of read.mock.calls) expect(call).toHaveLength(1);
  }
});

describe("ConnectedDashboard", () => {
  it("gives its stand-in client every method of the real settings client", () => {
    expect(SETTINGS_METHODS).toContain("readOwnerOperations");
    for (const write of ["saveOwnerOperation", "previewOwnerMove", "save", "saveCalendar", "saveInventory", "saveJourney"])
      expect(SETTINGS_METHODS).toContain(write);
    const client: Record<string, unknown> = fakeClient(async () => snapshot([]));
    expect(Object.keys(client).sort()).toEqual([...SETTINGS_METHODS].sort());
  });

  it("renders the finished design from one snapshot, without PortalProvider or the demo store", async () => {
    const client = fakeClient(async () => snapshot([booking({ n: 1 })]));
    const view = render(page(client, { businessName: "Harbor Detailing" }));

    // First read in flight: the page frame and a status message, but no numbers.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Dashboard$/);
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    expect(refreshButton()).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByTestId("stat-upcoming")).toBeNull();
    expect(view.container.textContent).not.toMatch(/\d/);

    await loaded();
    expect(screen.queryByText("Loading dashboard data…")).toBeNull();
    expect(screen.getByText("Overview for Harbor Detailing")).toBeVisible();
    // The design's own semantics: one h1, then the hero and card headings in order.
    expect(screen.getAllByRole("heading").map((heading) => `${heading.tagName} ${heading.textContent}`))
      .toEqual(["H1 Dashboard", "H2 Good morning", "H2 Next 5 upcoming", "H2 Recent activity"]);
    for (const label of ["Upcoming bookings", "Booked value (next 7 days)", "Bookings by state"])
      expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open booking form" })).toHaveAttribute("href", "/embed");
    expect(refreshButton()).toHaveAttribute("aria-disabled", "false");

    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
    expect(client.readOwnerOperations).toHaveBeenCalledWith(tenant);
    expect(demoStore.loaded).toEqual([]);
  });

  it("keeps the shared view free of hooks and of data, demo-store and connected imports", () => {
    const imports = [...viewSource.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1] ?? "");
    expect(imports).toContain("./platform/kit");
    for (const source of imports) expect(source).not.toMatch(/(^|\/)(data|connected)\/|PortalProvider|mockTenant|runtime-client/);
    expect(viewSource).not.toMatch(/\buse[A-Z]\w*\(/);
  });

  it("names the business only when a name is given", async () => {
    const client = fakeClient(async () => snapshot([]));
    const view = render(page(client));
    await loaded();
    expect(screen.getByText("Overview of your business")).toBeVisible();
    expect(screen.queryByText(/Overview for/)).toBeNull();

    view.rerender(page(client, { businessName: "   " }));
    expect(screen.getByText("Overview of your business")).toBeVisible();

    view.rerender(page(client, { businessName: "Harbor Detailing" }));
    expect(screen.getByText("Overview for Harbor Detailing")).toBeVisible();
    // A new name is not a reason to read again.
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
  });

  it("offers exactly one View bookings link to /bookings in every state, and Analytics only when given", async () => {
    const answers = [deferred<OwnerOperations>(), deferred<OwnerOperations>()];
    let reads = 0;
    const client = fakeClient(() => answers[reads++]!.promise);
    const view = render(page(client));
    const viewBookings = () => screen.getAllByRole("link", { name: "View bookings" });

    // Loading.
    expect(viewBookings()).toHaveLength(1);
    expect(viewBookings()[0]).toHaveAttribute("href", "/bookings");
    expect(screen.queryByRole("link", { name: "Analytics" })).toBeNull();

    // Loaded: the card's link to the same list has a different name.
    await act(async () => answers[0]!.resolve(snapshot([booking({ n: 1 })])));
    await loaded();
    expect(viewBookings()).toHaveLength(1);
    expect(viewBookings()[0]).toHaveAttribute("href", "/bookings");
    expect(within(card("Next 5 upcoming")).getByRole("link", { name: "All bookings" })).toHaveAttribute("href", "/bookings");
    expect(screen.getAllByRole("link").filter((link) => link.getAttribute("href") === "/bookings")).toHaveLength(2);

    view.rerender(page(client, { analyticsHref: "/analytics" }));
    expect(screen.getByRole("link", { name: "Analytics" })).toHaveAttribute("href", "/analytics");
    expect(viewBookings()).toHaveLength(1);

    // Failed.
    fireEvent.click(refreshButton());
    await act(async () => answers[1]!.reject(new Error("offline")));
    await screen.findByRole("alert");
    expect(viewBookings()).toHaveLength(1);
    expect(viewBookings()[0]).toHaveAttribute("href", "/bookings");
  });

  it("counts confirmed bookings from the snapshot's now and lists the next five, soonest first", async () => {
    const client = fakeClient(async () => snapshot([
      booking({ n: 1, startsIn: -1 }), // confirmed, but started just before now
      booking({ n: 5, startsIn: 10 * DAY }),
      booking({ n: 3, startsIn: 3 * DAY }),
      booking({ n: 9, startsIn: 2 * HOUR, state: "cancelled", phase: "CANCELLED" }),
      booking({ n: 7, startsIn: 30 * DAY }),
      booking({ n: 2, startsIn: 0 }), // starts exactly at now
      booking({ n: 10, startsIn: -2 * DAY, state: "completed", phase: "COMPLETED" }),
      booking({ n: 8, startsIn: 6 * HOUR }),
      booking({ n: 11, startsIn: 5 * HOUR, state: "refunded", phase: "CANCELLED" }),
      booking({ n: 4, startsIn: HOUR }),
      booking({ n: 6, startsIn: 2 * DAY }),
    ]));
    render(page(client));
    const hero = await loaded();

    expect(screen.getByTestId("stat-upcoming")).toHaveTextContent(/^7$/);
    const details = screen.getByText("Metric details").closest("details")!;
    expect(details.open).toBe(false);
    expect(screen.getByText(/^Website bookings · Dec 15, 2026, 10:30\sAM GMT\+14$/)).toBeVisible();
    fireEvent.click(screen.getByText("Metric details"));
    expect(details.open).toBe(true);
    expect(screen.getByText(/^Confirmed bookings in this snapshot that start at or after the snapshot time, Dec 15, 2026, 10:30\sAM GMT\+14\.$/)).toBeVisible();
    expect(within(hero).getByText(/^7 upcoming bookings · /)).toBeVisible();

    const rows = bookingLinks();
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([2, 4, 8, 6, 3].map((n) => `/bookings/${id(100 + n)}`));
    // Each row shows who, which booking, what, when, its state and its priced total.
    const first = rows[0]!;
    for (const text of ["Customer 2", "Confirmed"]) expect(within(first).getByText(text)).toBeVisible();
    expect(within(first).getByText(/^REF-2 · Exterior wash · Tue, Dec 15, 10:30\sAM–11:30\sAM$/)).toBeVisible();
    expect(within(first).getByText(/^USD\s50\.00$/)).toBeVisible();
    // The hero chip names the same next booking.
    expect(within(hero).getByText(/^Tue, Dec 15, 10:30\sAM–11:30\sAM$/)).toBeVisible();

    // Every booking in the snapshot is counted by its state, whatever its date.
    expect(screen.getByTestId("count-confirmed")).toHaveTextContent(/^8$/);
    expect(screen.getByTestId("count-completed")).toHaveTextContent(/^1$/);
    expect(screen.getByTestId("count-cancelled")).toHaveTextContent(/^1$/);
    expect(screen.getByTestId("count-refunded")).toHaveTextContent(/^1$/);
    expect(screen.queryByTestId("count-pending_payment")).toBeNull();
    expect(screen.getByText(
      "Bookings in the current operations snapshot: every booking confirmed through your booking form, on any date. Unconfirmed requests and Earlier bookings are not included.",
    )).toBeVisible();
  });

  it("makes each upcoming row one keyboard-reachable link with a complete accessible name", async () => {
    const client = fakeClient(async () => snapshot([booking({ n: 1, startsIn: HOUR }), booking({ n: 2, startsIn: 2 * HOUR })]));
    render(page(client));
    await loaded();
    const rows = bookingLinks();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAccessibleName(/^Customer 1, REF-1, Exterior wash, Tue, Dec 15, 11:30\sAM–12:30\sPM, Confirmed, USD\s50\.00$/);
    expect(rows[1]).toHaveAccessibleName(/^Customer 2, REF-2, /);
    for (const row of rows) {
      expect(row.tagName).toBe("A");
      expect(row).not.toHaveAttribute("tabindex");
      row.focus();
      expect(row).toHaveFocus();
    }
  });

  it("singular wording, the empty states and no invented figures for a business with no bookings", async () => {
    const client = fakeClient(async () => snapshot([]));
    const view = render(page(client));
    const hero = await loaded();
    expect(screen.getByTestId("stat-upcoming")).toHaveTextContent(/^0$/);
    expect(within(hero).getByText("0 upcoming bookings · none starting in the next 7 days")).toBeVisible();
    expect(within(hero).getByText("No upcoming bookings")).toBeVisible();
    expect(screen.getByTestId("stat-week-revenue")).toHaveTextContent(/^No bookings in the next 7 days$/);
    expect(screen.getByText("No bookings in this snapshot")).toBeVisible();
    expect(within(card("Next 5 upcoming")).getByText("No upcoming bookings")).toBeVisible();
    expect(within(card("Recent activity")).getByText("No activity yet")).toBeVisible();
    // No amount, no currency and no pricing chip: nothing is guessed.
    expect(view.container.textContent).not.toMatch(/USD|EUR|\$|0\.00|pricing/);

    cleanup();
    render(page(fakeClient(async () => snapshot([booking({ n: 1 })]))));
    expect(within(await loaded()).getByText(/^1 upcoming booking · /)).toBeVisible();
  });

  describe("booked value for the next 7 days", () => {
    it("adds the priced totals of confirmed bookings starting within 7 days of the snapshot's now", async () => {
      const client = fakeClient(async () => snapshot([
        booking({ n: 1, startsIn: HOUR, total: 12500 }),
        booking({ n: 2, startsIn: 7 * DAY - 1, total: 25000 }), // last instant inside the window
        booking({ n: 3, startsIn: 7 * DAY, total: 99900 }), // the window ends here
        booking({ n: 4, startsIn: -HOUR, total: 70000 }), // already started
        booking({ n: 5, startsIn: 2 * HOUR, total: 30000, state: "cancelled", phase: "CANCELLED" }),
        booking({ n: 6, startsIn: 0, total: 100 }), // starts exactly at now
      ]));
      render(page(client));
      const hero = await loaded();
      // 125.00 + 250.00 + 1.00
      expect(screen.getByTestId("stat-week-revenue")).toHaveTextContent(/^USD\s376\.00$/);
      expect(screen.getByText("Booked value (next 7 days)")).toBeVisible();
      fireEvent.click(screen.getByText("Metric details"));
      expect(screen.getByText(
        "Priced totals of confirmed bookings in this snapshot that start within 7 days after the snapshot time. Booked value, not collected money and not revenue.",
      )).toBeVisible();
      expect(screen.queryByText(/Confirmed revenue/)).toBeNull();
      // The hero sentence names the same amount and the same period as the card.
      expect(within(hero).getByText(/^4 upcoming bookings · USD\s376\.00 booked value in the next 7 days$/)).toBeVisible();
      expect(within(hero).getByText("USD pricing")).toBeVisible();
    });

    it("is unavailable when the window mixes currencies, and the currency chip is omitted", async () => {
      const client = fakeClient(async () => snapshot([
        booking({ n: 1, startsIn: HOUR, total: 12500, currency: "USD" }),
        booking({ n: 2, startsIn: 2 * HOUR, total: 25000, currency: "EUR" }),
      ]));
      render(page(client));
      const hero = await loaded();
      const stat = screen.getByTestId("stat-week-revenue");
      expect(stat).toHaveTextContent(/^Unavailable \(mixed currencies\)$/);
      expect(stat.textContent).not.toMatch(/\d/);
      fireEvent.click(screen.getByText("Metric details"));
      expect(screen.getByText(/These bookings use more than one currency \(EUR, USD\), so they are not added together\.$/)).toBeVisible();
      expect(within(hero).getByText("2 upcoming bookings · booked value unavailable (mixed currencies)")).toBeVisible();
      expect(within(hero).queryByText(/pricing$/)).toBeNull();
      // Each booking still shows its own total in its own currency.
      const rows = bookingLinks();
      expect(within(rows[0]!).getByText(/^USD\s125\.00$/)).toBeVisible();
      expect(within(rows[1]!).getByText(/^EUR\s250\.00$/)).toBeVisible();
      // 375.00 would be the invented cross-currency sum.
      expect(document.body.textContent).not.toMatch(/375/);
    });

    it("adds within the window's one currency even when a later booking uses another", async () => {
      const client = fakeClient(async () => snapshot([
        booking({ n: 1, startsIn: HOUR, total: 12500, currency: "USD" }),
        booking({ n: 2, startsIn: 2 * DAY, total: 2550, currency: "USD" }),
        booking({ n: 3, startsIn: 10 * DAY, total: 25000, currency: "EUR" }),
      ]));
      render(page(client));
      const hero = await loaded();
      expect(screen.getByTestId("stat-week-revenue")).toHaveTextContent(/^USD\s150\.50$/);
      // The snapshot as a whole has two currencies, so no single pricing currency is claimed.
      expect(within(hero).queryByText(/pricing$/)).toBeNull();
    });

    it("shows no amount, and no zero, when nothing starts in the window", async () => {
      const client = fakeClient(async () => snapshot([
        booking({ n: 1, startsIn: 8 * DAY, total: 1234 }),
        booking({ n: 2, startsIn: -DAY, total: 5678, state: "completed", phase: "COMPLETED" }),
      ]));
      render(page(client));
      const hero = await loaded();
      const stat = screen.getByTestId("stat-week-revenue");
      expect(stat).toHaveTextContent(/^No bookings in the next 7 days$/);
      expect(stat.textContent).not.toMatch(/USD|\$|0/);
      expect(within(hero).getByText("1 upcoming booking · none starting in the next 7 days")).toBeVisible();
      expect(document.body.textContent).not.toMatch(/0\.00/);
    });
  });

  it("shows every time in the business timezone, not the browser's and not UTC", async () => {
    // The "browser" is in a third zone, so neither its clock nor UTC can pass for the business clock.
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Los_Angeles");
    const client = fakeClient(async () => snapshot([
      // Wed 1:00 PM in the business; Tue 11:00 PM in UTC; Tue 3:00 PM in Los Angeles.
      booking({ n: 1, start: "2026-12-15T23:00:00.000Z", end: "2026-12-16T00:00:00.000Z",
        history: [{ at: "2026-12-14T19:45:00.000Z", action: "confirmed", note: null }] }),
      // A rental that ends two days later.
      booking({ n: 2, start: "2026-12-17T22:00:00.000Z", end: "2026-12-19T22:00:00.000Z", mode: "DATE_RANGE_RESOURCE" }),
      // Next year in the business timezone.
      booking({ n: 3, start: "2027-01-07T23:00:00.000Z", end: "2027-01-08T00:00:00.000Z" }),
    ]));
    render(page(client));
    const hero = await loaded();

    expect(within(hero).getByText("Tuesday, December 15")).toBeVisible();
    expect(within(hero).getByRole("heading", { name: "Good morning" })).toBeVisible();
    expect(within(hero).getByText("Pacific/Kiritimati")).toBeVisible();
    expect(within(hero).getByText(/^Wed, Dec 16, 1:00\sPM–2:00\sPM$/)).toBeVisible();

    const rows = bookingLinks();
    expect(within(rows[0]!).getByText(/^REF-1 · Exterior wash · Wed, Dec 16, 1:00\sPM–2:00\sPM$/)).toBeVisible();
    expect(within(rows[1]!).getByText(/^REF-2 · Exterior wash · Fri, Dec 18, 12:00\sPM – Sun, Dec 20, 12:00\sPM$/)).toBeVisible();
    expect(within(rows[2]!).getByText(/^REF-3 · Exterior wash · Fri, Jan 8, 2027, 1:00\sPM–2:00\sPM$/)).toBeVisible();

    const activity = within(card("Recent activity"));
    expect(activity.getByText("Booking confirmed · REF-1")).toBeVisible();
    expect(activity.getByText(/^Dec 15, 2026, 9:45\sAM GMT\+14$/)).toBeVisible();
    expect(within(card("Next 5 upcoming")).getByText(/Times are in Pacific\/Kiritimati\.$/)).toBeVisible();
    expect(activity.getByText(/Times are in Pacific\/Kiritimati\.$/)).toBeVisible();

    // Nothing from the UTC or Los Angeles calendar day or clock.
    expect(document.body.textContent).not.toMatch(/Monday|Dec 14|Good afternoon|Good evening|11:00\sPM|3:00\sPM|PST|UTC/);
  });

  it("shows the newest eight recorded history events with plain labels, and never the private note", async () => {
    const ago = (ms: number) => at(-ms);
    const moved = { start: at(DAY), end: at(DAY + HOUR), resource: null };
    const client = fakeClient(async () => snapshot([
      booking({ n: 1, history: [
        { at: ago(50 * HOUR), action: "draft", note: null },
        { at: ago(50 * HOUR), action: "hold", note: null },
        { at: ago(49 * HOUR), action: "pending_payment", note: null },
        { at: ago(48 * HOUR), action: "payment_succeeded", note: null },
        { at: ago(48 * HOUR), action: "confirmed", note: null },
        { at: ago(6 * HOUR), action: "note", note: "Private note text" },
        { at: ago(5 * HOUR), action: "reschedule", note: null, previous: moved, next: moved },
      ] }),
      booking({ n: 2, state: "completed", phase: "COMPLETED", startsIn: -3 * HOUR, history: [
        { at: ago(40 * HOUR), action: "draft", note: null },
        { at: ago(39 * HOUR), action: "confirmed", note: null },
        { at: ago(2 * HOUR), action: "checkIn", note: null },
        { at: ago(HOUR), action: "custom_audit", note: null }, // not a kind the page knows: shown as recorded
        { at: ago(HOUR / 2), action: "complete", note: null },
        { at: ago(HOUR / 2), action: "completed", note: null },
      ] }),
    ]));
    render(page(client));
    await loaded();
    const entries = within(card("Recent activity")).getAllByRole("listitem");
    expect(entries.map((entry) => entry.querySelector("strong")?.textContent)).toEqual([
      "Booking completed · REF-2",
      "Completion recorded · REF-2",
      "Custom audit · REF-2",
      "Checked in · REF-2",
      "Booking rescheduled · REF-1",
      "Note added · REF-1",
      "Booking confirmed · REF-2",
      "Draft created · REF-2",
    ]);
    expect(within(entries[0]!).getByText(/^Dec 15, 2026, 10:00\sAM GMT\+14$/)).toBeVisible();
    expect(within(entries[7]!).getByText(/^Dec 13, 2026, 6:30\sPM GMT\+14$/)).toBeVisible();
    expect(screen.queryByText(/Private note text/)).toBeNull();
  });

  it("labels the remaining recorded kinds: holds, payments and owner operations", async () => {
    const kinds = ["hold", "payment_succeeded", "payment_partially_refunded", "arrive", "dispatch", "start", "pickup", "return"];
    const client = fakeClient(async () => snapshot([
      booking({ n: 1, history: kinds.map((action, index) => ({ at: at(-(index + 1) * HOUR), action, note: null })) }),
    ]));
    render(page(client));
    await loaded();
    expect(within(card("Recent activity")).getAllByRole("listitem").map((entry) => entry.querySelector("strong")?.textContent)).toEqual([
      "Availability held · REF-1", "Payment succeeded · REF-1", "Payment partially refunded · REF-1", "Arrival recorded · REF-1",
      "Dispatch recorded · REF-1", "Service started · REF-1", "Pickup recorded · REF-1", "Return recorded · REF-1",
    ]);
  });

  describe("scheduled bookings card", () => {
    const counts = (tenantId = tenant) => OwnerBookingPeriodCounts.parse({
      tenantId, timezone: "America/New_York", localDate: "2026-12-14",
      today: { confirmed: 1, completed: 2, cancelled: 3 },
      week: { confirmed: 4, completed: 5, cancelled: 6 },
      month: { confirmed: 7, completed: 8, cancelled: 9 },
    });

    it("shows the period counts with their timezone note when they are provided", async () => {
      const client = fakeClient(async () => snapshot([]));
      render(page(client, { periodCounts: counts() }));
      await loaded();
      expect(screen.getByRole("heading", { level: 2, name: "Scheduled bookings" })).toBeVisible();
      // Its scope differs from the snapshot's, and the card says so.
      expect(within(card("Scheduled bookings")).getByText(/A separate count over all of this business's bookings/)).toBeVisible();
      const table = screen.getByRole("table", { name: "By scheduled start in America/New_York. Weeks begin Monday." });
      expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Period", "Confirmed", "Completed", "Cancelled"]);
      expect(within(table).getAllByRole("row").slice(1).map((row) => [...row.children].map((cell) => cell.textContent)))
        .toEqual([["Today", "1", "2", "3"], ["This week", "4", "5", "6"], ["This month", "7", "8", "9"]]);
      expect(within(table).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Today", "This week", "This month"]);
      const bars = [...table.querySelectorAll<HTMLElement>(".dash-period-track > span")];
      expect(bars.map(bar => Math.round(parseFloat(bar.style.width)))).toEqual([11, 22, 33, 44, 56, 67, 78, 89, 100]);
      expect(bars.every(bar => bar.parentElement?.getAttribute("aria-hidden") === "true")).toBe(true);
    });

    const loadingCounts = "Loading scheduled booking counts.";
    const unverifiedCounts = "Scheduled booking counts could not be verified. Use Refresh dashboard to try again.";
    const countsMessage = () => within(card("Scheduled bookings")).getByRole("status");

    it("keeps the card in place while the counts are read and when they cannot be verified, and names the control that retries", async () => {
      const client = fakeClient(async () => snapshot([]));
      const view = render(page(client, { periodCounts: null, periodCountsStatus: "reading" }));
      await loaded();
      // Still being read: the card says so, shows no figures, and is the last card on the page as the table would be.
      expect(countsMessage()).toHaveTextContent(new RegExp(`^${loadingCounts}$`));
      expect(within(card("Scheduled bookings")).getByText(/A separate count over all of this business's bookings/)).toBeVisible();
      expect(within(card("Scheduled bookings")).queryByText(/\d/)).toBeNull();
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getAllByRole("heading", { level: 2 }).at(-1)).toHaveTextContent("Scheduled bookings");

      view.rerender(page(client, { periodCounts: null, periodCountsStatus: "failed" }));
      expect(countsMessage()).toHaveTextContent(new RegExp(`^${unverifiedCounts}$`));
      expect(screen.queryByRole("table")).toBeNull();
      // The control the message names is on the page.
      expect(refreshButton()).toBeVisible();

      // Counts for another business are not this business's counts.
      view.rerender(page(client, { periodCounts: counts(otherTenant) }));
      expect(countsMessage()).toHaveTextContent(new RegExp(`^${unverifiedCounts}$`));
      expect(screen.queryByRole("table")).toBeNull();

      // No read reported yet: treated as being read, never as zero.
      view.rerender(page(client, { periodCounts: null }));
      expect(countsMessage()).toHaveTextContent(new RegExp(`^${loadingCounts}$`));

      view.rerender(page(client, { periodCounts: counts() }));
      expect(screen.getByRole("table")).toBeVisible();
      expect(screen.queryByText(loadingCounts)).toBeNull();
      expect(screen.queryByText(unverifiedCounts)).toBeNull();

      // A workspace without scheduled counts has no card at all.
      view.rerender(page(client));
      expect(screen.queryByText("Scheduled bookings")).toBeNull();
      expect(screen.queryByText(/Scheduled booking counts/)).toBeNull();
      expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);
    });

    it("reads the counts again with the snapshot on Refresh dashboard and on Retry, and stays busy until both are read", async () => {
      let fail = false;
      const client = fakeClient(async () => {
        if (fail) throw new Error("offline");
        return snapshot([]);
      });
      const refreshCounts = vi.fn();
      const view = render(page(client, { periodCounts: counts(), refreshPeriodCounts: refreshCounts }));
      await loaded();
      // The first counts come with the workspace's own read; mounting asks for nothing more.
      expect(refreshCounts).not.toHaveBeenCalled();

      fireEvent.click(refreshButton());
      expect(refreshCounts).toHaveBeenCalledTimes(1);
      expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
      // The workspace reports the counts read in flight.
      view.rerender(page(client, { periodCounts: null, periodCountsStatus: "reading", refreshPeriodCounts: refreshCounts }));
      await loaded();
      expect(countsMessage()).toHaveTextContent(loadingCounts);
      // The snapshot is in, the counts are not: Refresh dashboard is still busy and starts nothing.
      expect(refreshButton()).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(refreshButton());
      expect(refreshCounts).toHaveBeenCalledTimes(1);
      expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);

      view.rerender(page(client, { periodCounts: counts(), refreshPeriodCounts: refreshCounts }));
      expect(refreshButton()).toHaveAttribute("aria-disabled", "false");
      expect(screen.getByRole("table")).toBeVisible();

      // Retry after a failed snapshot read asks for both again as well.
      fail = true;
      fireEvent.click(refreshButton());
      expect(refreshCounts).toHaveBeenCalledTimes(2);
      fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Retry" }));
      expect(refreshCounts).toHaveBeenCalledTimes(3);
      expect(client.readOwnerOperations).toHaveBeenCalledTimes(4);
    });

    it("shows no counts while the snapshot is loading or after it failed", async () => {
      const answer = deferred<OwnerOperations>();
      const client = fakeClient(() => answer.promise);
      render(page(client, { periodCounts: counts() }));
      expect(screen.queryByRole("table")).toBeNull();
      await act(async () => answer.reject(new Error("offline")));
      await screen.findByRole("alert");
      expect(screen.queryByRole("table")).toBeNull();
    });
  });

  it("on a failed read shows the alert and nothing from the earlier read, then reads again on Retry", async () => {
    let fail = false;
    const client = fakeClient(async () => {
      if (fail) throw new Error("offline");
      return snapshot([booking({ n: 1, total: 12500 })]);
    });
    const view = render(page(client));
    await loaded();
    expect(screen.getByTestId("stat-week-revenue")).toHaveTextContent(/^USD\s125\.00$/);

    fail = true;
    fireEvent.click(refreshButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The dashboard data could not be verified");
    // Nothing of the earlier snapshot remains: no hero, no stats, no rows, not a single digit.
    expect(screen.queryByRole("region", { name: "Today at a glance" })).toBeNull();
    expect(screen.queryByTestId("stat-upcoming")).toBeNull();
    expect(screen.queryByTestId("stat-week-revenue")).toBeNull();
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(screen.queryByText(/REF-1/)).toBeNull();
    expect(view.container.textContent).not.toMatch(/\d/);
    expect(screen.queryByRole("status")).toBeNull();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);

    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await loaded();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("stat-week-revenue")).toHaveTextContent(/^USD\s125\.00$/);
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(3);
  });

  it("shows the alert when the very first read fails, including a client that throws at once", async () => {
    const client = fakeClient(() => { throw new Error("no transport"); });
    render(page(client));
    expect(await screen.findByRole("alert")).toHaveTextContent("The dashboard data could not be verified");
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(refreshButton()).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByTestId("stat-upcoming")).toBeNull();
  });

  it("hands keyboard focus to a remaining control after Retry, and never takes it from elsewhere", async () => {
    let fail = true;
    const client = fakeClient(async () => {
      if (fail) throw new Error("offline");
      return snapshot([booking({ n: 1 })]);
    });
    render(page(client));
    const retry = await screen.findByRole("button", { name: "Retry" });
    // The first read never moves the focus.
    expect(document.body).toHaveFocus();

    // Retry fails again: its button went away with the alert, the new one takes the focus.
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(client.readOwnerOperations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Retry" })).not.toBe(retry);

    // Retry succeeds: no alert is left, so the focus continues from the refresh button.
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await loaded();
    expect(refreshButton()).toHaveFocus();

    // Focus the person has placed elsewhere while it reads is left alone.
    const viewBookings = screen.getByRole("link", { name: "View bookings" });
    fireEvent.click(refreshButton());
    viewBookings.focus();
    await loaded();
    expect(viewBookings).toHaveFocus();
  });

  it("treats a snapshot for another business as a failure", async () => {
    const client = fakeClient(async () => snapshot([booking({ n: 1 })], { tenantId: otherTenant }));
    render(page(client));
    expect(await screen.findByRole("alert")).toHaveTextContent("The dashboard data could not be verified");
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(screen.queryByTestId("stat-upcoming")).toBeNull();
  });

  it("treats a snapshot it cannot show in the business timezone as a failure instead of falling back to UTC", async () => {
    const unusable = { ...snapshot([booking({ n: 1 })]), timezone: "Not/A_Zone" };
    const client = fakeClient(async () => unusable);
    render(page(client));
    expect(await screen.findByRole("alert")).toHaveTextContent("The dashboard data could not be verified");
    expect(screen.queryByText("Customer 1")).toBeNull();
  });

  it("ignores a late answer for the previous business", async () => {
    const first = deferred<OwnerOperations>(), second = deferred<OwnerOperations>();
    const client = fakeClient((tenantId) => (tenantId === tenant ? first.promise : second.promise));
    const view = render(page(client));
    view.rerender(page(client, { tenantId: otherTenant }));
    expect(client.readOwnerOperations.mock.calls).toEqual([[tenant], [otherTenant]]);

    // The old business answers first: still loading, nothing of it shown.
    await act(async () => first.resolve(snapshot([booking({ n: 1 })])));
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => second.resolve(snapshot([booking({ n: 2 })], { tenantId: otherTenant })));
    await loaded();
    expect(screen.getByText("Customer 2")).toBeVisible();
    expect(screen.queryByText("Customer 1")).toBeNull();
  });

  it("withholds the shown snapshot the moment the business or the client changes", async () => {
    const second = deferred<OwnerOperations>(), third = deferred<OwnerOperations>();
    const client = fakeClient((tenantId) => (tenantId === tenant ? Promise.resolve(snapshot([booking({ n: 1 })])) : second.promise));
    const view = render(page(client));
    await loaded();
    expect(screen.getByText("Customer 1")).toBeVisible();

    // Another business, no refresh in between. In the same render nothing of the first one is left.
    view.rerender(page(client, { tenantId: otherTenant }));
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(screen.queryByTestId("stat-upcoming")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    expect(refreshButton()).toHaveAttribute("aria-disabled", "true");
    expect(view.container.textContent).not.toMatch(/\d/);
    await act(async () => second.resolve(snapshot([booking({ n: 2 })], { tenantId: otherTenant })));
    await loaded();
    expect(screen.getByText("Customer 2")).toBeVisible();
    expect(client.readOwnerOperations.mock.calls).toEqual([[tenant], [otherTenant]]);

    // Another client for the same business (a new sign-in): the earlier client's answer is withheld too.
    const next = fakeClient(() => third.promise);
    view.rerender(page(next, { tenantId: otherTenant }));
    expect(screen.queryByText("Customer 2")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    await act(async () => third.resolve(snapshot([booking({ n: 3 })], { tenantId: otherTenant })));
    await loaded();
    expect(screen.getByText("Customer 3")).toBeVisible();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
    expect(next.readOwnerOperations.mock.calls).toEqual([[otherTenant]]);
  });

  it("drops the shown data the moment the business changes, and ignores the old answer arriving last", async () => {
    const second = deferred<OwnerOperations>(), late = deferred<OwnerOperations>();
    let reads = 0;
    const client = fakeClient((tenantId) => {
      reads += 1;
      if (tenantId === otherTenant) return second.promise;
      return reads === 1 ? Promise.resolve(snapshot([booking({ n: 1 })])) : late.promise;
    });
    const view = render(page(client));
    await loaded();
    expect(screen.getByText("Customer 1")).toBeVisible();

    // A refresh for the first business is still in flight when the business changes.
    fireEvent.click(refreshButton());
    view.rerender(page(client, { tenantId: otherTenant }));
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");

    await act(async () => second.resolve(snapshot([booking({ n: 2 })], { tenantId: otherTenant })));
    await loaded();
    await act(async () => late.resolve(snapshot([booking({ n: 3 })])));
    expect(screen.getByText("Customer 2")).toBeVisible();
    expect(screen.queryByText("Customer 3")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(client.readOwnerOperations.mock.calls).toEqual([[tenant], [tenant], [otherTenant]]);
  });

  it("uses only the newest request's answer when an earlier one is still in flight (StrictMode)", async () => {
    const answers = [deferred<OwnerOperations>(), deferred<OwnerOperations>()];
    let reads = 0;
    const client = fakeClient(() => answers[reads++]!.promise);
    render(<StrictMode>{page(client)}</StrictMode>);
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);

    await act(async () => answers[0]!.resolve(snapshot([booking({ n: 1 })])));
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    expect(screen.queryByText("Customer 1")).toBeNull();

    await act(async () => answers[1]!.resolve(snapshot([booking({ n: 2 })])));
    await loaded();
    expect(screen.getByText("Customer 2")).toBeVisible();
    expect(screen.queryByText("Customer 1")).toBeNull();
  });

  it("marks Refresh dashboard busy instead of disabling it, so the keyboard stays on it while it reads", async () => {
    const answers = [deferred<OwnerOperations>(), deferred<OwnerOperations>()];
    let reads = 0;
    const client = fakeClient(() => answers[reads++]!.promise);
    render(page(client));
    await act(async () => answers[0]!.resolve(snapshot([booking({ n: 1 })])));
    await loaded();

    refreshButton().focus();
    fireEvent.click(refreshButton());
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
    // A disabled button would hand the focus to the page body in a browser (Chromium does; jsdom does not show it).
    expect(refreshButton()).not.toBeDisabled();
    expect(refreshButton()).toHaveAttribute("aria-disabled", "true");
    expect(refreshButton()).toHaveFocus();
    fireEvent.click(refreshButton());
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);

    await act(async () => answers[1]!.resolve(snapshot([booking({ n: 2 })])));
    await loaded();
    expect(refreshButton()).toHaveAttribute("aria-disabled", "false");
    expect(refreshButton()).toHaveFocus();
  });

  it("reads exactly once more on Refresh dashboard and shows the new snapshot", async () => {
    let reads = 0;
    const client = fakeClient(async () => snapshot([booking({ n: (reads += 1) })]));
    render(page(client));
    await loaded();
    expect(screen.getByText("Customer 1")).toBeVisible();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(1);

    fireEvent.click(refreshButton());
    // While it reads again the earlier snapshot is withheld and the button cannot start another read.
    expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard data");
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(refreshButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(refreshButton());

    await loaded();
    expect(screen.getByText("Customer 2")).toBeVisible();
    expect(screen.queryByText("Customer 1")).toBeNull();
    expect(client.readOwnerOperations).toHaveBeenCalledTimes(2);
    expect(client.readOwnerOperations).toHaveBeenLastCalledWith(tenant);
  });

  it("reads through the real settings client with GET requests only, and explains its failures", async () => {
    let status = 200;
    const data = snapshot([booking({ n: 1 })]);
    const transport = vi.fn<typeof fetch>(async () => (status === 200 ? Response.json({ ok: true, data }) : new Response(null, { status })));
    const invalidate = vi.fn();
    const settings = createSettingsClient("https://api.example.test", transport, () => ({ token: "synthetic", generation: 1 }), invalidate);
    render(page(settings));
    await loaded();
    expect(screen.getByText("Customer 1")).toBeVisible();

    const failures: Array<[number, RegExp]> = [
      [503, /could not be verified, so nothing is shown\. Retry to read it again\.$/],
      [403, /A current business owner membership is required to read it\.$/],
      [404, /Owner operations are not available for this business\.$/],
      [401, /because your session has ended\. Sign in again, then retry\.$/],
    ];
    for (const [code, message] of failures) {
      status = code;
      fireEvent.click(screen.queryByRole("button", { name: "Retry" }) ?? refreshButton());
      await screen.findByText(message);
      expect(screen.getByRole("alert")).toHaveTextContent(/^The dashboard data could not be verified/);
      expect(screen.queryByText("Customer 1")).toBeNull();
    }
    expect(invalidate).toHaveBeenCalledTimes(1);

    status = 200;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await loaded();
    expect(screen.getByText("Customer 1")).toBeVisible();

    // One read on mount, one per refresh or retry, and never anything but a bodiless GET of the snapshot.
    expect(transport).toHaveBeenCalledTimes(6);
    for (const [input, init] of transport.mock.calls) {
      expect(String(input)).toBe(`https://api.example.test/api/owner-operations?tenantId=${tenant}`);
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
    }
  });
});
