import {z} from 'zod';
import {
  DetailingAvailabilityQuery, DetailingFulfillmentAvailabilityReceipt, DetailingFulfillmentHoldReceipt,
  DetailingFulfillmentQuoteReceipt, DetailingFulfillmentRequestReceipt, DetailingFulfillmentReservationInput,
  DetailingFulfillmentSelection, DetailingFulfillmentTestPaymentReadiness, DetailingFulfillmentTestPaymentReceipt,
  DetailingFulfillmentPaymentRecoveryReceipt, DetailingFulfillmentPaymentRecoveryStatus, DetailingFulfillmentRecoveryToken,
  detailingFulfillmentSelectionMatches,
} from '@lumin/contracts';
import {DetailingFulfillmentSession, DetailingLocationAddressRequirement} from '@lumin/workflow';
import {DetailingCustomerError} from './detailing-customer';

type Delivery = 'not_sent'|'rejected'|'unverified';
export class DetailingFulfillmentCustomerError extends DetailingCustomerError {
  constructor(code: string, readonly delivery: Delivery) { super(code, delivery !== 'unverified'); }
}
const failure = z.object({
  ok: z.literal(false),
  code: z.enum(['INVALID_REQUEST','UNAUTHENTICATED','FORBIDDEN','CONFLICT','NOT_AVAILABLE','UNSUPPORTED_CONFIG','INTERNAL_ERROR','RATE_LIMITED']),
  delivery: z.enum(['not_sent','rejected','unverified']).optional(),
}).strict();
const statuses = {INVALID_REQUEST:400, UNAUTHENTICATED:401, FORBIDDEN:403, CONFLICT:409, NOT_AVAILABLE:404,
  UNSUPPORTED_CONFIG:422, INTERNAL_ERROR:500, RATE_LIMITED:429} as const;
const installationPath = '/api/detailing-fulfillment-installations/';
const sessionPath = '/api/detailing-fulfillment-flow-sessions/';
const id = DetailingFulfillmentSession.shape.installationId;
const locationKey = DetailingFulfillmentSelection.shape.locationId;
const valid = (expiresAt: string) => Date.parse(expiresAt) > Date.now();
const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]));
}
function fail(code: string, delivery: Delivery = 'not_sent'): never {
  throw new DetailingFulfillmentCustomerError(code, delivery);
}
function requireInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fail('INVALID_REQUEST');
}

export type DetailingPaymentRecoveryCredential = DetailingFulfillmentPaymentRecoveryReceipt & {recoveryToken: string};
const RecoveryCredential = z.strictObject({
  ...DetailingFulfillmentPaymentRecoveryReceipt.shape,
  recoveryToken: DetailingFulfillmentRecoveryToken,
}).refine(({recoveryToken: _token, ...receipt}) => DetailingFulfillmentPaymentRecoveryReceipt.safeParse(receipt).success);

export function parseDetailingPaymentRecoveryCredential(value: unknown): DetailingPaymentRecoveryCredential | undefined {
  const parsed = RecoveryCredential.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

async function recoveryClaim() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const token = 'dvr_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return {token, digest: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')};
}

type Context = {
  session: DetailingFulfillmentSession;
  location?: DetailingLocationAddressRequirement;
  quote?: DetailingFulfillmentQuoteReceipt;
  availability?: DetailingFulfillmentAvailabilityReceipt;
};
type Phase = 'request_pending'|'request_unknown'|'saved'|'hold_pending'|'hold_unknown'|'held'|
  'readiness_pending'|'payment_ready'|'payment_pending'|'payment_unknown'|'confirmed';
type Attempt = {
  base: string;
  context: Context;
  body: DetailingFulfillmentReservationInput;
  phase: Phase;
  owner: symbol;
  request?: DetailingFulfillmentRequestReceipt;
  hold?: DetailingFulfillmentHoldReceipt;
  readiness?: DetailingFulfillmentTestPaymentReadiness;
  payment?: DetailingFulfillmentTestPaymentReceipt;
  recovered?: Extract<DetailingFulfillmentPaymentRecoveryStatus,{status:'confirmed'}>;
  recoveryClaim?: Awaited<ReturnType<typeof recoveryClaim>>;
  recoveryPreparing?: boolean;
};
export type DetailingFulfillmentCustomerOperation = {phase: 'ready'|Phase} &
  Partial<Pick<Attempt, 'request'|'hold'|'readiness'|'payment'|'recovered'>>;
// Preserve any exact attempt through component remount, in page memory only.
const attempts = new Map<string, Attempt>();
const pending = (attempt: Attempt) => attempt.phase.endsWith('_pending');

/** A distinct V2 capability. The bearer and original customer input stay in page memory. */
export function createDetailingFulfillmentCustomerClient(base: string, localHarness = false, fetcher: typeof fetch = fetch) {
  let endpoint: URL;
  try { endpoint = new URL(base); } catch { return fail('INVALID_REQUEST'); }
  const loopback = localHarness && endpoint.protocol === 'http:' && ['localhost','127.0.0.1'].includes(endpoint.hostname);
  if (endpoint.origin !== base || !(endpoint.protocol === 'https:' || loopback)) return fail('INVALID_REQUEST');
  const owner = Symbol();
  let context: Context|undefined;
  let generation = 0;
  let readRevision = 0;

  function current() {
    if (!context || !valid(context.session.expiresAt)) return fail('UNAUTHENTICATED');
    const attempt = attempts.get(context.session.installationId);
    if (attempt && attempt.owner !== owner) return fail('CONFLICT');
    return context;
  }
  function checkContext(c: Context, delivery: Delivery = 'rejected') {
    if (context !== c || !valid(c.session.expiresAt) ||
        (attempts.has(c.session.installationId) && attempts.get(c.session.installationId)?.owner !== owner)) {
      fail('UNAUTHENTICATED', delivery);
    }
  }
  function checkScope(data: {installationId:string;versionId:string;serviceId:string}, c: Context, delivery: Delivery) {
    if (data.installationId !== c.session.installationId || data.versionId !== c.session.render.versionId ||
        data.serviceId !== c.session.render.serviceId) fail('INTERNAL_ERROR', delivery);
  }
  function checkRead(data: {installationId:string;versionId:string;serviceId:string;expiresAt:string}, c: Context, revision: number) {
    checkContext(c);
    if (revision !== readRevision) fail('CONFLICT');
    checkScope(data, c, 'rejected');
    if (!valid(data.expiresAt) || Date.parse(data.expiresAt) !== Date.parse(c.session.expiresAt)) fail('INTERNAL_ERROR', 'rejected');
  }
  function checkEffects(receipt: {installationId:string;versionId:string;serviceId:string;bookingId:string;slot:{start:string;end:string}},
    a: Attempt, delivery: Delivery) {
    checkContext(a.context, delivery);
    checkScope(receipt, a.context, delivery);
    const slot = a.context.availability?.slots.find(slot => slot.start === a.body.requestedStart);
    if (!slot || receipt.slot.start !== slot.start || receipt.slot.end !== slot.end ||
        (a.request && receipt.bookingId !== a.request.bookingId)) fail('INTERNAL_ERROR', delivery);
  }
  async function call<T>(path: string, schema: z.ZodType<T>, body: unknown, token: string|undefined, signal: AbortSignal|undefined, write = false) {
    if (signal?.aborted) return fail('INVALID_REQUEST');
    const at = generation;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once:true});
    const deadline = setTimeout(abort, 12_000);
    const unknown: Delivery = write ? 'unverified' : 'rejected';
    let response: Response;
    let value: unknown;
    try {
      response = await fetcher(base+path, {
        method: body === undefined ? 'GET' : 'POST', credentials:'omit', cache:'no-store', redirect:'error',
        referrerPolicy:'no-referrer', signal:controller.signal,
        headers: {...(body === undefined ? {} : {'Content-Type':'application/json'}),...(token ? {Authorization:'Bearer '+token} : {})},
        ...(body === undefined ? {} : {body:JSON.stringify(body)}),
      });
      value = await response.json();
    } catch {
      return fail('INTERNAL_ERROR', unknown);
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', abort);
    }
    if (at !== generation || controller.signal.aborted) return fail('UNAUTHENTICATED', unknown);
    const rejected = failure.safeParse(value);
    if (rejected.success && response.status === statuses[rejected.data.code]) {
      const delivery = rejected.data.delivery ?? (response.status >= 500 ? unknown : 'rejected');
      return fail(rejected.data.code, delivery);
    }
    const result = z.object({ok:z.literal(true),data:schema}).strict().safeParse(value);
    if (response.status !== 200 || response.redirected || !result.success) return fail('INTERNAL_ERROR', unknown);
    return result.data.data;
  }
  function activeAttempt() {
    const c = current();
    const attempt = attempts.get(c.session.installationId);
    if (!attempt || pending(attempt)) return fail('CONFLICT');
    return attempt;
  }
  function readContext() {
    const c = current();
    if (attempts.has(c.session.installationId)) return fail('CONFLICT');
    return c;
  }
  async function executePayment(retry: boolean, signal?: AbortSignal) {
    const a = activeAttempt(), c = a.context;
    const allowed = retry ? a.phase === 'payment_unknown' : a.phase === 'payment_ready' && !!a.readiness && valid(a.readiness.expiresAt);
    if (!allowed || !a.request || !a.hold || signal?.aborted) return fail('CONFLICT');
    a.phase = 'payment_pending';
    a.readiness = undefined;
    try {
      const receipt = await call(sessionPath+'mock-payment', DetailingFulfillmentTestPaymentReceipt,
        a.body, c.session.sessionToken, signal, true);
      checkEffects(receipt, a, 'unverified');
      if (receipt.holdId !== a.hold.holdId || receipt.reference !== a.request.reference ||
          !same(receipt.total, a.request.pricing.total)) return fail('INTERNAL_ERROR','unverified');
      a.payment = structuredClone(receipt);
      a.phase = 'confirmed';
      return receipt;
    } catch (error) {
      a.phase = retry || !(error instanceof DetailingFulfillmentCustomerError) || error.delivery === 'unverified' ? 'payment_unknown' : 'held';
      throw error;
    }
  }

  return {
    async preparePaymentRecovery(signal?: AbortSignal): Promise<DetailingPaymentRecoveryCredential> {
      const a = activeAttempt(), c = a.context;
      if (a.phase !== 'payment_ready' || !a.request || !a.hold || !a.readiness ||
          !valid(a.readiness.expiresAt) || signal?.aborted || a.recoveryPreparing) return fail('CONFLICT');
      a.recoveryPreparing = true;
      try {
        a.recoveryClaim ??= await recoveryClaim();
        checkContext(c);
        const {token, digest} = a.recoveryClaim;
        const proof = await call(installationPath+c.session.installationId+'/payment-recovery',
          DetailingFulfillmentPaymentRecoveryReceipt, {recoveryDigest:digest}, c.session.sessionToken, signal);
        checkContext(c);
        checkScope(proof, c, 'rejected');
        if (Date.parse(proof.sessionExpiresAt) !== Date.parse(c.session.expiresAt) ||
            !valid(a.readiness.expiresAt) || !valid(proof.expiresAt)) return fail('CONFLICT');
        return {...proof, recoveryToken:token};
      } finally {
        a.recoveryPreparing = false;
      }
    },
    async readPaymentRecovery(installation: string, retained: unknown, signal?: AbortSignal) {
      const installationId = requireInput(id, installation);
      const proof = parseDetailingPaymentRecoveryCredential(retained);
      if (!proof || proof.installationId !== installationId || !valid(proof.expiresAt) ||
          Date.parse(proof.expiresAt) > Date.now()+2_701_000) return fail('NOT_AVAILABLE');
      const result = await call(installationPath+installationId+'/payment-recovery',
        DetailingFulfillmentPaymentRecoveryStatus, undefined, proof.recoveryToken, signal);
      if (!valid(proof.expiresAt)) return fail('NOT_AVAILABLE');
      if (result.status === 'confirmed') {
        if (result.installationId !== installationId || result.versionId !== proof.versionId ||
            result.serviceId !== proof.serviceId) return fail('INTERNAL_ERROR');
        const original = attempts.get(installationId);
        if (original?.phase === 'payment_unknown' && original.base === base &&
            original.recoveryClaim?.token === proof.recoveryToken) {
          if (!original.request || result.reference !== original.request.reference ||
              !same(result.total, original.request.pricing.total) || !same(result.slot, original.request.slot)) {
            return fail('INTERNAL_ERROR');
          }
          original.recovered = structuredClone(result);
          original.phase = 'confirmed';
        }
      }
      return result;
    },
    invalidate() { generation++; readRevision++; context = undefined; },
    operation(): DetailingFulfillmentCustomerOperation {
      const a = context && attempts.get(context.session.installationId);
      if (!a || a.owner !== owner) return {phase:'ready'};
      return structuredClone({phase:a.phase, request:a.request, hold:a.hold, readiness:a.readiness, payment:a.payment, recovered:a.recovered});
    },
    clearSelection() {
      const c = readContext();
      readRevision++; c.location = undefined; c.quote = undefined; c.availability = undefined;
    },
    clearAvailability() { const c = readContext(); readRevision++; c.availability = undefined; },
    async session(installation: string, signal?: AbortSignal) {
      const installationId = requireInput(id, installation);
      const uncertainPayment = [...attempts.values()].find(attempt=>attempt.phase === 'payment_pending' || attempt.phase === 'payment_unknown');
      if (uncertainPayment && (uncertainPayment.base !== base || uncertainPayment.context.session.installationId !== installationId)) {
        return fail('CONFLICT');
      }
      const prior = attempts.get(installationId);
      const at = ++generation;
      readRevision++;
      context = undefined;
      if (prior && (prior.base !== base || pending(prior))) return fail('CONFLICT');
      const session = prior?.context.session ?? await call(installationPath+installationId+'/sessions',
        DetailingFulfillmentSession, {}, undefined, signal);
      if (at !== generation || signal?.aborted || !valid(session.expiresAt)) return fail('UNAUTHENTICATED');
      if (session.installationId !== installationId || !session.render.catalog.locations.length ||
          Date.parse(session.expiresAt) > Date.now()+901_000) return fail('INTERNAL_ERROR','rejected');
      context = prior?.context ?? {session:structuredClone(session)};
      if (prior) prior.owner = owner;
      const {sessionToken, ...display} = session;
      return structuredClone(display);
    },
    async readLocation(locationId: string, signal?: AbortSignal) {
      const c = readContext(), location = requireInput(locationKey, locationId);
      if (!c.session.render.catalog.locations.some(item => item.id === location)) return fail('INVALID_REQUEST');
      const revision = ++readRevision;
      c.location = undefined; c.quote = undefined; c.availability = undefined;
      const proof = await call(sessionPath+'location?'+new URLSearchParams({locationId:location}), DetailingLocationAddressRequirement,
        undefined, c.session.sessionToken, signal);
      checkRead(proof,c,revision);
      if (proof.locationId !== location) return fail('INTERNAL_ERROR','rejected');
      c.location = structuredClone(proof);
      return proof;
    },
    async quote(input: DetailingFulfillmentSelection, signal?: AbortSignal) {
      const c = readContext(), selection = requireInput(DetailingFulfillmentSelection,input);
      if (c.location?.locationId !== selection.locationId) return fail('INVALID_REQUEST');
      const revision = ++readRevision;
      c.quote = undefined; c.availability = undefined;
      const quote = await call(sessionPath+'quote', DetailingFulfillmentQuoteReceipt, selection, c.session.sessionToken, signal);
      checkRead(quote,c,revision);
      if (!detailingFulfillmentSelectionMatches(quote.selection,selection) ||
          quote.pricing.total.currency !== c.session.render.catalog.currency) return fail('INTERNAL_ERROR','rejected');
      c.quote = structuredClone(quote);
      return quote;
    },
    async availability(input: DetailingAvailabilityQuery, signal?: AbortSignal) {
      const c = readContext(), range = requireInput(DetailingAvailabilityQuery,input);
      if (!c.quote) return fail('INVALID_REQUEST');
      const revision = ++readRevision;
      const locationId = c.quote.selection.locationId;
      c.availability = undefined;
      const receipt = await call(sessionPath+'availability?'+new URLSearchParams({locationId,...range}),
        DetailingFulfillmentAvailabilityReceipt, undefined, c.session.sessionToken, signal);
      checkRead(receipt,c,revision);
      if (receipt.locationId !== locationId || receipt.durationMinutes !== c.session.render.catalog.durationMinutes ||
          receipt.slots.some(slot=>slot.start<range.from||slot.end>range.to)) return fail('INTERNAL_ERROR','rejected');
      c.availability = structuredClone(receipt);
      return receipt;
    },
    async request(input: DetailingFulfillmentReservationInput, signal?: AbortSignal) {
      const c = current(), body = requireInput(DetailingFulfillmentReservationInput,input);
      if (signal?.aborted) return fail('INVALID_REQUEST');
      let a = attempts.get(c.session.installationId);
      const recovering = !!a;
      if (a) {
        if (a.phase !== 'request_unknown' || !same(body, a.body)) return fail('CONFLICT');
      } else {
        if (!c.quote || !c.location || c.location.addressRequired !== !!body.address ||
            !detailingFulfillmentSelectionMatches(body.selection,c.quote.selection) ||
            !c.availability?.slots.some(slot=>slot.start===body.requestedStart&&valid(slot.start))) return fail('INVALID_REQUEST');
        a = {base, context:c, body:structuredClone(body), phase:'request_pending', owner};
        attempts.set(c.session.installationId,a);
      }
      a.phase = 'request_pending';
      try {
        const receipt = await call(sessionPath+'request', DetailingFulfillmentRequestReceipt, a.body, c.session.sessionToken, signal, true);
        checkEffects(receipt,a,'unverified');
        if (!detailingFulfillmentSelectionMatches(receipt.selection,a.body.selection) ||
            !same(receipt.pricing,c.quote?.pricing)) return fail('INTERNAL_ERROR','unverified');
        a.request=structuredClone(receipt); a.phase='saved'; return receipt;
      } catch(error) {
        a.phase = 'request_unknown';
        if (!recovering && error instanceof DetailingFulfillmentCustomerError && error.delivery !== 'unverified') {
          attempts.delete(c.session.installationId);
        }
        throw error;
      }
    },
    async hold(signal?: AbortSignal) {
      const a = activeAttempt(), c = a.context;
      if (!['saved','hold_unknown'].includes(a.phase) || !a.request || signal?.aborted) return fail('CONFLICT');
      const recovering = a.phase === 'hold_unknown';
      a.phase='hold_pending';
      try {
        const receipt = await call(sessionPath+'hold', DetailingFulfillmentHoldReceipt, a.body, c.session.sessionToken, signal,true);
        checkEffects(receipt,a,'unverified');
        if (!valid(receipt.expiresAt) || Date.parse(receipt.expiresAt) > Date.parse(c.session.expiresAt)) {
          return fail('INTERNAL_ERROR','unverified');
        }
        a.hold=structuredClone(receipt); a.phase='held'; return receipt;
      } catch(error) {
        a.phase = recovering || !(error instanceof DetailingFulfillmentCustomerError) || error.delivery === 'unverified' ? 'hold_unknown':'saved';
        throw error;
      }
    },
    async readiness(signal?: AbortSignal) {
      const a = activeAttempt(), c = a.context;
      if (!['held','payment_ready'].includes(a.phase) || !a.request || !a.hold || !valid(a.hold.expiresAt) || signal?.aborted) return fail('CONFLICT');
      a.phase='readiness_pending'; a.readiness=undefined;
      try {
        const result = await call(sessionPath+'payment-readiness', DetailingFulfillmentTestPaymentReadiness, a.body, c.session.sessionToken, signal);
        checkEffects(result,a,'rejected');
        if (result.holdId !== a.hold.holdId || result.expiresAt !== a.hold.expiresAt || !valid(result.expiresAt) ||
            !same(result.total,a.request.pricing.total)) return fail('INTERNAL_ERROR','rejected');
        a.readiness=structuredClone(result); a.phase='payment_ready'; return result;
      } catch(error) { a.phase='held'; throw error; }
    },
    mockPayment(signal?: AbortSignal) { return executePayment(false,signal); },
    retryMockPayment(signal?: AbortSignal) { return executePayment(true,signal); },
  };
}
