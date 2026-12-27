import { assertHeaderSafeAccountId, hasDefinedMinorUnits, minorUnitFactor, PaymentError } from "@lumin/contracts";

type DomainStatus = "active" | "inactive" | "unknown";
export type StripeInsights = {
  methods: null | {card:boolean; applePay:boolean; googlePay:boolean};
  domains: {host:string; enabled:boolean; applePay:DomainStatus; googlePay:DomainStatus}[];
  payouts: {
    amountMinor:number;
    currency:string;
    status:"paid" | "pending" | "in_transit" | "canceled" | "failed";
    arrival:string;
  }[];
  moreDomains:boolean;
  morePayouts:boolean;
};

type Row = Record<string, unknown>;
function unavailable(): never {
  throw new PaymentError("PROVIDER_UNAVAILABLE", "Stripe test observations are unavailable");
}
function record(value:unknown): Row {
  if (typeof value !== "object" || !value || Array.isArray(value)) return unavailable();
  return value as Row;
}
function flag(value:unknown): boolean {
  return typeof value === "boolean" ? value : unavailable();
}
function preference(raw:unknown): boolean | null {
  if (raw == null) return null;
  const method = record(raw);
  if (method.available == null || method.display_preference == null) return null;
  const effective = record(method.display_preference).value;
  if (effective == null) return null;
  if (effective !== "on" && effective !== "off") return unavailable();
  return flag(method.available) && effective === "on";
}
function methods(rows:Row[], truncated:boolean): StripeInsights["methods"] {
  const defaults = rows.filter(r => {
    const active = flag(r.active);
    return flag(r.is_default) && active;
  });
  // Never guess which configuration is effective from a partial or ambiguous list.
  if (truncated || defaults.length !== 1) return null;
  const row = defaults[0]!;
  const card = preference(row.card), applePay = preference(row.apple_pay), googlePay = preference(row.google_pay);
  return card === null || applePay === null || googlePay === null ? null : {card, applePay, googlePay};
}
function domainStatus(raw:unknown): DomainStatus {
  if (raw == null) return "unknown";
  const status = record(raw).status;
  if (status == null) return "unknown";
  return status === "active" || status === "inactive" ? status : unavailable();
}
function domain(row:Row): StripeInsights["domains"][number] {
  const raw = row.domain_name;
  if (typeof raw !== "string" || raw.length > 253 || !/^[a-z0-9.-]+$/i.test(raw)) return unavailable();
  const host = raw.toLowerCase();
  const labels = host.split(".");
  if (labels.length < 2 || !/^[a-z]/.test(labels.at(-1)!) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      new URL("https://" + host).hostname !== host) return unavailable();
  return {host, enabled:flag(row.enabled), applePay:domainStatus(row.apple_pay), googlePay:domainStatus(row.google_pay)};
}
function payout(row:Row): StripeInsights["payouts"][number] {
  const {amount, currency, status, arrival_date:seconds} = row;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 ||
      typeof currency !== "string" || !/^[a-z]{3}$/i.test(currency) ||
      typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 253402300799 ||
      (status !== "paid" && status !== "pending" && status !== "in_transit" && status !== "canceled" && status !== "failed")) {
    return unavailable();
  }
  const code = currency.toUpperCase();
  // https://docs.stripe.com/currencies#special-cases
  // Stripe encodes whole ISK and UGX in hundredths. The shared Money contract uses whole units.
  // HUF and TWD payouts have the same divisibility constraint but keep their two-digit scale.
  if (!hasDefinedMinorUnits(code) || code === "MGA" || minorUnitFactor(code) > 1000) return unavailable();
  if (["HUF","TWD","ISK","UGX"].includes(code) && amount % 100 !== 0) return unavailable();
  const amountMinor = code === "ISK" || code === "UGX" ? amount / 100 : amount;
  return {amountMinor, currency:code, status, arrival:new Date(seconds*1000).toISOString().slice(0,10)};
}

// Server only. The authenticated owner service supplies the stored tenant binding.
// This adapter cannot mint a link, change a connection, or move funds.
export function createStripeTestInsights(secretKey:string, fetchImpl:typeof fetch) {
  if (typeof secretKey !== "string" || !/^sk_test_[a-zA-Z0-9]{12,}$/.test(secretKey) || typeof fetchImpl !== "function") {
    throw new PaymentError("INVALID_REQUEST", "Stripe test credentials and transport required");
  }
  return async (accountId:string): Promise<StripeInsights> => {
    const account = assertHeaderSafeAccountId(accountId);
    if (!/^acct_[a-zA-Z0-9]{8,64}$/.test(account)) {
      throw new PaymentError("CONNECTION_UNVERIFIED", "Invalid Stripe test account reference");
    }
    const signal = AbortSignal.timeout(4000);
    async function list(type:"payment_method_configuration" | "payment_method_domain" | "payout", limit:number) {
      const path = "/v1/" + type + "s";
      const response = await fetchImpl("https://api.stripe.com" + path + "?limit=" + limit, {
        method:"GET", redirect:"error", cache:"no-store", credentials:"omit", signal,
        headers:{"Stripe-Account":account, Authorization:"Bearer " + secretKey},
      });
      if (response.status !== 200 || response.redirected) return unavailable();
      const page = record(await response.json());
      if (page.object !== "list" || page.error !== undefined || (page.url !== undefined && page.url !== path) ||
          !Array.isArray(page.data) || page.data.length > limit) return unavailable();
      const rows = page.data.map((raw:unknown) => {
        const row = record(raw);
        if (row.object !== type || row.livemode !== false) return unavailable();
        return row;
      });
      return {rows, more:flag(page.has_more)};
    }
    try {
      const [configs, domains, payouts] = await Promise.all([
        list("payment_method_configuration",100), list("payment_method_domain",100), list("payout",10),
      ]);
      return {
        methods:methods(configs.rows,configs.more),
        domains:domains.rows.map(domain), moreDomains:domains.more,
        payouts:payouts.rows.map(payout), morePayouts:payouts.more,
      };
    } catch {
      // Error bodies, transport diagnostics and raw provider data must not escape.
      return unavailable();
    }
  };
}
