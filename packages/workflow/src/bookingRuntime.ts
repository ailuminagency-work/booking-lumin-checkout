import {z} from 'zod';
import {WebsiteSession} from './websiteAdaptation';

const id=z.string().uuid();
const date=z.iso.datetime();
const amount=z.number().int().safe().nonnegative();
const field=z.string().regex(/^[a-z][a-z0-9_\-]{0,99}$/i);
const answer=z.string().max(400);
const answers=z.record(field,z.union([answer,z.number().int().safe(),z.array(answer).max(30)]));
const customer=z.record(field,answer);
export const BookingOption=z.strictObject({
  start:date,end:date,resourceId:id.nullable(),resourceName:z.string(),remaining:z.number().int().positive(),
}).refine(s=>s.end>s.start);
export type BookingOption=z.infer<typeof BookingOption>;
const mutation={idempotencyKey:id},subject={...mutation,quoteId:id};
// Preferences only. The published session supplies the tenant, offering and
// currency. No availability, authoritative prices or lead state from the guest.
const shortText=(limit:number)=>z.string().trim().min(1).max(limit).regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const InquiryDetails=z.strictObject({
  name:shortText(200),email:z.string().trim().email().max(254),
  requestedDate:z.iso.date().optional(),endDate:z.iso.date().optional(),
  guests:z.number().int().min(1).max(9999).optional(),
  budget:z.string().regex(/^[1-9]\d{0,8}(?:\.\d{1,2})?$/).optional(),
  accommodation:shortText(100).optional(),attractions:shortText(150).optional(),details:shortText(400),
}).refine(x=>!x.endDate||!!x.requestedDate&&x.requestedDate<=x.endDate);
export type InquiryDetails=z.infer<typeof InquiryDetails>;
export const BookingCommand=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('status')}),
  z.strictObject({action:z.literal('inquire'),idempotencyKey:z.uuidv4(),versionId:id,details:InquiryDetails}),
  z.strictObject({action:z.literal('availability'),answers}),
  z.strictObject({action:z.literal('quote'),...mutation,answers,option:BookingOption}),
  z.strictObject({action:z.literal('hold'),...subject}),
  z.strictObject({action:z.literal('customer'),...subject,customer}),
  // These are intents. The API independently authorizes the selected rail,
  // held quote, merchant and order state before accepting either wallet step.
  z.strictObject({action:z.literal('pay'),...subject,
    testInstrument:z.enum(['declined_test_card','paypal_sandbox','paypal_capture']).optional()}),
  z.strictObject({action:z.literal('restart'),...subject}),
]);
export type BookingCommand=z.infer<typeof BookingCommand>;
export const BookingRequest=z.strictObject({siteId:id,sessionKey:z.uuidv4(),command:BookingCommand});
export type BookingRequest=z.infer<typeof BookingRequest>;
export const BookingProblem=z.enum(['NOT_AVAILABLE','RESOURCE_CHANGED','CAPACITY_CHANGED','HOLD_EXPIRED',
  'PRICE_CHANGED','INVALID_CUSTOMER','ELIGIBILITY_FAILED','PAYMENT_ACTION_REQUIRED','PAYMENT_PROCESSING',
  'PAYMENT_FAILED','PAYMENT_UNKNOWN','BOOKING_CONFLICT','JOURNEY_UPDATED','INTEGRATION_UNAVAILABLE',
  'TEMPORARY_FAILURE','SESSION_EXPIRED','INVALID_CONFIGURATION','CAPABILITY_UNSUPPORTED']);
export type BookingProblem=z.infer<typeof BookingProblem>;
export const BookingQuote=z.strictObject({
  id,option:BookingOption,lines:z.array(z.strictObject({label:z.string(),amount:z.number().int().safe()})),
  total:amount,due:amount,tax:amount,deposit:amount,currency:z.string().regex(/^[A-Z]{3}$/),
  expiresAt:date,location:z.string(),
}).refine(q=>q.total+q.deposit===q.due&&q.lines.reduce((n,l)=>n+l.amount,q.tax)===q.total);
export type BookingQuote=z.infer<typeof BookingQuote>;
// The underlying publication is an immutable Wave 5 document. Transaction
// authorization is a separate, explicitly enabled staging API capability.
export const BookingState=z.strictObject({
  website:WebsiteSession,phase:z.enum(['CONFIGURE','QUOTED','HELD','REVIEW','CONFIRMED','EXPIRED',
    'PROCESSING','UNKNOWN','FAILED','ACTION_REQUIRED','CANCELLED','COMPLETED']),
  currentAssignment:z.strictObject({start:date,end:date,resourceId:id.nullable(),resourceName:z.string()})
    .refine(a=>a.end>a.start).optional(),
  options:z.array(BookingOption),answers,customer,quote:BookingQuote.nullable(),
  hold:z.strictObject({id,expiresAt:date}).nullable(),minimumAge:z.number().int().min(1).max(120).nullable(),
  paymentId:id.nullable(),reference:z.string().min(1).nullable(),now:date,
  inquiryReceipt:z.string().regex(/^INQ-[0-9A-F]{16}$/).optional(),
  processor:z.enum(['paypal_sandbox','stripe_connect']).optional(),
  stripeAccountId:z.string().regex(/^acct_[A-Za-z0-9]{8,64}$/).optional(),
  stripePublicKey:z.string().regex(/^pk_test_[A-Za-z0-9]{12,200}$/).optional(),
  stripeStarted:z.literal(true).optional(),
  stripeAuthentication:z.literal(true).optional(),
  approvalUrl:z.string().regex(/^https:\/\/www\.sandbox\.paypal\.com\/checkoutnow\?token=[A-Z0-9]{17}$/).optional(),
  captureReady:z.literal(true).optional(),
}).refine(s=>{
  // An inquiry terminates before scheduling. Never reuse a booking reference
  // or return the guest's contact details from a saved inquiry session.
  if(s.website.contract.inquiryOnly){
    return s.phase==='CONFIGURE'&&s.quote===null&&s.hold===null&&s.paymentId===null&&s.reference===null&&
      !s.currentAssignment&&!s.processor&&!s.approvalUrl&&!s.captureReady&&!s.stripeAccountId&&!s.stripePublicKey&&
      !s.stripeStarted&&!s.stripeAuthentication&&!s.options.length&&!Object.keys(s.customer).length&&!Object.keys(s.answers).length;
  }
  if(s.inquiryReceipt)return false;
  if(s.processor==='stripe_connect'){
    if(!s.stripeAccountId||!s.stripePublicKey||s.phase!=='REVIEW')return false;
    if(s.stripeAuthentication&&!s.stripeStarted)return false;
  }else if(s.stripeAccountId||s.stripePublicKey||s.stripeStarted||s.stripeAuthentication)return false;
  if(s.approvalUrl&&(s.phase!=='ACTION_REQUIRED'||s.processor!=='paypal_sandbox'))return false;
  if(s.captureReady&&(s.phase!=='REVIEW'||s.processor!=='paypal_sandbox'))return false;
  if((s.phase==='CONFIGURE')!==(s.quote===null))return false;
  if(s.quote&&s.quote.currency!==s.website.contract.currency)return false;
  if(!['EXPIRED','CONFIGURE','QUOTED'].includes(s.phase)&&!s.hold)return false;
  if(['CONFIRMED','CANCELLED','COMPLETED'].includes(s.phase))
    return !!s.paymentId&&!!s.reference&&!!s.customer.name&&!!s.customer.email;
  if(s.currentAssignment)return false;
  return s.reference===null&&s.paymentId===null;
});
export type BookingState=z.infer<typeof BookingState>;
