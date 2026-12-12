import { z } from "zod";

/**
 * MoneyContract v1
 *
 * All monetary values are integer minor units (cents, pence, centavos).
 * Floating point money is forbidden everywhere in the platform.
 * Currency is always explicit — there is no platform-global default currency.
 */

export const CurrencyCode = z
  .string()
  .length(3)
  .regex(/^[A-Z]{3}$/, "ISO 4217 uppercase currency code");
export type CurrencyCode = z.infer<typeof CurrencyCode>;

export const MinorUnits = z.number().int().safe();
export type MinorUnits = z.infer<typeof MinorUnits>;

export const Money = z.object({
  amount: MinorUnits,
  currency: CurrencyCode,
});
export type Money = z.infer<typeof Money>;

export function money(amount: MinorUnits, currency: CurrencyCode): Money {
  return { amount, currency };
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`currency mismatch: ${a.currency} + ${b.currency}`);
  }
  return { amount: a.amount + b.amount, currency: a.currency };
}

// SIX ISO 4217 List One, 2026-09-17. Only currencies with defined numeric minor units.
// https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml
const currenciesWithDefinedMinorUnits=new Set((`
 AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP
 BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN
 ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK
 JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD
 MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP
 PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP
 SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV
 WST XAD XAF XCD XCG XOF XPF YER ZAR ZMW ZWG
`).trim().split(/\s+/));

/** Whether the ISO currency defines a decimal scale suitable for a verified quote. */
export function hasDefinedMinorUnits(currency: CurrencyCode): boolean {
  return currenciesWithDefinedMinorUnits.has(currency);
}

// Non-two-decimal entries from SIX ISO 4217 List One, published 2026-09-17.
// https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml
const minorUnitDigitsByCurrency: Readonly<Partial<Record<CurrencyCode, number>>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0,
  RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

function minorUnitDigits(currency: CurrencyCode): number {
  // Retain the historical two-digit behavior for codes outside the list or with no specified unit.
  return minorUnitDigitsByCurrency[currency] ?? 2;
}

/** Format for display. Uses Intl; never used for arithmetic. */
export function formatMoney(m: Money, locale = "en-US", currencyDisplay: "symbol" | "code" = "symbol"): string {
  const digits = minorUnitDigits(m.currency);
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    currencyDisplay,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  if (digits === 0) return formatter.format(m.amount);
  if (!Number.isSafeInteger(m.amount)) return formatter.format(m.amount / minorUnitFactor(m.currency));

  // Split the exact integer before formatting so a division cannot round away a minor unit.
  const magnitude = String(Math.abs(m.amount)).padStart(digits + 1, "0");
  const whole = Number(magnitude.slice(0, -digits));
  const signedWhole = m.amount < 0 || Object.is(m.amount, -0) ? -whole : whole;
  const fraction = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumIntegerDigits: digits,
  }).format(Number(magnitude.slice(-digits)));
  return formatter.formatToParts(signedWhole).map((part) =>
    part.type === "fraction" ? fraction : part.value,
  ).join("");
}

/** Display and input scaling for integer minor units. */
export function minorUnitFactor(currency: CurrencyCode): number {
  return 10 ** minorUnitDigits(currency);
}
