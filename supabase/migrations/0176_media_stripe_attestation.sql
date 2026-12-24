-- Advance the schema attestation after owner media and Stripe attempt tables.
begin;
do $advance$
declare witness text:=pg_get_functiondef('lumin.payment_readiness_contract()'::regprocedure);
begin
 if cardinality(string_to_array(witness,'8e49e170d49258b34b11711db006bd3f'))<>2
   or cardinality(string_to_array(witness,'00c65cc3b3413f089dad4657fb2f90d4'))<>2 then
  raise exception 'Unrecognized website allocation witness';
 end if;
 witness:=replace(witness,'8e49e170d49258b34b11711db006bd3f','d563ce186ee254daccbf6081b61f8f14');
 execute replace(witness,'00c65cc3b3413f089dad4657fb2f90d4','6d7a4f43e3506499a3548e0f7e67a814');
end $advance$;
do $check$
begin
 if not lumin.payment_readiness_contract() then
   raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select from public.booking_lumin_schema_attestation
   where id=true and migration_head='0173_owner_operations_attestation' and evidence='core_schema_contract') then
   raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
 if to_regclass('public.media_assets') is null
   or to_regclass('public.media_object_bytes') is null
   or to_regclass('public.journey_stripe_attempts') is null
   or to_regprocedure('public.confirm_journey_stripe_attempt(uuid)') is null
 then raise exception 'MISSING_MEDIA_OR_STRIPE_CONTRACT'; end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0176_media_stripe_attestation', applied_at=timezone('utc', now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check (migration_head='0176_media_stripe_attestation');
commit;
