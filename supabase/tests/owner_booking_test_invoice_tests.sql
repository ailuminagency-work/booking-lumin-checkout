-- Local disposable PostgreSQL only. Every synthetic change rolls back.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if current_user <> 'postgres' or host(inet_server_addr()) <> '127.0.0.1'
     or current_database() !~ '^lumin_phase_a_invoice_[a-z0-9_]+$'
     or replace(current_setting('data_directory'), chr(92), '/') !~ '/system100-invoice-pg-[a-f0-9]{32}/data$'
     or exists (select 1 from public.tenants)
  then raise exception 'DISPOSABLE_BOOKING_INVOICE_FIXTURE_REQUIRED'; end if;
end $$;
create function pg_temp.invoice_assert(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', label; end if; end $$;
create function pg_temp.invoice_reject(statement text, expected text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate=expected then return; end if;
    raise;
  end;
  raise exception 'FAIL: expected SQLSTATE %', expected;
end $$;
create function pg_temp.invoice_id(n integer) returns uuid language sql immutable as $$
  select ('82000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email) values
  (pg_temp.invoice_id(1),'invoice-owner@example.test'),
  (pg_temp.invoice_id(2),'invoice-staff@example.test'),
  (pg_temp.invoice_id(3),'invoice-other-owner@example.test');
insert into public.tenants(id,name,slug,timezone,currency) values
  (pg_temp.invoice_id(4),'Invoice Business','invoice-proof-original','UTC','USD'),
  (pg_temp.invoice_id(5),'Other Business','invoice-proof-other','UTC','USD');
insert into public.tenant_members(tenant_id,user_id,role) values
  (pg_temp.invoice_id(4),pg_temp.invoice_id(1),'BUSINESS_OWNER'),
  (pg_temp.invoice_id(4),pg_temp.invoice_id(2),'BUSINESS_STAFF'),
  (pg_temp.invoice_id(5),pg_temp.invoice_id(3),'BUSINESS_OWNER');
insert into public.customers(id,tenant_id,name,email) values
  (pg_temp.invoice_id(6),pg_temp.invoice_id(4),'Invoice Customer','invoice-customer-private@example.test'),
  (pg_temp.invoice_id(7),pg_temp.invoice_id(5),'Other Customer','invoice-other-private@example.test');
insert into public.services(id,tenant_id,name,archetype,currency,base_price,duration_minutes) values
  (pg_temp.invoice_id(8),pg_temp.invoice_id(4),'Current catalog label','simple','USD',125,60);

create function pg_temp.invoice_seed(n integer, kind text default 'eligible') returns void language plpgsql as $$
declare
  slot timestamptz := '2035-01-01T10:00Z'::timestamptz + make_interval(days=>n);
  booking uuid := pg_temp.invoice_id(n);
  payment uuid := pg_temp.invoice_id(n+100);
  pricing jsonb := '{
    "lines":[{"code":"base","label":"Saved cleaning","amount":{"amount":70,"currency":"USD"},"quantity":2},
      {"code":"discount","label":"Saved discount","amount":{"amount":-20,"currency":"USD"},"quantity":1}],
    "subtotal":{"amount":120,"currency":"USD"},"tax":{"amount":5,"currency":"USD"},
    "total":{"amount":125,"currency":"USD"},"deposit":{"amount":0,"currency":"USD"}
  }';
begin
  case kind
    when 'deposit' then pricing := jsonb_set(pricing,'{deposit,amount}','50');
    when 'fraction' then pricing := jsonb_set(pricing,'{lines,0,quantity}','2.000000000000000001');
    when 'foreign_currency' then pricing := jsonb_set(pricing,'{lines,0,amount,currency}','"EUR"');
    when 'overflow' then pricing := jsonb_set(pricing,'{lines,0,amount,amount}','9007199254740991');
    when 'mismatch' then pricing := jsonb_set(pricing,'{lines,0,amount,amount}','72');
    when 'format_label' then pricing := jsonb_set(pricing,'{lines,0,label}',to_jsonb(U&'Saved\2028Line'::text));
    else null;
  end case;
  insert into public.bookings(id,tenant_id,reference,idempotency_key,selection,pricing,slot_start,slot_end,customer_id)
  values(booking,pg_temp.invoice_id(4),'INVTEST-'||n,booking::text,
    jsonb_build_object('serviceId',pg_temp.invoice_id(8)),pricing,slot,slot+interval '1 hour',
    case when kind='foreign_customer' then pg_temp.invoice_id(7) else pg_temp.invoice_id(6) end);
  if kind = 'unpaid' then return; end if;
  insert into public.payments(id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
  values(payment,pg_temp.invoice_id(4),booking,'staging_mock',
    case when kind='different_intent' then payment::text else 'staging_mock:'||booking::text end,
    'succeeded',125,'USD');
  insert into public.capacity_holds(tenant_id,service_id,booking_id,slot_start,slot_end,hold_key,status,expires_at)
  values(pg_temp.invoice_id(4),pg_temp.invoice_id(8),booking,slot,slot+interval '1 hour',booking::text,'active',clock_timestamp()+interval '5 minutes');
  perform public.confirm_succeeded_payment(payment);
  if kind = 'ambiguous' then
    insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
    values(pg_temp.invoice_id(4),booking,'staging_mock','failed-test-attempt:'||booking::text,'failed',125,'USD');
  elsif kind = 'refund' then
    insert into public.refunds(tenant_id,booking_id,payment_id,provider,amount,currency)
    values(pg_temp.invoice_id(4),booking,payment,'staging_mock',1,'USD');
  end if;
end $$;

select pg_temp.invoice_seed(10);
select pg_temp.invoice_seed(11,'unpaid'),pg_temp.invoice_seed(12,'ambiguous'),
  pg_temp.invoice_seed(13,'different_intent'),pg_temp.invoice_seed(14,'deposit'),pg_temp.invoice_seed(15,'refund'),
  pg_temp.invoice_seed(16,'foreign_customer'),pg_temp.invoice_seed(17,'fraction'),pg_temp.invoice_seed(18,'foreign_currency'),
  pg_temp.invoice_seed(19,'overflow'),pg_temp.invoice_seed(20,'mismatch'),pg_temp.invoice_seed(21,'format_label');

create function pg_temp.invoice_source_snapshot() returns jsonb language sql as $$
  select jsonb_build_object(
    'bookings',(select jsonb_agg(to_jsonb(x) order by id) from public.bookings x),
    'payments',(select jsonb_agg(to_jsonb(x) order by id) from public.payments x),
    'refunds',(select jsonb_agg(to_jsonb(x) order by id) from public.refunds x),
    'holds',(select jsonb_agg(to_jsonb(x) order by id) from public.capacity_holds x),
    'history',(select jsonb_agg(to_jsonb(x) order by id) from public.booking_state_history x),
    'outbox',(select jsonb_agg(to_jsonb(x) order by id) from public.durable_outbox x)
  )
$$;
create temp table invoice_source_baseline as select pg_temp.invoice_source_snapshot() as snapshot;
create temp table issued_invoice(document jsonb);
grant select,insert on issued_invoice to service_role;
set local role anon;
select pg_temp.invoice_reject('select public.read_owner_booking_test_invoice(null,null,null)', '42501');
reset role;
set local role authenticated;
select pg_temp.invoice_reject('select public.issue_owner_booking_test_invoice(null,null,null)', '42501');
reset role;

set local role service_role;
select pg_temp.invoice_reject('select * from lumin.booking_test_invoices','42501');
select pg_temp.invoice_reject('select public.issue_owner_booking_test_invoice(pg_temp.invoice_id(2),pg_temp.invoice_id(4),pg_temp.invoice_id(10))','42501');
select pg_temp.invoice_reject('select public.read_owner_booking_test_invoice(pg_temp.invoice_id(3),pg_temp.invoice_id(4),pg_temp.invoice_id(10))','42501');
select pg_temp.invoice_assert(public.issue_owner_booking_test_invoice(pg_temp.invoice_id(3),pg_temp.invoice_id(5),pg_temp.invoice_id(10)) is null,'different tenant even as a verified owner');
select pg_temp.invoice_assert(public.read_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10)) is null,'read does not issue');
select pg_temp.invoice_assert(public.inspect_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10))->>'status' = 'eligible',
  'owner check accurately offers issuance');
select pg_temp.invoice_assert(public.inspect_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(11))->>'status' = 'unavailable',
  'owner check cannot offer an unpaid invoice');
select pg_temp.invoice_assert(public.inspect_owner_booking_test_invoice(pg_temp.invoice_id(3),pg_temp.invoice_id(5),pg_temp.invoice_id(10))->>'status' = 'unavailable',
  'active foreign owner cannot discover booking membership through a scoped check');
select pg_temp.invoice_assert(public.read_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10)) is null,
  'eligible preview still does not issue');
select pg_temp.invoice_assert(public.issue_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(n)) is null,'unsupported saved booking '||n)
from generate_series(11,21) n;
insert into issued_invoice select public.issue_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10));
select pg_temp.invoice_assert(document @> '{
  "schemaVersion":1,"kind":"test-invoice","simulated":true,"bookingReference":"INVTEST-10",
  "businessName":"Invoice Business","customerName":"Invoice Customer","currency":"USD",
  "subtotalMinor":120,"taxMinor":5,"totalMinor":125,"paidMinor":125,
  "lines":[{"label":"Saved cleaning","quantity":2,"unitMinor":70},{"label":"Saved discount","quantity":1,"unitMinor":-20}]
}' and jsonb_array_length(document->'lines')=2 and document->'lines'->0->>'label'='Saved cleaning'
  and document->>'invoiceId' is not null and document->>'issuedAt' is not null
  and (select count(*) from jsonb_object_keys(document))=16
  and document::text not like '%example.test%' and document::text not like '%staging_mock:%',
  'exact safe invoice from saved authority') from issued_invoice;
select pg_temp.invoice_assert(document = public.read_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10)),
  'read returns exact saved document') from issued_invoice;
select pg_temp.invoice_assert(document = public.inspect_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10))->'invoice',
  'owner check returns existing saved document without issuing again') from issued_invoice;
reset role;

select pg_temp.invoice_assert(snapshot = pg_temp.invoice_source_snapshot(),'issuance and denials do not write booking, hold, payment, refund, history or outbox') from invoice_source_baseline;
select pg_temp.invoice_reject('update lumin.booking_test_invoices set snapshot=''{}'' where booking_id=pg_temp.invoice_id(10)','55000');
update public.tenants set name='Later business name' where id=pg_temp.invoice_id(4);
update public.customers set name='Later customer name' where id=pg_temp.invoice_id(6);
update public.services set name='Later catalog name',base_price=9000 where id=pg_temp.invoice_id(8);
set local role service_role;
select pg_temp.invoice_assert(document = public.issue_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10)),
  'retry returns the original invoice ID, issue time, customer and catalog snapshot') from issued_invoice;
reset role;
select pg_temp.invoice_assert(count(*)=1,'one and only one invoice') from lumin.booking_test_invoices;
update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=pg_temp.invoice_id(4) and user_id=pg_temp.invoice_id(1);
set local role service_role;
select pg_temp.invoice_reject('select public.read_owner_booking_test_invoice(pg_temp.invoice_id(1),pg_temp.invoice_id(4),pg_temp.invoice_id(10))','42501');
reset role;
rollback;
\echo OWNER BOOKING TEST INVOICE PASS
