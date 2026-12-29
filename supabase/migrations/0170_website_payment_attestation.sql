-- Extend the existing bounded witness. Require the known 0151 body and
-- verify the revised writer and all new payment collaborators independently.
begin;
do $advance$
declare
  witness text:=pg_get_functiondef('lumin.payment_readiness_contract()'::regprocedure);
  previous text:='e95fea0877f185441c696d63e4a5b00e';
  anchor text:='  ) expected(signature,body_hash,definer,callable,result_type)';
  path_case text:='or p.proconfig is distinct from case when expected.signature in';
begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc
        where oid='lumin.payment_readiness_contract()'::regprocedure) is distinct from '1b6414f9700a54e21ddc7653f35f7c9c'
    or cardinality(string_to_array(witness,previous))<>2 or cardinality(string_to_array(witness,anchor))<>2
    or cardinality(string_to_array(witness,path_case))<>2
  then raise exception 'Unrecognized payment readiness contract'; end if;
  witness:=replace(witness,previous,'6f4a4e175df35ea2b48cb502f8da5e73');
  witness:=replace(witness,anchor,$new$
   ,('lumin.enforce_service_capacity_confirmation()','577174c2eb9034efdaf337a250e7f59b',true,false,'trigger')
   ,('lumin.assert_website_allocation(public.bookings)','00c65cc3b3413f089dad4657fb2f90d4',false,false,'void')
   ,('lumin.consume_website_allocation(public.bookings,public.payments)','8e49e170d49258b34b11711db006bd3f',false,false,'timestamptz')
   ,('lumin.commit_website_booking(uuid,jsonb,jsonb,jsonb)','48e7317a55c3bff6894c6c374eafce73',true,true,'void')
   ,('lumin.expire_website_booking(uuid,uuid,boolean)','5de42675d1ea001dead4ebd837dc3de2',true,true,'void')
   ,('public.website_booking_scope(uuid,text,text,date,date)','b67ce88436981dfb6e4749e3a61bc838',true,true,'jsonb')
$new$||anchor);
  execute replace(witness,path_case,$path$or p.proconfig is distinct from case
   when expected.signature='public.website_booking_scope(uuid,text,text,date,date)' then array['search_path=pg_catalog','TimeZone=UTC']::text[]
   when expected.signature in ('lumin.enforce_service_capacity_confirmation()','lumin.assert_website_allocation(public.bookings)',
    'lumin.consume_website_allocation(public.bookings,public.payments)','lumin.commit_website_booking(uuid,jsonb,jsonb,jsonb)',
    'lumin.expire_website_booking(uuid,uuid,boolean)') then array['search_path=pg_catalog']::text[]
   when expected.signature in$path$);
end $advance$;
do $check$
begin
 if not lumin.payment_readiness_contract() then
  raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select 1 from public.booking_lumin_schema_attestation
   where id=true and migration_head='0151_detailing_payment_authority_attestation' and evidence='core_schema_contract') then
  raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0170_website_payment_attestation',applied_at=timezone('utc',now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check(migration_head='0170_website_payment_attestation');
commit;
