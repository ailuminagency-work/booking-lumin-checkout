import {z} from 'zod';

export const PaidJourneyCustomerFieldRecoveryToken = z.string().regex(/^v9r_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const installation = z.string().guid().refine(value => value === value.toLowerCase());

export const PreparePaidJourneyCustomerFieldPaymentRecovery = z.object({recoveryDigest: digest}).strict();
export const PaidJourneyCustomerFieldPaymentRecoveryReceipt = z.object({
  schemaVersion: z.literal(2),
  installationId: installation,
  expiresAt: z.iso.datetime({precision: 3}),
}).strict();
export type PaidJourneyCustomerFieldPaymentRecoveryReceipt =
  Readonly<z.infer<typeof PaidJourneyCustomerFieldPaymentRecoveryReceipt>>;