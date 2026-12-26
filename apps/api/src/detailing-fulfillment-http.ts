import type {IncomingMessage} from 'node:http';
import type {Pool} from 'pg';
import {z} from 'zod';
import {
  DetailingAvailabilityQuery, DetailingFulfillmentAvailabilityReceipt, DetailingFulfillmentHoldReceipt,
  DetailingFulfillmentQuoteReceipt, DetailingFulfillmentRequestReceipt, DetailingFulfillmentReservationInput,
  DetailingFulfillmentSelection, DetailingFulfillmentTestPaymentReadiness, DetailingFulfillmentTestPaymentReceipt,
  DetailingFulfillmentRecoveryToken, PrepareDetailingFulfillmentPaymentRecovery, detailingFulfillmentSelectionMatches,
} from '@lumin/contracts';
import {DetailingFulfillmentSession, DetailingFulfillmentSessionToken, DetailingLocationAddressRequirement} from '@lumin/workflow';
import {createDetailingFulfillmentHoldApi} from './detailing-fulfillment-hold';
import {createDetailingFulfillmentOfferApi} from './detailing-fulfillment-offer';
import {createDetailingFulfillmentPaymentRecovery} from './detailing-fulfillment-payment-recovery';
import {createDetailingFulfillmentTestPaymentReadiness} from './detailing-fulfillment-payment-readiness';
import {createDetailingFulfillmentReservationApi} from './detailing-fulfillment-reservation';
import {createDetailingFulfillmentSessionApi} from './detailing-fulfillment-session';
import {createDetailingFulfillmentTestPayment} from './detailing-fulfillment-test-payment';
import {mockPaymentsEnabled} from './mock-payment';
import {FlowError} from './repository';

const installationPath = '/api/detailing-fulfillment-installations/';
const sessionPath = '/api/detailing-fulfillment-flow-sessions/';
export const isDetailingFulfillmentPath = (path: string) => path.startsWith(installationPath) || path.startsWith(sessionPath);

export function detailingFulfillmentCustomerEnabled(env: Record<string, string|undefined>) {
  return env.BOOKING_LUMIN_ENV === 'staging' && env.BOOKING_LUMIN_DETAILING_FULFILLMENT === '1' &&
    env.BOOKING_LUMIN_DETAILING_PUBLICATION === '1' && mockPaymentsEnabled(env);
}

export function createDetailingFulfillmentCustomerApi(pool: Pool, origins: readonly string[], env: Record<string, string|undefined>) {
  if (!detailingFulfillmentCustomerEnabled(env)) throw new FlowError('UNSUPPORTED_CONFIG');
  const sessions = createDetailingFulfillmentSessionApi(pool, origins);
  const offers = createDetailingFulfillmentOfferApi(pool, origins);
  const requests = createDetailingFulfillmentReservationApi(pool, origins);
  const holds = createDetailingFulfillmentHoldApi(pool, origins);
  return {
    ...sessions, ...offers, request: requests.request, hold: holds.hold,
    readiness: createDetailingFulfillmentTestPaymentReadiness(pool, origins, env),
    mockPayment: createDetailingFulfillmentTestPayment(pool, origins, env),
    paymentRecovery: createDetailingFulfillmentPaymentRecovery(pool, origins),
  };
}
export type DetailingFulfillmentCustomerApi = ReturnType<typeof createDetailingFulfillmentCustomerApi>;

const noBody = (req: IncomingMessage) => req.headers['transfer-encoding'] === undefined &&
  (req.headers['content-length'] === undefined || req.headers['content-length'] === '0');
const exactQuery = (url: URL, names: readonly string[]) =>
  [...url.searchParams.keys()].length === names.length && names.every(name => url.searchParams.getAll(name).length === 1);
const locationKey = DetailingFulfillmentSelection.shape.locationId;
const empty = z.object({}).strict();

function output<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new FlowError('INTERNAL_ERROR');
  return parsed.data;
}

export async function handleDetailingFulfillmentCustomer(
  api: DetailingFulfillmentCustomerApi|undefined, req: IncomingMessage, url: URL,
  origin: string, readBearer: () => string, readBody: () => Promise<unknown>,
) {
  if (!api) throw new FlowError('UNSUPPORTED_CONFIG');
  if (url.pathname.startsWith(installationPath)) {
    const recovery = url.pathname.slice(installationPath.length).match(/^([^/]+)\/payment-recovery$/);
    if (recovery) {
      if (req.url?.includes('?')) throw new FlowError('INVALID_REQUEST');
      const id = DetailingFulfillmentSession.shape.installationId.parse(recovery[1]);
      if (req.method === 'POST') {
        const token = readBearer();
        if (!DetailingFulfillmentSessionToken.safeParse(token).success) throw new FlowError('UNAUTHENTICATED');
        const {recoveryDigest} = PrepareDetailingFulfillmentPaymentRecovery.parse(await readBody());
        return api.paymentRecovery.prepare(token, id, origin, recoveryDigest);
      }
      if (req.method !== 'GET' || !noBody(req)) throw new FlowError('INVALID_REQUEST');
      const token = readBearer();
      if (!DetailingFulfillmentRecoveryToken.safeParse(token).success) throw new FlowError('UNAUTHENTICATED');
      return api.paymentRecovery.read(token, id, origin);
    }
    const session = url.pathname.slice(installationPath.length).match(/^([^/]+)\/sessions$/);
    if (!session || req.method !== 'POST') throw new FlowError('NOT_AVAILABLE');
    if (req.url?.includes('?')) throw new FlowError('INVALID_REQUEST');
    const id = DetailingFulfillmentSession.shape.installationId.parse(session[1]);
    empty.parse(await readBody());
    const receipt = output(DetailingFulfillmentSession, await api.issue(id, origin));
    if (receipt.installationId !== id) throw new FlowError('INTERNAL_ERROR');
    return receipt;
  }
  const operation = url.pathname.slice(sessionPath.length);
  const token = readBearer();
  if (!DetailingFulfillmentSessionToken.safeParse(token).success) throw new FlowError('UNAUTHENTICATED');
  if (operation === 'location' || operation === 'availability') {
    if (req.method !== 'GET' || !noBody(req)) throw new FlowError('INVALID_REQUEST');
    const keys = operation === 'location' ? ['locationId'] : ['locationId','from','to'];
    if (!exactQuery(url, keys)) throw new FlowError('INVALID_REQUEST');
    const location = locationKey.parse(url.searchParams.get('locationId'));
    if (operation === 'location') {
      const result = output(DetailingLocationAddressRequirement, await api.readLocation(token, location, origin));
      if (result.locationId !== location) throw new FlowError('INTERNAL_ERROR');
      return result;
    }
    const query = DetailingAvailabilityQuery.parse({from: url.searchParams.get('from'), to: url.searchParams.get('to')});
    const result = output(DetailingFulfillmentAvailabilityReceipt, await api.availability(token, origin, location, query));
    if (result.locationId !== location || result.slots.some(slot => slot.start < query.from || slot.end > query.to)) {
      throw new FlowError('INTERNAL_ERROR');
    }
    return result;
  }
  if (!['quote','request','hold','payment-readiness','mock-payment'].includes(operation)) throw new FlowError('NOT_AVAILABLE');
  if (req.method !== 'POST' || req.url?.includes('?')) throw new FlowError('INVALID_REQUEST');
  const body = await readBody();
  if (operation === 'quote') {
    const selection = DetailingFulfillmentSelection.parse(body);
    const result = output(DetailingFulfillmentQuoteReceipt, await api.quote(token, origin, selection));
    if (!detailingFulfillmentSelectionMatches(result.selection, selection)) throw new FlowError('INTERNAL_ERROR');
    return result;
  }
  const draft = DetailingFulfillmentReservationInput.parse(body);
  const receipt = operation === 'request' ? output(DetailingFulfillmentRequestReceipt, await api.request(token, origin, draft)) :
    operation === 'hold' ? output(DetailingFulfillmentHoldReceipt, await api.hold(token, origin, draft)) :
    operation === 'payment-readiness' ? output(DetailingFulfillmentTestPaymentReadiness, await api.readiness(token, origin, draft)) :
    output(DetailingFulfillmentTestPaymentReceipt, await api.mockPayment(token, origin, draft));
  if (receipt.slot.start !== draft.requestedStart ||
      ('selection' in receipt && !detailingFulfillmentSelectionMatches(receipt.selection, draft.selection))) throw new FlowError('INTERNAL_ERROR');
  return receipt;
}
