import {describe, expect, it} from "vitest";
import type {Selection, Service} from "@lumin/contracts";
import {createPricingEngine} from "../src/pricing";
import {price as edgePrice} from "../../../supabase/functions/_shared/pricing";
import {makeService, uuid} from "./helpers";

const domainPrice = createPricingEngine().price;
const serviceId = uuid(1);
const selection: Selection = {serviceId, answers: {}, itemQuantities: {}, addonIds: []};

for (const [name, price] of [["domain", domainPrice], ["edge", edgePrice]] as const) {
  describe(name + " exact rate calculations", () => {
    it.each([
      // Valid integer amounts whose intermediate product loses a fractional cent in binary arithmetic.
      [3_000_000_000_000_006, 825, 247_500_000_000_000],
      [3_000_000_000_004_127, 3333, 999_900_000_001_376],
      [1, 4999, 0], [1, 5000, 1], [3, 5000, 2],
    ])("rounds tax on %s at %s basis points to %s minor units", (basePrice, taxRateBp, tax) => {
      const service = makeService({id: serviceId, basePrice, taxRateBp});
      const quote = price(service, selection);
      expect(quote.tax.amount).toBe(tax);
      expect(quote.total.amount).toBe(basePrice + tax);
    });

    function withRate(basePrice: number, rate: number, delta = 0): Service {
      return makeService({id: serviceId, archetype: "configurable", basePrice,
        questions: [{id: "q", prompt: "Package", kind: "single_choice", required: true,
          choices: [{id: "package", label: "Package", priceDelta: delta, priceMultiplierBp: rate}]}]});
    }
    const chosen = {...selection, answers: {q: {choiceIds: ["package"]}}};

    it("prices a package adjustment exactly and reconciles its line items", () => {
      const quote = price(withRate(3_000_000_000_000_003, 11_000), chosen);
      expect(quote.subtotal.amount).toBe(3_300_000_000_000_003);
      expect(quote.lines.at(-1)?.amount.amount).toBe(300_000_000_000_000);
      expect(quote.total.amount).toBe(quote.subtotal.amount);
    });

    it("keeps the existing tie rule for a negative discount before the final subtotal check", () => {
      expect(price(withRate(0, 5000, -1), chosen).total.amount).toBe(0);
      expect(() => price(withRate(0, 5001, -1), chosen)).toThrow();
    });

    it("rejects an unrepresentable final amount", () => {
      expect(() => price(withRate(Number.MAX_SAFE_INTEGER, 20000), chosen)).toThrow();
    });
  });
}
