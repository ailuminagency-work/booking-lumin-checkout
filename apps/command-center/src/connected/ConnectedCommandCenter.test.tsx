import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConnectedCommandCenter } from "./ConnectedCommandCenter";

const user = "11111111-1111-4111-8111-111111111111";
const config = { url: "https://staging.example.test", publishableKey: "sb_publishable_fixture", tenantId: "", allowMembershipDiscovery: true };

function pause() {
  let release!: () => void;
  const done = new Promise<void>((resolve) => { release = resolve; });
  return { done, release };
}

function transport() {
  let admin: "allowed" | "revoked" | "expired" = "allowed";
  let businessStatsStatus = 200;
  let signIns = 0;
  let pendingSignIn: Promise<void> | undefined;
  let pendingStats: Promise<void> | undefined;

  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/auth/v1/token") {
      const attempt = ++signIns;
      const current = pendingSignIn;
      pendingSignIn = undefined;
      if (current) await current;
      return Response.json({ access_token: "synthetic-session-" + attempt });
    }
    if (path === "/auth/v1/user") return Response.json({ id: user });
    if (path === "/rest/v1/platform_admins") {
      if (admin === "expired") return Response.json({ error: "private-auth-detail" }, { status: 401 });
      return Response.json(admin === "allowed" ? [{ user_id: user }] : []);
    }
    if (path === "/rest/v1/platform_business_stats") {
      const current = pendingStats;
      pendingStats = undefined;
      if (current) await current;
      if (businessStatsStatus !== 200) {
        return Response.json({ error: "private-transport-detail" }, { status: businessStatsStatus });
      }
      return Response.json([{ month: "2030-01", status: "active", tenants_created: 41, tenants_total_to_date: 41 }]);
    }
    if ([
      "/rest/v1/platform_booking_stats",
      "/rest/v1/platform_economics",
      "/rest/v1/platform_integration_health",
    ].includes(path)) return Response.json([]);
    throw new Error("Unexpected request in Command Center test");
  });
  vi.stubGlobal("fetch", fetcher);

  return {
    expire(at: "role check" | "aggregate") {
      if (at === "role check") admin = "expired";
      else businessStatsStatus = 401;
    },
    revoke() { admin = "revoked"; },
    setStatsStatus(status: number) { businessStatsStatus = status; },
    restore() { admin = "allowed"; businessStatsStatus = 200; },
    signIns: () => signIns,
    pauseNextSignIn() {
      const gate = pause();
      pendingSignIn = gate.done;
      return gate.release;
    },
    pauseNextStats() {
      const gate = pause();
      pendingStats = gate.done;
      return gate.release;
    },
    aggregateRequests: () => fetcher.mock.calls.filter(([input]) =>
      /\/rest\/v1\/platform_(business_stats|booking_stats|economics|integration_health)\?/.test(String(input))),
  };
}

/**
 * Synthetic aggregate rows for the read-only explorer. Every value is a test
 * fixture: the component itself never carries sample data.
 */
const aggregateRows: Record<string, Array<Record<string, unknown>>> = {
  platform_business_stats: [
    { month: "2030-02-01", status: "active", tenants_created: 2, tenants_total_to_date: 12045 },
    { month: "2030-02-01", status: "inactive", tenants_created: 1, tenants_total_to_date: 2 },
    { month: "2030-01-01", status: "active", tenants_created: 3, tenants_total_to_date: 3 },
  ],
  platform_booking_stats: [
    { month: "2030-02-01", state: "confirmed", booking_count: 4 },
    { month: "2030-02-01", state: "cancelled", booking_count: 1 },
    { month: "2030-01-01", state: "draft", booking_count: 2 },
  ],
  platform_economics: [
    { month: "2030-02-01", currency: "USD", merchant_gmv: 120000, refunded_amount: 0, subscription_revenue: 0, transaction_revenue: 0 },
    { month: "2030-02-01", currency: "EUR", merchant_gmv: 90000, refunded_amount: 5000, subscription_revenue: 0, transaction_revenue: 0 },
    { month: "2030-01-01", currency: "USD", merchant_gmv: 80000, refunded_amount: 0, subscription_revenue: 0, transaction_revenue: 0 },
  ],
  platform_integration_health: [
    { kind: "payment", provider: "stripe", status: "connected", connection_count: 2 },
    { kind: "calendar", provider: "google", status: "connected", connection_count: 1 },
    { kind: "webhook", provider: "lumin", status: "failing", connection_count: 3 },
  ],
};

function explorerTransport(source=aggregateRows) {
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/auth/v1/token") return Response.json({ access_token: "synthetic-session" });
    if (path === "/auth/v1/user") return Response.json({ id: user });
    if (path === "/rest/v1/platform_admins") return Response.json([{ user_id: user }]);
    const table = Object.keys(source).find((name) => path === `/rest/v1/${name}`);
    if (table) return Response.json(source[table]);
    throw new Error("Unexpected request in Command Center test");
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    aggregateRequests: () => fetcher.mock.calls.filter(([input]) =>
      /\/rest\/v1\/platform_(business_stats|booking_stats|economics|integration_health)\?/.test(String(input))),
  };
}

async function openExplorer() {
  const api = explorerTransport();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });
  return api;
}

function enterCredentials(password = "synthetic-test-password") {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "platform-admin@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

function refresh() {
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["role check", "aggregate"] as const)("restores sign-in after a 401 on the %s", async (stage) => {
  const api = transport();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });

  api.expire(stage);
  refresh();

  expect(await screen.findByRole("alert")).toHaveTextContent("Please sign in again.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/private-(auth|transport)-detail/);

  api.restore();
  enterCredentials();
  expect(await screen.findByRole("heading", { name: "Business growth" })).toBeVisible();
  expect(api.signIns()).toBe(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("clears aggregate access when the fresh admin check no longer confirms the role", async () => {
  const api = transport();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });
  expect(api.aggregateRequests()).toHaveLength(4);

  api.revoke();
  refresh();

  expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
  expect(api.aggregateRequests()).toHaveLength(4);

  enterCredentials();
  expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
  expect(api.aggregateRequests()).toHaveLength(4);
});

it("keeps a transient aggregate failure retryable without asking the administrator to sign in again", async () => {
  const api = transport();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });

  api.setStatsStatus(503);
  refresh();

  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load aggregates. Refresh to try again.");
  expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Refresh" })).not.toHaveAttribute("aria-disabled");
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent("private-transport-detail");

  api.restore();
  refresh();
  expect(await screen.findByRole("heading", { name: "Business growth" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(api.signIns()).toBe(1);
});

it("bounds a stalled aggregate read and ignores its late unauthorized response after Refresh", async () => {
  const api = transport();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("heading", { name: "Business growth" });
  const releaseStall = api.pauseNextStats();

  vi.useFakeTimers();
  try {
    await act(async () => { refresh(); });
    expect(screen.getByRole("status")).toHaveTextContent("Loading aggregates");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole("alert")).toHaveTextContent("Aggregates took too long to load. Refresh to try again.");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Refresh" })).not.toHaveAttribute("aria-disabled");
    await act(async () => { refresh(); });
    expect(screen.getByRole("heading", { name: "Business growth" })).toBeVisible();

    api.expire("aggregate");
    await act(async () => { releaseStall(); });
    api.restore();
    await act(async () => { refresh(); });
    expect(screen.getByRole("heading", { name: "Business growth" })).toBeVisible();
    expect(api.signIns()).toBe(1);
  } finally {
    releaseStall();
    vi.useRealTimers();
  }
});

it("restores sign-in after a stalled authentication request and discards its late response", async () => {
  const api = transport();
  const releaseStall = api.pauseNextSignIn();
  render(<ConnectedCommandCenter config={config} />);

  vi.useFakeTimers();
  try {
    await act(async () => { enterCredentials(); });
    expect(screen.getByRole("button", { name: /Signing in/ })).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole("alert")).toHaveTextContent("Sign-in took too long. Try again.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(screen.getByLabelText("Password")).toHaveValue("");

    await act(async () => { enterCredentials(); });
    expect(screen.getByRole("heading", { name: "Business growth" })).toBeVisible();
    await act(async () => { releaseStall(); });
    expect(screen.getByRole("heading", { name: "Business growth" })).toBeVisible();
    expect(api.aggregateRequests()).toHaveLength(4);
  } finally {
    releaseStall();
    vi.useRealTimers();
  }
});

it("preserves a newer sign-in when the initial aggregate load settles after sign-out", async () => {
  const api = transport();
  const releaseFirstLoad = api.pauseNextStats();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await screen.findByRole("button", { name: "Sign out" });
  await waitFor(() => expect(api.aggregateRequests()).toHaveLength(4));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  const releaseSecondSignIn = api.pauseNextSignIn();
  const secondPassword = "second-synthetic-test-password";
  enterCredentials(secondPassword);
  await waitFor(() => expect(api.signIns()).toBe(2));
  await act(async () => { releaseFirstLoad(); });

  expect(screen.getByRole("button", { name: "Signing in…" })).toBeDisabled();
  expect(screen.getByLabelText("Password")).toHaveValue(secondPassword);
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await act(async () => { releaseSecondSignIn(); });
  expect(await screen.findByRole("heading", { name: "Business growth" })).toBeVisible();
  expect(api.aggregateRequests()).toHaveLength(8);
});

it("discards fetched aggregates when admin access disappears during the load", async () => {
  const api = transport();
  const releaseStats = api.pauseNextStats();
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  await waitFor(() => expect(api.aggregateRequests()).toHaveLength(4));

  api.revoke();
  await act(async () => { releaseStats(); });

  expect(await screen.findByRole("alert")).toHaveTextContent("Platform administrator access is required.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
});

it("filters business growth rows by status and month, then clears them", async () => {
  await openExplorer();
  const table = () => within(screen.getByRole("table", { name: "Business growth aggregate rows" }));

  expect(screen.getByText("Showing 3 of 3 rows")).toBeInTheDocument();
  expect(table().getAllByText("Feb 2030")).toHaveLength(2);
  expect(table().getByText("12,045")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "active" } });
  expect(screen.getByText("Showing 2 of 3 rows")).toBeInTheDocument();
  expect(table().queryByText("inactive")).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2030-01-01" } });
  expect(screen.getByText("Showing 1 of 3 rows")).toBeInTheDocument();
  expect(table().getByText("Jan 2030")).toBeInTheDocument();
  expect(table().queryByText("Feb 2030")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByText("Showing 3 of 3 rows")).toBeInTheDocument();
  expect(screen.getByLabelText("Status")).toHaveValue("");
  expect(screen.getByLabelText("Month")).toHaveValue("");
});

it("navigates between aggregate views and keeps each view's own filters", async () => {
  await openExplorer();
  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "active" } });
  expect(screen.getByText("Showing 2 of 3 rows")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Economics by currency" }));
  expect(screen.getByRole("heading", { name: "Economics by currency" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Business growth" })).not.toBeInTheDocument();
  expect(screen.getByText("Showing 3 of 3 rows")).toBeInTheDocument();
  expect(screen.getByLabelText("Currency")).toHaveValue("");

  fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "EUR" } });
  expect(screen.getByText("Showing 1 of 3 rows")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Business growth" }));
  expect(screen.getByRole("heading", { name: "Business growth" })).toBeVisible();
  expect(screen.getByLabelText("Status")).toHaveValue("active");
  expect(screen.getByText("Showing 2 of 3 rows")).toBeInTheDocument();
});

it("shows an explicit empty result when filters match no aggregate rows", async () => {
  await openExplorer();
  fireEvent.click(screen.getByRole("button", { name: "Economics by currency" }));
  fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "EUR" } });
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2030-01-01" } });

  expect(screen.getByText("Showing 0 of 3 rows")).toBeInTheDocument();
  expect(screen.getByText("No rows match the current filters.")).toBeInTheDocument();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByText("Showing 3 of 3 rows")).toBeInTheDocument();
  expect(screen.getByRole("table", { name: "Economics by currency aggregate rows" })).toBeVisible();
});

it("searches connection records by provider without inventing rows", async () => {
  await openExplorer();
  fireEvent.click(screen.getByRole("button", { name: "Connection records" }));
  fireEvent.change(screen.getByLabelText("Search provider"), { target: { value: "GOOG" } });

  expect(screen.getByText("Showing 1 of 3 rows")).toBeInTheDocument();
  const table = within(screen.getByRole("table", { name: "Connection records aggregate rows" }));
  expect(table.getByText("google")).toBeInTheDocument();
  expect(table.queryByText("stripe")).not.toBeInTheDocument();
});

it("resets filters and re-reads the four aggregate sources on Refresh", async () => {
  const api = await openExplorer();
  expect(api.aggregateRequests()).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "active" } });
  expect(screen.getByText("Showing 2 of 3 rows")).toBeInTheDocument();

  refresh();

  await waitFor(() => expect(screen.getByText("Showing 3 of 3 rows")).toBeInTheDocument());
  expect(screen.getByLabelText("Status")).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  expect(api.aggregateRequests()).toHaveLength(8);
});

it("offers only supported read-only aggregate controls", async () => {
  await openExplorer();

  expect(screen.queryByRole("button", { name: /export/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByText(/Filters narrow the authorized aggregate rows/)).toBeInTheDocument();
  expect(screen.getByText(/Exports, per-record drilldown and write actions are not offered here/)).toBeInTheDocument();
});

it("displays currency amounts in their contractual units and never displays placeholder billing revenue", async () => {
  explorerTransport({...aggregateRows,platform_economics:[
    ...aggregateRows.platform_economics!,
    {month:"2030-03-01",currency:"JPY",merchant_gmv:1250,refunded_amount:10,subscription_revenue:0,transaction_revenue:0},
    {month:"2030-03-01",currency:"KWD",merchant_gmv:"1234",refunded_amount:5,subscription_revenue:0,transaction_revenue:0},
    {month:"2030-03-01",currency:"USD",merchant_gmv:"9007199254740995",refunded_amount:9007199254740992},
    {month:"2030-03-01",currency:"???",merchant_gmv:1234,refunded_amount:0}
  ]});
  render(<ConnectedCommandCenter config={config}/>);enterCredentials();await screen.findByRole("heading",{name:"Business growth"});
  fireEvent.click(screen.getByRole("button",{name:"Economics by currency"}));
  const table=within(screen.getByRole("table",{name:"Economics by currency aggregate rows"}));
  expect(table.getByText(/USD\s+1,200\.00/)).toBeVisible();
  expect(table.getByText(/EUR\s+900\.00/)).toBeVisible();
  expect(table.getByText(/JPY\s+1,250/)).toBeVisible();
  expect(table.getByText(/KWD\s+1\.234/)).toBeVisible();
  // Unsafe and unknown-currency amounts are never rounded into a purported
  // exact currency value: they stay raw minor units, or no amount at all.
  expect(table.getByText("9007199254740995 minor units")).toBeVisible();
  expect(table.getByText("—")).toBeVisible();
  expect(table.getByText("1,234 minor units")).toBeVisible();
  expect(table.getByText("0 minor units")).toBeVisible();
  expect(table.queryByRole("columnheader",{name:"Subscription revenue"})).toBeNull();
  expect(table.queryByRole("columnheader",{name:"Transaction revenue"})).toBeNull();
  expect(screen.getByText(/Platform subscription and transaction revenue are not connected/)).toBeVisible();
});

it("discloses a potentially incomplete source at the 1,000-row ceiling without implying a total", async()=>{
  const source={...aggregateRows,platform_business_stats:Array.from({length:1000},(_,i)=>({month:"2030-01-01",status:"active",tenants_created:i,tenants_total_to_date:i}))};
  explorerTransport(source);render(<ConnectedCommandCenter config={config}/>);enterCredentials();
  await screen.findByRole("heading",{name:"Business growth"});
  expect(screen.getByRole("status")).toHaveTextContent("More records may exist");
  expect(screen.getByText("Showing 1000 of 1000 rows")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Requests by state"}));
  expect(screen.queryByText(/source limit was reached/)).toBeNull();
});

it("clears loaded aggregates and identity when the connected environment changes",async()=>{
  explorerTransport();const view=render(<ConnectedCommandCenter config={config}/>);enterCredentials();
  await screen.findByRole("heading",{name:"Business growth"});
  view.rerender(<ConnectedCommandCenter config={{...config,url:"https://other.example.test"}}/>);
  expect(screen.getByRole("heading",{name:"Administrator sign-in"})).toBeVisible();
  expect(screen.queryByRole("table")).toBeNull();expect(screen.queryByText(/Aggregates read/)).toBeNull();
});
