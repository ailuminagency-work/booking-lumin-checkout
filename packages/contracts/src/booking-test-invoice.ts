import {z} from 'zod';

const InvoiceUuid = z.string().guid();
const boundedLabel = z.string().refine(value =>
  value.trim().length > 0 && Array.from(value).length <= 200 &&
  !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value),
);
const safeInteger = z.number().int().safe();
const moneyLimit = BigInt(Number.MAX_SAFE_INTEGER);

export const BookingTestInvoice = z.strictObject({
  schemaVersion: z.literal(1),
  kind: z.literal('test-invoice'),
  simulated: z.literal(true),
  invoiceId: InvoiceUuid,
  tenantId: InvoiceUuid,
  bookingId: InvoiceUuid,
  issuedAt: z.string().datetime({precision: 3}),
  bookingReference: z.string().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/),
  businessName: boundedLabel,
  customerName: boundedLabel,
  currency: z.string().regex(/^[A-Z]{3}$/),
  lines: z.array(z.strictObject({
    label: boundedLabel,
    quantity: safeInteger.positive(),
    unitMinor: safeInteger,
  })).min(1).max(100),
  subtotalMinor: safeInteger.nonnegative(),
  taxMinor: safeInteger.nonnegative(),
  totalMinor: safeInteger.positive(),
  paidMinor: safeInteger.positive(),
}).refine(invoice => {
  let subtotal = 0n;
  for (const line of invoice.lines) {
    const contribution = BigInt(line.unitMinor) * BigInt(line.quantity);
    subtotal += contribution;
    if (contribution < -moneyLimit || contribution > moneyLimit ||
        subtotal < -moneyLimit || subtotal > moneyLimit) return false;
  }
  const agree = subtotal === BigInt(invoice.subtotalMinor);
  return agree && subtotal + BigInt(invoice.taxMinor) === BigInt(invoice.totalMinor) &&
    invoice.paidMinor === invoice.totalMinor;
});
export type BookingTestInvoice = z.infer<typeof BookingTestInvoice>;

export const BookingTestInvoiceView = z.union([
  z.strictObject({status: z.literal('unavailable'), tenantId: InvoiceUuid, bookingId: InvoiceUuid}),
  z.strictObject({status: z.literal('eligible'), tenantId: InvoiceUuid, bookingId: InvoiceUuid}),
  z.strictObject({status: z.literal('issued'), invoice: BookingTestInvoice}),
]);
export type BookingTestInvoiceView = z.infer<typeof BookingTestInvoiceView>;
