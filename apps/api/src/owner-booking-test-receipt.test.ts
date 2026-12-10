import {describe, expect, it, vi} from 'vitest';
import type {Pool} from 'pg';
import {createOwnerBookingTestReceiptReader} from './owner-booking-test-receipt';

const owner = '11111111-1111-4111-8111-111111111111';
const tenant = '22222222-2222-4222-8222-222222222222';
const booking = '33333333-3333-4333-8333-333333333333';
const payment = '44444444-4444-4444-8444-444444444444';
const foreign = '55555555-5555-4555-8555-555555555555';

function record(currency = 'USD', units = 12500, label = 'Standard Housekeeping') {
  const amount = {amount: units, currency};
  return {
    booking: {
      id: booking,
      tenantId: tenant,
      state: 'confirmed',
      paymentId: payment,
      pricing: {
        lines: [{code: 'base', label, amount, quantity: 1}],
        subtotal: amount, tax: {amount: 0, currency}, deposit: {amount: 0, currency}, total: amount,
      },
    },
    payment: {id: payment, tenantId: tenant, bookingId: booking, state: 'succeeded', provider: 'staging_mock', amount},
    hasRecordedRefunds: false,
    hasOtherPayments: false,
  };
}

function fixture(saved: unknown = record(), allowed = true) {
  const query = vi.fn(async (statement: string, _args?: unknown[]) => {
    if (statement.startsWith('select lumin.flow_actor') && !allowed) throw {code: '42501'};
    return {rows: statement.includes('as result from public.bookings') ? [{result: saved}] : []};
  });
  const release = vi.fn();
  const read = createOwnerBookingTestReceiptReader({connect: async () => ({query, release})} as unknown as Pool);
  return {read, query, release};
}

describe('owner booking test receipt', () => {
  it('renders the current test payment from one exact owner-scoped read', async () => {
    const {read, query, release} = fixture();
    const result = await read(owner, tenant, booking);
    expect(result).toEqual({
      status: 'available',
      tenantId: tenant,
      bookingId: booking,
      filename: 'booking-test-receipt-' + booking + '.txt',
      contentType: 'text/plain; charset=utf-8',
      content: [
        'BOOKING TEST RECEIPT', 'STAGING / SIMULATED PAYMENT',
        'No real money moved for this simulated payment.', '',
        'Booking ID: ' + booking, 'Currency: USD', '', 'Saved booking items',
        'Item: Standard Housekeeping', '  Quantity: 1', '  Unit amount: $125.00', '',
        'Saved subtotal: $125.00', 'Saved tax: $0.00', 'Saved booking total: $125.00',
        'Recorded simulated payment: $125.00', '',
      ].join('\n'),
    });
    if (result.status !== 'available') throw Error('Missing test receipt');
    expect(result.content).not.toContain(tenant);
    expect(result.content).not.toContain(payment);
    expect(result.content).not.toMatch(/invoice|balance|staging_mock/i);
    const calls = query.mock.calls;
    expect(calls.filter(([statement]) => statement.startsWith('select'))).toHaveLength(2);
    expect(query).toHaveBeenCalledWith('select lumin.flow_actor($1::uuid,$2::uuid,true)', [owner, tenant]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('where b.tenant_id = $1::uuid and b.id = $2::uuid'), [tenant, booking]);
    expect(query).toHaveBeenLastCalledWith('commit');
    expect(release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    {currency: 'JPY', units: 1234, displayed: '¥1,234'},
    {currency: 'BHD', units: 1234, displayed: 'BHD 1.234'},
    {currency: 'USD', units: Number.MAX_SAFE_INTEGER, displayed: '$90,071,992,547,409.91'},
  ])('keeps exact $currency minor units in the text file', async ({currency, units, displayed}) => {
    const result = await fixture(record(currency, units)).read(owner, tenant, booking);
    if (result.status !== 'available') throw Error('Missing test receipt');
    const plain = result.content.replace(/\u00a0/gu, ' ');
    expect(plain).toContain('Currency: ' + currency);
    expect(plain).toContain('Recorded simulated payment: ' + displayed);
    expect(plain).toContain('Saved booking total: ' + displayed);
  });

  it('preserves saved amounts, quantities, tax, and discounts', async () => {
    const base = record('JPY', 1925, 'Éclairage');
    const jpy = (amount: number) => ({amount, currency: 'JPY'});
    const result = await fixture({...base, booking: {...base.booking, pricing: {
      lines: [
        {code: 'base', label: 'Éclairage', quantity: 2, amount: jpy(1000)},
        {code: 'discount', label: 'Discount', quantity: 1, amount: jpy(-250)},
      ],
      subtotal: jpy(1750), tax: jpy(175), deposit: jpy(0), total: jpy(1925),
    }}}).read(owner, tenant, booking);
    if (result.status !== 'available') throw Error('Missing test receipt');
    expect(result.content).toContain('Item: Éclairage\n  Quantity: 2\n  Unit amount: ¥1,000');
    expect(result.content).toContain('Item: Discount\n  Quantity: 1\n  Unit amount: -¥250');
    expect(result.content).toContain('Saved subtotal: ¥1,750\nSaved tax: ¥175\nSaved booking total: ¥1,925');
  });

  const base = record();
  it.each([
    {label: 'recorded refund', value: {...base, hasRecordedRefunds: true}},
    {label: 'second payment', value: {...base, hasOtherPayments: true}},
    {label: 'unpaid booking', value: {...base, payment: null, booking: {...base.booking, paymentId: null, state: 'draft'}}},
    {label: 'live payment record', value: {...base, payment: {...base.payment, provider: 'stripe'}}},
    {label: 'wrong linked payment', value: {...base, payment: {...base.payment, tenantId: foreign}}},
    {label: 'mismatched money', value: {...base, payment: {...base.payment, amount: {amount: 12499, currency: 'USD'}}}},
    {label: 'line separator', value: record('USD', 12500, 'First line\u2028Second line')},
    {label: 'direction override', value: record('USD', 12500, 'Label \u202Eend')},
  ])('produces no file for $label', async ({value}) => {
    await expect(fixture(value).read(owner, tenant, booking)).resolves.toEqual({status: 'unavailable', tenantId: tenant, bookingId: booking});
  });

  it('denies missing owner authorization and mismatched projected identity', async () => {
    const denied = fixture(base, false);
    await expect(denied.read(foreign, tenant, booking)).rejects.toMatchObject({code: 'FORBIDDEN'});
    expect(denied.query.mock.calls.some(([statement]) => statement.includes('as result from public.bookings'))).toBe(false);
    await expect(fixture({...base, booking: {...base.booking, tenantId: foreign}})
      .read(owner, tenant, booking)).rejects.toMatchObject({code: 'NOT_AVAILABLE'});
  });
});
