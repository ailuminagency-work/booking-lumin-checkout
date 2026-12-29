// Only the isolated preview server imports this module. One instance per demo session.
import { providerCapabilities, selectProvider } from "@lumin/payments";
import { z } from "zod";
import type { ManagementAction, ManagementState } from "../src/connected/managementContract";

const request = z.strictObject({
  revision: z.number().int().nonnegative().safe(),
  requestId: z.string().uuid(),
  action: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("methods"), methods: z.strictObject({
      card: z.boolean(), applePay: z.boolean(), googlePay: z.boolean(),
    }) }),
    z.strictObject({ type: z.enum(["addDomain", "checkDomain", "removeDomain"]),
      host: z.string().min(1).max(256), channel: z.enum(["hosted", "embedded"]) }),
    z.strictObject({ type: z.literal("routing"), primary: z.string().max(40),
      country: z.string().length(2), currency: z.string().length(3), fallback: z.boolean() }),
    z.strictObject({ type: z.literal("disconnect"), confirmation: z.string().max(100) }),
    z.strictObject({ type: z.enum(["restoreTestConnection", "readiness", "dashboard"]) }),
  ]),
});

const provider = "mock-merchant-a";
const owned = { hosted: "booking.example.test", embedded: "client.example.test" };
const merchant = providerCapabilities.filter(c => c.provider === provider);

function initial(inFlight: number): ManagementState {
  return {
    revision: 0, environment: "test", connected: true, inFlight,
    business: "Demo Services Co", provider, account: "Test ••••4621",
    ownedHosts: Object.values(owned), domains: [],
    methods: { card: true, applePay: false, googlePay: false },
    routing: { country: "US", currency: "USD", primary: "auto", fallback: false },
    routes: [{country:"US", currency:"USD"}, {country:"DE", currency:"EUR"}].map(region => {
      const match = selectProvider({ ...region, methodPreference: "card" }, merchant);
      return { ...region, providers: match.outcome === "matched" ? [match.provider] : [] };
    }),
    payouts: [
      { id: "TEST-002", amountMinor: 54000, currency: "USD", destination: "Test bank ••••4321", date: "2025-01-25", status: "paid" },
      { id: "TEST-001", amountMinor: 29500, currency: "USD", destination: "Test bank ••••4321", date: "2025-01-18", status: "paid" },
    ],
    blockers: ["This workspace is test only.", "No verified live account is linked.", "Live processing is disabled."],
  };
}

function apply(state: ManagementState, action: ManagementAction) {
  if (action.type === "restoreTestConnection") {
    if (state.connected) throw Error("The test account is already connected.");
    state.connected = true;
    state.methods.card = true;
    return;
  }
  if (!state.connected) throw Error("Restore the test connection first.");
  const wallets = state.methods.applePay || state.methods.googlePay;
  switch (action.type) {
    case "methods": {
      const {card, applePay, googlePay} = action.methods;
      if (!card && !applePay && !googlePay) throw Error("Keep at least one payment method enabled.");
      if ((applePay || googlePay) && !state.domains.some(d => d.status === "verified"))
        throw Error("Verify a test domain before enabling wallets.");
      state.methods = action.methods;
      break;
    }
    case "addDomain":
    case "checkDomain":
    case "removeDomain": {
      // An exact channel-specific fixture, never DNS, URL resolution or network I/O.
      const host = action.host.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
      const channel = action.channel;
      if (host !== owned[channel]) throw Error("Choose the assigned test hostname for this integration.");
      const existing = state.domains.find(d => d.host === host && d.channel === channel);
      if (action.type === "addDomain") {
        if (existing) throw Error("This test domain is already registered.");
        state.domains.push({ host, channel, status: "pending", checkedAt: null });
      } else {
        if (!existing) throw Error("Register this test domain first.");
        if (action.type === "checkDomain") {
          existing.status = "verified";
          existing.checkedAt = new Date().toISOString();
        } else {
          const remaining = state.domains.filter(d => d !== existing);
          if (wallets && !remaining.some(d => d.status === "verified"))
            throw Error("Disable wallets before removing the last verified domain.");
          state.domains = remaining;
        }
      }
      break;
    }
    case "routing": {
      const {country, currency, primary, fallback} = action;
      if (fallback) throw Error("No eligible backup is connected for this market.");
      const route = state.routes.find(r => r.country === country && r.currency === currency);
      const match = selectProvider({ country, currency, tenantPreference: primary === "auto" ? undefined : primary,
        methodPreference: wallets ? "wallet" : "card" }, merchant);
      // The shared router may relax a preference. Never silently substitute an explicit selection.
      if (match.outcome !== "matched" || !match.methodSatisfied || !route?.providers.includes(match.provider)
        || (primary !== "auto" && primary !== match.provider)) throw Error("Choose an eligible test provider and market.");
      state.routing = {country, currency, primary, fallback};
      break;
    }
    case "disconnect":
      if (action.confirmation !== state.business) throw Error("Enter the exact business name.");
      if (state.inFlight !== 0) throw Error("Resolve in-flight test payments first.");
      if (state.domains.length) throw Error("Remove linked test domains first.");
      state.connected = false;
      state.methods = {card:false, applePay:false, googlePay:false};
      break;
  }
}

export function createManagement(inFlight = 0) {
  let state = initial(inFlight);
  const read = () => structuredClone(state);
  const accepted = new Map<string, string>();
  function execute(action: unknown, revision: number, requestId: string): ManagementState {
    const result = request.safeParse({ action, revision, requestId });
    if (!result.success) throw Error("Invalid test account request.");
    const operation = result.data.action;
    const signature = JSON.stringify([revision, operation]);
    const prior = accepted.get(requestId);
    if (prior && prior !== signature) throw Error("This request ID was already used.");
    // A retry after a lost response returns a fresh snapshot without repeating the mutation.
    if (prior && operation.type !== "dashboard" && operation.type !== "readiness") return read();
    if (revision !== state.revision) throw Error("Settings changed. Reload and review your changes.");
    if (operation.type === "dashboard") {
      if (!state.connected) throw Error("The test dashboard requires a connected account.");
    } else if (operation.type !== "readiness") {
      const next = read();
      apply(next, operation);
      next.revision++;
      state = next;
    }
    accepted.set(requestId, signature);
    if (accepted.size > 128) accepted.delete(accepted.keys().next().value!);
    return read();
  }
  return { read, execute };
}
