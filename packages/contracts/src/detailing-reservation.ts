import {z} from 'zod';
import {Address} from './booking';
import {DetailingQuoteInput,DetailingQuoteReceipt,SaveDetailingDraft} from './detailing-publication';
import {Money} from './money';
const Id=z.string().guid().regex(/^[0-9a-f-]+$/);
const Instant=z.string().datetime().refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v);
export const DetailingReservationInput=z.object({schemaVersion:z.literal(1),idempotencyKey:z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/),selection:DetailingQuoteInput,customer:z.object({name:SaveDetailingDraft.shape.name,email:z.string().max(254).email().refine(s=>s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s))}).strict(),requestedStart:Instant}).strict();
export type DetailingReservationInput=z.infer<typeof DetailingReservationInput>;
const RequestReceipt=z.object({versionId:Id,installationId:Id,serviceId:Id,bookingId:Id,reference:z.string().regex(/^LMN-[A-Z0-9]{6,32}$/),selection:DetailingQuoteInput,pricing:DetailingQuoteReceipt.shape.pricing,slot:z.object({start:Instant,end:Instant}).strict(),state:z.literal('draft'),confirmed:z.literal(false),paymentMode:z.literal('unavailable')}).strict();
const verifiedQuote=(r:z.infer<typeof RequestReceipt>)=>Date.parse(r.slot.end)>Date.parse(r.slot.start)&&DetailingQuoteReceipt.safeParse({schemaVersion:1,versionId:r.versionId,installationId:r.installationId,serviceId:r.serviceId,expiresAt:r.slot.end,pricingModel:'package_subtotal_vehicle_multiplier',selection:r.selection,pricing:r.pricing,bookingMode:'unavailable',paymentMode:'unavailable'}).success;
export const DetailingRequestReceipt=z.object({schemaVersion:z.literal(1),...RequestReceipt.shape}).strict().refine(verifiedQuote);
export type DetailingRequestReceipt=z.infer<typeof DetailingRequestReceipt>;

const addressText=(max:number)=>z.string().refine(value=>!/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value))
 .transform(value=>value.replace(/^ +| +$/g,''))
 .refine(value=>value.length>0&&Array.from(value).length<=max);
const BookingAddress=Address.extend({
 line1:addressText(300),line2:addressText(300).optional(),city:addressText(100),region:addressText(100).optional(),
 postalCode:addressText(30).optional(),country:addressText(2).refine(value=>/^[A-Za-z]{2}$/.test(value)).transform(value=>value.toUpperCase()),
}).strict();
export const DetailingFulfillmentSelection=DetailingQuoteInput.extend({locationId:DetailingQuoteInput.shape.locationId.unwrap()}).strict();
export type DetailingFulfillmentSelection=z.infer<typeof DetailingFulfillmentSelection>;
export const DetailingFulfillmentReservationInput=DetailingReservationInput.extend({
 schemaVersion:z.literal(2),selection:DetailingFulfillmentSelection,address:BookingAddress.optional(),
}).strict();
export type DetailingFulfillmentReservationInput=z.infer<typeof DetailingFulfillmentReservationInput>;
export const DetailingFulfillmentRequestReceipt=z.object({
 schemaVersion:z.literal(2),...RequestReceipt.shape,selection:DetailingFulfillmentSelection,
}).strict().refine(verifiedQuote);
export type DetailingFulfillmentRequestReceipt=z.infer<typeof DetailingFulfillmentRequestReceipt>;
export const DetailingHoldReceipt=z.object({schemaVersion:z.literal(1),versionId:Id,installationId:Id,serviceId:Id,bookingId:Id,holdId:Id,status:z.literal('active'),expiresAt:Instant}).strict();
export type DetailingHoldReceipt=z.infer<typeof DetailingHoldReceipt>;

export const DetailingFulfillmentHoldReceipt = DetailingHoldReceipt.extend({
  schemaVersion: z.literal(2),
  slot: RequestReceipt.shape.slot,
}).strict().refine(hold => Date.parse(hold.slot.end) > Date.parse(hold.slot.start) &&
  Date.parse(hold.expiresAt) <= Date.parse(hold.slot.start));
export type DetailingFulfillmentHoldReceipt = z.infer<typeof DetailingFulfillmentHoldReceipt>;

export const DetailingFulfillmentTestPaymentReadiness = DetailingFulfillmentHoldReceipt.safeExtend({
  bookingState: z.literal('draft'),
  testPaymentEligible: z.literal(true),
  provider: z.literal('staging_mock'),
  simulated: z.literal(true),
  total: Money.strict().refine(total => total.amount > 0),
}).strict();
export type DetailingFulfillmentTestPaymentReadiness = z.infer<typeof DetailingFulfillmentTestPaymentReadiness>;

export const DetailingFulfillmentTestPaymentReceipt = z.object({
  schemaVersion: z.literal(2),
  versionId: Id,
  installationId: Id,
  serviceId: Id,
  bookingId: Id,
  paymentId: Id,
  holdId: Id,
  reference: RequestReceipt.shape.reference,
  slot: RequestReceipt.shape.slot,
  state: z.literal('confirmed'),
  replayed: z.boolean(),
  provider: z.literal('staging_mock'),
  simulated: z.literal(true),
  realPayment: z.literal(false),
  productionMoney: z.literal(false),
  total: DetailingFulfillmentTestPaymentReadiness.shape.total,
}).strict().refine(receipt => Date.parse(receipt.slot.end) > Date.parse(receipt.slot.start));
export type DetailingFulfillmentTestPaymentReceipt = z.infer<typeof DetailingFulfillmentTestPaymentReceipt>;

export const DetailingFulfillmentQuoteReceipt = z.object({
  ...DetailingQuoteReceipt.shape,
  schemaVersion: z.literal(2),
  selection: DetailingFulfillmentSelection,
}).strict().refine(receipt => DetailingQuoteReceipt.safeParse({...receipt, schemaVersion: 1}).success);
export type DetailingFulfillmentQuoteReceipt = z.infer<typeof DetailingFulfillmentQuoteReceipt>;

export function detailingFulfillmentSelectionMatches(left: DetailingFulfillmentSelection, right: DetailingFulfillmentSelection): boolean {
  return left.packageId === right.packageId && left.vehicleId === right.vehicleId &&
    left.locationId === right.locationId && left.addonIds.length === right.addonIds.length &&
    left.addonIds.every(id => right.addonIds.includes(id));
}

export const DetailingFulfillmentRecoveryToken = z.string().regex(/^dvr_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const PrepareDetailingFulfillmentPaymentRecovery = z.object({
  recoveryDigest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const DetailingFulfillmentPaymentRecoveryReceipt = z.object({
  schemaVersion: z.literal(2),
  installationId: Id,
  versionId: Id,
  serviceId: Id,
  sessionExpiresAt: Instant,
  expiresAt: Instant,
}).strict().refine(receipt => Date.parse(receipt.expiresAt) - Date.parse(receipt.sessionExpiresAt) === 1_800_000);
export type DetailingFulfillmentPaymentRecoveryReceipt = z.infer<typeof DetailingFulfillmentPaymentRecoveryReceipt>;

export const DetailingFulfillmentPaymentRecoveryStatus = z.discriminatedUnion('status', [
  z.object({schemaVersion: z.literal(2), status: z.literal('unverified')}).strict(),
  z.object({
    schemaVersion: z.literal(2),
    status: z.literal('confirmed'),
    installationId: Id,
    versionId: Id,
    serviceId: Id,
    reference: RequestReceipt.shape.reference,
    slot: RequestReceipt.shape.slot,
    total: DetailingFulfillmentTestPaymentReadiness.shape.total,
    simulated: z.literal(true),
  }).strict(),
]).refine(receipt => receipt.status === 'unverified' || Date.parse(receipt.slot.end) > Date.parse(receipt.slot.start));
export type DetailingFulfillmentPaymentRecoveryStatus = z.infer<typeof DetailingFulfillmentPaymentRecoveryStatus>;
