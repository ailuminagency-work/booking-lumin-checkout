import {z} from 'zod';

export const RentalReferenceId=z.string().uuid().refine(value=>value===value.toLowerCase());
const Instant=z.iso.datetime({precision:3});
const RentalMinute=Instant.refine(value=>value.endsWith(':00.000Z'));
const DisplayName=z.string().min(1).max(200);
const Binding=z.object({schemaVersion:z.literal(1),installationId:RentalReferenceId,versionId:RentalReferenceId});
export const RentalReferenceInterval=z.object({start:RentalMinute,end:RentalMinute}).strict()
  .refine(({start,end})=>start<end&&start.slice(0,10)===end.slice(0,10));
export const RentalReferenceToken=z.string().regex(/^rhr_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const RentalReferenceOffer=Binding.extend({
  serviceName:DisplayName,vehicleName:DisplayName,timezone:z.literal('UTC'),
  periodMinutes:z.number().int().min(5).max(1440),
  minPeriods:z.number().int().min(1).max(30),
  maxPeriods:z.number().int().min(1).max(30),
}).strict().refine(value=>value.minPeriods<=value.maxPeriods);
export const RentalReferenceAvailability=Binding.extend({
  interval:RentalReferenceInterval,status:z.enum(['available','unavailable']),
}).strict();
export const RentalReferenceHoldInput=z.object({
  interval:RentalReferenceInterval,
  customer:z.object({
    name:z.string().trim().min(1).max(120).refine(value=>!/[\u0000-\u001f\u007f]/.test(value)),
    email:z.string().trim().email().max(254),
  }).strict(),
}).strict();

export const RentalReferenceHoldStatus=z.discriminatedUnion('status',[
  Binding.extend({status:z.enum(['unverified','unavailable'])}).strict(),
  Binding.extend({
    status:z.enum(['held','expired','ended']),
    interval:RentalReferenceInterval, reference:z.string().regex(/^LMN-[A-Z0-9]{6,32}$/),expiresAt:Instant,
  }).strict(),
]);
export type RentalReferenceOffer=z.infer<typeof RentalReferenceOffer>;
export type RentalReferenceInterval=z.infer<typeof RentalReferenceInterval>;
export type RentalReferenceHoldInput=z.infer<typeof RentalReferenceHoldInput>;
export type RentalReferenceHoldStatus=z.infer<typeof RentalReferenceHoldStatus>;

export function rentalReferenceAttemptBinding(key:string,input:RentalReferenceHoldInput){
  return JSON.stringify(['booking-lumin-rental-hold-v1',key,RentalReferenceHoldInput.parse(input)]);
}
