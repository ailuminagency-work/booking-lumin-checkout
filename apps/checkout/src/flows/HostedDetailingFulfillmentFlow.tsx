import {useEffect, useRef, useState, type CSSProperties} from 'react';
import '../../../../packages/flow-ui/src/detailing-cards.css';
import {V5ServiceTitle} from '@lumin/flow-ui/src/V5Preview';
import {installationAppearance} from '@lumin/flow-ui/src/v5-codec';
import {InstalledCalendar,InstalledFrame,InstalledPanel,InstalledSlots} from './V5Hosted';
import {
  DetailingFulfillmentReservationInput,
  formatMoney,
  type Address,
  type DetailingFulfillmentHoldReceipt,
  type DetailingFulfillmentRequestReceipt,
  type DetailingFulfillmentTestPaymentReadiness,
  type DetailingFulfillmentTestPaymentReceipt,
} from '@lumin/contracts';
import {
  createDetailingFulfillmentCustomerClient,
  DetailingFulfillmentCustomerError,
  parseDetailingPaymentRecoveryCredential,
  type DetailingPaymentRecoveryCredential,
} from '@lumin/runtime-client';

type CustomerClient = ReturnType<typeof createDetailingFulfillmentCustomerClient>;
type Session = Awaited<ReturnType<CustomerClient['session']>>;
type Requirement = Awaited<ReturnType<CustomerClient['readLocation']>>;
type Quote = Awaited<ReturnType<CustomerClient['quote']>>;
type Availability = Awaited<ReturnType<CustomerClient['availability']>>;
type Selection = DetailingFulfillmentReservationInput['selection'];

const emptySelection: Selection = {packageId: '', vehicleId: '', addonIds: [], locationId: ''};
const emptyAddress = {line1: '', line2: '', city: '', region: '', postalCode: '', country: ''};

function formatTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short', timeZone})
    .format(new Date(value));
}

function addressInput(address: typeof emptyAddress): Address {
  return {
    line1: address.line1,
    city: address.city,
    country: address.country,
    ...(address.line2.trim() && {line2: address.line2}),
    ...(address.region.trim() && {region: address.region}),
    ...(address.postalCode.trim() && {postalCode: address.postalCode}),
  };
}

function useExpiry(value?: string) {
  const [observed, setObserved] = useState(Date.now);
  const deadline = value ? Date.parse(value) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const now = Date.now();
      setObserved(now);
      if (deadline > now) timer = setTimeout(check, Math.min(deadline - now, 2147483647));
    };
    check();
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline <= Math.max(observed, Date.now());
}

type Attempt =
  | {kind: 'editing'}
  | {kind: 'request'; body: DetailingFulfillmentReservationInput}
  | {kind: 'saved'; request: DetailingFulfillmentRequestReceipt}
  | {kind: 'hold-unknown'; request: DetailingFulfillmentRequestReceipt}
  | {kind: 'held'; request: DetailingFulfillmentRequestReceipt; hold: DetailingFulfillmentHoldReceipt}
  | {kind: 'payment-unknown'; request: DetailingFulfillmentRequestReceipt; hold: DetailingFulfillmentHoldReceipt}
  | {kind: 'existing-request'}
  | {kind: 'confirmed'; payment: Pick<DetailingFulfillmentTestPaymentReceipt, 'reference' | 'slot' | 'total'>};

function definitelyUnsent(error: unknown) {
  return error instanceof DetailingFulfillmentCustomerError &&
    (error.delivery === 'not_sent' || error.delivery === 'rejected');
}

function storedPaymentAttempt(key: string): {pending: boolean; credential?: DetailingPaymentRecoveryCredential} {
  try {
    const value = sessionStorage.getItem(key);
    if (value === null) return {pending: false};
    if (value === 'pending') return {pending: true};
    return {pending: true, credential: parseDetailingPaymentRecoveryCredential(JSON.parse(value))};
  } catch {
    return {pending: true};
  }
}

function recordPaymentAttempt(key: string, credential: DetailingPaymentRecoveryCredential) {
  try {
    const value = JSON.stringify(credential);
    sessionStorage.setItem(key, value);
    return sessionStorage.getItem(key) === value;
  } catch {
    return false;
  }
}

function clearPaymentAttempt(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // A retained marker closes the same tab on reload, which is the safe default.
  }
}

export function HostedDetailingFulfillmentFlow(props: {
  installationId: string;
  apiUrl: string;
  localHarness?: boolean;
}) {
  // Remount all form and operation state when the published link or API changes.
  return <DetailingFulfillmentSession key={JSON.stringify([props.installationId, props.apiUrl, props.localHarness])} {...props} />;
}

function DetailingFulfillmentSession({installationId, apiUrl, localHarness = false}: {
  installationId: string;
  apiUrl: string;
  localHarness?: boolean;
}) {
  const [appearance] = useState(() => installationAppearance(window.location.hash ?? '')?.value);
  const paymentKey = 'lumin:detailing-test-payment:v2:' + JSON.stringify([apiUrl, installationId]);
  const [previousPayment] = useState(() => storedPaymentAttempt(paymentKey));
  const previousPaymentUnverified = previousPayment.pending;
  const [recovery, setRecovery] = useState(previousPayment.credential);
  const recoveryExpired = useExpiry(recovery?.expiresAt);
  const [client] = useState(() => {
    try {
      return location.protocol === 'https:'
        ? createDetailingFulfillmentCustomerClient(apiUrl, localHarness)
        : undefined;
    } catch {
      return undefined;
    }
  });
  const [session, setSession] = useState<Session>();
  const [opening, setOpening] = useState(!!client && !previousPaymentUnverified);
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const [requirement, setRequirement] = useState<Requirement>();
  const [quote, setQuote] = useState<Quote>();
  const [availability, setAvailability] = useState<Availability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [customer, setCustomer] = useState({name: '', email: ''});
  const [address, setAddress] = useState(emptyAddress);
  const [review, setReview] = useState(false);
  const [attempt, setAttempt] = useState<Attempt>({kind: 'editing'});
  const [readiness, setReadiness] = useState<DetailingFulfillmentTestPaymentReadiness>();
  const requestEpoch = useRef(0);
  const busyRef = useRef(false);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const sessionExpired = useExpiry(session?.expiresAt);
  const quoteExpired = useExpiry(quote?.expiresAt);
  const timesExpired = useExpiry(availability?.expiresAt);
  const held = attempt.kind === 'held' || attempt.kind === 'payment-unknown' ? attempt.hold : undefined;
  const holdExpired = useExpiry(held?.expiresAt);
  const timeZone = availability?.timezone ?? 'UTC';

  useEffect(() => {
    if (!client) return;
    if (previousPaymentUnverified) return () => {
      requestEpoch.current++;
      client.invalidate();
    };
    const controller = new AbortController();
    void client.session(installationId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setSession(result);
      const original = client.operation();
      const confirmation = original.payment ?? original.recovered;
      if (confirmation) setAttempt({kind: 'confirmed', payment: confirmation});
      else if (original.phase !== 'ready') setAttempt({kind: 'existing-request'});
    }).catch(error => {
      if (controller.signal.aborted) return;
      setError(error instanceof DetailingFulfillmentCustomerError && error.code === 'CONFLICT'
        ? 'An earlier request or test payment needs verification. Contact the business before starting another booking.'
        : 'This Detailing link could not be opened. Ask the business for its current booking link.');
    }).finally(() => {
      if (!controller.signal.aborted) setOpening(false);
    });
    return () => {
      controller.abort();
      requestEpoch.current++;
      client.invalidate();
    };
  }, [client, installationId, previousPaymentUnverified]);

  useEffect(() => {
    if (sessionExpired) client?.invalidate();
  }, [sessionExpired, client]);

  useEffect(() => {
    if (attempt.kind === 'saved' || attempt.kind === 'confirmed') receiptHeading.current?.focus();
  }, [attempt.kind]);

  const sessionIsCurrent = () => !!session && Date.parse(session.expiresAt) > Date.now();

  async function perform(
    run: (isCurrent: () => boolean) => Promise<void>,
    failure: string | ((error: unknown) => void),
  ) {
    if (busyRef.current || !sessionIsCurrent()) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const epoch = requestEpoch.current;
    const isCurrent = () => requestEpoch.current === epoch && sessionIsCurrent();
    try {
      await run(isCurrent);
    } catch (error) {
      if (requestEpoch.current === epoch) {
        if (typeof failure === 'string') setError(failure);
        else failure(error);
      }
    } finally {
      if (requestEpoch.current === epoch) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  function changeChoices(next: Selection) {
    if (busyRef.current || attempt.kind !== 'editing') return;
    if (selection.locationId !== next.locationId) setAddress(emptyAddress);
    setSelection(next);
    setRequirement(undefined);
    setQuote(undefined);
    setAvailability(undefined);
    setDate('');
    setSlot('');
    setReview(false);
    setError('');
  }

  function getQuote() {
    if (!client || attempt.kind !== 'editing' || busyRef.current) return;
    setRequirement(undefined);
    setQuote(undefined);
    setAvailability(undefined);
    setSlot('');
    setReview(false);
    void perform(async isCurrent => {
      const locationPolicy = await client.readLocation(selection.locationId);
      if (!isCurrent()) return;
      const result = await client.quote(selection);
      if (isCurrent()) {
        setRequirement(locationPolicy);
        setQuote(result);
      }
    }, 'The location requirements or price could not be verified. Request a fresh quote.');
  }

  function getTimes() {
    if (!client || !date || quoteExpired || attempt.kind !== 'editing' || busyRef.current) return;
    const from = Date.parse(date + 'T00:00:00.000Z');
    if (!Number.isFinite(from)) return;
    setAvailability(undefined);
    setSlot('');
    setReview(false);
    void perform(async isCurrent => {
      const result = await client.availability({
        from: new Date(from).toISOString(),
        to: new Date(from + 86400000).toISOString(),
      });
      if (isCurrent()) setAvailability(result);
    }, 'The available times could not be verified. Check availability again.');
  }

  const addressRequired = requirement?.addressRequired === true;
  const bodyFor = (idempotencyKey: string) => DetailingFulfillmentReservationInput.safeParse({
    schemaVersion: 2,
    idempotencyKey,
    selection,
    customer: {name: customer.name.trim(), email: customer.email.trim()},
    requestedStart: slot,
    ...(addressRequired && {address: addressInput(address)}),
  });
  const canReview = !!quote && !!requirement && !quoteExpired && !timesExpired &&
    !!availability?.slots.some(time => time.start === slot && Date.parse(time.start) > Date.now()) &&
    bodyFor('local-review-validation').success;

  function sendRequest() {
    if (!client || busyRef.current || !sessionIsCurrent()) return;
    const retry = attempt.kind === 'request';
    if (!retry && (attempt.kind !== 'editing' || !review || !canReview)) return;
    const parsed = retry ? {success: true as const, data: attempt.body} : bodyFor(crypto.randomUUID());
    if (!parsed.success) return;
    const body = parsed.data;
    setAttempt({kind: 'request', body});
    void perform(async isCurrent => {
      const result = await client.request(body);
      if (isCurrent()) setAttempt({kind: 'saved', request: result});
    }, error => {
      if (!retry && definitelyUnsent(error) && sessionIsCurrent()) {
        setAttempt({kind: 'editing'});
        setReview(false);
        setError('The request was not accepted. Check the quote, location, and time before trying again.');
      } else {
        setError('The request result could not be verified. Do not start a new request.');
      }
    });
  }

  function reserve() {
    if (!client || (attempt.kind !== 'saved' && attempt.kind !== 'hold-unknown') || busyRef.current || !sessionIsCurrent()) return;
    const retry = attempt.kind === 'hold-unknown';
    const {request} = attempt;
    setAttempt({kind: 'hold-unknown', request});
    void perform(async isCurrent => {
      const result = await client.hold();
      if (isCurrent()) setAttempt({kind: 'held', request, hold: result});
    }, error => {
      if (!retry && definitelyUnsent(error) && sessionIsCurrent()) {
        setAttempt({kind: 'saved', request});
        setError('The time was not reserved. Check with the business if the requested time is no longer available.');
      } else {
        setError('The hold result could not be verified. Do not start another request.');
      }
    });
  }

  function checkPayment() {
    if (!client || attempt.kind !== 'held' || holdExpired || busyRef.current) return;
    setReadiness(undefined);
    void perform(async isCurrent => {
      const result = await client.readiness();
      if (isCurrent() && Date.parse(result.expiresAt) > Date.now()) setReadiness(result);
    }, 'Test payment availability could not be verified. No payment was submitted by this check.');
  }

  async function checkPaymentResult() {
    if (!client || !recovery || recoveryExpired || Date.parse(recovery.expiresAt) <= Date.now() || busyRef.current) return;
    const epoch = requestEpoch.current;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await client.readPaymentRecovery(installationId, recovery);
      if (requestEpoch.current !== epoch) return;
      if (result.status === 'confirmed') {
        clearPaymentAttempt(paymentKey);
        setAttempt({kind: 'confirmed', payment: result});
      } else setError('The test payment is still unverified. Keep this booking and check again.');
    } catch {
      if (requestEpoch.current === epoch) {
        setError('The test payment result could not be checked. Keep this booking and try again.');
      }
    } finally {
      if (requestEpoch.current === epoch) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }

  function pay() {
    if (!client || busyRef.current || !sessionIsCurrent()) return;
    const retry = attempt.kind === 'payment-unknown';
    if (!retry && (attempt.kind !== 'held' || !readiness || Date.parse(attempt.hold.expiresAt) <= Date.now())) return;
    const {request, hold} = attempt;
    void perform(async isCurrent => {
      if (!retry) {
        let prepared: DetailingPaymentRecoveryCredential;
        try {
          prepared = await client.preparePaymentRecovery();
        } catch {
          if (isCurrent()) setError('Test payment recovery could not be prepared. No payment was submitted by this action. Try again.');
          return;
        }
        if (!isCurrent()) return;
        if (!recordPaymentAttempt(paymentKey, prepared)) {
          setError('This tab could not safely keep track of a test payment attempt. No payment was submitted by this action.');
          return;
        }
        setRecovery(prepared);
      }
      setReadiness(undefined);
      setAttempt({kind: 'payment-unknown', request, hold});
      const result = await (retry ? client.retryMockPayment() : client.mockPayment());
      if (isCurrent()) {
        clearPaymentAttempt(paymentKey);
        setAttempt({kind: 'confirmed', payment: result});
      }
    }, error => {
      if (!retry && definitelyUnsent(error) && sessionIsCurrent()) {
        clearPaymentAttempt(paymentKey);
        setAttempt({kind: 'held', request, hold});
        setError('The test payment was not accepted. Verify test payment availability before trying again.');
      } else {
        setError('The test payment result could not be verified. Do not start another booking or test payment.');
      }
    });
  }

  const catalog = session?.render.catalog;
  const formEditable = attempt.kind === 'editing' && !sessionExpired;
  const saved = 'request' in attempt ? attempt.request : undefined;
  const paymentLayout = appearance && (attempt.kind === 'held' || attempt.kind === 'payment-unknown');
  const accent = session ? {'--accent': session.render.publication.presentation.accentColor} : {};
  const availableTimes = timesExpired ? [] : availability?.slots.filter(time => Date.parse(time.start) > Date.now()) ?? [];

  function chooseDate(stamp:string) {
    setDate(stamp);
    setAvailability(undefined);
    setSlot('');
    setReview(false);
  }
  function chooseSlot(stamp:string) {
    setSlot(stamp);
    setReview(false);
  }

  const contents = <>
    <h1 data-v5={appearance?'title':undefined}>{session?.render.publication.name ?? 'Auto Detailing booking'}</h1>
    {previousPaymentUnverified && attempt.kind !== 'confirmed' ? <section aria-label="Check earlier test payment">
      <p role="alert">A previous test payment in this tab needs verification. Keep this booking before starting another.</p>
      {recovery && !recoveryExpired ?
        <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={checkPaymentResult}>Check test payment result</button>
        : <p>The online recovery check is unavailable. Contact the business about the earlier booking.</p>}
    </section> : !client && <p role="alert">{location.protocol === 'https:' ? 'This Detailing service is unavailable.' : 'Open this Detailing form on its published HTTPS site.'}</p>}
    {opening && <p role="status">Opening Detailing form…</p>}
    {error && <p role="alert">{error}</p>}
    {sessionExpired && attempt.kind !== 'confirmed' && <p role="alert">
      Your session expired. {attempt.kind === 'editing' ? 'Open the business’s booking link again.' : 'Check this attempt with the business before starting another.'}
    </p>}
    {catalog && formEditable && <>
      {appearance?<V5ServiceTitle title={catalog.name} description={catalog.description}
        duration={catalog.durationMinutes}/>:<p>{catalog.description}</p>}
      <fieldset disabled={busy} style={{minWidth: 0}}>
        <legend>Your Detailing choices</legend>
        <label data-v5={appearance?'field':undefined}>Detail package
          <select value={selection.packageId} onChange={event => changeChoices({...selection, packageId: event.target.value})}>
            <option value="">Choose a package</option>
            {catalog.packages.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label data-v5={appearance?'field':undefined}>Vehicle type
          <select value={selection.vehicleId} onChange={event => changeChoices({...selection, vehicleId: event.target.value})}>
            <option value="">Choose a vehicle</option>
            {catalog.vehicles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        {catalog.addons.map(item => <label data-v5={appearance?'choice':undefined} key={item.id}>
          <input type="checkbox" checked={selection.addonIds.includes(item.id)} onChange={event => changeChoices({
            ...selection,
            addonIds: event.target.checked ? [...selection.addonIds, item.id] : selection.addonIds.filter(id => id !== item.id),
          })} />{item.name}
        </label>)}
        <label data-v5={appearance?'field':undefined}>Service location
          <select value={selection.locationId} onChange={event => changeChoices({...selection, locationId: event.target.value})}>
            <option value="">Choose a location</option>
            {catalog.locations.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <button data-v5={appearance?'button':undefined} type="button" disabled={!selection.packageId || !selection.vehicleId || !selection.locationId} onClick={getQuote}>Get server quote</button>
      </fieldset>
      {quote && requirement && <>
        <section data-v5={appearance?'summary':undefined} aria-label="Server quote">
          <h2>Server quote</h2>
          <ul>{quote.pricing.lines.map((line, index) => <li key={index}>{line.label}: {formatMoney(line.amount)} × {line.quantity}</li>)}</ul>
          <p data-v5={appearance?'total':undefined}>Total: <strong>{formatMoney(quote.pricing.total)}</strong></p>
          {quoteExpired && <p role="status">The quote expired. Get a fresh server quote to continue.</p>}
        </section>
        {!quoteExpired && <>
          <fieldset disabled={busy} style={{minWidth: 0}}>
            <legend>Schedule</legend>
            <label data-v5={appearance?'field':undefined}>Availability date (UTC)<input type="date" value={date} onChange={event => chooseDate(event.target.value)} /></label>
            {appearance&&<InstalledCalendar value={appearance} date={date} today={new Date().toISOString().slice(0,10)} choose={chooseDate}/>}
            <button data-v5={appearance?'button':undefined} type="button" disabled={!date} onClick={getTimes}>Check availability</button>
            {appearance&&availability&&<InstalledSlots slots={availableTimes} selected={slot} choose={chooseSlot}
              format={stamp=>formatTime(stamp,timeZone)}/>}
            {availability && (availableTimes.length > 0 ? <label data-v5={appearance?'field':undefined}>Available time ({timeZone})
              <select value={slot} onChange={event => chooseSlot(event.target.value)}>
                <option value="">Choose a time</option>
                {availableTimes.map(time => <option key={time.start} value={time.start}>{formatTime(time.start, timeZone)}</option>)}
              </select>
            </label> : <p role="status">{timesExpired ? 'Availability expired. Check availability again.' : 'No available times for this date.'}</p>)}
          </fieldset>
          <fieldset disabled={busy} style={{minWidth: 0}}>
            <legend>Customer information</legend>
            <label data-v5={appearance?'field':undefined}>Your name<input autoComplete="name" required maxLength={200} value={customer.name} onChange={event => {
              setCustomer({...customer, name: event.target.value});
              setReview(false);
            }} /></label>
            <label data-v5={appearance?'field':undefined}>Email<input type="email" autoComplete="email" required maxLength={254} value={customer.email} onChange={event => {
              setCustomer({...customer, email: event.target.value});
              setReview(false);
            }} /></label>
          </fieldset>
          {addressRequired ? <fieldset disabled={busy} style={{minWidth: 0}}>
            <legend>Mobile service address</legend>
            {([
              ['line1', 'Street address', 'address-line1', 300, true],
              ['line2', 'Apartment or unit', 'address-line2', 300, false],
              ['city', 'City', 'address-level2', 100, true],
              ['region', 'State or region', 'address-level1', 100, false],
              ['postalCode', 'Postal code', 'postal-code', 30, false],
              ['country', 'Two-letter country code', 'country', 2, true],
            ] as const).map(([key, label, autoComplete, maxLength, required]) => <label data-v5={appearance?'field':undefined} key={key}>{label}
              <input autoComplete={'section-service ' + autoComplete} required={required} maxLength={maxLength} value={address[key]} onChange={event => {
                setAddress({...address, [key]: event.target.value});
                setReview(false);
              }} />
            </label>)}
          </fieldset> : <p>Bring the vehicle to the business for this appointment.</p>}
          <button data-v5={appearance?'button':undefined} type="button" disabled={busy || !canReview} onClick={() => setReview(true)}>Review request</button>
          {review && canReview && <section data-v5={appearance?'summary':undefined} aria-label="Review request">
            <h2>Review your request</h2>
            <p>{customer.name.trim()} · {customer.email.trim()}</p>
            <p>{catalog.packages.find(item => item.id === selection.packageId)?.label} · {catalog.vehicles.find(item => item.id === selection.vehicleId)?.label}</p>
            <p>Add-ons: {catalog.addons.filter(item => selection.addonIds.includes(item.id)).map(item => item.name).join(', ') || 'None'}</p>
            <p>Location: {catalog.locations.find(item => item.id === selection.locationId)?.label}</p>
            {addressRequired && <p>{Object.values(address).map(value => value.trim()).filter(Boolean).join(', ')}</p>}
            <p>Requested time: {formatTime(slot, timeZone)} ({timeZone})</p>
            <p>Server total: {formatMoney(quote.pricing.total)}</p>
            <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={sendRequest}>Send unconfirmed request</button>
          </section>}
        </>}
      </>}
    </>}
    {attempt.kind === 'request' && <section>
      <h2>{busy ? 'Sending your request…' : 'Request result unverified'}</h2>
      {!busy && <><p>Do not start a new request. Only this exact request can be retried in the current session.</p>
        {!sessionExpired && <button data-v5={appearance?'button':undefined} type="button" onClick={sendRequest}>Retry the same request</button>}
      </>}
    </section>}
    {attempt.kind === 'existing-request' && <p role="alert">A request was already attempted in this session. Check it with the business before starting another.</p>}
    {saved && <section data-v5={appearance?paymentLayout?'checkout':'summary':undefined} aria-label="Saved request">
      <InstalledPanel part={paymentLayout?'summary':undefined}>
      <h2 ref={receiptHeading} tabIndex={-1}>{attempt.kind === 'payment-unknown' ? 'Saved request' : 'Request saved, unconfirmed'}</h2>
      <p>Reference: <strong>{saved.reference}</strong></p>
      <p>Requested time: {formatTime(saved.slot.start, timeZone)} ({timeZone})</p>
      <p data-v5={appearance?'total':undefined}>Server total: <strong>{formatMoney(saved.pricing.total)}</strong></p>
      </InstalledPanel>
      {attempt.kind === 'hold-unknown' && <p role="status">{busy ? 'Verifying the reservation…' : 'The hold result is unverified.'}</p>}
      {(attempt.kind === 'saved' || attempt.kind === 'hold-unknown') && !sessionExpired &&
        <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={reserve}>{attempt.kind === 'hold-unknown' ? 'Retry the same reservation' : 'Reserve requested time'}</button>}
      {attempt.kind === 'held' && <InstalledPanel part={paymentLayout?'payment':undefined}>
        <p role="status">{holdExpired ? 'The temporary reservation expired.' : sessionExpired
          ? 'The reservation status cannot be verified after session expiry.'
          : 'Time temporarily reserved until ' + formatTime(attempt.hold.expiresAt, timeZone) + ' (' + timeZone + ').'}</p>
        {!holdExpired && !sessionExpired && <>
          <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={checkPayment}>Check test payment availability</button>
          {readiness && <>
            <p>Test mode. No real payment will be taken.</p>
            <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={pay}>Complete test payment</button>
          </>}
        </>}
      </InstalledPanel>}
      {attempt.kind === 'payment-unknown' && <section data-v5={paymentLayout?'payment':undefined} aria-label="Test payment status">
        <h3>{busy ? 'Verifying test payment…' : 'Test payment result unverified'}</h3>
        <p>Keep this booking and your reference while the result is unverified. If the online check expires, contact the business.</p>
        {recovery && !recoveryExpired && <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={checkPaymentResult}>Check test payment result</button>}
        {!sessionExpired && <button data-v5={appearance?'button':undefined} type="button" disabled={busy} onClick={pay}>Retry this same test payment</button>}
      </section>}
    </section>}
    {attempt.kind === 'confirmed' && <section data-v5={appearance?'summary':undefined} aria-label="Verified test confirmation">
      <h2 ref={receiptHeading} tabIndex={-1}>Booking confirmed (test)</h2>
      <p>Reference: <strong>{attempt.payment.reference}</strong></p>
      <p>Scheduled time: {formatTime(attempt.payment.slot.start, timeZone)} ({timeZone})</p>
      <p>Test total: <strong>{formatMoney(attempt.payment.total)}</strong></p>
      <p>No real payment was taken.</p>
    </section>}
    {busy && attempt.kind !== 'request' && attempt.kind !== 'payment-unknown' && <p role="status">Checking with the booking server…</p>}
  </>;
  if(appearance && (session||previousPaymentUnverified||attempt.kind==='confirmed')) {
    // Several controls can coexist in one view. Report the current phase
    // rather than counting the server operations as separate screens.
    const phase=attempt.kind==='confirmed'?'Confirmation':
      previousPaymentUnverified||attempt.kind==='payment-unknown'?'Verify test payment':
      sessionExpired?'Session expired':attempt.kind==='held'?holdExpired?'Reservation expired':'Test payment':
      saved?'Reservation':attempt.kind!=='editing'?'Request status':review&&canReview?'Review':
      !quote?'Service selection':quoteExpired?'Refresh quote':slot?'Customer information':'Scheduling';
    return <InstalledFrame value={appearance} index={0} phaseText={phase}
      steps={[{id:'detailing',kind:'service',label:'Detailing'}]}>
      {contents}
    </InstalledFrame>;
  }
  return <div className="checkout-root"><main className="checkout-card detailing-fulfillment detailing-cards" data-layout={session?.render.publication.presentation.layout} style={{minWidth: 0, overflowWrap: 'anywhere', ...accent} as CSSProperties}>
    {contents}
  </main></div>;
}
