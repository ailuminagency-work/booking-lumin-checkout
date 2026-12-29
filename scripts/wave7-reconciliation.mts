import assert from 'node:assert/strict';
import {createOwnerBookingDetailReader} from '../apps/api/src/owner-bookings';

async function one(pool,sql,args){
  const {rows}=await pool.query(sql,args);
  assert.equal(rows.length,1,'Expected one result for '+sql);
  return rows[0];
}

// Read from the ledgers independent of the customer status API, including the
// gap after the provider commit when the customer still lacks a receipt.
export async function reconcile(pool,story,state){
  const {id,site,total,quantity,bufferMinutes,deposit=0}=story;
  const {quote,hold,phase,paymentId,reference}=state;
  const {option}=quote;
  const paid=phase==='CONFIRMED',tenant=site.owner.tenant;
  const session=await one(pool,'select site_id,version_id,booking_id,record from public.website_booking_sessions '+
    'where tenant_id=$1 and quote_id=$2',[tenant,quote.id]);
  assert.equal(session.site_id,site.siteId);
  assert.equal(session.version_id,site.initial.activeVersionId);
  assert.equal(session.record.phase,phase);
  assert.deepEqual(session.record.quote,quote);
  assert.deepEqual(session.record.answers,state.answers);
  const receipts=await one(pool,'select count(*)::int n,count(distinct mutation_id)::int keys from public.website_booking_receipts m '+
    'join public.website_booking_sessions s using(session_hash) where s.tenant_id=$1 and s.quote_id=$2 and m.quote_id=s.quote_id',
    [tenant,quote.id]);
  // Quote and hold are the first two mutations. The remaining two are
  // customer details and the single payment. Status and stale tabs add none.
  assert.deepEqual(receipts,paid?{n:4,keys:4}:{n:2,keys:2});
  const bookingId=session.booking_id;
  const ids=[tenant,bookingId];
  const booking=await one(pool,'select * from public.bookings where tenant_id=$1 and id=$2',ids);
  assert.equal(booking.idempotency_key,'website:'+quote.id);
  assert.equal(booking.state,paid?'confirmed':'draft');
  assert.equal(booking.selection.serviceId,site.service.id);
  assert.equal(booking.pricing.total.amount,total);
  assert.equal(booking.pricing.deposit.amount,deposit);
  assert.equal(quote.deposit,deposit);
  assert.equal(quote.due,total+deposit);
  assert.equal(booking.pricing.total.currency,'USD');
  assert.deepEqual(booking.selection.addonIds,[story.addonId]);
  if(site.key==='detailing'){
    assert.deepEqual(booking.selection.answers.vehicle.choiceIds,['suv']);
    assert.deepEqual(booking.selection.answers.location.choiceIds,[id]);
  }
  if(site.key==='rental')assert.equal(booking.selection.rentalPeriods,3);
  if(story.guests)assert.equal(booking.selection.answers.guests.quantity,story.guests);
  assert.equal(+booking.slot_start,Date.parse(option.start));
  assert.equal(+booking.slot_end,Date.parse(option.end));
  const unit=await one(pool,'select * from public.resource_reservations where tenant_id=$1 and booking_id=$2',ids);
  assert.equal(unit.status,paid?'consumed':'held');
  assert.equal(unit.quantity,quantity);
  assert.equal(unit.resource_id,option.resourceId);
  assert.equal(+unit.slot_start,+booking.slot_start);
  assert.equal(+unit.slot_end,+booking.slot_end+bufferMinutes*60000);
  const capacity=(await pool.query('select * from public.capacity_holds where tenant_id=$1 and booking_id=$2',ids)).rows;
  assert.equal(capacity.length,site.service.rental?0:1);
  if(capacity.length){
    assert.equal(capacity[0].service_id,site.service.id);
    assert.equal(capacity[0].status,paid?'consumed':'active');
    assert.equal(+capacity[0].slot_start,+booking.slot_start);
    assert.equal(+capacity[0].slot_end,+booking.slot_end);
  }
  assert.equal((capacity[0]??unit).id,hold.id);
  assert.equal(Math.min(+unit.expires_at,...capacity.map(row=>+row.expires_at)),Date.parse(hold.expiresAt));
  const linked=await one(pool,
    'select (select count(*)::int from public.website_test_attempts where tenant_id=$1 and booking_id=$2) as attempts,'+
    '(select count(*)::int from public.payments where tenant_id=$1 and booking_id=$2) as payments,'+
    '(select count(*)::int from public.durable_outbox where tenant_id=$1 and booking_id=$2) as events',ids);
  const expected=paid?1:0;
  assert.deepEqual(linked,{attempts:expected,payments:expected,events:expected});
  if(!paid){
    assert.equal(booking.payment_id,null);
    assert.equal(booking.customer_id,null);
    return;
  }
  assert.deepEqual(session.record.customer,state.customer);
  assert.equal(session.record.paymentId,paymentId);
  assert.equal(session.record.reference,reference);
  assert.deepEqual(session.record.pricing,booking.pricing);
  assert.deepEqual(session.record.selection,booking.selection);
  assert.equal(booking.reference,reference);
  assert.equal(booking.payment_id,paymentId);
  assert.deepEqual(booking.address,id==='mobile'?{line1:state.answers.mobile_address}:null);
  const allocation=await one(pool,'select * from lumin.website_allocations where tenant_id=$1 and booking_id=$2',ids);
  assert.equal(allocation.site_id,site.siteId);
  assert.equal(allocation.version_id,session.version_id);
  assert.deepEqual(allocation.customer_snapshot,state.customer);
  assert.deepEqual(allocation.answers_snapshot,state.answers);
  const owner=await createOwnerBookingDetailReader(pool)(site.owner.actor,tenant,bookingId);
  assert.equal(owner.contactSource,'website_booking');
  assert.deepEqual(owner.customer,{id:booking.customer_id,...story.contact});
  assert.equal(owner.booking.state,'confirmed');
  assert.equal(owner.booking.reference,reference);
  assert.equal(owner.payment?.amount,quote.due);
  assert.equal(owner.payment?.state,'succeeded');
  assert.deepEqual([allocation.service_id,allocation.quote_id,allocation.payment_id,allocation.customer_id],
    [site.service.id,quote.id,paymentId,booking.customer_id]);
  assert.deepEqual([allocation.hold_id,allocation.reservation_id,allocation.resource_id,allocation.units],
    [capacity[0]?.id??null,unit.id,unit.resource_id,quantity]);
  assert.deepEqual([allocation.starts_at,allocation.ends_at,allocation.occupied_start,allocation.occupied_end],
    [booking.slot_start,booking.slot_end,unit.slot_start,unit.slot_end]);
  const customer=await one(pool,'select name,email,phone from public.customers where tenant_id=$1 and id=$2',[tenant,booking.customer_id]);
  assert.deepEqual(customer,story.contact);
  const payment=await one(pool,'select p.id,p.amount,p.currency,p.state,p.provider,p.provider_intent_id,'+
    'a.id as attempt_id,a.amount as attempt_amount,a.currency as attempt_currency,a.intent_id,a.state as attempt_state,'+
    'a.quote_id from public.payments p join public.website_test_attempts a using(tenant_id,booking_id) '+
    'where p.tenant_id=$1 and p.booking_id=$2',ids);
  assert.equal(payment.id,paymentId);
  assert.equal(payment.attempt_id,paymentId);
  assert.equal(payment.state,'succeeded');
  assert.equal(payment.provider,'staging_mock');
  assert.equal(payment.attempt_state,'SUCCEEDED');
  assert.equal(payment.intent_id,payment.provider_intent_id);
  assert.equal(payment.quote_id,quote.id);
  assert.equal(payment.currency,'USD');
  assert.equal(payment.attempt_currency,'USD');
  assert.equal(Number(payment.amount),total+deposit);
  assert.equal(Number(payment.attempt_amount),total+deposit);
  const history=(await pool.query('select from_state,to_state from public.booking_state_history where booking_id=$1 order by id',[bookingId])).rows;
  assert.deepEqual(history.map(r=>[r.from_state,r.to_state]),[[null,'draft'],['draft','pending_payment'],['pending_payment','confirmed']]);
  const event=await one(pool,'select * from public.durable_outbox where tenant_id=$1 and booking_id=$2',ids);
  assert.equal(event.event_type,'booking.confirmed');
  assert.equal(event.state,'ready');
  assert.equal(event.dedup_key,bookingId);
  return {id,bookingId,reference,paymentId,version:session.version_id,quoteId:quote.id,holdId:hold.id,
    total,deposit,due:total+deposit,currency:'USD',resource:option.resourceName,start:option.start,end:option.end,
    occupiedEnd:unit.slot_end,quantity,history:history.map(row=>row.to_state),event:event.event_type};
}

export async function reconcileTotals(pool,sites){
  const tenants=Array.from(new Set(Object.values(sites).map(s=>s.owner.tenant)));
  assert.equal(tenants.length,3);
  const counts={};
  for(const table of ['website_booking_sessions','website_test_attempts','bookings','payments','customers',
      'durable_outbox','capacity_holds','resource_reservations','refunds']){
    const {n}=await one(pool,'select count(*)::int n from public.'+table+' where tenant_id=any($1::uuid[])'+
      (table==='durable_outbox'?" and event_type='booking.confirmed'":''),[tenants]);
    assert.equal(n,table==='capacity_holds'?4:table==='refunds'?0:5,'Unexpected '+table+' count');
    counts[table]=n;
  }
  const events=await one(pool,"select count(*)::int n,count(*) filter(where event_type='booking.changed')::int changed "+
    "from public.durable_outbox where tenant_id=any($1::uuid[])",[tenants]);
  assert.deepEqual(events,{n:7,changed:2});
  return {...counts,durable_outbox:events.n,confirmedEvents:counts.durable_outbox,changedEvents:events.changed};
}
