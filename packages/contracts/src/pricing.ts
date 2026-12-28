import { z } from "zod";
import { CurrencyCode, Money } from "./money";
import { Selection, Service } from "./service";

/**
 * PricingContract v1
 *
 * Pricing is deterministic and server-authoritative. The same engine runs in
 * the browser (display) and on the server (authority); the server's result is
 * the only one that may be charged. Client totals are hints, never inputs.
 */

export const PriceLine = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  amount: Money,
  quantity: z.number().int().min(1).default(1),
});
export type PriceLine = z.infer<typeof PriceLine>;

export const PriceBreakdown = z.object({
  lines: z.array(PriceLine),
  subtotal: Money,
  tax: Money,
  deposit: Money,
  /** subtotal + tax. The amount to charge now includes deposit where applicable. */
  total: Money,
});
export type PriceBreakdown = z.infer<typeof PriceBreakdown>;

/** A single offer on one published tour. Both endpoints are inclusive local
 * departure dates. The fixed amount is per booking, in currency minor units.
 * Percentages use basis points. No field is accepted from customer Selection. */
export const SeasonalPromotion = z.strictObject({
  serviceId: z.guid().toLowerCase(),
  currency: CurrencyCode,
  enabled: z.boolean(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  kind: z.enum(["fixed", "percentage"]),
  value: z.number().int().positive().safe(),
}).refine(p => p.startsOn >= "1900-01-01" && p.startsOn <= p.endsOn && p.endsOn < "9999-01-01")
  .refine(p => p.kind !== "percentage" || p.value < 10000);
export type SeasonalPromotion = z.infer<typeof SeasonalPromotion>;
export const TourPriceContext = z.strictObject({ promotion: SeasonalPromotion, departureDate: z.iso.date() });
export type TourPriceContext = z.infer<typeof TourPriceContext>;

/** With half-up currency rounding even the minimum party must receive a
 * reduction of at least one minor unit and owe at least one minor unit. */
export function canPromotePrice(unitPrice: number, rule: SeasonalPromotion): boolean {
  if (!Number.isSafeInteger(unitPrice) || unitPrice < 2) return false;
  if (rule.kind === "fixed") return rule.value < unitPrice;
  return BigInt(unitPrice) * BigInt(rule.value) >= 5000n &&
    BigInt(unitPrice) * BigInt(10000 - rule.value) > 5000n;
}

export interface PricingEngine {
  /**
   * Compute the full breakdown for a selection against its service config.
   * MUST throw PricingError (code: "INVALID_SELECTION") on any selection that
   * violates the service configuration (unknown item, qty out of range,
   * missing required answer) rather than pricing it permissively.
   */
  price(service: Service, selection: Selection, tour?: TourPriceContext): PriceBreakdown;
}
