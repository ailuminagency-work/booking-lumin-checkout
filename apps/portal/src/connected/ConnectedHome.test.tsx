import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { OperationBooking, OwnerOperations } from "@lumin/contracts";
import { createAssistantFixture, FIXTURE_TENANT } from "@lumin/runtime-client/src/assistant-fixture";
import { ConnectedPortal } from "./ConnectedPortal";

// The connected workspace of an owner with owner operations on: which screens the sidebar offers, that Home and
// Analytics run on the operations snapshot, and that the business name is read on Home only, once per business and
// sign-in.

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tenant = id(1), user = id(2), now = "2026-12-11T02:00:00.000Z";
const booking = (n: number, state: OperationBooking["state"], start: string): OperationBooking => {
  const money = (amount: number) => ({ amount, currency: "USD" });
  return {
    id: id(10 + n), reference: `Fixture ${n}`, revision: 0, state, phase: state === "confirmed" ? "UPCOMING" : "CANCELLED", actions: [],
    customerId: id(3), customer: { name: `Guest ${n}`, email: "guest@example.test", phone: null },
    serviceId: id(4), serviceName: "Exterior wash", mode: "TIME_SLOT_SERVICE", start, end: start.replace("T15", "T16"), location: "",
    resourceId: null, resourceName: null, category: null, quantity: 1, answers: [], pricing: { lines: [], total: money(5000),
      tax: money(0), subtotal: money(5000), deposit: money(0) }, paymentState: "succeeded", paymentId: id(20 + n), provider: "mock", paid: 5000,
    quoteId: id(5), versionId: id(6), pickupAt: null, returnAt: null, startOdometer: null, endOdometer: null, odometer: null,
    maintenanceAt: null, maintenanceDue: false, turnaroundUntil: null, periods: 1, periodMinutes: null, maxPeriods: 1, history: [],
  };
};
const snapshot: OwnerOperations = { tenantId: tenant, timezone: "America/New_York", now, receipt: null, leads: [], customers: [], services: [],
  bookings: [booking(1, "confirmed", "2026-12-12T15:00:00.000Z"), booking(2, "confirmed", "2026-12-14T15:00:00.000Z"),
    booking(3, "cancelled", "2026-12-13T15:00:00.000Z")] };
const profile = { ok: true, data: { schemaVersion: 1, profile: { id: tenant, name: "Harbor Detailing", slug: "harbor-detailing",
  timezone: "America/New_York", currency: "USD", status: "active" } } };
const periodCounts = (today: number) => ({ ok: true, data: { tenantId: tenant, timezone: "America/New_York", localDate: "2026-12-10",
  today: { confirmed: today, completed: 0, cancelled: 0 }, week: { confirmed: 4, completed: 0, cancelled: 0 },
  month: { confirmed: 9, completed: 0, cancelled: 0 } } });
const config = { url: "https://identity.example.test", publishableKey: "sb_publishable_fixture", tenantId: "", bookingApiOrigin: "https://api.example.test" };
const unavailable = () => new Response("{}", { status: 503 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}

type Call = { origin: string; method: string; path: string; search: URLSearchParams };
/** Every request of every sign-in in the current test. The checks run after the test, where a failure fails it. */
const sessions: Call[][] = [];
afterEach(() => {
  const calls = sessions.splice(0).flat();
  cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  // This workspace only reads, and only for the signed-in business, from its two configured origins.
  for (const { origin, method, path, search } of calls) {
    const request = `${method} ${origin}${path}`;
    expect([config.url, config.bookingApiOrigin], `${request} went to another origin`).toContain(origin);
    if (origin === config.bookingApiOrigin) {
      expect(method, `${request} is not a read`).toBe("GET");
      expect(search.get("tenantId"), `${request} is for another business`).toBe(tenant);
    } else {
      // The password sign-in is the identity origin's only write.
      expect(method === "GET" || (method === "POST" && path === "/auth/v1/token"), `${request} is not a read`).toBe(true);
      if (/\/rest\/v1\/(bookings|services)$/.test(path)) expect(search.get("tenant_id"), `${request} is for another business`).toBe(`eq.${tenant}`);
      if (path === "/rest/v1/tenant_members") expect(search.get("user_id"), `${request} is for another account`).toBe(`eq.${user}`);
    }
  }
});

const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
function signIn(path: string, { operations = true, role = "BUSINESS_OWNER", counts = unavailable, ops = () => snapshot,
  profileAnswer = () => Response.json(profile) }: {
  operations?: boolean; role?: string; counts?: () => Response | Promise<Response>; ops?: () => OwnerOperations;
  profileAnswer?: () => Response | Promise<Response>;
} = {}) {
  for (const flag of ["OWNER_INVENTORY", "OPERATING_SETTINGS", "OWNER_CALENDAR"]) vi.stubEnv(`VITE_${flag}_STAGING`, "true");
  vi.stubEnv("VITE_OWNER_OPERATIONS_STAGING", String(operations));
  vi.stubEnv("VITE_OWNER_SETUP_STAGING", "false");
  vi.stubEnv("VITE_PAYMENT_ATTENTION_VISIBILITY", "false");
  vi.stubEnv("VITE_PAYMENT_ATTENTION_ACKNOWLEDGMENT", "false");
  const calls: Call[] = [];
  sessions.push(calls);
  // Records every request and answers it. No checks here: the app would catch a throw as a failed request.
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ origin: url.origin, method: init?.method ?? "GET", path: url.pathname, search: url.searchParams });
    if (url.origin === config.url) {
      if (url.pathname === "/auth/v1/token") return Response.json({ access_token: "synthetic" });
      if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
      if (url.pathname === "/rest/v1/tenant_members") return Response.json([{ tenant_id: tenant, role }]);
      if (/\/rest\/v1\/(services|bookings)$/.test(url.pathname)) return Response.json([]);
      return new Response("{}", { status: 404 });
    }
    if (url.origin !== config.bookingApiOrigin || (init?.method ?? "GET") !== "GET") return new Response("{}", { status: 500 });
    if (url.pathname === "/api/assistant") {
      const overview = await createAssistantFixture("new-business", { pace: 0 }).overview(FIXTURE_TENANT);
      return Response.json({ ok: true, data: { ...overview, tenantId: tenant } });
    }
    if (url.pathname === "/api/owner-operations") return Response.json({ ok: true, data: ops() });
    if (url.pathname === "/api/profile") return profileAnswer();
    if (url.pathname === "/api/bookings/dashboard-counts") return counts();
    // The screens these tests do not open answer "unavailable".
    return unavailable();
  }));
  render(<MemoryRouter initialEntries={[path]}><ConnectedPortal config={config} staging /></MemoryRouter>);
  change("Email", "fixture@example.test"); change("Password", "fixture");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const count = (path: string) => calls.filter(call => call.path === path).length;
  const api = () => calls.filter(call => call.origin === config.bookingApiOrigin).map(call => call.path);
  return { calls, count, api };
}
const requests = (calls: readonly Call[]) => calls.map(call => `${call.method} ${call.origin}${call.path}`).sort();
const sidebar = () => within(screen.getByRole("navigation", { name: "Portal sections" }));
const destinations = () => sidebar().getAllByRole("link").map(link => [link.textContent, link.getAttribute("href")]);
const open = (name: string) => fireEvent.click(sidebar().getByRole("link", { name }));
const countsCard = async () => (await screen.findByRole("heading", { level: 2, name: "Scheduled bookings" })).closest("section") as HTMLElement;
const refreshDashboard = () => screen.getByRole("button", { name: "Refresh dashboard" });

it("offers every connected screen in the sidebar and greets the business by its verified name on Home", async () => {
  const { calls, count, api } = signIn("/");
  expect(await screen.findByText("Overview for Harbor Detailing")).toBeVisible();
  expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  expect(destinations()).toEqual([
    ["Home", "/"], ["Calendar", "/calendar"], ["Bookings", "/bookings"], ["Customers", "/customers"], ["Leads", "/leads"],
    ["Booking Form", "/embed"], ["Services", "/services"], ["Resources","/services/resources"], ["Availability", "/calendar/availability"],
    ["Payments", "/payments"], ["Analytics", "/analytics"], ["Integrations", "/settings/integrations"], ["Settings", "/settings"], ["Operator AI","/operator"],
  ]);
  expect(sidebar().getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  // The shell and the business selector show the name instead of the identifier.
  expect(screen.getByTitle("Harbor Detailing")).toBeVisible();
  expect(screen.queryByTitle(`Business ${tenant}`)).toBeNull();
  expect(within(screen.getByLabelText("Business")).getByRole("option", { selected: true })).toHaveTextContent("Harbor Detailing");
  // The dashboard is drawn from the operations snapshot: two confirmed bookings are still to come.
  expect(await screen.findByText("Guest 1")).toBeVisible();
  expect(screen.getByText("Guest 2")).toBeVisible();
  expect(screen.queryByText("Guest 3")).toBeNull();
  expect(count("/api/owner-operations")).toBe(1);
  expect(count("/api/profile")).toBe(1);
  expect(count("/api/assistant")).toBe(1);
  expect([...new Set(api())].sort()).toEqual(["/api/assistant","/api/bookings/dashboard-counts", "/api/owner-operations", "/api/profile"]);
  // The identity origin: the sign-in, the workspace's records, and the name read's own check of the owner membership
  // (ownerBusinessContext reads tenant_members again before it reads the profile).
  expect(requests(calls.filter(call => call.origin === config.url))).toEqual([
    "GET https://identity.example.test/auth/v1/user",
    "GET https://identity.example.test/rest/v1/bookings",
    "GET https://identity.example.test/rest/v1/services",
    "GET https://identity.example.test/rest/v1/tenant_members",
    "GET https://identity.example.test/rest/v1/tenant_members",
    "POST https://identity.example.test/auth/v1/token",
  ]);
});

it("keeps the name on other screens and reads it again on each return to Home, so a rename reaches Home and the shell", async () => {
  let reads = 0;
  const renamed = { ...profile, data: { ...profile.data, profile: { ...profile.data.profile, name: "Harborview Detailing" } } };
  const { count } = signIn("/", { profileAnswer: () => Response.json(++reads >= 3 ? renamed : profile) });
  await screen.findByText("Overview for Harbor Detailing");
  expect(count("/rest/v1/tenant_members")).toBe(2);
  open("Payments");
  await screen.findByText("3 of 3 payment records");
  expect(sidebar().getByRole("link", { name: "Payments" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByTitle("Harbor Detailing")).toBeVisible();
  open("Home");
  await screen.findByText("Overview for Harbor Detailing");
  open("Analytics");
  await screen.findByRole("button", { name: "Refresh analytics" });
  // The business was renamed in Settings meanwhile: the third visit to Home shows the new name, in the shell as well.
  open("Home");
  await screen.findByText("Overview for Harborview Detailing");
  await screen.findByText("Guest 1");
  expect(screen.getByTitle("Harborview Detailing")).toBeVisible();
  // One name read per visit to Home: each is a profile read plus the membership check it makes.
  expect(count("/api/profile")).toBe(3);
  expect(count("/rest/v1/tenant_members")).toBe(4);
});

it("keeps a name whose answer arrives after the owner has left Home", async () => {
  const answer = deferred<Response>();
  const { count } = signIn("/", { profileAnswer: () => answer.promise });
  await screen.findByText("Guest 1");
  await waitFor(() => expect(count("/api/profile")).toBe(1));
  expect(screen.getByTitle(`Business ${tenant}`)).toBeVisible();
  open("Payments");
  await screen.findByText("3 of 3 payment records");
  await act(async () => answer.resolve(Response.json(profile)));
  expect(await screen.findByTitle("Harbor Detailing")).toBeVisible();
  open("Home");
  expect(await screen.findByText("Overview for Harbor Detailing")).toBeVisible();
  // Back on Home, the name is read again, for a rename made meanwhile.
  await waitFor(() => expect(count("/api/profile")).toBe(2));
  expect(count("/rest/v1/tenant_members")).toBe(3);
});

it("reads the snapshot and the scheduled counts again on Refresh dashboard, and nothing else", async () => {
  let snapshots = 0, countReads = 0;
  const later: OwnerOperations = { ...snapshot, bookings: snapshot.bookings.map(row => row.id === id(11) ? { ...row, state: "cancelled", phase: "CANCELLED" } : row) };
  const { calls } = signIn("/", {
    ops: () => (++snapshots === 1 ? snapshot : later),
    counts: () => Response.json(periodCounts(++countReads === 1 ? 1 : 0)),
  });
  const table = () => screen.getByRole("table", { name: /^By scheduled start in America\/New_York\./ });
  await screen.findByText("Guest 1");
  await waitFor(() => expect(within(table()).getByRole("row", { name: "Today 1 0 0" })).toBeVisible());
  const before = calls.length;
  refreshDashboard().focus();
  fireEvent.click(refreshDashboard());
  await waitFor(() => expect(within(table()).getByRole("row", { name: "Today 0 0 0" })).toBeVisible());
  // Both halves come from the new reads: the cancellation is in the snapshot and in the counts.
  expect(screen.queryByText("Guest 1")).toBeNull();
  expect(screen.getByText("Guest 2")).toBeVisible();
  expect(requests(calls.slice(before))).toEqual([
    "GET https://api.example.test/api/bookings/dashboard-counts",
    "GET https://api.example.test/api/owner-operations",
  ]);
  expect(refreshDashboard()).toHaveAttribute("aria-disabled", "false");
  expect(refreshDashboard()).toHaveFocus();
});

it("keeps the Scheduled bookings card on Home while the counts are read and after they fail, and Refresh dashboard retries them", async () => {
  const first = deferred<Response>();
  let answer: () => Response | Promise<Response> = () => first.promise;
  const { calls, count } = signIn("/", { counts: () => answer() });
  await screen.findByText("Guest 1");
  expect(within(await countsCard()).getByRole("status")).toHaveTextContent(/^Loading scheduled booking counts\.$/);
  // The snapshot is in but the counts are not: Refresh dashboard is still busy, and marked rather than disabled.
  expect(refreshDashboard()).toHaveAttribute("aria-disabled", "true");
  expect(refreshDashboard()).not.toBeDisabled();
  await act(async () => first.resolve(unavailable()));
  expect(within(await countsCard()).getByRole("status"))
    .toHaveTextContent(/^Scheduled booking counts could not be verified\. Use Refresh dashboard to try again\.$/);
  expect(screen.queryByRole("table")).toBeNull();
  expect(refreshDashboard()).toHaveAttribute("aria-disabled", "false");

  answer = () => Response.json(periodCounts(2));
  const before = calls.length;
  fireEvent.click(refreshDashboard());
  const table = await screen.findByRole("table", { name: /^By scheduled start in America\/New_York\./ });
  expect(within(table).getByRole("row", { name: "Today 2 0 0" })).toBeVisible();
  expect(screen.queryByText(/Scheduled booking counts/)).toBeNull();
  expect(requests(calls.slice(before))).toEqual([
    "GET https://api.example.test/api/bookings/dashboard-counts",
    "GET https://api.example.test/api/owner-operations",
  ]);
  expect(count("/api/bookings/dashboard-counts")).toBe(2);
});

it("offers no workspace Refresh on Home and Analytics, which refresh everything they show themselves", async () => {
  signIn("/");
  await screen.findByText("Overview for Harbor Detailing");
  expect(refreshDashboard()).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  open("Analytics");
  await screen.findByRole("button", { name: "Refresh analytics" });
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
});

it("opens Analytics from the sidebar on the operations snapshot", async () => {
  const { calls, count } = signIn("/");
  await screen.findByText("Overview for Harbor Detailing");
  const before = calls.length;
  open("Analytics");
  // The refresh control appears once the snapshot has been read and verified. It marks a read with aria-disabled,
  // never with disabled, so only that attribute says whether it can be used.
  expect(await screen.findByRole("button", { name: "Refresh analytics" })).toHaveAttribute("aria-disabled", "false");
  expect(screen.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  expect(sidebar().getByRole("link", { name: "Analytics" })).toHaveAttribute("aria-current", "page");
  expect(screen.queryByText(/not available/i)).toBeNull();
  // One read of the snapshot and nothing else, from either origin.
  expect(requests(calls.slice(before))).toEqual(["GET https://api.example.test/api/owner-operations"]);
  expect(count("/api/profile")).toBe(1);
});

it("requests no profile when the session starts on another screen, and keeps the neutral label", async () => {
  const { count, api } = signIn("/analytics");
  expect(await screen.findByRole("button", { name: "Refresh analytics" })).toHaveAttribute("aria-disabled", "false");
  expect(screen.getByTitle(`Business ${tenant}`)).toBeVisible();
  expect(count("/api/profile")).toBe(0);
  expect(count("/rest/v1/tenant_members")).toBe(1);
  expect(api().sort()).toEqual(["/api/assistant","/api/owner-operations"]);
});

it("keeps the earlier Home, its workspace Refresh and the sidebar when owner operations are off", async () => {
  const { count } = signIn("/", { operations: false });
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });
  await waitFor(()=>expect(destinations().map(([name]) => name)).toEqual(["Home", "Calendar", "Bookings", "Booking Form", "Services", "Resources", "Availability", "Integrations", "Settings", "Operator AI"]));
  expect(screen.queryByText(/^Overview for/)).toBeNull();
  expect(screen.getByTitle(`Business ${tenant}`)).toBeVisible();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeVisible();
  expect(count("/api/owner-operations")).toBe(0);
  expect(count("/api/profile")).toBe(0);
});

it("shows Analytics as unavailable to an owner without owner operations and to staff", async () => {
  signIn("/analytics", { operations: false });
  expect(await screen.findByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh analytics" })).toBeNull();
  cleanup();
  const staff = signIn("/analytics", { role: "BUSINESS_STAFF" });
  expect(await screen.findByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh analytics" })).toBeNull();
  expect(staff.count("/api/owner-operations")).toBe(0);
  expect(staff.count("/api/profile")).toBe(0);
  expect(staff.count("/api/assistant")).toBe(0);
});

it("opens the exact seven-day snapshot through the Dashboard card and clears its scope",async()=>{
  signIn("/");
  const link=await screen.findByRole("link",{name:"View breakdown"});
  expect(link).toHaveAttribute("href","/bookings?period=week");
  fireEvent.click(link);
  const list=within(await screen.findByTestId("operations-list"));
  expect(list.getByText("2 of 3 bookings")).toBeVisible();
  expect(list.queryByText("Guest 3")).toBeNull();
  fireEvent.click(list.getByRole("button",{name:"Clear filters"}));
  expect(list.getByText("3 of 3 bookings")).toBeVisible();
});
