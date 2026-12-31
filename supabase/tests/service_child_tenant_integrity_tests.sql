-- 0185: items, add-ons, questions, opening hours, exceptions and scheduling rules
-- belong to the same business as their service. Fixtures roll back.
\set ON_ERROR_STOP on
begin;

insert into auth.users(id,email) values
 ('11111111-1111-4111-8111-111111110185','service-child-a@example.test'),
 ('22222222-2222-4222-8222-222222220185','service-child-b@example.test');
insert into public.tenants(id,name,slug,timezone,currency,status) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','Child A','service-child-a','UTC','USD','active'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0185','Child B','service-child-b','UTC','USD','active');
insert into public.tenant_members(tenant_id,user_id,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','11111111-1111-4111-8111-111111110185','BUSINESS_OWNER'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0185','22222222-2222-4222-8222-222222220185','BUSINESS_OWNER');
insert into public.services(id,tenant_id,archetype,name,currency,active,base_price,duration_minutes) values
 ('a0000000-0000-4000-8000-000000000185','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','simple','A','USD',true,5000,60),
 ('b0000000-0000-4000-8000-000000000185','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0185','simple','B','USD',true,5000,60);

-- One row for each kind of child, for any business and service.
create function pg_temp.child(kind text, tenant uuid, service uuid) returns void language plpgsql as $fn$
begin
  case kind
    when 'service_items' then insert into public.service_items(tenant_id,service_id,item_key,name,unit_price) values (tenant,service,'k0185','Child',100);
    when 'service_addons' then insert into public.service_addons(tenant_id,service_id,addon_key,name,price) values (tenant,service,'k0185','Child',100);
    when 'service_questions' then insert into public.service_questions(tenant_id,service_id,question_key,prompt,kind,unit_price) values (tenant,service,'k0185','Child','quantity',100);
    when 'availability_rules' then insert into public.availability_rules(tenant_id,service_id,weekday,start_minute,end_minute) values (tenant,service,1,540,600);
    when 'availability_overrides' then insert into public.availability_overrides(tenant_id,service_id,date,kind) values (tenant,service,'2031-01-06','closed');
    when 'scheduling_policies' then insert into public.scheduling_policies(tenant_id,service_id) values (tenant,service);
  end case;
end
$fn$;
create function pg_temp.refused(what text, statement text) returns void language plpgsql as $fn$
begin
  begin
    execute statement;
  exception when foreign_key_violation then return;
  end;
  raise exception 'FAIL: accepted: %', what;
end
$fn$;
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $fn$
begin if ok is not true then raise exception 'FAIL: %', what; end if; end
$fn$;
create temporary table kinds(kind text primary key, whole_business boolean) on commit drop;
insert into kinds values ('service_items',false),('service_addons',false),('service_questions',false),
 ('availability_rules',true),('availability_overrides',true),('scheduling_policies',true);
grant select on kinds to authenticated, service_role;

-- An owner works on the own service as before, and gets nowhere with the other one.
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111110185","role":"authenticated"}',true);
set local role authenticated;
select pg_temp.child(kind,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','a0000000-0000-4000-8000-000000000185') from kinds;
select pg_temp.child(kind,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185',null) from kinds where whole_business;
select pg_temp.refused('owner adds to the other service: '||kind,
  format('select pg_temp.child(%L,%L,%L)',kind,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','b0000000-0000-4000-8000-000000000185')) from kinds;
select pg_temp.refused('owner moves a row to the other service: '||kind,
  format('update public.%I set service_id=%L where service_id=%L',kind,'b0000000-0000-4000-8000-000000000185','a0000000-0000-4000-8000-000000000185')) from kinds;
reset role;

-- The server passes the access rules, not this one. A service with children stays with its business.
set local role service_role;
select pg_temp.refused('server adds to the other service: '||kind,
  format('select pg_temp.child(%L,%L,%L)',kind,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','b0000000-0000-4000-8000-000000000185')) from kinds;
select pg_temp.refused('service moves to the other business',
  $q$update public.services set tenant_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0185' where id='a0000000-0000-4000-8000-000000000185'$q$);
reset role;

-- The keys as the step adds them: every row checked, and deleted with the service. The next block puts its own copies in their place.
select pg_temp.expect(pg_get_constraintdef(c.oid) like 'FOREIGN KEY (tenant_id, service_id) REFERENCES %services(tenant_id, id) ON DELETE CASCADE','key as added: '||kind)
 from kinds left join pg_constraint c on c.conrelid=('public.'||kind)::regclass and c.conname=kind||'_tenant_service_fk';

-- Rows from before the rule: a single one that does not fit keeps it from being added.
do $test$
declare k text;
begin
  for k in select kind from kinds loop
    execute format('alter table public.%I drop constraint %I',k,k||'_tenant_service_fk');
    perform pg_temp.child(k,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185','b0000000-0000-4000-8000-000000000185');
    perform pg_temp.refused('rule over an unfitting row: '||k,
      format('alter table public.%I add constraint %I foreign key (tenant_id,service_id) references public.services(tenant_id,id) on delete cascade',k,k||'_tenant_service_fk'));
    execute format('delete from public.%I where service_id=%L',k,'b0000000-0000-4000-8000-000000000185');
    execute format('alter table public.%I add constraint %I foreign key (tenant_id,service_id) references public.services(tenant_id,id) on delete cascade',k,k||'_tenant_service_fk');
  end loop;
end
$test$;

-- A deleted service takes its children along. Rows of the whole business stay.
delete from public.services where id='a0000000-0000-4000-8000-000000000185';
do $test$
declare k text; whole boolean; left_over bigint;
begin
  for k,whole in select kind,whole_business from kinds loop
    execute format('select count(*) from public.%I where tenant_id=%L',k,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0185') into left_over;
    perform pg_temp.expect(left_over=case when whole then 1 else 0 end,'rows left after deleting the service: '||k||' '||left_over);
  end loop;
end
$test$;

rollback;
\echo ALL SERVICE CHILD TENANT INTEGRITY TESTS PASSED
