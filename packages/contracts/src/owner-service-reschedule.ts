import {z} from 'zod';
import {BusinessTimezone} from './business-profile';

const Id = z.string().guid().refine(value => value === value.toLowerCase());
const Instant = z.iso.datetime({precision: 3});
const ServiceSlot = z.object({start: Instant, end: Instant}).strict().refine(value => value.start < value.end);
const Revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const Identity = z.object({tenantId: Id, bookingId: Id});

export const OwnerServiceSlotReschedule = z.object({
  bookingId: Id,
  expectedScheduleRevision: Revision,
  expectedSlot: ServiceSlot,
  destinationStart: Instant,
}).strict().refine(value => value.destinationStart !== value.expectedSlot.start);
export type OwnerServiceSlotReschedule = z.infer<typeof OwnerServiceSlotReschedule>;

export const OwnerServiceSlotRescheduleReceipt = Identity.extend({
  schemaVersion: z.literal(1), serviceId: Id, state: z.literal('confirmed'),
  originalSlot: ServiceSlot, slot: ServiceSlot,
  scheduleRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), rescheduledAt: Instant,
}).strict();
export type OwnerServiceSlotRescheduleReceipt = z.infer<typeof OwnerServiceSlotRescheduleReceipt>;

export const OwnerServiceSlotRescheduleDiscoveryQuery = z.object({bookingId: Id, from: Instant, to: Instant}).strict()
  .refine(({from, to}) => {
    const span = Date.parse(to) - Date.parse(from);
    return span > 0 && span <= 7 * 86400000;
  });
export type OwnerServiceSlotRescheduleDiscoveryQuery = z.infer<typeof OwnerServiceSlotRescheduleDiscoveryQuery>;

const durationMatches = (slot: z.infer<typeof ServiceSlot>, durationMinutes: number) =>
  Date.parse(slot.end) - Date.parse(slot.start) === durationMinutes * 60000;

export const OwnerServiceSlotRescheduleScope = Identity.extend({
  serviceId: Id, scheduleRevision: Revision, timezone: BusinessTimezone,
  durationMinutes: z.number().int().min(5).safe(),
  currentSlot: ServiceSlot,
}).strict().refine(result => durationMatches(result.currentSlot, result.durationMinutes));

export const OwnerServiceSlotRescheduleDiscoveryReceipt = z.discriminatedUnion('status', [
  Identity.extend({schemaVersion: z.literal(1), status: z.literal('unavailable')}).strict(),
  OwnerServiceSlotRescheduleScope.safeExtend({
    schemaVersion: z.literal(1), status: z.literal('eligible'), slots: z.array(ServiceSlot).max(2016),
  }).strict().refine(result => result.slots.every((slot, index) =>
    slot.start !== result.currentSlot.start && durationMatches(slot, result.durationMinutes) &&
    (index === 0 || result.slots[index - 1]!.start < slot.start),
  )),
]);
export type OwnerServiceSlotRescheduleDiscoveryReceipt = z.infer<typeof OwnerServiceSlotRescheduleDiscoveryReceipt>;

export function ownerServiceRescheduleReadMatches(
  receipt: OwnerServiceSlotRescheduleDiscoveryReceipt, tenantId: string, query: OwnerServiceSlotRescheduleDiscoveryQuery,
) {
  return receipt.tenantId === tenantId && receipt.bookingId === query.bookingId &&
    (receipt.status === 'unavailable' || receipt.slots.every(slot => slot.start >= query.from && slot.end <= query.to));
}

export function ownerServiceRescheduleMoveMatches(
  receipt: OwnerServiceSlotRescheduleReceipt, tenantId: string, request: OwnerServiceSlotReschedule,
) {
  const {bookingId, expectedSlot, expectedScheduleRevision, destinationStart} = request;
  return receipt.tenantId === tenantId && receipt.bookingId === bookingId && receipt.scheduleRevision === expectedScheduleRevision + 1 &&
    receipt.originalSlot.start === expectedSlot.start && receipt.originalSlot.end === expectedSlot.end &&
    receipt.slot.start === destinationStart &&
    Date.parse(receipt.slot.end) - Date.parse(receipt.slot.start) === Date.parse(expectedSlot.end) - Date.parse(expectedSlot.start);
}
