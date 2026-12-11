-- Disposable synthetic fixtures; no live data. All changes roll back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'FAIL: %',label;end if;end$$;
create function pg_temp.reject(q text,code text) returns void language plpgsql as $$begin begin execute q;exception when others then if sqlstate=code then return;end if;raise;end;raise exception 'FAIL accepted forbidden operation';end$$;
insert into public.tenants(id,name,slug,timezone,currency) values
 ('a2000000-0000-4000-8000-000000000001','A','quantity-a','UTC','USD'),('b2000000-0000-4000-8000-000000000001','B','quantity-fixture-b','UTC','USD');
insert into public.resources(id,tenant_id,name,capacity) values
 ('a2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001','Pooled equipment',3),
 ('b2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','Foreign',3);
insert into public.bookings(id,tenant_id,reference,slot_start,slot_end,idempotency_key)
 select ('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'a2000000-0000-4000-8000-000000000001','QUANTITY-'||n,'2035-01-01T10:00Z','2035-01-01T11:00Z','quantity-fixture-'||n from generate_series(10,14) n;
insert into public.bookings(id,tenant_id,reference,slot_start,slot_end,idempotency_key) values
 ('b2000000-0000-4000-8000-000000000010','b2000000-0000-4000-8000-000000000001','FOREIGN-Q','2035-01-01T10:00Z','2035-01-01T11:00Z','quantity-fixture-b');
-- Test wrappers remain invoker functions so grants are exercised as the caller.
create function pg_temp.reserve(n integer,units integer default null) returns text language plpgsql as $$declare r text;begin
 if units is null then select result into r from public.reserve_resource('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','2035-01-01T10:00Z','2035-01-01T11:00Z',('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,interval '15 minutes');
 else select result into r from lumin.reserve_resource_quantity('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','2035-01-01T10:00Z','2035-01-01T11:00Z',('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,interval '15 minutes',units);end if;return r;end$$;
set local role anon;
select pg_temp.reject('select pg_temp.reserve(10,2)','42501');
reset role;
set local role authenticated;
select pg_temp.reject('select pg_temp.reserve(10,2)','42501');
select pg_temp.reject('select * from public.resource_reservations','42501');
reset role;
set local role service_role;
select pg_temp.assert(pg_temp.reserve(10)='GRANTED','legacy one unit');
select pg_temp.assert(pg_temp.reserve(11,2)='GRANTED','new two units sees old one');
select pg_temp.assert((select sum(quantity)=3 from public.resource_reservations),'three persisted units');
select pg_temp.assert(pg_temp.reserve(12)='NO_CAPACITY','legacy sees quantity two');
select pg_temp.assert(pg_temp.reserve(11,2)='GRANTED','same tuple retry');
select pg_temp.reject('select pg_temp.reserve(11)','40001');
select pg_temp.reject('select pg_temp.reserve(11,3)','40001');
select pg_temp.reject($q$select * from lumin.reserve_resource_quantity('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','2035-01-01T10:30Z','2035-01-01T11:30Z','a2000000-0000-4000-8000-000000000011',interval '15 minutes',2)$q$,'40001');
select pg_temp.reject('select pg_temp.reserve(12,0)','22023');
select pg_temp.reject('select pg_temp.reserve(12,-1)','22023');
select pg_temp.assert(pg_temp.reserve(12,2147483647)='NO_CAPACITY','overflow safe sum');
select pg_temp.reject($q$select * from lumin.reserve_resource_quantity('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','2035-01-01T10:00Z','2035-01-01T11:00Z','b2000000-0000-4000-8000-000000000010',interval '15 minutes',1)$q$,'23503');
select pg_temp.assert((select result='NO_CAPACITY' from lumin.reserve_resource_quantity('a2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','2035-01-01T10:00Z','2035-01-01T11:00Z','a2000000-0000-4000-8000-000000000012',interval '15 minutes',1)),'foreign resource');
-- Privileged synthetic state setup; application writes are exercised through RPCs.
reset role;
update public.resource_reservations set status='released' where booking_id='a2000000-0000-4000-8000-000000000010';
update public.resource_reservations set status='consumed' where booking_id='a2000000-0000-4000-8000-000000000011';
set local role service_role;
select pg_temp.assert(pg_temp.reserve(12,2)='NO_CAPACITY','consumed quantity counted');
select pg_temp.assert(pg_temp.reserve(12)='GRANTED','remaining one unit');
-- Adjacent interval does not overlap consumed capacity.
select pg_temp.assert((select result='GRANTED' from lumin.reserve_resource_quantity('a2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000002','2035-01-01T11:00Z','2035-01-01T12:00Z','a2000000-0000-4000-8000-000000000013',interval '15 minutes',3)),'half-open adjacency');
-- Expiry is a privileged fixture, never an application direct-write capability.
reset role;
update public.resource_reservations set status='held',expires_at=clock_timestamp()-interval '1 second' where booking_id='a2000000-0000-4000-8000-000000000011';
set local role service_role;
select pg_temp.assert(pg_temp.reserve(11)='GRANTED','expired quantity row reused by old caller');
select pg_temp.assert((select quantity=1 from public.resource_reservations where booking_id='a2000000-0000-4000-8000-000000000011'),'old caller resets reused quantity');
select pg_temp.assert((select bool_and(state='draft') from public.bookings),'no confirmation');
select pg_temp.assert((select count(*)=0 from public.payments),'no payment');
reset role;

-- Single-vehicle rental intervals share the same half-open resource writer.
insert into public.resources(id,tenant_id,name,kind,capacity) values
 ('a2000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','Synthetic rental vehicle','vehicle',1);
insert into public.bookings(id,tenant_id,reference,slot_start,slot_end,idempotency_key)
 select ('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
        'a2000000-0000-4000-8000-000000000001','RENTAL-INTERVAL-'||n,starts_at::timestamptz,ends_at::timestamptz,'rental-interval-fixture-'||n
 from (values
  (20,'2035-01-01T10:00:00Z','2035-01-01T12:00:00Z'),
  (21,'2035-01-01T10:30:00Z','2035-01-01T11:30:00Z'),
  (22,'2035-01-01T09:30:00Z','2035-01-01T12:30:00Z'),
  (23,'2035-01-01T09:00:00Z','2035-01-01T10:30:00Z'),
  (24,'2035-01-01T11:30:00Z','2035-01-01T13:00:00Z'),
  (25,'2035-01-01T09:00:00Z','2035-01-01T10:00:00Z'),
  (26,'2035-01-01T12:00:00Z','2035-01-01T13:00:00Z'),
  (27,'2035-01-01T10:00:00Z','2035-01-01T13:00:00Z'),
  (28,'2035-01-01T09:00:00Z','2035-01-01T12:00:00Z'),
  (29,'2035-01-01T10:00:00Z','2035-01-01T12:00:00Z'),
  (30,'2035-11-04T01:15:00-07:00','2035-11-04T01:15:00-08:00'),
  (31,'2035-11-04T01:15:00-08:00','2035-11-04T02:15:00-08:00'),
  (32,'2035-11-04T08:45:00Z','2035-11-04T09:45:00Z'),
  (33,'2034-12-30T10:00:00Z','2035-01-06T10:00:00Z'),
  (34,'2035-01-07T10:00:00Z','2035-01-10T10:00:00Z'),
  (35,'2035-01-20T10:00:00Z','2035-01-22T10:00:00Z'),
  (36,'2035-01-20T10:00:00Z','2035-01-22T10:00:00Z')
 ) as requests(n,starts_at,ends_at);
create function pg_temp.reserve_vehicle(n integer) returns text language sql as $$
 select reservation.result
 from public.bookings b
 cross join lateral public.reserve_resource(
  b.tenant_id,'a2000000-0000-4000-8000-000000000003',b.slot_start,b.slot_end,b.id,interval '5 minutes'
 ) as reservation
 where b.id=('a2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
   and b.tenant_id='a2000000-0000-4000-8000-000000000001'
$$;
set local role service_role;
select pg_temp.assert(pg_temp.reserve_vehicle(20)='GRANTED','vehicle initial rental');
select pg_temp.assert(pg_temp.reserve_vehicle(21)='NO_CAPACITY','vehicle candidate contained by initial rental');
select pg_temp.assert(pg_temp.reserve_vehicle(22)='NO_CAPACITY','vehicle candidate contains initial rental');
select pg_temp.assert(pg_temp.reserve_vehicle(23)='NO_CAPACITY','vehicle partial overlap before pickup');
select pg_temp.assert(pg_temp.reserve_vehicle(24)='NO_CAPACITY','vehicle partial overlap after pickup');
select pg_temp.assert(pg_temp.reserve_vehicle(27)='NO_CAPACITY','vehicle overlapping rental with same pickup');
select pg_temp.assert(pg_temp.reserve_vehicle(28)='NO_CAPACITY','vehicle overlapping rental with same return');
select pg_temp.assert(pg_temp.reserve_vehicle(29)='NO_CAPACITY','vehicle identical active interval for distinct booking');
select pg_temp.assert(pg_temp.reserve_vehicle(33)='NO_CAPACITY','vehicle week-long rental containing an active interval');
select pg_temp.assert(pg_temp.reserve_vehicle(25)='GRANTED','vehicle touching at pickup');
select pg_temp.assert(pg_temp.reserve_vehicle(26)='GRANTED','vehicle touching at return');
select pg_temp.assert(pg_temp.reserve_vehicle(34)='GRANTED','vehicle non-overlapping multi-day rental');
select pg_temp.assert(pg_temp.reserve_vehicle(30)='GRANTED','vehicle rental across repeated local wall time');
select pg_temp.assert(pg_temp.reserve_vehicle(32)='NO_CAPACITY','vehicle overlapping repeated-hour rental');
select pg_temp.assert(pg_temp.reserve_vehicle(31)='GRANTED','vehicle adjacent at second local wall time');
select pg_temp.assert(pg_temp.reserve_vehicle(35)='GRANTED','vehicle hold before controlled expiry');
select pg_temp.assert(pg_temp.reserve_vehicle(36)='NO_CAPACITY','vehicle identical interval unavailable before expiry');
-- Age only the first hold. The second booking still has to acquire its own hold through the RPC.
reset role;
update public.resource_reservations
set expires_at=clock_timestamp()-interval '1 minute'
where tenant_id='a2000000-0000-4000-8000-000000000001'
  and resource_id='a2000000-0000-4000-8000-000000000003'
  and booking_id='a2000000-0000-4000-8000-000000000035'
  and status='held';
set local role service_role;
select pg_temp.assert(pg_temp.reserve_vehicle(36)='GRANTED','vehicle identical interval available after hold expiry');
select pg_temp.assert((
 select array_agg(b.reference::text order by b.reference)=array[
  'RENTAL-INTERVAL-20','RENTAL-INTERVAL-25','RENTAL-INTERVAL-26','RENTAL-INTERVAL-30',
  'RENTAL-INTERVAL-31','RENTAL-INTERVAL-34','RENTAL-INTERVAL-35','RENTAL-INTERVAL-36'
 ] and bool_and(r.quantity=1 and r.slot_start=b.slot_start and r.slot_end=b.slot_end
   and r.status=case when b.reference='RENTAL-INTERVAL-35' then 'expired' else 'held' end)
 from public.resource_reservations r join public.bookings b on b.id=r.booking_id
 where r.tenant_id='a2000000-0000-4000-8000-000000000001' and r.resource_id='a2000000-0000-4000-8000-000000000003'
),'vehicle persisted only predetermined winners with exact intervals and units');
select pg_temp.assert((
 select count(*)=2 and count(*) filter(where r.expires_at>statement_timestamp())=1
   and bool_and((r.expires_at>statement_timestamp())=(b.reference='RENTAL-INTERVAL-36'))
 from public.resource_reservations r join public.bookings b on b.id=r.booking_id
 where r.tenant_id='a2000000-0000-4000-8000-000000000001'
   and r.resource_id='a2000000-0000-4000-8000-000000000003'
   and b.reference in ('RENTAL-INTERVAL-35','RENTAL-INTERVAL-36')
),'vehicle replacement is the only live hold for the identical interval');
select pg_temp.assert((
 select slot_start='2035-11-04T08:15:00Z' and slot_end='2035-11-04T09:15:00Z'
 from public.resource_reservations where booking_id='a2000000-0000-4000-8000-000000000030'
),'vehicle repeated wall time persisted as two distinct instants');
select pg_temp.assert((select bool_and(state='draft') from public.bookings),'vehicle holds did not confirm bookings');
select pg_temp.assert((select count(*)=0 from public.payments),'vehicle holds did not create payments');
reset role;
rollback;
\echo 'RESOURCE QUANTITY TESTS PASS'
