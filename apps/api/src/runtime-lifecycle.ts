import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {
  toInventoryService,type CalendarCheck,type OwnerCalendar,type PriceBreakdown,type Selection,type SeasonalPromotion,
} from '@lumin/contracts';
import {createPricingEngine} from '@lumin/core';
import {allocateCalendarHold,checkCalendarAllocation,type CalendarHold} from './calendar-allocation';
import {FlowError} from './repository';

type Customer={name:string;email:string;phone?:string|null;address?:string|null};
type Success={id:string;intentId:string;amount:number;currency:string};
type Receipt={bookingId:string;reference:string;paymentId:string;customerId:string};
const pricingEngine=createPricingEngine();

// The caller holds the tenant and service locks in one transaction covering the
// website session, mutation receipt, draft and ALL allocations. Never commit here.
export async function holdRuntime(client:PoolClient,calendar:OwnerCalendar,check:CalendarCheck,
  selection:Selection,pricing:PriceBreakdown,quoteId:string,promotion?:SeasonalPromotion):Promise<CalendarHold & {reference:string}>{
  const tenant=calendar.tenantId;
  const entry=calendar.inventory.services.find(s=>s.id===check.serviceId);
  const service=entry&&toInventoryService(entry,tenant,calendar.inventory.currency);
  if(!service||selection.serviceId!==service.id)throw new FlowError('NOT_AVAILABLE');
  // Recompute from the actual slot in business time independently of the
  // date answer used by the quote. An inconsistent discount cannot be held.
  const tour=promotion?{promotion,
    departureDate:new Intl.DateTimeFormat('sv-SE',{timeZone:calendar.timezone}).format(new Date(check.start))}:undefined;
  if(!isDeepStrictEqual(pricingEngine.price(service,selection,tour),pricing))throw new FlowError('CONFLICT');
  const proof=checkCalendarAllocation(calendar,check);
  // A retry can appear sold out because this draft already occupies the
  // last unit. The shared allocator distinguishes that case by booking ID.
  const {rows}=await client.query(
    "insert into public.bookings(tenant_id,reference,selection,pricing,slot_start,slot_end,idempotency_key)"+
    " values($1,$2,$3,$4,$5,$6,$7) on conflict(tenant_id,idempotency_key) do nothing returning id,reference",
    [tenant,'LMN-W'+randomUUID().replaceAll('-','').slice(0,12).toUpperCase(),selection,pricing,check.start,proof.end,'website:'+quoteId]);
  const draft=rows[0]??(await client.query(
    "select id,reference from public.bookings where tenant_id=$1 and idempotency_key=$2 and state='draft'"+
    " and selection=$3 and pricing=$4 and slot_start=$5 and slot_end=$6 for update",
    [tenant,'website:'+quoteId,selection,pricing,check.start,proof.end])).rows[0];
  if(!draft)throw new FlowError('CONFLICT');
  const allocation=await allocateCalendarHold(client,calendar,draft.id,check);
  return {...allocation,reference:draft.reference};
}

/** The durable provider attempt is checked independently in SQL. A caller's
 * payment object alone cannot cause a booking, payment or confirmation. */
export async function commitRuntime(client:PoolClient,tenant:string,hold:CalendarHold,
  customer:Customer,payment:Success):Promise<Receipt>{
  if(!Number.isSafeInteger(payment.amount)||payment.amount<=0||payment.intentId!=='staging_mock:'+hold.bookingId)
    throw new FlowError('CONFLICT');
  await client.query('select lumin.commit_website_booking($1,$2,$3,$4)',[tenant,hold,customer,payment]);
  const result=await client.query<Receipt>(
    'select b.id as "bookingId",b.reference,b.payment_id as "paymentId",b.customer_id as "customerId"'+
    ' from public.bookings b join public.payments p on p.booking_id=b.id and p.id=b.payment_id and p.tenant_id=b.tenant_id'+
    ' join public.customers c on c.id=b.customer_id and c.tenant_id=b.tenant_id'+
    " where b.tenant_id=$1 and b.id=$2 and b.state='confirmed' and p.id=$3 and p.state='succeeded'"+
    " and p.provider='staging_mock' and p.provider_intent_id=$4 and p.amount=$5 and p.currency=$6 and c.email=$7",
    [tenant,hold.bookingId,payment.id,payment.intentId,payment.amount,payment.currency,customer.email]);
  if(!result.rows[0])throw new FlowError('CONFLICT');
  return result.rows[0];
}

/** A release may free the whole allocation before TTL. Expiration otherwise
 * requires a database deadline, never the browser's clock. */
export async function expireRuntime(client:PoolClient,tenant:string,bookingId:string,release=false):Promise<void>{
  await client.query('select lumin.expire_website_booking($1,$2,$3)',[tenant,bookingId,release]);
}
