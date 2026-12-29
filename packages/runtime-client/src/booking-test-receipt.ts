import type {BookingPaymentSummaryError} from './booking-payment-summary';

export const bookingTestReceiptMaximumBytes = 96 * 1024;
export const bookingTestReceiptContentType = 'text/plain; charset=utf-8';

export type BookingTestReceipt = Readonly<{
  tenantId: string;
  bookingId: string;
  filename: string;
  blob: Blob;
}>;

export class BookingTestReceiptError extends Error {
  constructor(readonly code: BookingPaymentSummaryError['code']) {
    super('The test receipt could not be downloaded.');
  }
}

export async function readBookingTestReceiptBody(
  response: Response, bookingId: string, wait: <T>(pending: Promise<T>) => Promise<T>,
): Promise<Pick<BookingTestReceipt, 'filename'|'blob'>> {
  const unverified = () => new BookingTestReceiptError('UNVERIFIED');
  const filename = 'booking-test-receipt-' + bookingId + '.txt';
  const length = response.headers.get('content-length');
  if (response.redirected || response.headers.get('content-type') !== bookingTestReceiptContentType ||
      response.headers.get('content-disposition') !== `attachment; filename="${filename}"` ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > bookingTestReceiptMaximumBytes))) {
    throw unverified();
  }
  const reader = response.body?.getReader();
  if (!reader) throw unverified();
  const data = new Uint8Array(bookingTestReceiptMaximumBytes);
  let size = 0;
  try {
    for (;;) {
      const next = await wait(reader.read());
      if (next.done) break;
      if (size + next.value.byteLength > bookingTestReceiptMaximumBytes) throw unverified();
      data.set(next.value, size);
      size += next.value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = data.slice(0, size);
  const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const expected = 'BOOKING TEST RECEIPT\nSTAGING / SIMULATED PAYMENT\n' +
    'No real money moved for this simulated payment.\n\nBooking ID: ' + bookingId + '\n';
  const footer = /\nSaved booking total: ([^\n]+)\nRecorded simulated payment: \1\n$/.exec(text);
  if (!text.startsWith(expected) || !footer ||
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(text)) {
    throw unverified();
  }
  return {filename, blob: new Blob([bytes], {type: bookingTestReceiptContentType})};
}
