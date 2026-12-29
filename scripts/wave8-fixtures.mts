// Use the published Wave 7 runtime and its test provider for every paid booking.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

export async function operationsFixtures(pool,checkoutOrigin){
  const sites=await prepareRuntimeFixtures(pool,checkoutOrigin,{rentalDeposit:true});
  const {rows}=await pool.query("select ((now() at time zone 'America/Aruba')::date + n)::text as day from generate_series(0,13) n order by n");
  const day=rows.map(r=>r.day);
  const api=createRuntimeApi(pool,checkoutOrigin,{siteIds:Object.values(sites).map(site=>site.siteId)});
  const book=async(site,answers,label,fields={})=>{
    const sessionKey=randomUUID(),tenantId=site.owner.tenant;
    const contact={name:'Synthetic '+label,email:label.toLowerCase()+'@example.test',phone:'+12025550101',...fields};
    const send=async command=>BookingState.parse(await api.execute(site.origin,
      BookingRequest.parse({siteId:site.siteId,sessionKey,command})));
    const status=()=>send({action:'status'});
    const search=async inputs=>(await send({action:'availability',answers:inputs})).options;
    assert.equal((await status()).phase,'CONFIGURE');
    const [option]=await search(answers);
    assert.ok(option,'Missing availability for '+label);
    const {quote}=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
    assert.ok(quote);
    const issue=(action,extra={})=>send({action,quoteId:quote.id,idempotencyKey:randomUUID(),...extra});
    const held=await issue('hold');
    assert.equal(held.phase,'HELD');
    assert.equal((await issue('customer',{customer:contact})).phase,'REVIEW');
    const paid=await issue('pay');
    const fresh=await status();
    assert.equal(fresh.phase,'CONFIRMED');
    assert.equal(fresh.paymentId,paid.paymentId);
    const {rows}=await pool.query(
      "select b.id,b.customer_id,b.reference,b.slot_start,b.slot_end,a.resource_id,a.reservation_id,a.hold_id "+
      "from public.bookings b join lumin.website_allocations a on a.booking_id=b.id and a.tenant_id=b.tenant_id "+
      "join public.payments p on p.booking_id=b.id and p.tenant_id=b.tenant_id and p.id=b.payment_id "+
      "where b.tenant_id=$1 and p.id=$2 and a.quote_id=$3 and p.state='succeeded' and b.state='confirmed'",
      [tenantId,fresh.paymentId,quote.id]);
    assert.equal(rows.length,1);
    const row=rows[0];
    assert.equal(row.reference,fresh.reference);
    assert.equal(row.resource_id,option.resourceId);
    assert.equal(+row.slot_start,Date.parse(option.start));
    assert.equal(+row.slot_end,Date.parse(option.end));
    return {site,id:row.id,tenantId,customerId:row.customer_id,reference:row.reference,paymentId:fresh.paymentId,
      quote,start:option.start,end:option.end,resourceId:row.resource_id,holdId:held.hold.id,capacityHoldId:row.hold_id,
      reservationId:row.reservation_id,sessionKey,contact,answers,status};
  };
  const shop=d=>({package:'package',vehicle:'suv',location:'shop',date:day[d]});
  const fleet=sites.fleet;
  const rentalDates=(a,b)=>({date:day[a],return_date:day[b],pickup_location:fleet.owner.locationId,category:fleet.service.categoryId});
  const driver={driver:'Test Driver',custom_000000000001:'Child seat requested'};
  const detail=await book(sites.detail,{...shop(2),addons:['paint']},'Detail');
  const move=await book(sites.detail,shop(3),'Move');
  const cancel=await book(sites.detail,{...shop(4),location:'mobile',mobile_address:'123 Main St, Palm Beach'},'Cancel',
    {custom_000000000001:'Visitor space 2'});
  const rental=await book(fleet,rentalDates(2,4),'Rental',driver);
  const next=await book(fleet,rentalDates(6,8),'Next',driver);
  const charter=await book(sites.island,{date:day[2],guests:6,addons:['lunch']},'Charter',{custom_000000000001:'Party captain'});
  const shared=await book(sites.shared,{date:day[3],guests:3},'Shared');
  return {sites,day,detail,move,cancel,rental,next,charter,shared,book};
}

// Move a paid fixture into its service window in the disposable database only.
// The quote stays immutable. Do this before the first owner read of this booking.
export async function enterService(pool,booking,minutes=10){
  const db=await pool.connect();
  try{
    await db.query('begin');
    const {rows:[scope]}=await db.query("select current_database() as db,host(inet_server_addr()) as host");
    assert.match(scope.db,/^lumin_phase_a_wave1_/);
    assert.equal(scope.host,'127.0.0.1');
    const {rows:[{delta}]}=await db.query("select (slot_start-date_trunc('minute',now())+make_interval(mins=>$3))::text delta "+
      "from public.bookings where id=$1 and tenant_id=$2 and state='confirmed' and slot_start>now()",[booking.id,booking.tenantId,minutes]);
    const shift=async(sql,expected=1)=>{
      const result=await db.query(sql,[delta,booking.id,booking.tenantId]);
      assert.equal(result.rowCount,expected);
      return result.rows[0];
    };
    const slots=' set slot_start=slot_start-$1::interval,slot_end=slot_end-$1::interval';
    const where=' where booking_id=$2 and tenant_id=$3';
    await shift('update public.capacity_holds'+slots+where,booking.capacityHoldId?1:0);
    await shift('update public.resource_reservations'+slots+where);
    await shift('update lumin.website_allocations set starts_at=starts_at-$1::interval,ends_at=ends_at-$1::interval,'+
      'occupied_start=occupied_start-$1::interval,occupied_end=occupied_end-$1::interval'+where);
    const row=await shift('update public.bookings'+slots+' where id=$2 and tenant_id=$3 returning slot_start,slot_end');
    await db.query('commit');
    booking.start=row.slot_start.toISOString();
    booking.end=row.slot_end.toISOString();
    return booking;
  }catch(error){
    await db.query('rollback');
    throw error;
  }finally{db.release();}
}
