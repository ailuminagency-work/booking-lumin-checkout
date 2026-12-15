import {useLayoutEffect,useRef,useState} from 'react';
import {
  BookingTestReceiptError,bookingTestReceiptContentType,bookingTestReceiptMaximumBytes,type RuntimeClient,
} from '@lumin/runtime-client';

type Props = {
  read: RuntimeClient['readBookingTestReceipt'];
  readAuthRevision: RuntimeClient['authContextRevision'];
  tenantId: string;
  bookingId: string;
  auth: number;
};
type Status = 'idle'|'pending'|'started'|'unavailable'|'error';
const objectUrlLifetimeMs = 1000;

export function ConnectedBookingTestReceiptDownload({read,readAuthRevision,tenantId,bookingId,auth}:Props) {
  const [status,setStatus] = useState<Status>('idle');
  const inFlight = useRef<AbortController|undefined>(undefined);
  const cleanupDownload = useRef<(()=>void)|undefined>(undefined);
  useLayoutEffect(() => () => {
    inFlight.current?.abort();
    inFlight.current = undefined;
    cleanupDownload.current?.();
  }, [read,readAuthRevision,tenantId,bookingId,auth]);

  async function download() {
    if (inFlight.current || status === 'unavailable' || readAuthRevision() !== auth) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const isCurrent = () => inFlight.current === controller &&
      !controller.signal.aborted && readAuthRevision() === auth;
    setStatus('pending');
    try {
      const receipt = await read(tenantId,bookingId,controller.signal);
      if (!isCurrent()) return;
      const scopedBooking = bookingId.toLowerCase();
      const filename = 'booking-test-receipt-' + scopedBooking + '.txt';
      if (receipt.tenantId !== tenantId.toLowerCase() || receipt.bookingId !== scopedBooking ||
          receipt.filename !== filename || !(receipt.blob instanceof Blob) ||
          receipt.blob.type !== bookingTestReceiptContentType || receipt.blob.size < 1 ||
          receipt.blob.size > bookingTestReceiptMaximumBytes) {
        throw new BookingTestReceiptError('UNVERIFIED');
      }
      cleanupDownload.current?.();
      const url = URL.createObjectURL(receipt.blob);
      const cleanup = () => {
        clearTimeout(deadline);
        URL.revokeObjectURL(url);
        cleanupDownload.current = undefined;
      };
      const deadline = setTimeout(cleanup,objectUrlLifetimeMs);
      cleanupDownload.current = cleanup;
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.hidden = true;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
      setStatus('started');
    } catch (error) {
      if (!isCurrent()) return;
      cleanupDownload.current?.();
      const unavailable = error instanceof BookingTestReceiptError &&
        (error.code === 'NOT_AVAILABLE' || error.code === 'UNSUPPORTED_CONFIG' ||
          error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED');
      setStatus(unavailable?'unavailable':'error');
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined;
    }
  }

  return <>
    {status !== 'unavailable'&&
      <button type="button" aria-disabled={status==='pending'||undefined} onClick={()=>void download()}>Download test receipt</button>}
    {status==='pending'&&<p role="status">Preparing test receipt…</p>}
    {status==='started'&&<p role="status">Test receipt download started.</p>}
    {status==='unavailable'&&<p role="status">A test receipt is unavailable for this booking.</p>}
    {status==='error'&&<p role="alert">The test receipt could not be downloaded. Try again.</p>}
  </>;
}
