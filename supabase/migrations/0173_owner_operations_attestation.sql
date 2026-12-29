-- Preserve the previous payment witness. The new transition runs only after
-- a website booking is already committed and cannot change a payment.
begin;
do $check$
begin
 if not lumin.payment_readiness_contract() then
   raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select from public.booking_lumin_schema_attestation
   where id=true and migration_head='0170_website_payment_attestation' and evidence='core_schema_contract') then
   raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
 if to_regprocedure('public.apply_owner_fulfillment(uuid,uuid,uuid,integer,jsonb)') is null
   or to_regprocedure('public.owner_operations_snapshot(uuid,uuid)') is null
   or not exists(select from pg_trigger where tgrelid='public.bookings'::regclass
     and tgname='require_website_fulfillment' and tgenabled='O'
     and tgfoid='lumin.require_website_fulfillment()'::regprocedure)
 then raise exception 'MISSING_OWNER_OPERATION_CONTRACT'; end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0173_owner_operations_attestation',applied_at=timezone('utc',now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check(migration_head='0173_owner_operations_attestation');
commit;
