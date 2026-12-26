import {describe, expect, it} from 'vitest';
import {
  DetailingFulfillmentHoldReceipt, DetailingFulfillmentReservationInput,
  DetailingFulfillmentTestPaymentReadiness, DetailingFulfillmentTestPaymentReceipt,
  DetailingHoldReceipt, DetailingReservationInput,
} from './detailing-reservation';

const legacy = {
  schemaVersion: 1, idempotencyKey: 'detailing-address-request-01',
  selection: {packageId: 'basic', vehicleId: 'suv', addonIds: [], locationId: 'mobile'},
  customer: {name: 'Synthetic Customer', email: 'fixture@example.test'},
  requestedStart: '2030-01-01T09:00:00.000Z',
};
const input = {...legacy, schemaVersion: 2};
const address = {line1: ' 10 Example Road ', city: ' Montréal ', country: 'ca', postalCode: 'H2X 1Y4'};

describe('Detailing fulfillment request contract', () => {
  it('uses the BookingAddress shape and normalizes significant parts without changing accented text', () => {
    expect(DetailingFulfillmentReservationInput.parse({...input, address}).address).toEqual({
      line1: '10 Example Road', city: 'Montréal', country: 'CA', postalCode: 'H2X 1Y4',
    });
  });

  it('keeps V1 strict and V2 requires a selected published-location key', () => {
    expect(DetailingReservationInput.safeParse(legacy).success).toBe(true);
    expect(DetailingReservationInput.safeParse({...legacy, address}).success).toBe(false);
    expect(DetailingFulfillmentReservationInput.safeParse(legacy).success).toBe(false);
    expect(DetailingFulfillmentReservationInput.safeParse({
      ...input, selection: {...input.selection, locationId: undefined},
    }).success).toBe(false);
    expect(DetailingFulfillmentReservationInput.safeParse(input).success).toBe(true);
  });

  it.each([
    {city: ' '}, {line1: 'unit\u0007'}, {line1: 'unit\u0085'}, {line1: '\ud800'},
    {country: 'UXX'}, {region: null}, {lat: 1}, {postalCode: 'a'.repeat(31)},
  ])('rejects invalid address fields %j', override => {
    expect(DetailingFulfillmentReservationInput.safeParse({...input, address: {...address, ...override}}).success).toBe(false);
  });
});

describe('Detailing fulfillment hold receipt', () => {
  const id = (suffix: number) => `69000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
  const hold = {
    schemaVersion: 2, versionId: id(1), installationId: id(2), serviceId: id(3), bookingId: id(4), holdId: id(5),
    status: 'active', expiresAt: '2030-01-01T08:55:00.000Z',
    slot: {start: input.requestedStart, end: '2030-01-01T10:00:00.000Z'},
  };
  it('requires the bound slot and leaves the prior receipt shape intact', () => {
    expect(DetailingFulfillmentHoldReceipt.parse(hold)).toEqual(hold);
    const {slot, ...legacy} = hold;
    expect(DetailingHoldReceipt.parse({...legacy, schemaVersion: 1})).toEqual({...legacy, schemaVersion: 1});
    expect(DetailingHoldReceipt.safeParse({...legacy, schemaVersion: 1, slot}).success).toBe(false);
  });
  it.each([
    {address}, {requestDigest: 'private'}, {status: 'consumed'}, {expiresAt: '2030-01-01T09:00:01.000Z'},
    {slot: undefined}, {slot: {start: hold.slot.end, end: hold.slot.start}},
  ])('rejects mismatched hold receipts %j', override => {
    expect(DetailingFulfillmentHoldReceipt.safeParse({...hold, ...override}).success).toBe(false);
  });
  it('admits only verified held drafts with a positive minor-unit simulated total', () => {
    const readiness = {
      ...hold, bookingState: 'draft', testPaymentEligible: true, provider: 'staging_mock', simulated: true,
      total: {amount: 15000, currency: 'USD'},
    };
    expect(DetailingFulfillmentTestPaymentReadiness.parse(readiness)).toEqual(readiness);
    for (const fields of [
      {provider: 'stripe'}, {bookingState: 'confirmed'}, {address}, {total: {amount: 0, currency: 'USD'}},
      {total: {amount: 100.5, currency: 'USD'}}, {paymentId: id(6)},
      {expiresAt: '2030-01-01T09:00:01.000Z'},
    ]) {
      expect(DetailingFulfillmentTestPaymentReadiness.safeParse({...readiness, ...fields}).success).toBe(false);
    }
  });
  it('accepts only a complete, positively identified simulated confirmation', () => {
    const {expiresAt, status, ...identity} = hold;
    const confirmed = {
      ...identity, paymentId: id(6), reference: 'LMN-ABC123', state: 'confirmed', replayed: false,
      provider: 'staging_mock', simulated: true, realPayment: false, productionMoney: false, total: {amount: 15000, currency: 'USD'},
    };
    expect(DetailingFulfillmentTestPaymentReceipt.parse(confirmed)).toEqual(confirmed);
    for (const fields of [
      {status}, {expiresAt}, {productionMoney: true}, {realPayment: true}, {address},
      {paymentId: undefined}, {replayed: 'false'}, {total: {amount: 0, currency: 'USD'}},
    ]) {
      expect(DetailingFulfillmentTestPaymentReceipt.safeParse({...confirmed, ...fields}).success).toBe(false);
    }
  });
});
