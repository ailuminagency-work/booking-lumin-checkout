import {formatMoney} from '@lumin/contracts';
import type {Pool} from 'pg';
import {
  createOwnerBookingPaymentSummaryReader,
  type OwnerBookingPaymentSummary,
} from './owner-booking-payment-summary';

type ReceiptIdentity = Readonly<{tenantId: string; bookingId: string}>;
type ValidSummary = Extract<OwnerBookingPaymentSummary, {status: 'available'}>;
export type OwnerBookingTestReceipt =
  | (ReceiptIdentity & {status: 'unavailable'})
  | (ReceiptIdentity & {
      status: 'available';
      filename: string;
      contentType: 'text/plain; charset=utf-8';
      content: string;
    });

// Owner-entered labels stay on one logical line in a financial document.
const ambiguousLabel = /[\p{Bidi_Control}\p{Zl}\p{Zp}]/u;

function render(summary: ValidSummary): string {
  const {bookingId, pricing, payment} = summary;
  return [
    'BOOKING TEST RECEIPT',
    'STAGING / SIMULATED PAYMENT',
    'No real money moved for this simulated payment.',
    '',
    'Booking ID: ' + bookingId,
    'Currency: ' + payment.amount.currency,
    '',
    'Saved booking items',
    ...pricing.lines.flatMap(line => [
      'Item: ' + line.label,
      '  Quantity: ' + line.quantity,
      '  Unit amount: ' + formatMoney(line.amount),
    ]),
    '',
    'Saved subtotal: ' + formatMoney(pricing.subtotal),
    'Saved tax: ' + formatMoney(pricing.tax),
    'Saved booking total: ' + formatMoney(pricing.total),
    'Recorded simulated payment: ' + formatMoney(payment.amount),
    '',
  ].join('\n');
}

/** Render only the current, owner-authorized booking snapshot; issue no durable document. */
export function createOwnerBookingTestReceiptReader(pool: Pool) {
  const readSummary = createOwnerBookingPaymentSummaryReader(pool);
  return async (actor: string, tenant: string, booking: string): Promise<OwnerBookingTestReceipt> => {
    const summary = await readSummary(actor, tenant, booking);
    const identity = {tenantId: summary.tenantId, bookingId: summary.bookingId};
    if (summary.status !== 'available' || !summary.payment.simulated ||
        summary.pricing.lines.some(line => ambiguousLabel.test(line.label))) {
      return {...identity, status: 'unavailable'};
    }
    return {
      ...identity,
      status: 'available',
      filename: 'booking-test-receipt-' + summary.bookingId + '.txt',
      contentType: 'text/plain; charset=utf-8',
      content: render(summary),
    };
  };
}
