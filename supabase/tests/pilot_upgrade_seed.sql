-- Synthetic rows for the existing GitHub CI catalog job, never a hosted database.
begin;
do $$ begin
  if current_database() <> 'lumin_phase_a_catalog_ci' or not exists(
    select from public.booking_lumin_schema_attestation where id and migration_head like '0139_%'
  ) then raise exception 'Unexpected pilot test target'; end if;
end $$;
insert into auth.users(id,email) values ('66000000-0000-4000-8000-000000000001','pilot-upgrade@example.test');
insert into public.tenants(id,name,slug,timezone,currency)
  values ('66000000-0000-4000-8000-000000000002','Pilot fixture','pilot-upgrade','UTC','USD');
insert into public.tenant_members(tenant_id,user_id,role) values
  ('66000000-0000-4000-8000-000000000002','66000000-0000-4000-8000-000000000001','BUSINESS_OWNER');
insert into public.services(id,tenant_id,archetype,name,currency,base_price) values
  ('66000000-0000-4000-8000-000000000003','66000000-0000-4000-8000-000000000002','simple','Pilot fixture','USD',15500);
insert into lumin.booking_appearances(tenant_id,revision,mutation_id,design) values
  ('66000000-0000-4000-8000-000000000002',7,'66000000-0000-4000-8000-000000000004','#bl5-check');
commit;
