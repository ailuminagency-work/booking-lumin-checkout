import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {BookingRequest,type BookingState} from '@lumin/workflow';
import {FlowError} from './repository';
import {createRuntimeApi,runtimeTransaction,withReviewedJourneyQuote} from './customer-runtime';

export const JourneyPaymentRequest=z.object({siteId:z.uuid(),sessionKey:z.uuidv4(),quoteId:z.uuid()}).strict();
export type PaymentRequest=z.infer<typeof JourneyPaymentRequest>;
export type JourneyScope={checkoutOrigin:string;siteIds:readonly string[]};
type Processor='stripe_connect'|'paypal_sandbox';
type Quote={tenantId:string;bookingId:string;hold:NonNullable<BookingState['hold']>;quote:NonNullable<BookingState['quote']>};

// Binding belongs to the merchant connection the owner actually finished.
// A platform environment variable, stale observation or pending replacement
// alone must never identify the recipient of a customer payment.
export function withMerchant<T>(pool:Pool,scope:JourneyScope,origin:string,input:PaymentRequest,
  tenantId:string,provider:Processor,accountId:string,
  consume:(db:PoolClient,row:Quote)=>Promise<T>){
  const {siteId,sessionKey,quoteId}=JourneyPaymentRequest.parse(input);
  return withReviewedJourneyQuote(pool,scope.checkoutOrigin,scope,origin,{siteId,sessionKey},tenantId,quoteId,
    async(db,row)=>{
      const merchant=await db.query(`
        select c.account_id from public.payment_connections c
        join public.confirmable_payment_providers v on v.provider=c.provider
        join lateral (select account_id,resolved_at from public.payment_connection_handoffs
          where provider=c.provider and tenant_id=c.tenant_id order by created_at desc,handoff_id limit 1) h
          on h.account_id=c.account_id and h.resolved_at is not null
        where c.tenant_id=$1 and c.provider=$2 and c.account_id=$3 and c.status='connected'
          and c.charges_enabled and c.onboarding_complete and c.blocked_reason is null
          and (c.payouts_enabled or c.provider='paypal_sandbox')
          and c.last_observed_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()`,
        [tenantId,provider,accountId]);
      if(merchant.rowCount!==1)throw new FlowError('NOT_AVAILABLE');
      return consume(db,row);
    });
}

// A retry after commit must read the persisted receipt. Never treat provider
// success as booking success, or an old confirmation as a current booking.
export async function committedPayment(pool:Pool,scope:JourneyScope,origin:string,input:PaymentRequest,
  tenantId:string,provider:Processor,accountId:string){
  const {siteId,sessionKey,quoteId}=JourneyPaymentRequest.parse(input);
  if(!scope.siteIds.includes(siteId))throw new FlowError('FORBIDDEN');
  const hash=createHash('sha256').update(siteId+':'+sessionKey).digest('hex');
  const stored=await runtimeTransaction(pool,async db=>{
    const {rows}=await db.query(`
      select b.id,b.reference,p.id payment_id,p.provider,p.provider_intent_id,
        a.account_id stripe_merchant,y.account_id paypal_merchant,y.order_id
      from public.website_booking_sessions s
      join public.bookings b on b.id=s.booking_id and b.tenant_id=s.tenant_id
      join public.payments p on p.id=b.payment_id and p.booking_id=b.id and p.tenant_id=b.tenant_id
      left join public.journey_stripe_attempts a on a.quote_id=s.quote_id and a.tenant_id=s.tenant_id
        and a.booking_id=b.id and a.state='verified' and a.intent_id=p.provider_intent_id and a.livemode=false
      left join public.journey_paypal_attempts y on y.quote_id=s.quote_id and y.tenant_id=s.tenant_id
        and y.booking_id=b.id and y.state='verified' and y.capture_id=p.provider_intent_id and y.livemode=false
      where s.session_hash=$1 and s.site_id=$2 and s.quote_id=$3 and s.tenant_id=$4
        and s.record#>>'{website,profile,origin}'=$5 and s.expires_at>clock_timestamp()
        and b.state='confirmed' and p.state='succeeded'`,[hash,siteId,quoteId,tenantId,origin]);
    return rows[0];
  });
  if(!stored)return null;
  const stripe=provider==='stripe_connect';
  if(stored.provider!==provider||(stripe?stored.stripe_merchant:stored.paypal_merchant)!==accountId)
    throw new FlowError('CONFLICT');
  const read=await createRuntimeApi(pool,scope.checkoutOrigin,scope).execute(origin,
    BookingRequest.parse({siteId,sessionKey,command:{action:'status'}}));
  if(read.phase!=='CONFIRMED'||read.reference!==stored.reference||read.paymentId!==stored.payment_id||read.quote?.id!==quoteId)
    throw new FlowError('CONFLICT');
  return {bookingId:stored.id,reference:stored.reference,paymentId:stored.payment_id,quoteId,state:'confirmed',
    provider,livemode:false,simulated:false,
    ...(stripe?{intentId:stored.provider_intent_id}:{orderId:stored.order_id,captureId:stored.provider_intent_id})};
}
