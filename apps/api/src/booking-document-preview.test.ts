import {describe, expect, it} from 'vitest';
import {projectBookingDocumentPreview} from './booking-document-preview';

const tenantId = 'a3100000-0000-4000-8000-000000000001';
const bookingId = 'a3100000-0000-4000-8000-000000000002';
const paymentId = 'a3100000-0000-4000-8000-000000000003';
const otherId = 'a3100000-0000-4000-8000-000000000004';
const usd = (amount: number) => ({amount, currency: 'USD'});
const baseLine = {code: 'base', label: 'Standard Housekeeping', amount: usd(12_500), quantity: 1};
const persisted = {
  lines: [baseLine], subtotal: usd(12_500), tax: usd(0), deposit: usd(0), total: usd(12_500),
};
const booking = {id: bookingId, tenantId, paymentId, state: 'confirmed', pricing: persisted};
const payment = {id: paymentId, bookingId, tenantId, provider: 'staging_mock', state: 'succeeded', amount: usd(12_500)};

describe('booking document preview from stored financial facts', () => {
  it('projects the exact published Housekeeping booking line and matched test-payment record', () => {
    const result = projectBookingDocumentPreview({
      booking: {...booking, pricing: {...persisted, metadata: 'not part of the document preview'}},
      payment: {...payment, providerIntent: 'private synthetic reference'} as typeof payment,
      hasRecordedRefunds: false,
    });
    expect(result).toEqual({
      status: 'available',
      pricing: persisted,
      payment: {provider: 'staging_mock', state: 'succeeded', amount: usd(12_500)},
    });
  });

  it('preserves persisted units, discount, and tax in exact minor units', () => {
    const jpy = (amount: number) => ({amount, currency: 'JPY'});
    const pricing = {
      lines: [
        {...baseLine, amount: jpy(1000), quantity: 2},
        {code: 'discount', label: 'Discount', amount: jpy(-250), quantity: 1},
      ],
      subtotal: jpy(1750), tax: jpy(175), deposit: jpy(0), total: jpy(1925),
    };
    expect(projectBookingDocumentPreview({
      booking: {...booking, state: 'completed', pricing},
      payment: {...payment, amount: jpy(1925)},
      hasRecordedRefunds: false,
    })).toEqual({
      status: 'available',
      pricing,
      payment: {provider: 'staging_mock', state: 'succeeded', amount: jpy(1925)},
    });
  });

  it.each([
    {name: 'missing payment', linkedPayment: null},
    {name: 'different payment', linkedPayment: {...payment, id: otherId}},
    {name: 'different booking', linkedPayment: {...payment, bookingId: otherId}},
    {name: 'different tenant', linkedPayment: {...payment, tenantId: otherId}},
    {name: 'partial capture', linkedPayment: {...payment, amount: usd(2_500)}},
    {name: 'overpayment', linkedPayment: {...payment, amount: usd(12_501)}},
    {name: 'mismatched payment currency', linkedPayment: {...payment, amount: {amount: 12_500, currency: 'CAD'}}},
    {name: 'unsettled payment', linkedPayment: {...payment, state: 'processing'}},
    {name: 'partially refunded payment', linkedPayment: {...payment, state: 'partially_refunded'}},
    {name: 'invalid payment provider', linkedPayment: {...payment, provider: ''}},
  ])('is unavailable for $name', ({linkedPayment}) => {
    expect(projectBookingDocumentPreview({booking, payment: linkedPayment, hasRecordedRefunds: false}))
      .toEqual({status: 'unavailable'});
  });

  it.each([
    {name: 'missing saved pricing', pricing: {}},
    {name: 'missing lines', pricing: {...persisted, lines: []}},
    {name: 'missing stored quantity', pricing: {...persisted, lines: [{code: 'base', label: baseLine.label, amount: baseLine.amount}]}},
    {name: 'wrong line currency', pricing: {...persisted, lines: [{...baseLine, amount: {amount: 12_500, currency: 'CAD'}}]}},
    {name: 'mismatched tax currency', pricing: {...persisted, tax: {amount: 0, currency: 'CAD'}}},
    {name: 'line arithmetic mismatch', pricing: {...persisted, lines: [{...baseLine, quantity: 2}]}},
    {name: 'overflowing line contribution', pricing: {...persisted, lines: [{...baseLine, amount: usd(Number.MAX_SAFE_INTEGER), quantity: 2}]}},
    {name: 'subtotal and tax mismatch', pricing: {...persisted, tax: usd(1)}},
    {name: 'invalid negative tax', pricing: {...persisted, total: usd(12_499), tax: usd(-1)}},
    {name: 'configured deposit', pricing: {...persisted, deposit: usd(1_000)}},
  ])('is unavailable for $name', ({pricing}) => {
    expect(projectBookingDocumentPreview({
      booking: {...booking, pricing}, payment, hasRecordedRefunds: false,
    })).toEqual({status: 'unavailable'});
  });

  it.each(['draft', 'pending_payment', 'cancelled', 'refunded', 'failed'])('does not project a %s booking', (state) => {
    expect(projectBookingDocumentPreview({
      booking: {...booking, state}, payment, hasRecordedRefunds: false,
    })).toEqual({status: 'unavailable'});
  });

  it('leaves documents with recorded refunds unsupported even if the payment state still reports succeeded', () => {
    expect(projectBookingDocumentPreview({booking, payment, hasRecordedRefunds: true}))
      .toEqual({status: 'unavailable'});
  });
});
