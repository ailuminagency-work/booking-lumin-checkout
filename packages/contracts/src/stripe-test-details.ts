import {z} from 'zod';
import {TenantId} from './tenant';

const eligibility=z.enum(['active','inactive','unknown']);
const host=z.string().min(3).max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/);
export const StripeTestDetails=z.strictObject({
  tenantId:TenantId, mode:z.literal('SANDBOX'), provider:z.literal('stripe'),
  revision:z.number().int().positive().safe(), observedAt:z.string().datetime(),
  methods:z.strictObject({card:z.boolean(),applePay:z.boolean(),googlePay:z.boolean()}).nullable(),
  domains:z.array(z.strictObject({host,enabled:z.boolean(),applePay:eligibility,googlePay:eligibility})).max(100),
  payouts:z.array(z.strictObject({
    amountMinor:z.number().int().nonnegative().safe(),currency:z.string().regex(/^[A-Z]{3}$/),
    status:z.enum(['paid','pending','in_transit','canceled','failed']),arrival:z.string().date(),
  })).max(10),
  moreDomains:z.boolean(),morePayouts:z.boolean(),
});
export type StripeTestDetails=z.infer<typeof StripeTestDetails>;
