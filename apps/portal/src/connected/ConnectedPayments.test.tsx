import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { OperationBooking, OwnerOperations } from "@lumin/contracts";
import { ConnectedPortal } from "./ConnectedPortal";
import { waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import type { SaveOwnerOperation } from "@lumin/contracts";
import type { RuntimeClient } from "@lumin/runtime-client";
import { OwnerOperationsPage } from "./OwnerOperationsPage";
import { createAssistantFixture, FIXTURE_TENANT } from "@lumin/runtime-client/src/assistant-fixture";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tenant = id(1), user = id(2), start = "2026-12-11T01:00:00.000Z", end = "2026-12-11T02:00:00.000Z";
const booking = (n: number, state: string, currency: string): OperationBooking => {
  const money = (amount: number) => ({ amount, currency });
  return {
    id: id(10+n), reference: `Fixture ${n}`, revision: 0, state: "cancelled", phase: "CANCELLED", actions: [],
    customerId: id(3), customer: { name: "Private fixture", email: "guest@example.test", phone: null },
    serviceId: id(4), serviceName: "Fixture offering", mode: "TIME_SLOT_SERVICE", start, end, location: "", resourceId: null,
    resourceName: null, category: null, quantity: 1, answers: [], pricing: { lines: [], total: money(5000),
      tax: money(0), subtotal: money(5000), deposit: money(0) }, paymentState: state, paymentId: id(20+n), provider: "mock", paid: 5000,
    quoteId: id(5), versionId: id(6), pickupAt: null, returnAt: null, startOdometer: null, endOdometer: null, odometer: null,
    maintenanceAt: null, maintenanceDue: false, turnaroundUntil: null, periods: 1, periodMinutes: null, maxPeriods: 1, history: [],
  };
};
const snapshot: OwnerOperations = { tenantId: tenant, timezone: "America/New_York", now: end, receipt: null, leads: [], customers: [], services: [],
  bookings: [booking(1,"requires_payment","USD"), booking(2,"processing","EUR"), booking(3,"succeeded","USD"),
    booking(4,"failed","USD"), booking(5,"unknown","USD"), booking(6,"partially_refunded","USD")] };
const config = { url: "https://identity.example.test", publishableKey: "sb_publishable_fixture", tenantId: "", bookingApiOrigin: "https://api.example.test" };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
function signIn(role = "BUSINESS_OWNER", enabled = true, attention = true, path = "/payments") {
  for (const flag of ["OWNER_INVENTORY", "OPERATING_SETTINGS", "OWNER_CALENDAR", "OWNER_OPERATIONS"])
    vi.stubEnv(`VITE_${flag}_STAGING`, String(enabled));
  vi.stubEnv("VITE_OWNER_SETUP_STAGING", "false");
  vi.stubEnv("VITE_PAYMENT_ATTENTION_VISIBILITY", String(attention));
  vi.stubEnv("VITE_PAYMENT_ATTENTION_ACKNOWLEDGMENT", "false");
  const reads: string[] = [];
  let status = 200;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/auth/v1/token") return Response.json({ access_token: "synthetic" });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
    if (url.pathname.endsWith("/tenant_members")) return Response.json([{ tenant_id: tenant, role }]);
    if (/\/(services|bookings)$/.test(url.pathname)) return Response.json([]);
    expect(init?.method).toBe("GET");
    expect(url.searchParams.get("tenantId")).toBe(tenant);
    reads.push(url.pathname);
    if (url.pathname === "/api/assistant") {
      const overview = await createAssistantFixture("new-business", { pace: 0 }).overview(FIXTURE_TENANT);
      return Response.json({ ok: true, data: { ...overview, tenantId: tenant } });
    }
    if (url.pathname === "/api/owner-operations") return status === 200 ? Response.json({ ok: true, data: snapshot }) : new Response(null, { status });
    if (url.pathname === "/api/payment-attention") return Response.json({ ok: true, data: { tenantId: tenant, items: [], nextCursor: null } });
    if (["/api/payment-processors","/api/payment-connections","/api/operating-settings"].includes(url.pathname))
      return new Response(null, { status: 404 });
    throw Error("Unexpected fixture request");
  }));
  render(<MemoryRouter initialEntries={[path]}><ConnectedPortal config={config} staging /></MemoryRouter>);
  change("Email", "fixture@example.test"); change("Password", "fixture");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  return { reads, fail: (code: number) => { status = code; } };
}

it("shows distinct provider states and the recorded currencies; composes filters in the workspace timezone", async () => {
  const { reads } = signIn();
  await screen.findByText("6 of 6 payment records");
  expect(screen.getByRole("link", { name: "Payments" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByRole("link", { name: "Operator AI" })).toHaveAttribute("href", "/operator");
  const table = within(screen.getByRole("table"));
  for (const state of ["Pending", "Processing", "Succeeded", "Failed", "Unknown", "Partially refunded"]) expect(table.getByText(state)).toBeVisible();
  expect(table.getByText(/EUR\s50\.00/)).toBeVisible();
  expect(table.getAllByText(/USD\s50\.00/)).toHaveLength(5);
  expect(table.queryByText("Private fixture")).toBeNull();
  change("Provider state", "processing"); change("Booking date from", "2026-12-10"); change("Booking date to", "2026-12-10");
  change("Search payments", id(22));
  expect(screen.getByRole("link",{name:"Overview"})).toHaveAttribute("aria-current","page");
  expect(screen.getByText("1 of 6 payment records")).toBeVisible();
  expect(table.getByRole("link", { name: "Open payment information for Fixture 2" })).toHaveAttribute("href", `/payments/${id(22)}?state=processing&from=2026-12-10&to=2026-12-10&search=${id(22)}`);
  change("Booking date from", "2026-12-11"); expect(screen.getByText(/Enter a valid date range/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" })); expect(screen.getByText("6 of 6 payment records")).toBeVisible();
  expect(reads.filter(path => path === "/api/owner-operations")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: /export|refund|payout/i })).toBeNull();
});

it("reads historical attention independently for staff without requesting the owner snapshot or exposing writes", async () => {
  const { reads } = signIn("BUSINESS_STAFF");
  await screen.findByText(/No historical late-payment attention/);
  expect(screen.getByText(/Booking-linked payment records are unavailable/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review attention" }));
  expect(screen.getByRole("heading", { name: /^Payment attention$/ })).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Refresh records" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark as reviewed" })).toBeNull();
  expect(reads).toEqual(["/api/payment-attention"]);
});

it("refreshes through a GET, withholds stale rows on failure, and clears records on sign-out", async () => {
  const { reads, fail } = signIn("BUSINESS_OWNER", true, false);
  await screen.findByText("6 of 6 payment records");
  fail(503); fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
  expect(await screen.findByText(/Payment records could not be verified/)).toBeVisible();
  expect(screen.queryByRole("table")).toBeNull();
  // Nothing is claimed about a snapshot that was not read: no false absence either.
  expect(screen.queryByText("Unknown provider outcome")).toBeNull();
  expect(screen.queryByText(/No unknown provider outcome is recorded/)).toBeNull();
  fail(200); fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
  await screen.findByText("6 of 6 payment records");
  expect([...reads].sort()).toEqual(["/api/assistant", "/api/operating-settings", ...Array(3).fill("/api/owner-operations"),
    "/api/payment-connections", "/api/payment-processors"]);
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByRole("button", { name: "Sign in" });
  expect(screen.queryByRole("table")).toBeNull();
});

it("resolves the exact payment, links its booking, and retains filters when returning", async () => {
  const { reads, fail } = signIn("BUSINESS_OWNER", true, false, `/payments/${id(25)}?state=unknown`);
  expect(await screen.findByRole("heading", { name: "Payment record" })).toBeVisible();
  expect(screen.getByText("Recorded state: Unknown")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open related booking" })).toHaveAttribute("href", `/bookings/${id(15)}#payment`);
  expect(screen.getAllByText(/USD\s50\.00/)).toHaveLength(2);
  expect(screen.getByText(/Matches recorded booking total plus deposit/)).toBeVisible();
  expect(screen.getByRole("link", { name: /Back to payments/ })).toHaveAttribute("href", "/payments?state=unknown");
  fail(503); fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
  expect(await screen.findByText(/Payment records could not be verified/)).toBeVisible();
  expect(screen.queryByText("Fixture 5")).toBeNull();
  expect([...reads].sort()).toEqual(["/api/assistant", ...Array(2).fill("/api/owner-operations")]);
});

it("does not read a direct payment detail for staff with historical attention access", async () => {
  const { reads } = signIn("BUSINESS_STAFF", true, true, `/payments/${id(25)}`);
  expect(await screen.findByText(/Booking-linked payment records are unavailable/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh status" })).toBeNull();
  expect(reads).toEqual([]);
});

// Every request each test in this file sends, checked after it: the fixture rejects unexpected requests inside fetch,
// but the page swallows that rejection, so a stray request would otherwise go unnoticed. After hooks run in reverse
// order, so this runs before the file's first afterEach removes the stub.
afterEach(() => {
  const stub = globalThis.fetch;
  if (!vi.isMockFunction(stub)) return;
  for (const [input, init] of stub.mock.calls as [RequestInfo | URL, RequestInit | undefined][]) {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    expect([config.url, config.bookingApiOrigin]).toContain(url.origin);
    expect(method).toBe(url.pathname === "/auth/v1/token" ? "POST" : "GET");
    if (url.origin === config.bookingApiOrigin) expect(url.searchParams.get("tenantId")).toBe(tenant);
  }
});

// "Open related booking" ends at /bookings/<id>#payment. The booking is fetched after the navigation,
// so the page itself has to bring the payment section into view. jsdom has no layout and no scrollIntoView.
const scroll = vi.fn();
function watchScroll() {
  scroll.mockClear();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scroll });
}
afterEach(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; });
const frames = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));

it("opens the related booking at its payment section once the booking has loaded", async () => {
  watchScroll();
  const { reads } = signIn("BUSINESS_OWNER", true, false, `/payments/${id(25)}`);
  const open = await screen.findByRole("link", { name: "Open related booking" });
  expect(open).toHaveAttribute("href", `/bookings/${id(15)}#payment`);
  fireEvent.click(open);
  const payment = await screen.findByRole("region", { name: "Payment" });
  await waitFor(() => expect(payment).toHaveFocus());
  expect(payment).toHaveAttribute("id", "payment");
  expect(payment).toHaveAttribute("tabindex", "-1");
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll.mock.instances[0]).toBe(payment);
  expect(screen.getByRole("heading", { level: 1, name: "Fixture 5" })).toBeVisible();
  expect(within(payment).getByText("Unknown · mock")).toBeVisible();
  // One read for the payment record and one for the booking. Opening it sends nothing else to the operations API.
  expect(reads.filter(path => path === "/api/owner-operations")).toHaveLength(2);
  // The fixture rejects any other request, but the page would swallow that rejection, so check the calls themselves.
  const apiCalls = vi.mocked(fetch).mock.calls
    .map(([input, init]) => ({ path: new URL(String(input)).pathname, method: init?.method ?? "GET" }))
    .filter(call => call.path.startsWith("/api/"));
  expect(apiCalls.sort((a,b) => a.path.localeCompare(b.path))).toEqual([
    { path: "/api/assistant", method: "GET" },
    ...Array(2).fill({ path: "/api/owner-operations", method: "GET" }),
  ]);
});

it("leaves a booking opened without the payment fragment at its heading", async () => {
  watchScroll();
  signIn("BUSINESS_OWNER", true, false, `/bookings/${id(15)}`);
  await screen.findByRole("region", { name: "Payment" });
  await frames();
  expect(screen.getByRole("heading", { level: 1, name: "Fixture 5" })).toHaveFocus();
  expect(scroll).not.toHaveBeenCalled();
});

it("keeps focus on the result of a verified save instead of returning to the payment section", async () => {
  watchScroll();
  const record: OperationBooking = { ...booking(7, "succeeded", "USD"), state: "confirmed", phase: "UPCOMING", actions: ["note"] };
  const data: OwnerOperations = { ...snapshot, bookings: [record] };
  const saveOwnerOperation = vi.fn(async (_tenant: string, request: SaveOwnerOperation): Promise<OwnerOperations> => ({
    ...data, bookings: [{ ...record, revision: 1, history: [{ action: "note", at: end, note: "Checked" }] }],
    receipt: { idempotencyKey: request.idempotencyKey, objectId: record.id, revision: 1, action: request.action, digest: "1".repeat(64) },
  }));
  const client = { readOwnerOperations: vi.fn().mockResolvedValue(data), saveOwnerOperation } as unknown as RuntimeClient["settings"];
  render(<MemoryRouter initialEntries={[`/bookings/${record.id}#payment`]}><Routes>
    <Route path="bookings/:bookingId" element={<OwnerOperationsPage client={client} tenantId={tenant} legacy={null} />} />
  </Routes></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole("region", { name: "Payment" })).toHaveFocus());
  expect(scroll).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  fireEvent.change(screen.getByLabelText("Internal note"), { target: { value: "Checked" } });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  const saved = await screen.findByText("Saved and verified.");
  await frames();
  expect(saveOwnerOperation).toHaveBeenCalledTimes(1);
  expect(saved.parentElement).toHaveFocus();
  expect(screen.getByRole("region", { name: "Payment" })).not.toHaveFocus();
  expect(scroll).toHaveBeenCalledTimes(1);
});
