import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {z} from 'zod';
import {BusinessProfile, OwnerBookingFormAnswers} from '@lumin/contracts';
import {PaidJourneyCustomerFieldForm, PaidJourneyCustomerFieldPaymentStatus, PaidJourneyCustomerFieldRender} from '@lumin/workflow';
import {housekeeping as fixture, housekeepingForm, startHousekeepingFixture} from './housekeeping-persisted-fixture';
import {LOCAL_FIXTURE} from './fixtures';
import {OwnerBookingDetail, OwnerBookingsList} from './owner-bookings';
import {OwnerBookingPaymentSummary} from './owner-booking-payment-summary';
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
  const paymentPath = customerSession+'/mock-payment';
  const paymentRequest = {...scoped, body: {}};
  const statusPath = customerSession+'/payment-status';
  const unverified = {schemaVersion: 2, status: 'unverified'};
  const bookingDetailPath = ownerPath('/api/bookings/detail')+'&bookingId='+held.bookingId;
  assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), unverified);

  // The fixture requires a fresh disposable database. Fail the payment transaction at
  // COMMIT, after the normal writer has prepared its receipt and confirmation.
  await pool.query(`
    create function public.fixture_fail_payment_commit() returns trigger language plpgsql as $$
    begin raise exception 'fixture temporary persistence failure'; end $$;
    create constraint trigger fixture_fail_payment_commit after insert on public.payments
      deferrable initially deferred for each row execute function public.fixture_fail_payment_commit()
  `);
  try {
    const failed = await request(paymentPath, paymentRequest);
    assert.equal(failed.status, 500);
    assert.equal(z.object({code: z.literal('INTERNAL_ERROR')}).parse(failed.body).code, 'INTERNAL_ERROR');
    const rolledBack = await pool.query(`
      select
        (select state from public.bookings where tenant_id=$1 and id=$2) state,
        (select status from public.capacity_holds where tenant_id=$1 and booking_id=$2) hold,
        (select count(*)::int from public.payments where tenant_id=$1 and booking_id=$2) payments,
        (select count(*)::int from public.durable_outbox where tenant_id=$1 and booking_id=$2) outbox,
        (select count(*)::int from public.booking_state_history where booking_id=$2 and to_state='confirmed') transitions,
        (select count(*)::int from public.refunds where tenant_id=$1 and booking_id=$2) refunds
    `, [tenantId, held.bookingId]);
    assert.deepEqual(rolledBack.rows, [{state: 'draft', hold: 'active', payments: 0, outbox: 0, transitions: 0, refunds: 0}]);
    assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), unverified);
  } finally {
    await pool.query('drop trigger fixture_fail_payment_commit on public.payments; drop function public.fixture_fail_payment_commit()');
  }
  console.log('PASS temporary payment COMMIT failure rolls back booking, payment, hold consumption and outbox');

  // Run the original session request against the real HTTP handler again, but
  // drop delivery to the caller only after the upstream writer has returned 200.
  let payment!: PaidJourneyCustomerFieldMockPaymentReceipt;
  let upstreamError: unknown;
  let proxyRequests = 0;
  const proxy = createServer((incoming, outgoing) => {
    proxyRequests++;
    void (async () => {
      assert.equal(incoming.method, 'POST');
      assert.equal(incoming.url, paymentPath);
      assert.equal(incoming.headers.origin, checkoutOrigin);
      assert.equal(incoming.headers.authorization, 'Bearer '+issued.sessionToken);
      payment = await success(paymentPath, PaidJourneyCustomerFieldMockPaymentReceipt, paymentRequest);
    })().catch(error => { upstreamError = error; }).finally(() => outgoing.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = proxy.address();
    assert.ok(address && typeof address !== 'string');
    await assert.rejects(request(paymentPath, {...paymentRequest, base: 'http://127.0.0.1:'+address.port}), TypeError);
    if (upstreamError) throw upstreamError;
    assert.equal(proxyRequests, 1);
    assert.ok(payment, 'upstream success must precede downstream delivery loss');
  } finally {
    await new Promise<void>((resolve, reject) => proxy.close(error => error ? reject(error) : resolve()));
  }
  assert.equal(payment.replayed, false);
  assert.equal(payment.bookingId, held.bookingId);
  assert.equal(payment.amount, price.amount);
  assert.equal(payment.currency, price.currency);
  const expectedStatus = {
    schemaVersion: 2, status: 'confirmed', versionId: published.versionId,
    installationId: published.installationId, serviceId, reference: held.reference,
    amount: price.amount, currency: price.currency, simulated: true,
  };
  const fingerprint = async () => (await pool.query(`
    select
      (select to_jsonb(b) from public.bookings b where b.id=$1) booking,
      (select to_jsonb(h) from public.capacity_holds h where h.booking_id=$1) hold,
      (select jsonb_agg(to_jsonb(p) order by p.id) from public.payments p where p.booking_id=$1) payments,
      (select jsonb_agg(to_jsonb(a) order by a.id) from public.booking_state_history a where a.booking_id=$1) history,
      (select jsonb_agg(to_jsonb(o) order by o.id) from public.durable_outbox o where o.booking_id=$1) outbox
  `, [held.bookingId])).rows;
  const beforeReads = await fingerprint();
  assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), expectedStatus);
  assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), expectedStatus);
  const unrelated = await success(publicInstallation+'/sessions', PaidJourneyCustomerFieldSessionResult.extend({sessionToken: z.string().length(43)}).strict(), {...customer, body: {}});
  assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, {...customer, token: unrelated.sessionToken}), unverified);
  assert.deepEqual(await fingerprint(), beforeReads);
  console.log('PASS V9 customer read-only status before and after uncertain delivery, same-session binding and unchanged financial records');

  const statusPrivileges = await pool.query(`select
    has_function_privilege('anon','public.read_paid_journey_customer_field_payment_status(text,text)','EXECUTE') anon_exec,
    has_function_privilege('authenticated','public.read_paid_journey_customer_field_payment_status(text,text)','EXECUTE') auth_exec,
    has_function_privilege('service_role','public.read_paid_journey_customer_field_payment_status(text,text)','EXECUTE') server_exec,
    has_table_privilege('service_role','public.paid_journey_customer_field_requests','SELECT') raw_request,
    has_table_privilege('service_role','public.paid_journey_customer_field_sessions','SELECT') raw_session
  `);
  assert.deepEqual(statusPrivileges.rows, [{anon_exec: false, auth_exec: false, server_exec: true, raw_request: false, raw_session: false}]);
  const ownerRead = {token: await signIn()};
  const recovered = await success(bookingDetailPath, OwnerBookingDetail, ownerRead);
  assert.equal(recovered.tenantId, tenantId);
  assert.equal(recovered.booking.reference, payment.reference);
  assert.equal(recovered.booking.state, 'confirmed');
  assert.equal(recovered.payment?.provider, 'staging_mock');
  assert.equal(recovered.payment?.state, 'succeeded');
  assert.equal(recovered.payment?.amount, price.amount);
  assert.equal(recovered.payment?.currency, price.currency);
  assert.equal(recovered.activity.filter(entry => entry.kind === 'booking.confirmed').length, 1);
  const recoveredPayment = await pool.query(
    'select id from public.payments where tenant_id=$1 and booking_id=$2', [tenantId, held.bookingId]);
  assert.deepEqual(recoveredPayment.rows, [{id: payment.paymentId}]);
  assert.deepEqual(await success(paymentPath, PaidJourneyCustomerFieldMockPaymentReceipt, paymentRequest), {...payment, replayed: true});
  console.log('PASS lost HTTP receipt after commit: authenticated owner readback before replay, same booking and payment on replay');
  const after = await success(availabilityRoute, PaidJourneyCustomerFieldAvailabilityReceipt, scoped);
  assert.ok(!after.slots.some(available => available.start === slot.start));
  console.log('PASS public V9 publication, server price and availability, hold replay, simulated confirmation and replay');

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
      (select count(*)::int from public.refunds where tenant_id=$1 and booking_id=$2) refunds,
      (select count(*)::int from public.paid_journey_customer_field_requests where tenant_id=$1 and booking_id=$2 and version_id=$3 and service_id=$4) requests`,
    [tenantId, payment.bookingId, published.versionId, serviceId]);
  assert.deepEqual(persisted.rows, [{confirmed: 1, payments: 1, consumed: 1, outbox: 1, transitions: 1, refunds: 0, requests: 1}]);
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

  const summaryPath = ownerPath('/api/bookings/payment-summary')+'&bookingId='+payment.bookingId;
  const unavailable = {tenantId, bookingId: payment.bookingId, status: 'unavailable'};
  const summary = await success(summaryPath, OwnerBookingPaymentSummary, ownerRead);
  const zero = {amount: 0, currency: price.currency};
  assert.deepEqual(summary, {
    status: 'available', tenantId, bookingId: payment.bookingId,
    pricing: {lines: [{label: fixture.serviceName, amount: price, quantity: 1}], subtotal: price, tax: zero, total: price},
    payment: {state:'succeeded', amount: price, simulated:true},
  });
  const authenticatedAgain = {token: await signIn()};
  assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), summary);
  assert.equal((await request(summaryPath)).status, 401);
  for (const token of [LOCAL_FIXTURE.staffToken, LOCAL_FIXTURE.otherOwnerToken]) {
    assert.deepEqual(await request(summaryPath, {token}), {status:403,body:{ok:false,code:'FORBIDDEN'}});
  }
  const wrongTenant = summaryPath.replace(tenantId, LOCAL_FIXTURE.tenantB);
  assert.deepEqual(await request(wrongTenant, {token:LOCAL_FIXTURE.otherOwnerToken}), {status:404,body:{ok:false,code:'NOT_AVAILABLE'}});
  const missingBooking = summaryPath.replace(payment.bookingId, randomUUID());
  assert.deepEqual(await request(missingBooking, authenticatedAgain), {status:404,body:{ok:false,code:'NOT_AVAILABLE'}});

  // A deliberately inconsistent saved price on this disposable fixture must
  // not be presented as a financial summary. The test never changes payments.
  const bookingRow = await pool.query(
    'select pricing from public.bookings where tenant_id=$1 and id=$2', [tenantId,payment.bookingId],
  );
  const originalPricing = bookingRow.rows[0].pricing;
  const differentUnit = {amount: price.amount + 1, currency: price.currency};
  const inconsistentWithPayment = {
    ...originalPricing, lines: [{...originalPricing.lines[0], amount:differentUnit}],
    subtotal:differentUnit, total:differentUnit,
  };
  const setPricing = (pricing: unknown) => pool.query(
    'update public.bookings set pricing=$3 where tenant_id=$1 and id=$2',
    [tenantId,payment.bookingId,pricing],
  );
  await setPricing(inconsistentWithPayment);
  try {
    assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), unavailable);
    assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), unverified);
  } finally {
    await setPricing(originalPricing);
  }
  assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), summary);
  console.log('PASS owner payment summary after sign-in again, staff and tenant boundaries, and inconsistent saved pricing withheld');

  for (const [field, literal, rounded] of [
    [['lines','0','amount','amount'], '12500.0000000000000001', price.amount],
    [['lines','0','quantity'], '1.0000000000000001', 1],
  ] as const) {
    const result = await pool.query(`update public.bookings
      set pricing=jsonb_set(pricing,$3::text[],$4::jsonb)
      where tenant_id=$1 and id=$2
      returning pricing#>>$3::text[] as exact, pricing#>$3::text[] as decoded`,
    [tenantId,payment.bookingId,field,literal]);
    try {
      assert.deepEqual(result.rows, [{exact:literal,decoded:rounded}]);
      assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), unavailable);
    } finally {
      await setPricing(originalPricing);
    }
  }
  assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), summary);
  for (const malformedPricing of [{lines: {}}, {...originalPricing, tax: {amount: 'zero', currency: price.currency}}]) {
    await setPricing(malformedPricing);
    try {
      assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), unavailable);
    } finally {
      await setPricing(originalPricing);
    }
  }
  console.log('PASS precise fractional line amount and quantity withheld before decoding; malformed legacy shapes remain unavailable');

  const readPaymentState = async () => (await pool.query(`select b.state,b.payment_id,
    (select jsonb_agg(jsonb_build_object('id', p.id, 'state', p.state, 'amount', p.amount, 'currency', p.currency) order by p.id)
      from public.payments p where p.tenant_id=b.tenant_id and p.booking_id=b.id) as payments
    from public.bookings b where b.tenant_id=$1 and b.id=$2`, [tenantId,payment.bookingId])).rows;
  const before = await readPaymentState();
  for (const state of ['processing','succeeded','failed']) {
    const testPaymentId = randomUUID();
    await pool.query(`insert into public.payments (id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
      values ($1,$2,$3,'staging_mock',$4,$5,$6,$7)`,
    [testPaymentId,tenantId,payment.bookingId,'summary_only_fixture:'+testPaymentId,state,price.amount,price.currency]);
    try {
      const beforeRead = await readPaymentState();
      assert.equal(beforeRead[0].payments.length, 2);
      assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), unavailable);
      assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), unverified);
      assert.deepEqual(await readPaymentState(), beforeRead);
    } finally {
      await pool.query('delete from public.payments where id=$1 and tenant_id=$2 and booking_id=$3',
        [testPaymentId,tenantId,payment.bookingId]);
    }
  }
  assert.deepEqual(await readPaymentState(), before);
  assert.deepEqual(await success(summaryPath, OwnerBookingPaymentSummary, authenticatedAgain), summary);
  console.log('PASS additional synthetic payment rows withheld without altering the confirmed booking or linked payment');

  // A fixture refund observation must withhold confirmation evidence without
  // executing a refund or changing any existing financial record.
  const syntheticRefund = randomUUID();
  await pool.query(`insert into public.refunds (id,tenant_id,booking_id,payment_id,provider,amount,currency)
    values ($1,$2,$3,$4,'staging_mock',1,$5)`, [syntheticRefund,tenantId,payment.bookingId,payment.paymentId,price.currency]);
  try {
    assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), unverified);
    assert.deepEqual(await readPaymentState(), before);
  } finally {
    await pool.query('delete from public.refunds where id=$1 and tenant_id=$2', [syntheticRefund,tenantId]);
  }
  assert.deepEqual(await success(statusPath, PaidJourneyCustomerFieldPaymentStatus, scoped), expectedStatus);
  const successor = await success(draftPath, PaidJourneyCustomerFieldDraftReceipt, {
    token, body: {...draftInput, expectedRevision: reloaded.revision, form: {...edited, name: 'Successor '+edited.name}},
  });
  await success(ownerPath(ownerFlow+'/publish'), PaidJourneyCustomerFieldPublicationReceipt, {
    token, body: {schemaVersion: 2, expectedDraftRevision: successor.revision, allowedOrigins: [checkoutOrigin]},
  });
  const revokedStatus = await request(statusPath, scoped);
  assert.deepEqual(revokedStatus.body, {
    ok: false, code: revokedStatus.status === 403 ? 'FORBIDDEN' : 'NOT_AVAILABLE',
  });
  assert.ok([403, 404].includes(revokedStatus.status));
  assert.deepEqual(await readPaymentState(), before);
  console.log('PASS ambiguous or refunded evidence withheld and superseded session denied without payment writes');

} finally {
  await close();
}
