import {Money, PriceBreakdown, PriceLine} from '@lumin/contracts';
import {z} from 'zod';
import {Uuid} from './contracts';

const StoredPricing = PriceBreakdown.extend({
  lines: z.array(PriceLine.extend({quantity: z.number().int().positive().safe()})).min(1),
});

type StoredBooking = {
  id: string;
  tenantId: string;
  paymentId: string | null;
  state: string;
  pricing: unknown;
};

type LinkedPayment = {
  id: string;
  bookingId: string;
  tenantId: string;
  provider: string;
  state: string;
  amount: unknown;
};

type BookingDocumentPreview =
  | {status: 'unavailable'}
  | {
      status: 'available';
      pricing: PriceBreakdown;
      payment: {provider: string; state: 'succeeded'; amount: Money};
    };

/**
 * A financial preview for a fully paid booking without a deposit or refunds.
 * The caller must authorize the owner and read the booking, linked payment and
 * refund presence under the same scoped transaction. This projection issues no
 * document and makes no claims about balances, refunds, or payment settlement.
 */
export function projectBookingDocumentPreview(input: {
  booking: StoredBooking;
  payment: LinkedPayment | null;
  hasRecordedRefunds: boolean;
}): BookingDocumentPreview {
  const {booking, payment, hasRecordedRefunds} = input;
  if ((booking.state !== 'confirmed' && booking.state !== 'completed') ||
      hasRecordedRefunds !== false || !payment || payment.state !== 'succeeded' ||
      !payment.provider.trim() || payment.id !== booking.paymentId ||
      payment.bookingId !== booking.id || payment.tenantId !== booking.tenantId ||
      ![booking.id, booking.tenantId, payment.id].every(id => Uuid.safeParse(id).success)) {
    return {status: 'unavailable'};
  }

  const parsedPricing = StoredPricing.safeParse(booking.pricing);
  const parsedPayment = Money.safeParse(payment.amount);
  if (!parsedPricing.success || !parsedPayment.success) return {status: 'unavailable'};

  const pricing = parsedPricing.data;
  const amount = parsedPayment.data;
  const {lines, subtotal, tax, deposit, total} = pricing;
  if (subtotal.amount < 0 || tax.amount < 0 || deposit.amount !== 0 || total.amount <= 0 ||
      amount.amount !== total.amount ||
      [subtotal, tax, deposit, amount].some(money => money.currency !== total.currency)) {
    return {status: 'unavailable'};
  }

  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  let lineTotal = 0n;
  for (const line of lines) {
    const contribution = BigInt(line.amount.amount) * BigInt(line.quantity);
    lineTotal += contribution;
    if (line.amount.currency !== total.currency || contribution > limit || contribution < -limit ||
        lineTotal > limit || lineTotal < -limit) {
      return {status: 'unavailable'};
    }
  }

  if (lineTotal !== BigInt(subtotal.amount) || lineTotal + BigInt(tax.amount) !== BigInt(total.amount)) {
    return {status: 'unavailable'};
  }

  return {status: 'available', pricing, payment: {provider: payment.provider, state: 'succeeded', amount}};
}
