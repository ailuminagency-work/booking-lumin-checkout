import type {Pool} from 'pg';
import {describe, expect, it, vi} from 'vitest';
import {createOwnerBookingTestInvoiceRepository} from './owner-booking-test-invoice';

const actor = '82000000-0000-4000-8000-000000000001';
const tenant = '82000000-0000-4000-8000-000000000004';
const booking = '82000000-0000-4000-8000-000000000010';
const document = {
  schemaVersion: 1, kind: 'test-invoice', simulated: true,
  invoiceId: 'c793049c-67c6-47aa-909d-ed2b8ae81203', tenantId: tenant, bookingId: booking,
  issuedAt: '2026-12-10T20:00:00.000Z', bookingReference: 'INVTEST-10',
  businessName: 'Invoice Business', customerName: 'Invoice Customer', currency: 'USD',
  lines: [{label: 'Saved cleaning', quantity: 2, unitMinor: 70}, {label: 'Saved discount', quantity: 1, unitMinor: -20}],
  subtotalMinor: 120, taxMinor: 5, totalMinor: 125, paidMinor: 125,
};
function fixture(raw: unknown = document, options?: {error?: string; failedRollback?: boolean}) {
  const query = vi.fn(async (sql: string, _params?: string[]) => {
    if (sql === 'rollback' && options?.failedRollback) throw Error('rollback unavailable');
    if (sql.includes('public.')) {
      if (options?.error) throw Object.assign(Error('private diagnostic'), {code: options.error});
      return {rows: [{document: raw}]};
    }
    return {rows: []};
  });
  const release = vi.fn();
  const connect = vi.fn(async () => ({query, release}));
  const repository = createOwnerBookingTestInvoiceRepository({connect} as unknown as Pool);
  return {repository, query, release, connect};
}
const args = [actor, tenant, booking] as const;

describe('owner test invoice database boundary', () => {
  it('reads and issues only through the respective tenant-scoped RPCs', async () => {
    const {repository, query, release} = fixture();
    await expect(repository.read(...args)).resolves.toEqual({status: 'issued', invoice: document});
    await expect(repository.issue(...args)).resolves.toEqual({status: 'issued', invoice: document});
    expect(query.mock.calls.filter(([sql]) => sql.includes('public.'))).toEqual([
      ['select public.read_owner_booking_test_invoice($1::uuid,$2::uuid,$3::uuid) as document', args],
      ['select public.issue_owner_booking_test_invoice($1::uuid,$2::uuid,$3::uuid) as document', args],
    ]);
    expect(query.mock.calls.map(([sql]) => sql).filter(sql => sql === 'commit')).toHaveLength(2);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('returns only the verified scope when the document is explicitly unavailable', async () => {
    const {repository} = fixture(null);
    await expect(repository.read(...args)).resolves.toEqual({status: 'unavailable', tenantId: tenant, bookingId: booking});
  });

  it('rejects an invalid identifier before opening a database transaction', async () => {
    const {repository, connect} = fixture();
    await expect(repository.issue(actor, 'not-a-tenant', booking)).rejects.toMatchObject({code: 'INVALID_REQUEST'});
    expect(connect).not.toHaveBeenCalled();
  });

  it.each([
    ['foreign tenant', {...document, tenantId: actor}],
    ['mismatched booking', {...document, bookingId: tenant}],
    ['extra private field', {...document, customerEmail: 'private@example.test'}],
    ['incorrect total', {...document, paidMinor: document.paidMinor - 1}],
    ['unsupported payment mode', {...document, simulated: false}],
    ['contradictory line items', {...document, lines: [{label: 'different line', quantity: 1, unitMinor: 5}]}],
    ['format control', {...document, customerName: 'Customer\u2028hidden'}],
  ])('rolls back instead of returning %s', async (_case, raw) => {
    const {repository, query, release} = fixture(raw);
    await expect(repository.issue(...args)).rejects.toMatchObject({code: 'INTERNAL_ERROR'});
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(release).toHaveBeenCalledWith(false);
  });

  it('returns a bounded forbidden error and drops the connection if rollback fails', async () => {
    const {repository, query, release} = fixture(null, {error: '42501', failedRollback: true});
    await expect(repository.issue(...args)).rejects.toMatchObject({code: 'FORBIDDEN'});
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(release).toHaveBeenCalledWith(true);
  });

  it('returns a bounded conflict for a stalled booking lock without a retry', async () => {
    const {repository, query} = fixture(null, {error: '55P03'});
    await expect(repository.issue(...args)).rejects.toMatchObject({code: 'CONFLICT'});
    expect(query.mock.calls.filter(([sql]) => sql.includes('issue_owner_booking_test_invoice'))).toHaveLength(1);
  });
});
