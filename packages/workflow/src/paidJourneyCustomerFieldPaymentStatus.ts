import {z} from 'zod';

const Id = z.string().guid().refine(value => value === value.toLowerCase());

/**
 * Read-only evidence for a current V9 customer session. An unverified result
 * never authorizes a write or says a payment attempt failed.
 */
export const PaidJourneyCustomerFieldPaymentStatus = z.discriminatedUnion('status', [
  z.object({schemaVersion: z.literal(2), status: z.literal('unverified')}).strict(),
  z.object({
    schemaVersion: z.literal(2),
    status: z.literal('confirmed'),
    installationId: Id,
    versionId: Id,
    serviceId: Id,
    reference: z.string().regex(/^LMN-[A-F0-9]{32}$/),
    amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    currency: z.string().regex(/^[A-Z]{3}$/),
    simulated: z.literal(true),
  }).strict(),
]);
export type PaidJourneyCustomerFieldPaymentStatus = Readonly<z.infer<typeof PaidJourneyCustomerFieldPaymentStatus>>;
