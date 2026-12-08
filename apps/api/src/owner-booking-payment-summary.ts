import type {Pool, PoolClient} from 'pg';
import {Money} from '@lumin/contracts';
import {z} from 'zod';
import {projectBookingDocumentPreview} from './booking-document-preview';
import {Uuid} from './contracts';
import {FlowError} from './repository';

const summaryIdentity = {tenantId: Uuid, bookingId: Uuid};
const ExactMoney = Money.strict();
export const OwnerBookingPaymentSummary = z.discriminatedUnion('status', [
  z.strictObject({status: z.literal('unavailable'), ...summaryIdentity}),
  z.strictObject({
    status: z.literal('available'),
    ...summaryIdentity,
    pricing: z.strictObject({
      lines: z.array(z.strictObject({
        label: z.string().min(1).max(200).refine(value => value.trim().length > 0 && !/\p{Cc}/u.test(value)),
        amount: ExactMoney,
        quantity: z.number().int().positive().safe(),
      })).min(1).max(100),
      subtotal: ExactMoney,
      tax: ExactMoney,
      total: ExactMoney,
    }),
    payment: z.strictObject({state: z.literal('succeeded'), amount: ExactMoney, simulated: z.boolean()}),
  }),
]);
export type OwnerBookingPaymentSummary = z.infer<typeof OwnerBookingPaymentSummary>;
export type OwnerBookingPaymentSummaryReader = (actor: string, tenant: string, booking: string) => Promise<OwnerBookingPaymentSummary>;

const persistedRow = z.strictObject({
  booking: z.strictObject({id: Uuid, tenantId: Uuid, paymentId: Uuid.nullable(), state: z.string(), pricing: z.unknown()}),
  payment: z.strictObject({id: Uuid, tenantId: Uuid, bookingId: Uuid, provider: z.string(), state: z.string(), amount: ExactMoney}).nullable(),
  hasRecordedRefunds: z.boolean(),
  hasOtherPayments: z.boolean(),
});

// Read the booking snapshot and only its exact linked payment. Amounts come
// from the booking's history, never the current service catalog. Check that
// pricing numerics are integral in Postgres before the JSON parser can round
// them into JavaScript numbers. The projection separately checks safe range.
const PAYMENT_SUMMARY_SQL = `select jsonb_build_object(
  'booking', jsonb_build_object('id', b.id, 'tenantId', b.tenant_id, 'state', b.state, 'paymentId', b.payment_id,
    'pricing', case when (
      case when jsonb_typeof(b.pricing->'lines') = 'array' then jsonb_array_length(b.pricing->'lines') end
    ) between 1 and 100 then
      case when not exists (
        select 1 from (
          select scalar.value from (values
            (b.pricing#>'{subtotal,amount}'), (b.pricing#>'{tax,amount}'),
            (b.pricing#>'{deposit,amount}'), (b.pricing#>'{total,amount}')
          ) scalar(value)
          union all
          select scalar.value from jsonb_array_elements(b.pricing->'lines') line(item)
          cross join lateral (values (line.item#>'{amount,amount}'), (line.item->'quantity')) scalar(value)
        ) units
        where case when jsonb_typeof(units.value) = 'number' then
          units.value::numeric <> trunc(units.value::numeric)
        else true end
      ) then b.pricing else null end
    else null end),
  'payment', case when p.id is not null then jsonb_build_object(
    'id', p.id, 'tenantId', p.tenant_id, 'bookingId', p.booking_id, 'state', p.state, 'provider', p.provider,
    'amount', jsonb_build_object('amount', p.amount, 'currency', p.currency)) else null end,
  'hasRecordedRefunds', exists (
    select 1 from public.refunds r
    where r.tenant_id = b.tenant_id and (r.booking_id = b.id or r.payment_id = p.id)
  ),
  'hasOtherPayments', exists (
    select 1 from public.payments other
    where other.tenant_id = b.tenant_id and other.booking_id = b.id and other.id is distinct from b.payment_id
  )
) as result from public.bookings b
left join public.payments p on p.id = b.payment_id and p.tenant_id = b.tenant_id and p.booking_id = b.id
where b.tenant_id = $1::uuid and b.id = $2::uuid`;

export function createOwnerBookingPaymentSummaryReader(pool: Pool): OwnerBookingPaymentSummaryReader {
  return async (actor, tenant, booking) => {
    if (![actor, tenant, booking].every(id => Uuid.safeParse(id).success)) throw new FlowError('INVALID_REQUEST');
    const tenantId = tenant.toLowerCase();
    const bookingId = booking.toLowerCase();
    const unavailable = {status: 'unavailable', tenantId, bookingId} as const;
    let client: PoolClient | undefined;
    let broken = false;
    try {
      client = await pool.connect();
      // flow_actor holds SHARE locks on the tenant and membership until commit.
      // The repeatable-read transaction preserves one snapshot and issues no writes.
      await client.query('begin isolation level repeatable read');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      await client.query('select lumin.flow_actor($1::uuid,$2::uuid,true)', [actor.toLowerCase(), tenantId]);
      const stored = await client.query(PAYMENT_SUMMARY_SQL, [tenantId, bookingId]);
      if (stored.rows.length !== 1) throw new FlowError('NOT_AVAILABLE');
      const parsed = persistedRow.safeParse(stored.rows[0]?.result);
      if (parsed.success && (parsed.data.booking.tenantId !== tenantId || parsed.data.booking.id !== bookingId)) {
        throw new FlowError('NOT_AVAILABLE');
      }
      await client.query('commit');
      if (!parsed.success || parsed.data.hasOtherPayments) return unavailable;

      const preview = projectBookingDocumentPreview(parsed.data);
      if (preview.status === 'unavailable') return unavailable;
      const {lines, subtotal, tax, total} = preview.pricing;
      const summary = OwnerBookingPaymentSummary.safeParse({
        status: 'available',
        tenantId,
        bookingId,
        pricing: {lines: lines.map(({label, amount, quantity}) => ({label, amount, quantity})), subtotal, tax, total},
        payment: {
          amount: preview.payment.amount,
          state: preview.payment.state,
          simulated: ['mock', 'staging_mock'].includes(preview.payment.provider),
        },
      });
      return summary.success ? summary.data : unavailable;
    } catch (error) {
      try { await client?.query('rollback'); } catch { broken = true; }
      if (error instanceof FlowError) throw error;
      const code = (error as {code?: string}).code;
      throw new FlowError(code === '42501' ? 'FORBIDDEN' :
        ['40001', '40P01', '55P03', '57014'].includes(String(code)) ? 'CONFLICT' : 'INTERNAL_ERROR');
    } finally {
      client?.release(broken);
    }
  };
}
