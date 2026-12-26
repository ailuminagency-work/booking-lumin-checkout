import { z } from "zod";
import { TenantRole, BookingState } from "@lumin/contracts";

const Id = z.string().guid();
const Version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Instant = z.string().datetime({ offset: true }).refine(s => Number.isFinite(Date.parse(s)));
const interval = { startsAt: Instant, endsAt: Instant };
const validInterval = (v: { startsAt: string; endsAt: string }) => Date.parse(v.endsAt) > Date.parse(v.startsAt);
const common = { schemaVersion: z.literal(1), requestId: Id, tenantId: Id };
const mutation = { expectedVersion: Version, idempotencyKey: z.string().min(16).max(128) };
export const ActionRequest = z.discriminatedUnion("action", [
  z.object({ ...common, action: z.literal("getBooking"), body: z.object({ bookingId: Id }).strict() }).strict(),
  z.object({ ...common, action: z.literal("findAvailability"), body: z.object({ serviceId: Id, ...interval }).strict().refine(v => validInterval(v) && Date.parse(v.endsAt) - Date.parse(v.startsAt) <= 31 * 86400000) }).strict(),
  z.object({ ...common, ...mutation, action: z.literal("assignWorker"), body: z.object({ bookingId: Id, workerId: Id }).strict() }).strict(),
  z.object({ ...common, ...mutation, action: z.literal("rescheduleBooking"), body: z.object({ bookingId: Id, ...interval }).strict().refine(validInterval) }).strict(),
  z.object({ ...common, ...mutation, action: z.literal("cancelBooking"), body: z.object({ bookingId: Id }).strict() }).strict(),
]);
export type ActionRequest = z.infer<typeof ActionRequest>;
export type ActionName = ActionRequest["action"];
const actionNames = ActionRequest.options.map(option => option.shape.action.value);

/** Verified fresh server context only. A matching schema is not authentication. */
export const VerifiedActor = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("member"), userId: Id, tenantId: Id, role: TenantRole, permissionVersion: Version, expiresAt: Instant }).strict(),
  z.object({ kind: z.literal("worker"), userId: Id, tenantId: Id, workerId: Id, permissionVersion: Version, expiresAt: Instant }).strict(),
]);
export type VerifiedActor = z.infer<typeof VerifiedActor>;
type MemberActor = Extract<VerifiedActor, { kind: "member" }>;
export const ERROR_CODES = ["UNAUTHENTICATED", "INVALID_REQUEST", "FORBIDDEN", "CONFLICT", "NOT_AVAILABLE", "NOT_IMPLEMENTED", "INTERNAL_ERROR"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export class ActionHandlerError extends Error {
  constructor(readonly code: "FORBIDDEN" | "CONFLICT" | "NOT_AVAILABLE") { super(code); }
}
const BookingResult = z.object({ bookingId: Id, version: Version, state: BookingState }).strict();
const AvailabilityResult = z.object({ offers: z.array(z.object(interval).strict().refine(validInterval)).max(200), expiresAt: Instant }).strict();
const MutationResult = z.object({ bookingId: Id, version: Version }).strict();
export type ActionResult = z.infer<typeof BookingResult> | z.infer<typeof AvailabilityResult> | z.infer<typeof MutationResult>;
type ActionFailure = { ok: false; code: ErrorCode };
export type ActionResponse = { ok: true; requestId: string; result: ActionResult } | ActionFailure;
export type ActionDiscoveryResponse = { ok: true; configuredActions: readonly ActionName[] } | ActionFailure;
export type Handler<K extends ActionName> = (context: { readonly actor: Readonly<MemberActor>; readonly request: Extract<ActionRequest, { action: K }> }) => Promise<unknown>;
export type ActionHandlers = { [K in ActionName]?: Handler<K> };
export interface ActionApiDependencies {
  /** Must verify session signature/expiry/revocation and current tenant membership.
   * Never derive role/tenant by decoding an unverified browser payload. */
  authenticate?: (credential: string) => Promise<unknown>;
  handlers?: ActionHandlers;
  /** Trusted server clock, injected only for deterministic tests. */
  now?: () => number;
}
const fail = (code: ErrorCode): ActionFailure => ({ ok: false, code });
const validCredential = (credential: unknown): credential is string =>
  typeof credential === "string" && credential.length > 0 && credential.length <= 8192;

/** Conservative initial policy: staff may read, only owners may request mutations. */
function mayRequestAction(actor: MemberActor, action: ActionName): boolean {
  return actor.role === "BUSINESS_OWNER" || action === "getBooking" || action === "findAvailability";
}

/** Framework-neutral boundary. Dispatch accepts bounded JSON text, not client actor objects.
 * Domain handlers remain authoritative and must use caller-scoped RLS/transactions.
 */
export function createActionApi(dependencies: ActionApiDependencies = {}) {
  const authenticate = dependencies.authenticate;
  const handlers = { ...dependencies.handlers };
  const now = dependencies.now ?? Date.now;
  const configuredActions = actionNames.filter(action => Object.hasOwn(handlers, action) && typeof handlers[action] === "function");

  async function verifyMember(credential: string, tenantId: string): Promise<{ ok: true; actor: MemberActor } | ActionFailure> {
    let actor: VerifiedActor;
    try {
      actor = VerifiedActor.parse(await authenticate?.(credential));
      const verifiedAt = now();
      if (!Number.isFinite(verifiedAt) || Date.parse(actor.expiresAt) <= verifiedAt) return fail("UNAUTHENTICATED");
    } catch { return fail("UNAUTHENTICATED"); }
    if (actor.tenantId !== tenantId || actor.kind !== "member") return fail("FORBIDDEN");
    return { ok: true, actor };
  }

  return {
    /** List configured handlers a verified tenant member may request. This
     * does not run handlers or establish their health, permissions for a
     * particular record, or the outcome of a future dispatch.
     */
    async discover(credential: unknown, tenantId: unknown): Promise<ActionDiscoveryResponse> {
      if (!authenticate || !validCredential(credential)) return fail("UNAUTHENTICATED");
      const tenant = Id.safeParse(tenantId);
      if (!tenant.success) return fail("INVALID_REQUEST");
      const membership = await verifyMember(credential, tenant.data);
      if (!membership.ok) return membership;
      return {
        ok: true,
        configuredActions: Object.freeze(configuredActions.filter(action => mayRequestAction(membership.actor, action))),
      };
    },
    async dispatch(credential: unknown, json: unknown): Promise<ActionResponse> {
      if (!authenticate || !validCredential(credential)) return fail("UNAUTHENTICATED");
      if (typeof json !== "string" || json.length > 16384 || new TextEncoder().encode(json).byteLength > 16384) return fail("INVALID_REQUEST");
      let request: ActionRequest;
      try { request = ActionRequest.parse(JSON.parse(json)); } catch { return fail("INVALID_REQUEST"); }
      const membership = await verifyMember(credential, request.tenantId);
      if (!membership.ok) return membership;
      const { actor } = membership;
      if (!mayRequestAction(actor, request.action)) return fail("FORBIDDEN");
      const handler = handlers[request.action];
      if (!handler) return fail("NOT_IMPLEMENTED");
      try {
        // Freeze the detached parsed request so injected handlers cannot rewrite authority.
        Object.freeze(request.body); Object.freeze(request); Object.freeze(actor);
        const result = await (handler as (c: { actor: MemberActor; request: ActionRequest }) => Promise<unknown>)({ actor, request });
        const parsed = request.action === "getBooking" ? BookingResult.parse(result)
          : request.action === "findAvailability" ? AvailabilityResult.parse(result) : MutationResult.parse(result);
        if ("bookingId" in parsed && "bookingId" in request.body && parsed.bookingId !== request.body.bookingId) return fail("INTERNAL_ERROR");
        // Suppress a response that completes after session expiry. Handlers must
        // recheck revocation and state in the committing transaction themselves.
        const verifiedAt = now();
        if (!Number.isFinite(verifiedAt) || Date.parse(actor.expiresAt) <= verifiedAt) return fail("UNAUTHENTICATED");
        if (request.action === "findAvailability" && "offers" in parsed) {
          const start = Date.parse(request.body.startsAt); const end = Date.parse(request.body.endsAt);
          if (Date.parse(parsed.expiresAt) <= verifiedAt || parsed.offers.some(offer =>
            Date.parse(offer.startsAt) < start || Date.parse(offer.endsAt) > end)) return fail("INTERNAL_ERROR");
        }
        return { ok: true, requestId: request.requestId, result: parsed };
      } catch (error) {
        return fail(error instanceof ActionHandlerError && ["FORBIDDEN", "CONFLICT", "NOT_AVAILABLE"].includes(error.code) ? error.code : "INTERNAL_ERROR");
      }
    },
  };
}
