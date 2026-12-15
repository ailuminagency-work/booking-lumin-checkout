import {BookingTestInvoiceView} from '@lumin/contracts';
import {z} from 'zod';

type InvoiceErrorCode =
  | 'UNAUTHENTICATED' | 'UNSUPPORTED_CONFIG' | 'INVALID_REQUEST' | 'STALE_CONTEXT'
  | 'UNVERIFIED' | 'ABORTED' | 'NOT_AVAILABLE' | 'FORBIDDEN';

export class BookingTestInvoiceError extends Error {
  constructor(readonly code: InvoiceErrorCode) {
    super(code === 'UNAUTHENTICATED' ? 'Sign in again to check this test invoice.' :
      code === 'UNSUPPORTED_CONFIG' ? 'Test invoicing is unavailable for this workspace.' :
      'The test invoice result could not be verified.');
  }
}

const success = z.strictObject({ok: z.literal(true), data: BookingTestInvoiceView});
const disabled = z.strictObject({ok: z.literal(false), code: z.literal('UNSUPPORTED_CONFIG')});
export function parseBookingTestInvoice(status: number, value: unknown, tenantId: string, bookingId: string, issue: boolean) {
  if (status === 422 && disabled.safeParse(value).success) throw new BookingTestInvoiceError('UNSUPPORTED_CONFIG');
  const parsed = success.safeParse(value);
  if (status !== 200 || !parsed.success || (issue && parsed.data.data.status === 'eligible')) {
    throw new BookingTestInvoiceError('UNVERIFIED');
  }
  const result = parsed.data.data;
  const identity = result.status === 'issued' ? result.invoice : result;
  if (identity.tenantId !== tenantId || identity.bookingId !== bookingId) throw new BookingTestInvoiceError('UNVERIFIED');
  return result;
}
