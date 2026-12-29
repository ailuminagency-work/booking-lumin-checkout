begin;
do $check$
begin
 if not lumin.payment_readiness_contract() then
   raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select from public.booking_lumin_schema_attestation
   where id=true and migration_head='0179_assistant_attestation' and evidence='core_schema_contract') then
   raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
 if to_regprocedure('public.confirm_journey_paypal_attempt(uuid)') is null
   or to_regprocedure('lumin.guard_journey_processor()') is null
   or to_regprocedure('lumin.claim_journey_payment()') is null
   or (select count(*) from pg_class where oid in
       ('lumin.journey_payment_claims'::regclass,'public.journey_paypal_attempts'::regclass)
       and relrowsecurity and relforcerowsecurity)<>2
   or (select count(*) from pg_trigger where tgrelid in
       ('public.website_test_attempts'::regclass,'public.journey_stripe_attempts'::regclass,'public.journey_paypal_attempts'::regclass)
       and tgname='journey_payment_claim' and tgenabled='O' and tgfoid='lumin.claim_journey_payment()'::regprocedure)<>3
   or (select count(*) from pg_trigger where tgrelid in
       ('public.journey_stripe_attempts'::regclass,'public.journey_paypal_attempts'::regclass)
       and tgname='journey_processor_guard' and tgenabled='O' and tgfoid='lumin.guard_journey_processor()'::regprocedure)<>2
   or has_function_privilege('anon','public.confirm_journey_paypal_attempt(uuid)','EXECUTE')
   or has_function_privilege('authenticated','public.confirm_journey_paypal_attempt(uuid)','EXECUTE')
 then raise exception 'MISSING_JOURNEY_PROCESSOR_CONTRACT'; end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0181_journey_processor_attestation',applied_at=timezone('utc',now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check (migration_head='0181_journey_processor_attestation');
commit;
