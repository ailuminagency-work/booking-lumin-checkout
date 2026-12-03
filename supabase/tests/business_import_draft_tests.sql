-- Disposable local PostgreSQL only. All synthetic rows roll back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',label; end if; end $$;
create function pg_temp.reject(statement text,expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then if sqlstate=expected then return; end if; raise; end;
  raise exception 'FAIL accepted forbidden operation: %',statement;
end $$;
create function pg_temp.id(n integer) returns uuid language sql immutable as $$
select ('99000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid $$;
insert into auth.users(id,email) values
 (pg_temp.id(1),'import-owner@example.test'),
 (pg_temp.id(2),'import-staff@example.test'),
 (pg_temp.id(3),'import-foreign@example.test'),
 (pg_temp.id(4),'import-stranger@example.test');
insert into public.tenants(id,name,slug,timezone,currency) values
 (pg_temp.id(10),'Import fixture','import-fixture-a','UTC','USD'),
 (pg_temp.id(11),'Import foreign','import-fixture-b','UTC','USD');
insert into public.tenant_members(tenant_id,user_id,role) values
 (pg_temp.id(10),pg_temp.id(1),'BUSINESS_OWNER'),
 (pg_temp.id(10),pg_temp.id(2),'BUSINESS_STAFF'),
 (pg_temp.id(11),pg_temp.id(3),'BUSINESS_OWNER');

create function pg_temp.draft() returns jsonb language sql immutable as $$
select jsonb_build_object('schemaVersion',1,'websiteUrl','https://example-business.test/',
 'candidates',jsonb_build_array(
  jsonb_build_object('id','service-cleaning','fieldKey','service.cleaning','kind','service',
   'value','Home cleaning','confidence',0.83,'decision','pending',
   'source',jsonb_build_object('type','website_page','url','https://example-business.test/services',
     'observedAt','2026-12-03T12:00:00Z','excerpt','Home cleaning from $125'),
   'validation',jsonb_build_object('state','unverified')),
  jsonb_build_object('id','price-cleaning','fieldKey','price.cleaning','kind','price',
   'value',jsonb_build_object('subjectKey','service.cleaning','quotedText','From $125',
     'proposedMinorUnits',12500,'currency','USD'),
   'confidence',0.77,'decision','pending',
   'source',jsonb_build_object('type','website_page','url','https://example-business.test/services',
     'observedAt','2026-12-03T12:00:00Z'),
   'validation',jsonb_build_object('state','unverified')))) $$;
create function pg_temp.save(d jsonb default pg_temp.draft(),
 a uuid default pg_temp.id(1),t uuid default pg_temp.id(10),k text default 'import-fixture-key-123')
returns jsonb language sql as $$ select public.save_business_import_draft(a,t,d,k) $$;

select pg_temp.assert((select relrowsecurity and relforcerowsecurity
 from pg_class where oid='public.business_import_drafts'::regclass),'private evidence table forces RLS');
do $$ declare r text; begin
 foreach r in array array['anon','authenticated','service_role'] loop
  perform pg_temp.assert(not has_table_privilege(r,'public.business_import_drafts','SELECT')
   and not has_table_privilege(r,'public.business_import_drafts','INSERT')
   and not has_table_privilege(r,'public.business_import_drafts','UPDATE')
   and not has_table_privilege(r,'public.business_import_drafts','DELETE'),
   'no direct evidence table authority for ' || r);
  if r <> 'service_role' then
   perform pg_temp.assert(not has_function_privilege(r,'public.save_business_import_draft(uuid,uuid,jsonb,text)','EXECUTE')
    and not has_function_privilege(r,'public.get_business_import_draft(uuid,uuid,uuid)','EXECUTE'),
    'no browser-side evidence RPC authority for ' || r);
  end if;
 end loop;
end $$;
select pg_temp.assert(has_function_privilege('service_role','public.save_business_import_draft(uuid,uuid,jsonb,text)','EXECUTE')
 and has_function_privilege('service_role','public.get_business_import_draft(uuid,uuid,uuid)','EXECUTE'),
 'trusted server role may call only the bounded RPCs');
select pg_temp.assert(not has_function_privilege('service_role','lumin.business_import_draft_valid(jsonb)','EXECUTE')
 and not has_function_privilege('service_role','lumin.business_import_url_origin(text)','EXECUTE'),
 'validation helpers are not public RPCs');
select pg_temp.assert(lumin.business_import_draft_valid(pg_temp.draft()) is true,'strict pending draft is valid');

set local role anon;
select pg_temp.reject($q$select public.save_business_import_draft(pg_temp.id(1),pg_temp.id(10),pg_temp.draft(),'import-fixture-key-123')$q$,'42501');
select pg_temp.reject($q$select * from public.business_import_drafts$q$,'42501');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"99000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select pg_temp.reject($q$select public.save_business_import_draft(pg_temp.id(1),pg_temp.id(10),pg_temp.draft(),'import-fixture-key-123')$q$,'42501');
reset role;

set local role service_role;
select pg_temp.assert(pg_temp.save()->>'status'='pending','owner can store pending evidence');
select pg_temp.assert(pg_temp.save()=pg_temp.save(),'identical replay returns stable draft ID and receipt');
select pg_temp.assert((public.get_business_import_draft(pg_temp.id(1),pg_temp.id(10),
 (pg_temp.save()->>'draftId')::uuid)->'draft')=pg_temp.draft(),
 'owner reads immutable source, confidence, and pending decision');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,source,excerpt}','"Changed website evidence"'::jsonb))$q$,'40001');
select pg_temp.reject($q$select pg_temp.save(a=>pg_temp.id(3))$q$,'42501');
select pg_temp.reject($q$select pg_temp.save(a=>pg_temp.id(1),t=>pg_temp.id(11))$q$,'42501');
select pg_temp.reject($q$select pg_temp.save(a=>pg_temp.id(2))$q$,'42501');
select pg_temp.reject($q$select pg_temp.save(a=>pg_temp.id(4))$q$,'42501');
select pg_temp.reject($q$select public.get_business_import_draft(pg_temp.id(3),pg_temp.id(10),(pg_temp.save()->>'draftId')::uuid)$q$,'42501');
select pg_temp.reject($q$select public.get_business_import_draft(pg_temp.id(3),pg_temp.id(11),(pg_temp.save()->>'draftId')::uuid)$q$,'P0002');
select pg_temp.reject($q$select pg_temp.save(k=>'short')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>'{}'::jsonb,k=>'invalid-shape-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>pg_temp.draft()||'{"tenantId":"forged"}'::jsonb,k=>'forged-tenant-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,decision}','"accepted"'::jsonb),k=>'accepted-key-12345')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,serviceId}','"authoritative"'::jsonb,true),k=>'catalog-inject-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,source,url}','"https://foreign.test/services"'::jsonb),k=>'foreign-source-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,source,type}','null'::jsonb),k=>'null-source-type-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,validation,state}','null'::jsonb),k=>'null-validation-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,0,source,observedAt}','"2026-02-30T12:00:00Z"'::jsonb),k=>'invalid-date-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{websiteUrl}','"https://127.0.0.1/"'::jsonb),k=>'private-ip-key-1234')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,1,value,proposedMinorUnits}','-1'::jsonb),k=>'negative-price-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,1,value,currency}','"usd"'::jsonb),k=>'bad-currency-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates}',
 (pg_temp.draft()->'candidates') || jsonb_build_array(pg_temp.draft()->'candidates'->0)),
 k=>'duplicate-fact-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates,1,validation}',
 '{"state":"conflicting","reason":"No second price claim exists"}'::jsonb),
 k=>'false-conflict-key-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates}',
 (pg_temp.draft()->'candidates') || jsonb_build_array(jsonb_set(jsonb_set(
  pg_temp.draft()->'candidates'->1,'{id}','"price-other"'::jsonb),
  '{value,quotedText}','"From $150"'::jsonb))),k=>'unmarked-conflict-123')$q$,'22023');
select pg_temp.reject($q$select pg_temp.save(d=>jsonb_set(pg_temp.draft(),'{candidates}',
 (select jsonb_agg(jsonb_set(jsonb_set(jsonb_set(pg_temp.draft()->'candidates'->0,
  '{id}',to_jsonb('candidate-'||n)),'{fieldKey}',to_jsonb('service.'||n)),
  '{value}',to_jsonb('Service '||n)))
  from generate_series(1,101) n)),k=>'too-many-facts-key-123')$q$,'22023');
-- Forged JWT claims do not make a different actor a tenant owner.
select set_config('request.jwt.claims','{"sub":"99000000-0000-4000-8000-000000000001","role":"BUSINESS_OWNER"}',true);
select pg_temp.reject($q$select pg_temp.save(a=>pg_temp.id(3))$q$,'42501');
reset role;

select pg_temp.assert((select count(*)=1 from public.business_import_drafts where tenant_id=pg_temp.id(10)),
 'invalid and replay attempts cannot insert extra drafts');
select pg_temp.assert((select status='pending' and actor_id=pg_temp.id(1)
 and draft=pg_temp.draft() from public.business_import_drafts where tenant_id=pg_temp.id(10)),
 'stored source and owner identity are unchanged');
select pg_temp.reject($q$update public.business_import_drafts set draft='{}'::jsonb where tenant_id=pg_temp.id(10)$q$,'55000');
select pg_temp.reject($q$delete from public.business_import_drafts where tenant_id=pg_temp.id(10)$q$,'55000');
select pg_temp.assert((select count(*)=0 from public.services where tenant_id=pg_temp.id(10))
 and (select count(*)=0 from public.bookings where tenant_id=pg_temp.id(10))
 and (select count(*)=0 from public.payments where tenant_id=pg_temp.id(10))
 and (select count(*)=0 from public.flows where tenant_id=pg_temp.id(10)),
 'intake produces no catalog, booking, payment or publication writes');
update public.tenant_members set role='BUSINESS_STAFF' where tenant_id=pg_temp.id(10) and user_id=pg_temp.id(1);
select pg_temp.reject($q$select pg_temp.save()$q$,'42501');
update public.tenant_members set role='BUSINESS_OWNER' where tenant_id=pg_temp.id(10) and user_id=pg_temp.id(1);
update public.tenants set status='suspended' where id=pg_temp.id(10);
select pg_temp.reject($q$select pg_temp.save()$q$,'42501');
update public.tenants set status='active' where id=pg_temp.id(10);
delete from public.tenant_members where tenant_id=pg_temp.id(10) and user_id=pg_temp.id(1);
select pg_temp.reject($q$select pg_temp.save()$q$,'42501');
rollback;
\echo PASS business import draft owner/tenant/pending/idempotency/immutability attacks (fixtures rolled back)
