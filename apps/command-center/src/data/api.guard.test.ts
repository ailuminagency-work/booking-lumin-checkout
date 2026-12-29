import { describe, expect, it } from "vitest";
import {
  apiUsageTotals,
  failuresForTenant,
  monthlyTotals,
  platformRevenueForMonth,
  subscriptionDirectory,
  tenantById,
  tenantDetail,
} from "./api";
import { PLATFORM_DATASET } from "./platformData";

/**
 * The GMV-plus-revenue guard in api.test.ts lists the original selectors only.
 * This extends it to the selectors added for the business record, the
 * subscription directory and usage (CC-18).
 */

function collectNumbers(value: unknown, out: number[] = []): number[] {
  if (typeof value === "number") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectNumbers(v, out));
  return out;
}

describe("D-010 guard over the newer selectors", () => {
  const ids = PLATFORM_DATASET.tenants.map((t) => t.id);
  const outputs: unknown[] = [
    ids.map((id) => tenantById(id)),
    ids.map((id) => tenantDetail(id)),
    ids.map((id) => failuresForTenant(id)),
    subscriptionDirectory(),
    apiUsageTotals(),
  ];
  const numbers = new Set(collectNumbers(outputs));

  it("never returns GMV added to platform revenue, per month or in total", () => {
    let totalGmv = 0;
    let totalRevenue = 0;
    for (const t of monthlyTotals()) {
      const rev = platformRevenueForMonth(t.month);
      const monthRevenue = rev.subscriptionRevenueMinorUnits + rev.transactionRevenueMinorUnits;
      totalGmv += t.gmvMinorUnits;
      totalRevenue += monthRevenue;
      expect(numbers.has(t.gmvMinorUnits + monthRevenue)).toBe(false);
    }
    expect(numbers.has(totalGmv + totalRevenue)).toBe(false);
  });

  it("returns per-business GMV that matches the raw sample rows and no revenue field", () => {
    for (const id of ids) {
      const detail = tenantDetail(id)!;
      const raw = PLATFORM_DATASET.tenantMonthly.filter((r) => r.tenantId === id);
      expect(detail.gmv12moMinorUnits).toBe(raw.reduce((s, r) => s + r.gmvMinorUnits, 0));
      expect(JSON.stringify(Object.keys(detail))).not.toMatch(/revenue/i);
    }
  });

  it("returns null and empty results for an unknown business id", () => {
    const unknown = "00000000-0000-4000-8000-000000000000";
    expect(tenantById(unknown)).toBeNull();
    expect(tenantDetail(unknown)).toBeNull();
    expect(failuresForTenant(unknown)).toEqual([]);
  });
});
