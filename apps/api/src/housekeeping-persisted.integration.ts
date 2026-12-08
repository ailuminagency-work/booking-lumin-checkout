import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {BusinessProfile, OwnerBookingFormAnswers} from '@lumin/contracts';
import {PaidJourneyCustomerFieldForm, PaidJourneyCustomerFieldRender} from '@lumin/workflow';
import {housekeeping as fixture, housekeepingForm, startHousekeepingFixture} from './housekeeping-persisted-fixture';
import {LOCAL_FIXTURE} from './fixtures';
import {OwnerBookingDetail, OwnerBookingsList} from './owner-bookings';
import {PaidJourneyCustomerFieldDraft, PaidJourneyCustomerFieldDraftReceipt, SavePaidJourneyCustomerFieldDraft} from './paid-journey-customer-field-draft';
import {PaidJourneyCustomerFieldOwnerPublication, PaidJourneyCustomerFieldPublicationReceipt} from './paid-journey-customer-field-publication';
import {PaidJourneyCustomerFieldAvailabilityReceipt} from './paid-journey-customer-field-availability';
import {PaidJourneyCustomerFieldSessionResult} from './paid-journey-customer-field-session';
import {PaidJourneyCustomerFieldHoldReceipt} from './paid-journey-customer-field-hold';
import {PaidJourneyCustomerFieldMockPaymentReceipt} from './paid-journey-customer-field-payment';

const {apiOrigin, identityOrigin, pool, close} = await startHousekeepingFixture();
const {tenantId, serviceId, flowId, ownerOrigin, checkoutOrigin, credentials, question, price} = fixture;
const ownerFlow = '/api/paid-journey-customer-field-flows/'+flowId;
const customerSession = '/api/public/paid-journey-customer-field-flow-sessions';
const ownerPath = (path: string) => path+'?tenantId='+tenantId;

type RequestOptions = {token?: string; body?: unknown; origin?: string; base?: string};
async function request(path: string, {token, body, origin = ownerOrigin, base = apiOrigin}: RequestOptions = {}) {
  const response = await fetch(base+path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {origin, ...(token ? {authorization: 'Bearer '+token} : {}), ...(body === undefined ? {} : {'Content-Type': 'application/json'})},
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
  return {status: response.status, body: await response.json() as unknown};
}

async function success<T>(path: string, data: z.ZodType<T>, options?: RequestOptions) {
  const response = await request(path, options);
  const failure = z.object({code: z.string()}).safeParse(response.body);
  assert.equal(response.status, 200, new URL(path, apiOrigin).pathname+' must succeed ('+(failure.success ? failure.data.code : 'no failure code')+')');
  return z.object({ok: z.literal(true), data}).strict().parse(response.body).data;
}

async function signIn() {
  const response = await request('/auth/v1/token?grant_type=password', {base: identityOrigin, body: credentials});
  assert.equal(response.status, 200);
  const token = z.object({access_token: z.string().min(1)}).strict().parse(response.body).access_token;
  const user = await request('/auth/v1/user', {base: identityOrigin, token});
  assert.deepEqual(user, {status: 200, body: {id: LOCAL_FIXTURE.ownerA}});
  return token;
}

try {
  const token = await signIn();
  const profile = await success(ownerPath('/api/business-profile'), BusinessProfile, {token});
  assert.equal(profile.tenantId, tenantId);
  assert.equal(profile.businessType, 'HOUSEKEEPING');
  const draftPath = ownerPath(ownerFlow+'/draft');
  const draftInput = SavePaidJourneyCustomerFieldDraft.parse({schemaVersion: 2, serviceId, expectedRevision: 0, form: housekeepingForm});
  assert.deepEqual(await success(draftPath, PaidJourneyCustomerFieldDraftReceipt, {token, body: draftInput}), {schemaVersion: 2, tenantId, flowId, revision: 1});
  const edited = PaidJourneyCustomerFieldForm.parse({
    ...housekeepingForm,
    name: 'Updated '+housekeepingForm.name,
    presentation: {...housekeepingForm.presentation, accentColor: '#2563eb'},
  });
  assert.equal((await success(draftPath, PaidJourneyCustomerFieldDraftReceipt, {token, body: {...draftInput, expectedRevision: 1, form: edited}})).revision, 2);
  const reloaded = await success(draftPath, PaidJourneyCustomerFieldDraft, {token: await signIn()});
  assert.deepEqual(reloaded, {schemaVersion: 2, tenantId, flowId, revision: 2, serviceId, form: edited});
  const published = await success(ownerPath(ownerFlow+'/publish'), PaidJourneyCustomerFieldPublicationReceipt, {
    token, body: {schemaVersion: 2, expectedDraftRevision: reloaded.revision, allowedOrigins: [checkoutOrigin]},
  });
  assert.equal(published.draftRevision, 2);
  assert.equal(published.replayed, false);
  const ownerPublication = await success(ownerPath(ownerFlow+'/publication'), PaidJourneyCustomerFieldOwnerPublication, {token});
  assert.deepEqual(ownerPublication.render.form, edited);
  assert.equal(ownerPublication.installationId, published.installationId);
  assert.equal(ownerPublication.versionId, published.versionId);
  console.log('PASS persisted owner draft edit, reload, publication and version binding');

  const publicInstallation = '/api/public/paid-journey-customer-field-installations/'+published.installationId;
  const customer = {origin: checkoutOrigin};
  const render = await success(publicInstallation+'/render', PaidJourneyCustomerFieldRender, customer);
  assert.equal(render.versionId, published.versionId);
  assert.deepEqual(render.form, edited);
  assert.deepEqual(render.service.price, price);
  const issued = await success(publicInstallation+'/sessions', PaidJourneyCustomerFieldSessionResult.extend({sessionToken: z.string().length(43)}).strict(), {...customer, body: {}});
  assert.deepEqual(issued.render, render);
  const scoped = {...customer, token: issued.sessionToken};
  const day = new Date(Date.now()+86400000);
  day.setUTCHours(0,0,0,0);
  const query = new URLSearchParams({from: day.toISOString(), to: new Date(day.getTime()+86400000).toISOString()});
  const availabilityRoute = customerSession+'/availability?'+query;
  const availability = await success(availabilityRoute, PaidJourneyCustomerFieldAvailabilityReceipt, scoped);
  assert.equal(availability.versionId, published.versionId);
  assert.equal(availability.serviceId, serviceId);
  assert.equal(availability.durationMinutes, fixture.durationMinutes);
  const slot = availability.slots[0];
  assert.ok(slot && slot.remainingCapacity === 1);
  const syntheticCustomer = {name: 'Housekeeping Test Customer', email: 'housekeeping-customer@example.test'};
  const answers = {custom_entry: question.value};
  const holdInput = {schemaVersion: 2, idempotencyKey: randomUUID(), requestedStart: slot.start, customer: syntheticCustomer, answers};
  const held = await success(customerSession+'/hold', PaidJourneyCustomerFieldHoldReceipt, {...scoped, body: holdInput});
  assert.equal(held.replayed, false);
  assert.equal(held.serviceId, serviceId);
  assert.equal(held.versionId, published.versionId);
  assert.deepEqual(held.slot, {start: slot.start, end: slot.end});
  const holdReplay = await success(customerSession+'/hold', PaidJourneyCustomerFieldHoldReceipt, {...scoped, body: holdInput});
  assert.deepEqual(holdReplay, {...held, replayed: true});
  const payment = await success(customerSession+'/mock-payment', PaidJourneyCustomerFieldMockPaymentReceipt, {...scoped, body: {}});
  assert.equal(payment.replayed, false);
  assert.equal(payment.bookingId, held.bookingId);
  assert.equal(payment.amount, price.amount);
  assert.equal(payment.currency, price.currency);
  assert.deepEqual(await success(customerSession+'/mock-payment', PaidJourneyCustomerFieldMockPaymentReceipt, {...scoped, body: {}}), {...payment, replayed: true});
  const after = await success(availabilityRoute, PaidJourneyCustomerFieldAvailabilityReceipt, scoped);
  assert.ok(!after.slots.some(available => available.start === slot.start));
  console.log('PASS public V9 publication, server price and availability, hold replay, simulated confirmation and replay');

  const ownerRead = {token: await signIn()};
  const bookings = await success(ownerPath('/api/bookings'), OwnerBookingsList, ownerRead);
  assert.equal(bookings.tenantId, tenantId);
  assert.equal(bookings.bookings.length, 1);
  assert.equal(bookings.bookings[0]?.id, payment.bookingId);
  assert.equal(bookings.bookings[0]?.paymentState, 'succeeded');

  const persisted = await pool.query(`
    select
      (select count(*)::int from public.bookings where tenant_id=$1 and state='confirmed') confirmed,
      (select count(*)::int from public.payments where tenant_id=$1 and booking_id=$2) payments,
      (select count(*)::int from public.capacity_holds where tenant_id=$1 and booking_id=$2 and status='consumed') consumed,
      (select count(*)::int from public.durable_outbox where tenant_id=$1 and booking_id=$2) outbox,
      (select count(*)::int from public.booking_state_history where booking_id=$2 and to_state='confirmed') transitions,
      (select count(*)::int from public.paid_journey_customer_field_requests where tenant_id=$1 and booking_id=$2 and version_id=$3 and service_id=$4) requests`,
    [tenantId, payment.bookingId, published.versionId, serviceId]);
  assert.deepEqual(persisted.rows, [{confirmed: 1, payments: 1, consumed: 1, outbox: 1, transitions: 1, requests: 1}]);
  const stored = await pool.query("select canonical_payload->'answers' answers from public.paid_journey_customer_field_requests where tenant_id=$1 and booking_id=$2", [tenantId, payment.bookingId]);
  assert.deepEqual(stored.rows, [{answers}]);
  console.log('PASS authenticated owner list and durable single booking, payment, hold consumption, outbox and answer binding');

  const ownerAnswers = await success(ownerPath('/api/booking-form-answers')+'&bookingId='+payment.bookingId, OwnerBookingFormAnswers, ownerRead);
  assert.equal(ownerAnswers.status, 'recorded', 'Owner must be able to read the persisted V9 answers for this booking');
  assert.equal(ownerAnswers.bookingId, payment.bookingId);
  assert.equal(ownerAnswers.tenantId, tenantId);
  assert.deepEqual(ownerAnswers.provenance, {flowId, versionId: published.versionId, renderSchemaVersion: 9, draftRevision: reloaded.revision});
  assert.deepEqual(ownerAnswers.answers, [{fieldId: 'custom_entry', label: question.label, value: question.value}]);
  console.log('PASS authenticated owner reads the correct saved answer after sign-in again');

  // Fixture a single synthetic receipt without invoking any notification provider.
  await pool.query("insert into public.confirmation_delivery_receipts(tenant_id,booking_id,channel) values($1,$2,'email')", [tenantId, payment.bookingId]);
  const receiptPrivileges = await pool.query(`select
    has_table_privilege('service_role','public.confirmation_delivery_receipts','SELECT') raw_read,
    has_function_privilege('authenticated','public.outbox_confirmation_receipt_history(uuid,uuid)','EXECUTE') browser_read`);
  assert.deepEqual(receiptPrivileges.rows, [{raw_read: false, browser_read: false}]);
  const bookingDetailPath = ownerPath('/api/bookings/detail')+'&bookingId='+payment.bookingId;
  const detail = await success(bookingDetailPath, OwnerBookingDetail, ownerRead);
  assert.equal(detail.tenantId, tenantId);
  assert.equal(detail.booking.reference, payment.reference);
  assert.equal(detail.booking.state, 'confirmed');
  assert.deepEqual(detail.booking.total, price);
  assert.equal(detail.booking.slotStart, slot.start);
  assert.equal(detail.booking.slotEnd, slot.end);
  assert.equal(detail.customer?.name, syntheticCustomer.name);
  assert.equal(detail.customer?.email, syntheticCustomer.email);
  assert.equal(detail.payment?.provider, 'staging_mock');
  assert.equal(detail.payment?.state, 'succeeded');
  assert.equal(detail.payment?.amount, price.amount);
  assert.ok(detail.activity.some(entry => entry.kind === 'booking.created'));
  assert.equal(detail.activity.filter(entry => entry.kind === 'booking.confirmed').length, 1);
  assert.equal(detail.activity.filter(entry => entry.kind === 'confirmation.delivered.email').length, 1);
  const staff = await success(bookingDetailPath, OwnerBookingDetail, {token: LOCAL_FIXTURE.staffToken});
  assert.deepEqual(staff, {...detail, activity: detail.activity.filter(entry => entry.kind !== 'confirmation.delivered.email')});
  assert.equal((await request(bookingDetailPath)).status, 401);
  assert.equal((await request(bookingDetailPath, {token: LOCAL_FIXTURE.otherOwnerToken})).status, 403);
  console.log('PASS owner booking detail and private receipt, staff core detail, and tenant isolation');

  // Slots may end exactly at the requested boundary. A slot starting at the
  // boundary cannot fit and must not turn an ordinary range read into an error.
  const time = (hour: number) => new Date(day.getTime()+hour*3600000).toISOString();
  const partial = new URLSearchParams({from: time(12), to: time(14)});
  const narrowed = await success(customerSession+'/availability?'+partial, PaidJourneyCustomerFieldAvailabilityReceipt, scoped);
  assert.deepEqual(narrowed.slots, [
    {start: time(12), end: time(13), remainingCapacity: 1},
    {start: time(13), end: time(14), remainingCapacity: 1},
  ]);
  console.log('PASS partial customer availability range includes only fully-contained slots');
} finally {
  await close();
}
