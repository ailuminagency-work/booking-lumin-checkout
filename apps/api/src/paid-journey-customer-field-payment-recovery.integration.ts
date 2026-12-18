import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {z} from 'zod';
import {PaidJourneyCustomerFieldPaymentRecoveryReceipt, PaidJourneyCustomerFieldPaymentStatus} from '@lumin/workflow';
import {createFlowHttpServer, tokenHash} from './http';
import {housekeeping, housekeepingForm, startHousekeepingFixture} from './housekeeping-persisted-fixture';
import {PaidJourneyCustomerFieldAvailabilityReceipt} from './paid-journey-customer-field-availability';
import {PaidJourneyCustomerFieldHoldReceipt} from './paid-journey-customer-field-hold';
import {PaidJourneyCustomerFieldMockPaymentReceipt} from './paid-journey-customer-field-payment';
import {createPaidJourneyCustomerFieldPaymentRecoveryApi} from './paid-journey-customer-field-payment-recovery';
import {PaidJourneyCustomerFieldDraftReceipt} from './paid-journey-customer-field-draft';
import {PaidJourneyCustomerFieldPublicationReceipt} from './paid-journey-customer-field-publication';
import {PaidJourneyCustomerFieldSessionResult} from './paid-journey-customer-field-session';
import {createFlowRepository} from './repository';

const fixture = await startHousekeepingFixture();
const {tenantId, serviceId, flowId, ownerOrigin, ownerToken, checkoutOrigin} = housekeeping;
const otherOrigin = 'https://another-ordered-checkout.example.test';
const customerOrigins = [checkoutOrigin, otherOrigin];
const recoveryServer = createFlowHttpServer({
  repository: createFlowRepository(fixture.pool), ownerOrigins: [ownerOrigin], customerOrigins,
  paidJourneyCustomerFieldPaymentRecovery: createPaidJourneyCustomerFieldPaymentRecoveryApi(fixture.pool, {configuredCustomerOrigins: customerOrigins}),
});
const ownerPath = (suffix: string) => '/api/paid-journey-customer-field-flows/'+flowId+'/'+suffix+'?tenantId='+tenantId;
const installationPath = (installation: string, suffix: string) => '/api/public/paid-journey-customer-field-installations/'+installation+'/'+suffix;
const sessionPath = '/api/public/paid-journey-customer-field-flow-sessions/';
const unverified = {schemaVersion: 2, status: 'unverified'};
const sessionResult = PaidJourneyCustomerFieldSessionResult.extend({sessionToken: z.string().length(43)}).strict();
const newRecovery = () => 'v9r_'+randomBytes(32).toString('base64url');

type RequestOptions = {token?: string; body?: unknown; origin: string; base?: string};
async function request(path: string, {token, body, origin, base = fixture.apiOrigin}: RequestOptions) {
  const response = await fetch(base+path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {origin, ...(token ? {authorization: 'Bearer '+token} : {}), ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return {status: response.status, body: await response.json() as unknown};
}

async function success<T>(path: string, data: z.ZodType<T>, options: RequestOptions) {
  const response = await request(path, options);
  const code = z.object({code: z.string()}).safeParse(response.body);
  assert.equal(response.status, 200, new URL(path, fixture.apiOrigin).pathname+' must succeed ('+(code.success ? code.data.code : 'no failure code')+')');
  return z.object({ok: z.literal(true), data}).strict().parse(response.body).data;
}

async function snapshot(bookingId: string) {
  const result = await fixture.pool.query(`
    select (select state from public.bookings where id=$1 and tenant_id=$2) booking,
           (select status from public.capacity_holds where booking_id=$1 and tenant_id=$2) hold,
           (select count(*)::integer from public.payments where booking_id=$1 and tenant_id=$2) payments,
           (select count(*)::integer from public.booking_state_history where booking_id=$1 and to_state='confirmed') confirmations
  `, [bookingId, tenantId]);
  return result.rows[0];
}

try {
  await new Promise<void>((resolve, reject) => {
    recoveryServer.once('error', reject);
    recoveryServer.listen(0, '127.0.0.1', resolve);
  });
  const address = recoveryServer.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:'+address.port;
  const owner = {origin: ownerOrigin, token: ownerToken};
  const customer = {origin: checkoutOrigin};
  const draft = {schemaVersion: 2, serviceId, expectedRevision: 0, form: housekeepingForm};
  await success(ownerPath('draft'), PaidJourneyCustomerFieldDraftReceipt, {...owner, body: draft});
  const publication = await success(ownerPath('publish'), PaidJourneyCustomerFieldPublicationReceipt, {
    ...owner, body: {schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: [checkoutOrigin]},
  });
  const {installationId} = publication;
  const route = installationPath(installationId, 'payment-recovery');
  const issue = () => success(installationPath(installationId, 'sessions'), sessionResult, {...customer, body: {}});
  const issued = await issue();
  const other = await issue();
  const scoped = {...customer, token: issued.sessionToken};
  const recovery = newRecovery();
  const read = {...customer, base, token: recovery};
  const prepare = {...scoped, base, body: {recoveryDigest: tokenHash(recovery)}};
  assert.equal((await request(route, prepare)).status, 404, 'session alone grants no recovery identity');
  assert.equal((await request(route, read)).status, 404);
  const day = new Date(Date.now()+86400000);
  day.setUTCHours(0,0,0,0);
  const query = new URLSearchParams({from: day.toISOString(), to: new Date(day.getTime()+86400000).toISOString()});
  const available = await success(sessionPath+'availability?'+query, PaidJourneyCustomerFieldAvailabilityReceipt, scoped);
  const [slot, secondSlot] = available.slots;
  assert.ok(slot && secondSlot && slot.start !== secondSlot.start);
  const holdAt = (sessionToken: string, start: string) => success(sessionPath+'hold', PaidJourneyCustomerFieldHoldReceipt, {
    ...customer, token: sessionToken, body: {
      schemaVersion: 2, idempotencyKey: randomUUID(), requestedStart: start,
      customer: {name: 'Housekeeping Recovery Customer', email: 'housekeeping-recovery@example.test'},
      answers: {custom_entry: housekeeping.question.value},
    },
  });
  const held = await holdAt(issued.sessionToken, slot.start);
  const distinct = await holdAt(other.sessionToken, secondSlot.start);
  const unpaid = {booking: 'draft', hold: 'active', payments: 0, confirmations: 0};
  assert.deepEqual(await snapshot(held.bookingId), unpaid);
  assert.deepEqual(await snapshot(distinct.bookingId), unpaid);
  const foreignRoute = installationPath(randomUUID(), 'payment-recovery');
  assert.equal((await request(foreignRoute, prepare)).status, 403);
  assert.equal((await request(route, {...prepare, origin: otherOrigin})).status, 403);
  const distinctToken = newRecovery();
  const distinctPrepare = {...customer, base, token: other.sessionToken, body: {recoveryDigest: tokenHash(distinctToken)}};
  const [expiry, replay] = await Promise.all([
    success(route, PaidJourneyCustomerFieldPaymentRecoveryReceipt, prepare),
    success(route, PaidJourneyCustomerFieldPaymentRecoveryReceipt, prepare),
  ]);
  assert.deepEqual(expiry, {schemaVersion: 2, installationId, expiresAt: new Date(issued.expiresAt).toISOString()});
  assert.deepEqual(replay, expiry);
  assert.equal((await request(route, {...prepare, body: {recoveryDigest: tokenHash(newRecovery())}})).status, 409);
  assert.equal((await request(route, {...distinctPrepare, body: prepare.body})).status, 409, 'cannot bind another session to this digest');
  assert.equal((await request(foreignRoute, read)).status, 404);
  assert.equal((await request(route, {...read, origin: otherOrigin})).status, 404);
  assert.equal((await request(route, {...read, token: issued.sessionToken})).status, 401);
  await success(route, PaidJourneyCustomerFieldPaymentRecoveryReceipt, distinctPrepare);
  assert.deepEqual(await success(route, PaidJourneyCustomerFieldPaymentStatus, read), unverified);
  assert.deepEqual(await snapshot(held.bookingId), unpaid);
  const grants = await fixture.pool.query(`
    select has_table_privilege('service_role','public.paid_journey_customer_field_payment_recoveries','select') as service_table,
      has_function_privilege('anon','public.prepare_paid_journey_customer_field_payment_recovery(text,uuid,text,text)','execute') as anon_prepare,
      has_function_privilege('authenticated','public.read_paid_journey_customer_field_payment_recovery(text,uuid,text)','execute') as auth_read,
      (select count(*)::integer from public.paid_journey_customer_field_payment_recoveries) as bindings
  `);
  assert.deepEqual(grants.rows[0], {service_table: false, anon_prepare: false, auth_read: false, bindings: 2});

  const paid = await success(sessionPath+'mock-payment', PaidJourneyCustomerFieldMockPaymentReceipt, {...scoped, body: {}});
  const expected = {
    schemaVersion: 2, status: 'confirmed', installationId, versionId: paid.versionId, serviceId,
    reference: held.reference, amount: paid.amount, currency: paid.currency, simulated: true,
  };
  assert.deepEqual(await success(route, PaidJourneyCustomerFieldPaymentStatus, read), expected);
  assert.deepEqual(await success(route, PaidJourneyCustomerFieldPaymentStatus, read), expected);
  assert.deepEqual(await success(route, PaidJourneyCustomerFieldPaymentStatus, {...read, token: distinctToken}), unverified);
  const reconciled = {booking: 'confirmed', hold: 'consumed', payments: 1, confirmations: 1};
  assert.deepEqual(await snapshot(held.bookingId), reconciled);
  assert.deepEqual(await snapshot(distinct.bookingId), unpaid);
  assert.equal((await request(route, prepare)).status, 404, 'a completed booking cannot mint another credential');

  // Advance the fixture hold's deadline without waiting for real time, as the
  // capacity suite does. Retained recovery can still read an unverified result.
  const expiredHold = await fixture.pool.query(
    "update public.capacity_holds set expires_at=clock_timestamp()-interval '1 second' where booking_id=$1 and tenant_id=$2",
    [distinct.bookingId, tenantId],
  );
  assert.equal(expiredHold.rowCount, 1);
  assert.equal((await request(route, distinctPrepare)).status, 404, 'an inactive hold cannot prepare or extend recovery');
  assert.deepEqual(await success(route, PaidJourneyCustomerFieldPaymentStatus, {...read, token: distinctToken}), unverified);

  // Age only the guarded fixture's recovery row; there is no route to extend expiry.
  const expired = await fixture.pool.query(`
    update public.paid_journey_customer_field_payment_recoveries
    set expires_at = clock_timestamp() - interval '1 minute' where recovery_hash=$1
  `, [tokenHash(distinctToken)]);
  assert.equal(expired.rowCount, 1);
  assert.equal((await request(route, {...read, token: distinctToken})).status, 404);
  await success(ownerPath('draft'), PaidJourneyCustomerFieldDraftReceipt, {
    ...owner, body: {...draft, expectedRevision: 1, form: {...housekeepingForm, name: 'Superseding Housekeeping publication'}},
  });
  const newer = await success(ownerPath('publish'), PaidJourneyCustomerFieldPublicationReceipt, {
    ...owner, body: {schemaVersion: 2, expectedDraftRevision: 2, allowedOrigins: [checkoutOrigin]},
  });
  assert.notEqual(newer.versionId, publication.versionId);
  assert.ok([403, 404].includes((await request(route, read)).status), 'superseded publication cannot disclose status');
  assert.deepEqual(await snapshot(held.bookingId), reconciled);
  assert.deepEqual(await snapshot(distinct.bookingId), unpaid);
  console.log('PASS scoped V9 recovery prepare/replay, reconciliation, expiry, publication supersede, and unchanged booking/payment authority');
} finally {
  recoveryServer.closeAllConnections();
  if (recoveryServer.listening) {
    await new Promise<void>((resolve, reject) => recoveryServer.close(error => error ? reject(error) : resolve()));
  }
  await fixture.close();
}