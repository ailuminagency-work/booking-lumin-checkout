-- Advance the schema attestation after the assistant and its outbound messages.
begin;
do $check$
begin
 if not lumin.payment_readiness_contract() then
   raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select from public.booking_lumin_schema_attestation
   where id=true and migration_head='0176_media_stripe_attestation' and evidence='core_schema_contract') then
   raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
 if to_regclass('lumin.assistant_proposals') is null
   or to_regclass('lumin.outbound_messages') is null
   or to_regprocedure('lumin.assistant_scope(uuid,uuid)') is null
   or not exists(select from pg_trigger where tgrelid='public.tenants'::regclass
     and tgname='tenants_create_assistant' and tgenabled='O')
   or not exists(select from pg_trigger where tgrelid='lumin.assistant_proposals'::regclass
     and tgname='assistant_proposals_decided_once' and tgenabled='O')
   or not exists(select from pg_trigger where tgrelid='lumin.outbound_messages'::regclass
     and tgname='outbound_messages_fixed_once_written' and tgenabled='O')
   or (select rolbypassrls or rolsuper or rolcanlogin from pg_roles where rolname='lumin_assistant') is distinct from false
 then raise exception 'MISSING_ASSISTANT_CONTRACT'; end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0179_assistant_attestation', applied_at=timezone('utc', now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check (migration_head='0179_assistant_attestation');
commit;
