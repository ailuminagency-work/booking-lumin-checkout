import { describe, expect, it } from "vitest";
import { formatMoney, minorUnitFactor, money } from "@lumin/contracts";
import { formatMoneyLocalized, toMinorUnits, parseMinorUnits } from "../src/currency";

/**
 * The same integer minor-unit amount is presented differently per locale
 * (grouping separators, decimal marks, symbol placement) but the underlying
 * integer never changes. Locale and currency are independent inputs.
 */
describe("formatMoneyLocalized — one integer, many locales", () => {
  const amount = 199_999; // integer minor units, held constant across all locales

  it("renders 199999 USD minor units across en-US / es-MX / nl-NL with different grouping", () => {
    const usd = money(amount, "USD");
    // Same underlying integer in every case.
    expect(usd.amount).toBe(199_999);

    // en-US: comma groups, dot decimal, leading symbol.
    expect(formatMoneyLocalized(usd, "en-US")).toBe("$1,999.99");
    // es-MX: foreign USD shown with the ISO code and a NO-BREAK space (U+00A0).
    expect(formatMoneyLocalized(usd, "es-MX")).toBe("USD 1,999.99");
    // nl-NL: dot groups, comma decimal, "US$" marker + NO-BREAK space.
    expect(formatMoneyLocalized(usd, "nl-NL")).toBe("US$ 1.999,99");
  });

  it("keeps grouping/decimal marks locale-specific for EUR and MXN too", () => {
    expect(formatMoneyLocalized(money(amount, "EUR"), "nl-NL")).toBe("€ 1.999,99");
    expect(formatMoneyLocalized(money(amount, "MXN"), "es-MX")).toBe("$1,999.99");
  });

  it("renders a zero-decimal currency (JPY) with no fractional digits", () => {
    // 199999 minor units of JPY IS 199999 yen (factor 1) — no decimal part.
    expect(formatMoneyLocalized(money(199_999, "JPY"), "ja-JP")).toBe("￥199,999");
    expect(formatMoneyLocalized(money(199_999, "JPY"), "en-US")).toBe("¥199,999");
  });

  it("small amounts: same integer, locale-specific presentation", () => {
    expect(formatMoneyLocalized(money(1999, "USD"), "en-US")).toBe("$19.99");
    expect(formatMoneyLocalized(money(1999, "USD"), "nl-NL")).toBe("US$ 19,99");
    expect(formatMoneyLocalized(money(1500, "JPY"), "ja-JP")).toBe("￥1,500");
  });

  it("displays actual three-decimal BHD minor units and preserves local separators", () => {
    const bhd = money(1234, "BHD");
    expect(formatMoneyLocalized(bhd, "en-US")).toBe("BHD 1.234");
    expect(formatMoneyLocalized(bhd, "nl-NL")).toBe("BHD 1,234");
    expect(bhd.amount).toBe(1234);
  });

  it("keeps negative fractional values and localized digit shapes", () => {
    const expected = new Intl.NumberFormat("ar-EG", {
      style: "currency", currency: "BHD", minimumFractionDigits: 3, maximumFractionDigits: 3,
    }).format(-0.001);
    expect(formatMoney(money(-1, "BHD"), "ar-EG")).toBe(expected);
    expect(formatMoneyLocalized(money(-5, "USD"), "en-US")).toBe("-$0.05");
  });

  it("preserves the last minor unit throughout the safe integer range", () => {
    expect(formatMoneyLocalized(money(Number.MAX_SAFE_INTEGER, "USD"), "en-US")).toBe("$90,071,992,547,409.91");
    expect(formatMoneyLocalized(money(-Number.MAX_SAFE_INTEGER, "USD"), "en-US")).toBe("-$90,071,992,547,409.91");
    expect(formatMoneyLocalized(money(Number.MAX_SAFE_INTEGER, "BHD"), "en-US")).toBe("BHD 9,007,199,254,740.991");
    expect(formatMoneyLocalized(money(Number.MAX_SAFE_INTEGER, "CLF"), "en-US")).toBe("CLF 900,719,925,474.0991");
  });
});

describe("ISO 4217 minor-unit factors", () => {
  it.each([
    [1, "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF"],
    [1000, "BHD IQD JOD KWD LYD OMR TND"],
    [10000, "CLF UYW"],
  ] as const)("uses the registered factor %s", (factor, codes) => {
    for (const code of codes.split(" ")) expect(minorUnitFactor(code), code).toBe(factor);
  });

  it("retains the two-digit fallback for historical, unspecified, and unknown codes", () => {
    for (const code of ["BGN", "XAU", "ZZZ"]) {
      expect(minorUnitFactor(code), code).toBe(100);
      expect(toMinorUnits("12.34", code)).toBe(1234);
    }
  });
});

describe("toMinorUnits — integer-safe decimal parsing", () => {
  it("converts 2-decimal currencies exactly", () => {
    expect(toMinorUnits("19.99", "USD")).toBe(1999);
    expect(toMinorUnits("0.05", "USD")).toBe(5);
    expect(toMinorUnits("1500", "USD")).toBe(150_000);
    expect(toMinorUnits("1999.00", "MXN")).toBe(199_900);
    expect(toMinorUnits("-4.50", "EUR")).toBe(-450);
    expect(toMinorUnits("1999", "BRL")).toBe(199_900);
  });

  it("converts zero-decimal currencies (JPY/KRW) with factor 1", () => {
    expect(toMinorUnits("1500", "JPY")).toBe(1500);
    expect(toMinorUnits("250000", "KRW")).toBe(250_000);
  });

  it("REJECTS fractional cents rather than rounding", () => {
    // More fractional digits than USD supports.
    expect(() => toMinorUnits("1.005", "USD")).toThrow(/fractional digits/);
    expect(() => toMinorUnits("19.999", "EUR")).toThrow(/fractional digits/);
    // Any fractional part at all is invalid for a zero-decimal currency.
    expect(() => toMinorUnits("1500.5", "JPY")).toThrow(/fractional digits/);
    expect(() => toMinorUnits("1500.00", "JPY")).toThrow(/fractional digits/);
  });

  it("REJECTS non-numeric input", () => {
    expect(() => toMinorUnits("19,99", "USD")).toThrow(/plain decimal/);
    expect(() => toMinorUnits("$19.99", "USD")).toThrow(/plain decimal/);
    expect(() => toMinorUnits("", "USD")).toThrow(/plain decimal/);
  });
});

describe("parseMinorUnits — integer minor units to a machine decimal string", () => {
  it("renders 2-decimal currencies with a dot and two places", () => {
    expect(parseMinorUnits(1999, "USD")).toBe("19.99");
    expect(parseMinorUnits(5, "USD")).toBe("0.05");
    expect(parseMinorUnits(-450, "EUR")).toBe("-4.50");
  });

  it("renders zero-decimal currencies as a bare integer", () => {
    expect(parseMinorUnits(1500, "JPY")).toBe("1500");
    expect(parseMinorUnits(250_000, "KRW")).toBe("250000");
  });

  it("round-trips with toMinorUnits", () => {
    for (const [minor, cur] of [
      [1999, "USD"],
      [5, "USD"],
      [199_900, "MXN"],
      [1500, "JPY"],
      [Number.MAX_SAFE_INTEGER, "USD"],
      [Number.MAX_SAFE_INTEGER, "BHD"],
      [-Number.MAX_SAFE_INTEGER, "CLF"],
    ] as const) {
      expect(toMinorUnits(parseMinorUnits(minor, cur), cur)).toBe(minor);
    }
  });

  it("round-trips three- and four-digit entry and rejects excess precision", () => {
    expect(toMinorUnits("1.234", "BHD")).toBe(1234);
    expect(parseMinorUnits(1234, "BHD")).toBe("1.234");
    expect(parseMinorUnits(-1, "TND")).toBe("-0.001");
    expect(toMinorUnits("-1.0001", "UYW")).toBe(-10_001);
    expect(parseMinorUnits(-10_001, "UYW")).toBe("-1.0001");
    expect(() => toMinorUnits("1.2345", "BHD")).toThrow(/fractional digits/);
    expect(() => toMinorUnits("1.00001", "CLF")).toThrow(/fractional digits/);
  });

  it("rejects a non-integer minor-unit amount", () => {
    expect(() => parseMinorUnits(19.99, "USD")).toThrow(/integer/);
  });
});
