import { expect, it, vi } from "vitest";
import { createActionApi, type ActionHandlers } from "../src/index";

const tenantId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const otherId = "33333333-3333-4333-8333-333333333333";
const expiresAt = "2030-01-01T13:00:00Z";
const now = () => Date.parse("2030-01-01T12:00:00Z");
const member = (role: "BUSINESS_OWNER" | "BUSINESS_STAFF" = "BUSINESS_OWNER") => ({
  kind: "member", tenantId, userId, role, permissionVersion: 1, expiresAt,
});

it.each([
  ["BUSINESS_OWNER", ["getBooking", "findAvailability", "assignWorker"]],
  ["BUSINESS_STAFF", ["getBooking", "findAvailability"]],
] as const)("lists only configured actions for %s without executing them", async (role, configuredActions) => {
  const handler = vi.fn(async () => { throw new Error("Discovery must not execute a handler"); });
  const authenticate = vi.fn(async () => member(role));
  const handlers = {
    getBooking: handler,
    findAvailability: handler,
    assignWorker: handler,
    unrelatedOperation: handler,
  };
  const api = createActionApi({ authenticate, handlers, now });
  const dispatch = vi.spyOn(api, "dispatch");

  const result = await api.discover("test-session", tenantId);

  expect(result).toEqual({ ok: true, configuredActions });
  expect(result.ok && Object.isFrozen(result.configuredActions)).toBe(true);
  expect(authenticate).toHaveBeenCalledExactlyOnceWith("test-session");
  expect(dispatch).not.toHaveBeenCalled();
  expect(handler).not.toHaveBeenCalled();
});

it("returns an empty list for a verified member when handlers are omitted", async () => {
  const api = createActionApi({ authenticate: async () => member(), now });
  expect(await api.discover("test-session", tenantId)).toEqual({ ok: true, configuredActions: [] });
});

it("only advertises rescheduling and cancellation after explicit handler configuration", async () => {
  const handler = vi.fn(async () => undefined);
  const handlers: ActionHandlers = { getBooking: handler };
  const initial = createActionApi({ authenticate: async () => member(), handlers, now });
  expect(await initial.discover("test-session", tenantId)).toEqual({ ok: true, configuredActions: ["getBooking"] });

  handlers.rescheduleBooking = handler;
  handlers.cancelBooking = handler;
  expect(await initial.discover("test-session", tenantId)).toEqual({ ok: true, configuredActions: ["getBooking"] });
  const configured = createActionApi({ authenticate: async () => member(), handlers, now });
  expect(await configured.discover("test-session", tenantId)).toEqual({
    ok: true, configuredActions: ["getBooking", "rescheduleBooking", "cancelBooking"],
  });
  expect(handler).not.toHaveBeenCalled();
});

it("uses the verified credential and exact tenant member scope", async () => {
  const authenticate = vi.fn(async (credential: string) => credential === "test-session" ? member() : null);
  const api = createActionApi({ authenticate, now });
  expect(await createActionApi().discover("test-session", tenantId)).toEqual({ ok: false, code: "UNAUTHENTICATED" });
  expect(await api.discover("", tenantId)).toEqual({ ok: false, code: "UNAUTHENTICATED" });
  expect(await api.discover("test-session", "no-tenant")).toEqual({ ok: false, code: "INVALID_REQUEST" });
  expect(authenticate).not.toHaveBeenCalled();

  expect(await api.discover("other-session", tenantId)).toEqual({ ok: false, code: "UNAUTHENTICATED" });
  expect(await api.discover("test-session", otherId)).toEqual({ ok: false, code: "FORBIDDEN" });
  const worker = createActionApi({
    authenticate: async () => ({ kind: "worker", tenantId, userId, workerId: otherId, permissionVersion: 1, expiresAt }),
    now,
  });
  expect(await worker.discover("test-session", tenantId)).toEqual({ ok: false, code: "FORBIDDEN" });
});

it("withholds the list when verified membership expires while authentication is in progress", async () => {
  let clock = now();
  let finish!: (actor: ReturnType<typeof member>) => void;
  const authenticate = vi.fn(() => new Promise<ReturnType<typeof member>>(resolve => { finish = resolve; }));
  const handler = vi.fn(async () => undefined);
  const api = createActionApi({ authenticate, now: () => clock, handlers: { getBooking: handler } });

  const pending = api.discover("test-session", tenantId);
  expect(authenticate).toHaveBeenCalledExactlyOnceWith("test-session");
  clock = Date.parse(expiresAt);
  finish(member());

  expect(await pending).toEqual({ ok: false, code: "UNAUTHENTICATED" });
  expect(handler).not.toHaveBeenCalled();
});
