-- Disposable harness only. Nothing from this file should survive the test.
begin;
create function pg_temp.appearance_id(n integer) returns uuid language sql immutable as $$
  select ('51830000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FAIL %',label; end if;
end $$;
create function pg_temp.reject(q text,code text) returns void language plpgsql as $$
begin
  begin execute q;
  exception when others then if sqlstate=code then return; end if; raise;
  end;
  raise exception 'FAIL unexpected success %',q;
end $$;
create function pg_temp.prefs(t integer default 2,r bigint default null,d text default null,n text default null,m integer default null)
returns jsonb language sql as $$
  select public.booking_appearance(pg_temp.appearance_id(t),r,d,n,pg_temp.appearance_id(m))
$$;
insert into auth.users(id,email) values
  (pg_temp.appearance_id(1),'appearance-owner@example.test'),(pg_temp.appearance_id(3),'appearance-staff@example.test'),
  (pg_temp.appearance_id(5),'appearance-owner-b@example.test');
insert into public.tenants(id,name,slug,timezone,currency) values
  (pg_temp.appearance_id(2),'Appearance A','appearance-a','UTC','USD'),
  (pg_temp.appearance_id(4),'Appearance B','appearance-b','UTC','USD');
insert into public.tenant_members(tenant_id,user_id,role) values
  (pg_temp.appearance_id(2),pg_temp.appearance_id(1),'BUSINESS_OWNER'),
  (pg_temp.appearance_id(2),pg_temp.appearance_id(3),'BUSINESS_STAFF'),
  (pg_temp.appearance_id(4),pg_temp.appearance_id(5),'BUSINESS_OWNER');

select pg_temp.assert((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity)
  from pg_class where oid in ('lumin.booking_appearances'::regclass,'lumin.booking_appearance_themes'::regclass)),
  'both tables force row security');
select pg_temp.assert(not exists (
  select 1 from (values ('anon'),('authenticated'),('service_role')) as roles(name)
  cross join (values ('lumin.booking_appearances'),('lumin.booking_appearance_themes')) as tables(name)
  where has_table_privilege(roles.name,tables.name,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')),
  'no direct access to either table');
set local role anon;
select pg_temp.reject('select pg_temp.prefs()','42501');
reset role;
set local role service_role;
select pg_temp.reject('select pg_temp.prefs()','42501');
reset role;
set local role authenticated;
set local request.jwt.claims='{}';
select pg_temp.reject('select pg_temp.prefs()','42501');
set local request.jwt.claims='{"sub":"51830000-0000-4000-8000-000000000003"}';
select pg_temp.reject('select pg_temp.prefs()','42501');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-staff',null,5)$q$,'42501');
set local request.jwt.claims='{"sub":"51830000-0000-4000-8000-000000000001"}';
select pg_temp.reject('select pg_temp.prefs(4)','42501');
select pg_temp.reject($q$select pg_temp.prefs(4,0,'#bl5-other',null,5)$q$,'42501');
select pg_temp.assert(pg_temp.prefs()=jsonb_build_object('tenantId',pg_temp.appearance_id(2),
  'revision',0,'design',null,'mutationId',null,'themes','[]'::jsonb),'empty read');
select pg_temp.reject('select pg_temp.prefs(2,0)','22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-x')$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,null,'#bl5-x',null,5)$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl1-121210020100112012',null,5)$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-',null,5)$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-'||repeat('x',1796),null,5)$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-<script>',null,5)$q$,'22023');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-abc',' x',5)$q$,'23514');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-abc',E'line\nbreak',5)$q$,'23514');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-abc',repeat('a',65),5)$q$,'23514');
select pg_temp.reject($q$select pg_temp.prefs(2,7,'#bl5-abc',null,5)$q$,'40001');
reset role;
select pg_temp.assert((select count(*)=0 from lumin.booking_appearances
  where tenant_id=pg_temp.appearance_id(2)),'empty read and failed writes never create preferences');
set local role authenticated;
select pg_temp.assert(pg_temp.prefs(2,0,'#bl5-named','Glass',6)=jsonb_build_object('tenantId',pg_temp.appearance_id(2),
  'revision',1,'design',null,'mutationId',pg_temp.appearance_id(6),
  'themes','[{"name":"Glass","design":"#bl5-named"}]'::jsonb),'theme first without default');
select pg_temp.reject($q$select pg_temp.prefs(2,0,'#bl5-abc',null,7)$q$,'40001');
select pg_temp.reject($q$select pg_temp.prefs(2,1,'#bl5-abc',null,6)$q$,'40001');
select pg_temp.assert(pg_temp.prefs(2,1,'#bl5-abc_D-1',null,7)->>'revision'='2','default after theme');
select pg_temp.assert(pg_temp.prefs(2,2,'#bl5-updated','Glass',8)->>'revision'='3','theme update');
select pg_temp.assert(pg_temp.prefs()=jsonb_build_object('tenantId',pg_temp.appearance_id(2),
  'revision',3,'design','#bl5-abc_D-1','mutationId',pg_temp.appearance_id(8),
  'themes','[{"name":"Glass","design":"#bl5-updated"}]'::jsonb),'independent default and theme readback');
do $$
begin
  for i in 1..23 loop
    perform pg_temp.prefs(2,i+2,'#bl5-alt','Style '||i,10+i);
  end loop;
end $$;
select pg_temp.reject($q$select pg_temp.prefs(2,26,'#bl5-extra','New',40)$q$,'22023');
select pg_temp.assert(jsonb_array_length(pg_temp.prefs(2,26,'#bl5-allowed','Glass',41)->'themes')=24,
  'theme update at quota');
set local request.jwt.claims='{"sub":"51830000-0000-4000-8000-000000000005"}';
select pg_temp.assert(pg_temp.prefs(4)->>'revision'='0','other workspace remains empty');
select pg_temp.reject('select pg_temp.prefs(2)','42501');
reset role;
update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=pg_temp.appearance_id(2)
  and user_id=pg_temp.appearance_id(1);
set local role authenticated;
set local request.jwt.claims='{"sub":"51830000-0000-4000-8000-000000000001"}';
select pg_temp.reject('select pg_temp.prefs(2)','42501');
select pg_temp.reject($q$select pg_temp.prefs(2,27,'#bl5-abc',null,42)$q$,'42501');
reset role;
select pg_temp.assert(not exists(select from lumin.form_embed_designs where tenant_id=pg_temp.appearance_id(2))
  and not exists(select from public.flow_installations where tenant_id=pg_temp.appearance_id(2))
  and not exists(select from public.bookings where tenant_id=pg_temp.appearance_id(2))
  and not exists(select from public.payments where tenant_id=pg_temp.appearance_id(2)),
  'preference writes never publish, update guided links, book or charge');
rollback;
