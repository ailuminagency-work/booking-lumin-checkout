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
  let economicsRows: Array<Record<string, string | number>> = [];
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
    if (path === "/rest/v1/platform_economics") return Response.json(economicsRows);
    if ([
      "/rest/v1/platform_booking_stats",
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
    setEconomics(rows: typeof economicsRows) { economicsRows = rows; },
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

it("displays booked value and actual recorded refunds without treating placeholder billing columns as revenue", async () => {
  const api = transport();
  api.setEconomics([{ month: "2030-01-01", currency: "USD", merchant_gmv: 12500, refunded_amount: 0,
    subscription_revenue: 0, transaction_revenue: 0 }]);
  render(<ConnectedCommandCenter config={config} />);
  enterCredentials();
  const title = await screen.findByRole("heading", { name: "Economics by currency" });
  const report = within(title.parentElement!);
  expect(report.getByRole("columnheader", { name: "Booked value" })).toBeVisible();
  expect(report.getByRole("cell", { name: "12500" })).toBeVisible();
  expect(report.getAllByRole("cell", { name: /^0$/ })).toHaveLength(1);
  expect(report.queryByRole("columnheader", { name: /subscription revenue|transaction revenue/i })).toBeNull();
  expect(report.getByRole("table")).toHaveAccessibleDescription(/Platform revenue is unavailable in this view/);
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
