import type {Pool, PoolClient} from 'pg';
import {BookingTestInvoice,BookingTestInvoiceView} from '@lumin/contracts';
import {Uuid} from './contracts';
import {FlowError} from './repository';

const invoiceRpc = {
  read: 'select public.read_owner_booking_test_invoice($1::uuid,$2::uuid,$3::uuid) as document',
  inspect: 'select public.inspect_owner_booking_test_invoice($1::uuid,$2::uuid,$3::uuid) as document',
  issue: 'select public.issue_owner_booking_test_invoice($1::uuid,$2::uuid,$3::uuid) as document',
} as const;

/** The caller must resolve actor from the authenticated request. Database scope is rechecked on every call. */
export function createOwnerBookingTestInvoiceRepository(pool: Pool) {
  async function request(operation: keyof typeof invoiceRpc, actor: string, tenant: string, booking: string): Promise<BookingTestInvoiceView> {
    if (![actor, tenant, booking].every(id => Uuid.safeParse(id).success)) throw new FlowError('INVALID_REQUEST');
    const tenantId = tenant.toLowerCase();
    const bookingId = booking.toLowerCase();
    let client: PoolClient | undefined;
    let discard = false;
    try {
      client = await pool.connect();
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result = await client.query(invoiceRpc[operation], [actor.toLowerCase(), tenantId, bookingId]);
      if (result.rows.length !== 1) throw new FlowError('INTERNAL_ERROR');
      const raw: unknown = result.rows[0]?.document;
      if (operation === 'inspect') {
        const parsed = BookingTestInvoiceView.safeParse(raw);
        if (!parsed.success) throw new FlowError('INTERNAL_ERROR');
        const scope = parsed.data.status === 'issued' ? parsed.data.invoice : parsed.data;
        if (scope.tenantId !== tenantId || scope.bookingId !== bookingId) throw new FlowError('INTERNAL_ERROR');
        await client.query('commit');
        return parsed.data;
      }
      if (raw === null) {
        await client.query('commit');
        return {status: 'unavailable', tenantId, bookingId};
      }
      const parsed = BookingTestInvoice.safeParse(raw);
      if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.bookingId !== bookingId) {
        throw new FlowError('INTERNAL_ERROR');
      }
      await client.query('commit');
      return {status: 'issued', invoice: parsed.data};
    } catch (error) {
      try { await client?.query('rollback'); } catch { discard = true; }
      if (error instanceof FlowError) throw error;
      const code = (error as {code?: string} | null)?.code;
      throw new FlowError(code === '42501' ? 'FORBIDDEN' :
        ['40001', '40P01', '55P03', '57014'].includes(code ?? '') ? 'CONFLICT' : 'INTERNAL_ERROR');
    } finally {
      client?.release(discard);
    }
  }
  return {
    inspect: (actor: string, tenant: string, booking: string) => request('inspect', actor, tenant, booking),
    read: (actor: string, tenant: string, booking: string) => request('read', actor, tenant, booking),
    issue: (actor: string, tenant: string, booking: string) => request('issue', actor, tenant, booking),
  };
}
