-- No live inserts or schema changes. Read the rows seeded before the upgrade.
do $$ begin
  if current_database() <> 'lumin_phase_a_catalog_ci' or not exists (
    select from public.booking_lumin_schema_attestation where id and migration_head='0181_journey_processor_attestation'
  ) or lumin.payment_readiness_contract() is not true then
    raise exception 'Upgraded database failed readiness';
  end if;
  if not exists (
    select from public.services s
      join public.tenant_members m using(tenant_id)
      join lumin.booking_appearances a using(tenant_id)
    where s.tenant_id='66000000-0000-4000-8000-000000000002'
      and m.user_id='66000000-0000-4000-8000-000000000001' and m.role='BUSINESS_OWNER'
      and s.id='66000000-0000-4000-8000-000000000003' and s.base_price=15500 and s.active
      and a.revision=7 and a.design='#bl5-check'
  ) then raise exception 'Pilot catalog, ownership or appearance changed'; end if;
end $$;
