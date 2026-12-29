import type {Pool} from 'pg';
import {DetailingFulfillmentTestPaymentReadiness} from '@lumin/contracts';
import {createDetailingFulfillmentHoldBoundary, requireCurrentDetailingHold} from './detailing-fulfillment-hold';
import {mockPaymentsEnabled} from './mock-payment';
import {FlowError} from './repository';

/** Read-only eligibility evidence for the original V2 draft. No route or payment writer is registered. */
export function createDetailingFulfillmentTestPaymentReadiness(
  pool: Pool,
  approvedOrigins: readonly string[],
  env: Record<string, string|undefined>,
  clock = () => Date.now(),
) {
  const enabled = mockPaymentsEnabled(env) && env.BOOKING_LUMIN_ENV === 'staging' &&
    env.BOOKING_LUMIN_DETAILING_PUBLICATION === '1';
  const withHoldTarget = createDetailingFulfillmentHoldBoundary(pool, approvedOrigins, clock);

  return async (sessionToken: string, origin: string, input: unknown): Promise<DetailingFulfillmentTestPaymentReadiness> => {
    if (!enabled) throw new FlowError('UNSUPPORTED_CONFIG');
    return withHoldTarget(sessionToken, origin, input, async (client, binding) => {
      const {target, tenantId, activeHold} = binding;
      if (!activeHold) throw new FlowError('NOT_AVAILABLE');
      // The bound target already recomputed and compared canonical pricing,
      // exact address, selection and slot against this locked draft.
      requireCurrentDetailingHold(activeHold, binding, clock());
      const {rows} = await client.query(
        `select b.pricing->'total' as total from public.bookings b
         where b.id=$1::uuid and b.tenant_id=$2::uuid and b.state='draft' and b.payment_id is null`,
        [target.bookingId, tenantId],
      );
      const result = DetailingFulfillmentTestPaymentReadiness.safeParse({
        ...activeHold, bookingState: 'draft', testPaymentEligible: true,
        provider: 'staging_mock', simulated: true, total: rows[0]?.total,
      });
      if (rows.length !== 1 || !result.success) throw new FlowError('CONFLICT');
      requireCurrentDetailingHold(activeHold, binding, clock());
      return result.data;
    });
  };
}
