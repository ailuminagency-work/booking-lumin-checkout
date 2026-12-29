-- The catalog integration suite that follows requires an empty service count.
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
  -- Clear only this synthetic service after proving it survived. The CI database
  -- check above precedes this operation in the same block.
  delete from public.services
    where id='66000000-0000-4000-8000-000000000003'
      and tenant_id='66000000-0000-4000-8000-000000000002' and name='Pilot fixture';
  if not found then raise exception 'CI catalog fixture was not cleared'; end if;
end $$;
