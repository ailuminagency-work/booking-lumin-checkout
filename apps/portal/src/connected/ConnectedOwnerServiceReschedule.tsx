import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  OwnerServiceSlotReschedule, OwnerServiceSlotRescheduleDiscoveryReceipt,
} from '@lumin/contracts';
import {OwnerServiceSlotRescheduleError, type RuntimeClient} from '@lumin/runtime-client';

export type OwnerServiceRescheduleClient = Pick<RuntimeClient,
  'authContextRevision' | 'readOwnerServiceReschedule' | 'rescheduleOwnerServiceSlot'>;
type Eligible = Extract<OwnerServiceSlotRescheduleDiscoveryReceipt, {status: 'eligible'}>;
type Slot = Eligible['currentSlot'];

function nextSevenDays() {
  const now = Date.now();
  return {from: new Date(now).toISOString(), to: new Date(now + 7 * 86400000).toISOString()};
}

function displayTime(instant: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'shortOffset',
  }).format(new Date(instant));
}

function sameSlot(a: Slot, b: Slot) {
  return Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end);
}

type Capability =
  | {status: 'checking' | 'hidden' | 'error' | 'different'}
  | {status: 'eligible'; data: Eligible};
type Attempt = {input: OwnerServiceSlotReschedule; serviceId: string};

export function ConnectedOwnerServiceReschedule(props: {
  client: OwnerServiceRescheduleClient;
  tenantId: string;
  bookingId: string;
  serviceId: string;
  currentSlot: Slot;
  onScheduleVerified: (slot: Slot, timezone: string) => void;
  onRefreshBooking: () => void;
  onSessionExpired?: (expiredAuth: number) => void;
}) {
  const key = JSON.stringify([props.tenantId, props.bookingId, props.serviceId, props.client.authContextRevision(), props.currentSlot.start, props.currentSlot.end]);
  return <RescheduleBookingPanel key={key} {...props} />;
}

function RescheduleBookingPanel({
  client, tenantId, bookingId, serviceId, currentSlot, onScheduleVerified, onRefreshBooking, onSessionExpired,
}: Parameters<typeof ConnectedOwnerServiceReschedule>[0]) {
  const [capability, setCapability] = useState<Capability>({status: 'checking'});
  const [refresh, setRefresh] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Attempt>();
  const [retryReady, setRetryReady] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const generation = useRef(0);
  const busyRef = useRef(false);
  const slotControl = useRef<HTMLSelectElement>(null);
  const confirmControl = useRef<HTMLButtonElement>(null);
  const auth = useRef(client.authContextRevision()).current;

  const clearExpiredSession = useCallback(() => {
    if (client.authContextRevision() === auth) return false;
    generation.current++;
    busyRef.current = false;
    setPending(undefined);
    setBusy(false);
    setCapability({status: 'hidden'});
    onSessionExpired?.(auth);
    return true;
  }, [client, auth, onSessionExpired]);

  useEffect(() => {
    if (clearExpiredSession()) return;
    const epoch = ++generation.current;
    const abort = new AbortController();
    setCapability({status: 'checking'});
    setExpanded(false);
    setSelected('');
    setReview(false);
    setBusy(false);
    setPending(undefined);
    setRetryReady(false);
    setMessage('');
    setError('');
    busyRef.current = false;
    const current = () => !abort.signal.aborted && generation.current === epoch && !clearExpiredSession();
    void client.readOwnerServiceReschedule(tenantId, {bookingId, ...nextSevenDays()}, abort.signal).then(result => {
      if (!current()) return;
      if (result.status === 'unavailable') setCapability({status: 'hidden'});
      else if (result.serviceId !== serviceId || !sameSlot(result.currentSlot, currentSlot)) setCapability({status: 'different'});
      else setCapability({status: 'eligible', data: result});
    }).catch(reason => {
      if (!current()) return;
      setCapability(reason instanceof OwnerServiceSlotRescheduleError &&
        ['UNSUPPORTED_CONFIG', 'FORBIDDEN', 'UNAUTHENTICATED', 'NOT_AVAILABLE'].includes(reason.code)
        ? {status: 'hidden'} : {status: 'error'});
    });
    return () => {abort.abort(); generation.current++;};
  }, [client, tenantId, bookingId, serviceId, currentSlot.start, currentSlot.end, refresh, clearExpiredSession]);

  useEffect(() => {
    if (review) confirmControl.current?.focus();
    else if (expanded && !pending) slotControl.current?.focus();
  }, [expanded, pending, review]);

  async function run(action: (current: () => boolean) => Promise<void>, fallback: () => void) {
    if (busyRef.current || clearExpiredSession()) return;
    const epoch = generation.current;
    const current = () => generation.current === epoch && client.authContextRevision() === auth;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action(current);
    } catch {
      if (current()) fallback();
    } finally {
      if (generation.current === epoch && !clearExpiredSession()) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  function confirm(attempt: Attempt) {
    if (busyRef.current) return;
    if (Date.parse(attempt.input.destinationStart) <= Date.now()) {
      setReview(false);
      setRetryReady(false);
      setError('This time has passed. Refresh the available times or check the current appointment.');
      return;
    }
    setPending(attempt);
    setRetryReady(false);
    setReview(false);
    void run(async current => {
      const receipt = await client.rescheduleOwnerServiceSlot(tenantId, attempt.input);
      if (!current()) return;
      if (receipt.serviceId !== attempt.serviceId) {
        setError('The move could not be verified. Check the current appointment.');
        return;
      }
      if (capability.status === 'eligible') onScheduleVerified(receipt.slot, capability.data.timezone);
    }, () => setError('The move could not be verified. Check the current appointment before trying again.'));
  }

  function checkSchedule() {
    if (!pending || busyRef.current) return;
    const {input, serviceId} = pending;
    setRetryReady(false);
    void run(async current => {
      const latest = await client.readOwnerServiceReschedule(tenantId, {bookingId, ...nextSevenDays()});
      if (!current()) return;
      if (latest.status !== 'eligible' || latest.serviceId !== serviceId) {
        setError('The current appointment could not be verified for this move. Refresh the booking.');
        return;
      }
      if (latest.scheduleRevision > input.expectedScheduleRevision) {
        if (latest.scheduleRevision === input.expectedScheduleRevision + 1 && latest.currentSlot.start === input.destinationStart) {
          onScheduleVerified(latest.currentSlot, latest.timezone);
        } else {
          setMessage('This booking has a newer appointment time. Refresh the booking before choosing another time.');
        }
        return;
      }
      if (latest.scheduleRevision === input.expectedScheduleRevision && sameSlot(latest.currentSlot, input.expectedSlot)) {
        if (latest.slots.some(slot => slot.start === input.destinationStart)) {
          setRetryReady(true);
          setMessage('The previous appointment is still recorded. You can retry the same move.');
        } else setMessage('The chosen destination is no longer available. Refresh the booking before choosing again.');
        return;
      }
      setError('The current appointment could not be verified. Refresh the booking.');
    }, () => setError('The current schedule could not be checked. Try checking again.'));
  }

  if (capability.status === 'checking' || capability.status === 'hidden') return null;
  if (capability.status === 'different') return <p role="status">The appointment time changed. <button type="button" onClick={onRefreshBooking}>Refresh booking details</button></p>;
  if (capability.status === 'error') return <p role="alert">Reschedule options could not be checked. <button type="button"
    onClick={() => setRefresh(value => value + 1)}>Check reschedule options again</button></p>;
  if (capability.status !== 'eligible') return null;
  const data = capability.data;
  const candidate = data.slots.find(slot => slot.start === selected && Date.parse(slot.start) > Date.now());

  return <section aria-label="Reschedule appointment" style={{minWidth: 0, overflowWrap: 'anywhere'}}>
    {!expanded ? <button type="button" onClick={() => {if (!clearExpiredSession()) setExpanded(true);}}>Reschedule booking</button> : <>
      <h3>Reschedule booking</h3>
      <p>Current appointment: {displayTime(data.currentSlot.start, data.timezone)} ({data.timezone})</p>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">Checking with the booking server…</p>}
      {pending ? <>
        <button type="button" disabled={busy} onClick={checkSchedule}>Check current appointment</button>
        {retryReady && <button type="button" disabled={busy} onClick={() => confirm(pending)}>Retry the same move</button>}
        <button type="button" disabled={busy} onClick={onRefreshBooking}>Refresh booking details</button>
      </> : <>
        <p>Available times for the next seven days in {data.timezone}.</p>
        {data.slots.length === 0 ? <p>No other times are currently available in this period.</p> : <>
          <label>New appointment time
            <select ref={slotControl} style={{display: 'block', maxWidth: '100%', minWidth: 0}} value={selected} disabled={review || busy}
              onChange={event => {setSelected(event.target.value); setReview(false);}}>
              <option value="">Choose a time</option>
              {data.slots.map(slot => <option value={slot.start} key={slot.start}>{displayTime(slot.start, data.timezone)}</option>)}
            </select>
          </label>
          {review && candidate ? <div aria-label="Review appointment move">
            <p>Move this booking to {displayTime(candidate.start, data.timezone)} ({data.timezone})?</p>
            <button type="button" onClick={() => setReview(false)}>Return to time selection</button>
            <button type="button" ref={confirmControl} disabled={busy} onClick={() => confirm({serviceId: data.serviceId, input: {
              bookingId, expectedScheduleRevision: data.scheduleRevision, expectedSlot: data.currentSlot, destinationStart: candidate.start,
            }})}>Confirm new appointment time</button>
          </div> : <button type="button" disabled={!candidate || review || busy}
            onClick={() => {if (!clearExpiredSession()) setReview(true);}}>Review new time</button>}
        </>}
        <button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Refresh reschedule options</button>
        <button type="button" disabled={busy} onClick={() => {setExpanded(false); setSelected(''); setReview(false);}}>Close reschedule</button>
      </>}
    </>}
  </section>;
}
