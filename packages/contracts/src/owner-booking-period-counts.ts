import {z} from 'zod';

const Count = z.number().int().nonnegative();
const Period = z.object({
  confirmed: Count,
  completed: Count,
  cancelled: Count,
}).strict();

export const OwnerBookingPeriodCounts = z.object({
  tenantId: z.uuid(),
  timezone: z.string().min(1).max(100),
  localDate: z.iso.date(),
  today: Period,
  week: Period,
  month: Period,
}).strict();

export type OwnerBookingPeriodCounts = z.infer<typeof OwnerBookingPeriodCounts>;
