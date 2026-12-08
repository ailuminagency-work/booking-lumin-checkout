import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {LOCAL_FIXTURE} from './fixtures';
import {housekeeping, housekeepingForm, startHousekeepingFixture} from './housekeeping-persisted-fixture';
import {createOwnerBookingTestReceiptReader} from './owner-booking-test-receipt';
import {PaidJourneyCustomerFieldAvailabilityReceipt} from './paid-journey-customer-field-availability';
import {PaidJourneyCustomerFieldHoldReceipt} from './paid-journey-customer-field-hold';
import {PaidJourneyCustomerFieldMockPaymentReceipt} from './paid-journey-customer-field-payment';
import {PaidJourneyCustomerFieldPublicationReceipt} from './paid-journey-customer-field-publication';

const {apiOrigin, pool, close} = await startHousekeepingFixture();
const {tenantId, flowId, serviceId, ownerOrigin, ownerToken, checkoutOrigin, question, price} = housekeeping;
const read = createOwnerBookingTestReceiptReader(pool);

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  origin: string,
  token?: string,
  body?: unknown,
) {
  const response = await fetch(apiOrigin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin,
      ...(token ? {authorization: 'Bearer ' + token} : {}),
      ...(body === undefined ? {} : {'content-type': 'application/json'}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200, new URL(path, apiOrigin).pathname + ' must succeed');
  return z.object({ok: z.literal(true), data: schema}).strict().parse(await response.json()).data;
}

try {
  const ownerFlow = '/api/paid-journey-customer-field-flows/' + flowId;
  const scope = '?tenantId=' + tenantId;
  await request(ownerFlow + '/draft' + scope, z.object({revision: z.literal(1)}), ownerOrigin, ownerToken, {
    schemaVersion: 2, serviceId, expectedRevision: 0, form: housekeepingForm,
  });
  const published = await request(ownerFlow + '/publish' + scope,
    PaidJourneyCustomerFieldPublicationReceipt, ownerOrigin, ownerToken, {
      schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: [checkoutOrigin],
    });
  const session = await request('/api/public/paid-journey-customer-field-installations/' + published.installationId + '/sessions',
    z.object({sessionToken: z.string().length(43)}), checkoutOrigin, undefined, {});
  const customerFlow = '/api/public/paid-journey-customer-field-flow-sessions';
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setUTCHours(0, 0, 0, 0);
  const times = new URLSearchParams({
    from: tomorrow.toISOString(), to: new Date(tomorrow.getTime() + 86_400_000).toISOString(),
  });
  const availability = await request(customerFlow + '/availability?' + times,
    PaidJourneyCustomerFieldAvailabilityReceipt, checkoutOrigin, session.sessionToken);
  const slot = availability.slots[0];
  assert.ok(slot, 'expected a fixture slot from the server');
  const held = await request(customerFlow + '/hold', PaidJourneyCustomerFieldHoldReceipt,
    checkoutOrigin, session.sessionToken, {
      schemaVersion: 2, idempotencyKey: randomUUID(), requestedStart: slot.start,
      customer: {name: 'Receipt fixture customer', email: 'receipt-fixture@example.test'},
      answers: {custom_entry: question.value},
    });
  const identity = {tenantId, bookingId: held.bookingId};
  assert.deepEqual(await read(LOCAL_FIXTURE.ownerA, tenantId, held.bookingId), {...identity, status: 'unavailable'});
  async function download(token: string, tenant = tenantId, pathSuffix = '') {
    const search = new URLSearchParams({tenantId: tenant, bookingId: held.bookingId});
    return fetch(apiOrigin+'/api/bookings/test-receipt?'+search+pathSuffix, {
      headers: {origin: ownerOrigin, authorization: 'Bearer '+token},
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
  }
  assert.equal((await download(ownerToken)).status, 404);

  const payment = await request(customerFlow + '/mock-payment', PaidJourneyCustomerFieldMockPaymentReceipt,
    checkoutOrigin, session.sessionToken, {});
  assert.equal(payment.bookingId, held.bookingId);
  assert.equal(payment.amount, price.amount);
  assert.equal(payment.currency, price.currency);
  assert.equal(payment.simulated, true);

  async function financialRows() {
    return (await pool.query(`
      select to_jsonb(b) booking, to_jsonb(p) payment,
        (select count(*)::int from public.refunds where tenant_id=$1 and booking_id=$2) refunds,
        (select count(*)::int from public.payments where tenant_id=$1 and booking_id=$2) payment_count,
        (select count(*)::int from public.durable_outbox where tenant_id=$1 and booking_id=$2) outbox_count
      from public.bookings b join public.payments p on p.id=b.payment_id
      where b.tenant_id=$1 and b.id=$2
    `, [tenantId, held.bookingId])).rows;
  }
  const before = await financialRows();
  assert.equal(before.length, 1);
  assert.equal(before[0].payment_count, 1);
  assert.equal(before[0].refunds, 0);
  assert.equal(before[0].outbox_count, 1);

  const receipt = await read(LOCAL_FIXTURE.ownerA, tenantId, held.bookingId);
  assert.equal(receipt.status, 'available');
  assert.equal(receipt.filename, 'booking-test-receipt-' + held.bookingId + '.txt');
  assert.equal(receipt.contentType, 'text/plain; charset=utf-8');
  const attachment = await download(ownerToken);
  assert.equal(attachment.status, 200);
  assert.equal(attachment.headers.get('content-disposition'), 'attachment; filename="'+receipt.filename+'"');
  assert.equal(attachment.headers.get('access-control-expose-headers'), 'Content-Disposition');
  assert.equal(attachment.headers.get('access-control-allow-origin'), ownerOrigin);
  assert.equal(attachment.headers.get('content-type'), receipt.contentType);
  assert.equal(attachment.headers.get('cache-control'), 'no-store');
  assert.equal(attachment.headers.get('content-length'), String(Buffer.byteLength(receipt.content,'utf8')));
  assert.equal(await attachment.text(), receipt.content);
  assert.match(receipt.content, /^BOOKING TEST RECEIPT\nSTAGING \/ SIMULATED PAYMENT\n/);
  assert.ok(receipt.content.includes('Item: ' + housekeeping.serviceName));
  assert.match(receipt.content, /Recorded simulated payment: \$125\.00/);
  for (const privateValue of ['receipt-fixture@example.test', question.value, payment.paymentId, session.sessionToken]) {
    assert.ok(!receipt.content.includes(privateValue));
  }
  assert.deepEqual(await read(LOCAL_FIXTURE.ownerA, tenantId, held.bookingId), receipt);
  await assert.rejects(read(LOCAL_FIXTURE.staffA, tenantId, held.bookingId), {code: 'FORBIDDEN'});
  await assert.rejects(read(LOCAL_FIXTURE.ownerB, tenantId, held.bookingId), {code: 'FORBIDDEN'});
  await assert.rejects(read(LOCAL_FIXTURE.ownerB, LOCAL_FIXTURE.tenantB, held.bookingId), {code: 'NOT_AVAILABLE'});
  assert.equal((await download(LOCAL_FIXTURE.staffToken)).status, 403);
  assert.equal((await download(LOCAL_FIXTURE.otherOwnerToken)).status, 403);
  assert.equal((await download(LOCAL_FIXTURE.otherOwnerToken, LOCAL_FIXTURE.tenantB)).status, 404);
  assert.equal((await download(ownerToken, tenantId, '&bookingId='+held.bookingId)).status, 400);
  assert.deepEqual(await financialRows(), before);
  console.log('PASS normal simulated checkout to owner-only test receipt, exact saved amount and unchanged financial records');
} finally {
  await close();
}
