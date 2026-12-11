import {z} from 'zod';

const Id = z.string().guid().refine(value => value === value.toLowerCase());
const Instant = z.iso.datetime({precision: 3});

const ScheduleChange = z.strictObject({
  revision: z.number().int().positive().safe(),
  previousStart: Instant,
  newStart: Instant,
  recordedAt: Instant,
}).refine(event => event.previousStart !== event.newStart);

export const OwnerBookingScheduleActivity = z.strictObject({
  schemaVersion: z.literal(1),
  tenantId: Id,
  bookingId: Id,
  events: z.array(ScheduleChange).max(25),
  hasOlderEvents: z.boolean(),
}).refine(({events,hasOlderEvents}) => (!hasOlderEvents || events.length === 25) &&
  events.every((event,index) => index === 0 || events[index-1]!.revision > event.revision));

export type OwnerBookingScheduleActivity = z.infer<typeof OwnerBookingScheduleActivity>;
