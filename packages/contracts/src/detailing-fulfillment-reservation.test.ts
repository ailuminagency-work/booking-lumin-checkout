import {describe, expect, it} from 'vitest';
import {DetailingFulfillmentReservationInput, DetailingReservationInput} from './detailing-reservation';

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
