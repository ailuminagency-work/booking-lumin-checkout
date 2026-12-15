-- Advance the bounded payment catalog witness after the 0149 Detailing test-only change.
-- Keep the 0139 checks and pin the revised generic denial and private confirmation boundary.
-- This witness does not certify the full migration chain or provider behavior.
begin;
create or replace function lumin.payment_readiness_contract()
returns boolean language sql stable security definer set search_path = '' as $contract$
select coalesce(
 not exists (
  select 1 from (values
   ('lumin.guard_payment_review_writer()', '54e41597367506447d0ebd87bdb3610c',true,false,'trigger'),
   ('public.succeed_payment_webhook(uuid,bigint)','489820bcadfb5ce7013c5812ea24f7d4',true,true,'jsonb'),
   ('public.fail_payment_webhook(uuid)','e8b87893550b9d380818935bea90a02f',true,true,'jsonb'),
   ('public.park_payment_webhook(uuid,text,bigint)','31f0de1cc614ecfd1c4f8b5dcd2bf685',true,true,'jsonb'),
   ('lumin.guard_payment_source_immutable()','564d3e7fa80bcff18182f7bab4a73689',false,false,'trigger'),
   ('public.register_payment_source_scope(uuid,text,boolean)','dc54b871d17c465aa7cfd7b441a21c27',true,true,'public.payment_source_scopes'),
   ('public.bind_booking_payment_source(uuid,uuid,uuid)','895361bce9f92b3e11eb9db477327e5c',true,true,'public.booking_payment_attempt_sources'),
   ('public.snapshot_payment_attempt_request(uuid,uuid,bigint,text)','15e9a78800b9b509c410d78de863ce69',true,true,'public.payment_attempt_requests'),
   ('public.associate_payment_attempt_intent(uuid,uuid,text,text,text,boolean,bigint,text)','2beb5b9f43b2c74df3ed21f9f84d13eb',true,true,'public.payment_attempt_intents'),
   ('public.read_payment_attempt_restart(uuid,uuid)','97f19c33ac0dd23e857ee192632479f9',true,true,'jsonb'),
   ('public.snapshot_payment_request_envelope(uuid,uuid,text)','84ba3a22321049b5db22a7b0a945418e',true,true,'public.payment_request_envelopes'),
   ('payment_internal.materialize_payment_request_envelope(uuid,uuid)','bea7b992e7cd40df605f3a4fe8d03f9d',true,true,'jsonb')
,
   ('payment_internal.record_quarantined_event(jsonb)','1a3fc6c509a533298710204d83d5be3b',true,true,'jsonb')
,
   ('public.record_legacy_payment_observation(uuid,uuid,text,text,bigint,text)','ca4c01214e29781c3c98b726d51ad147',true,true,'jsonb')
,
   ('lumin.guard_payment_provenance()','36526198fb449727b32fb94fd1f425bd',true,false,'trigger'),
   ('payment_internal.record_scoped_payment_observation(uuid,text)','0301c0d8ddcc27ee59f628b9aa40e072',true,true,'jsonb'),
   ('payment_internal.resolve_quarantined_payment_receipt(uuid)','a235dc50c7f163b7e2f1d37474dba086',true,true,'jsonb')
,
   ('public.process_legacy_payment_webhook(text,text,bigint,text,boolean)','50e9d4fd33ffbe722569be671da95641',true,true,'jsonb'),
   ('public.record_refund_webhook(uuid,text,bigint,boolean,boolean)','f40733623125c6931d35e4cc2ef496fb',true,true,'jsonb')
,
   ('payment_internal.admit_payment_identity(text,boolean)','17b14b4a8133d2a74c78b18b4627fc43',true,false,'void')
,
   ('lumin.guard_payment_identity_admission()','03b52a6fef69b930645c23ccc7b708e2',true,false,'trigger')
,
   ('public.confirm_succeeded_payment(uuid)','146939f0ce3ff29492fce4e517a4398a',true,true,'jsonb')
,
   ('payment_internal.apply_payment_failure(uuid)','02311921601c1965e31b78bde0d6d4dd',false,false,'jsonb')
,
   ('payment_internal.process_scoped_failure_receipt(uuid)','99f2c753b45a41c5cb346afb893f66e1',true,true,'jsonb')
,
   ('payment_internal.confirm_scoped_payment(uuid)','e95fea0877f185441c696d63e4a5b00e',false,false,'jsonb')
,
   ('payment_internal.apply_payment_success(uuid,bigint)','877e5905233c5c6c9ff964f5037c004c',false,false,'jsonb')
,
   ('payment_internal.park_scoped_payment(uuid,text,bigint)','b6b29b1b20325e42786d9e259aa2a2aa',false,false,'jsonb')
,
   ('payment_internal.process_scoped_success_receipt(uuid)','890e598e3c6eda57589cfd728a6af13a',true,true,'jsonb')
,
   ('payment_internal.read_payment_attention(uuid,uuid)','673c75d45c3ea1f0fafe9a9b6a89fbe3',true,true,'jsonb')
,
   ('lumin.release_resource_holds(uuid)','2291311a2564302cec1ac79d9233e798',true,true,'integer')
,
   ('payment_internal.list_payment_attention(uuid,timestamptz,uuid,integer)','e9b1fa758fd9e1477b98b0c259df8f14',true,true,'jsonb')
   ,('payment_internal.acknowledge_payment_attention(uuid,uuid,uuid)','cfadeff5690d06f01d663f72ba139821',true,true,'jsonb')
   ,('lumin.flow_actor(uuid,uuid,boolean)','316b8a37705c29d784046f7093b66a59',true,true,'void')
   ,('payment_internal.associate_refund_receipt(uuid)','2cb0e7dd73b26519f522a1ba3435d605',true,true,'jsonb')
   ,('payment_internal.assess_charge_reconciliation(uuid)','9175f61a57b1c20c56f1d7716f728347',true,true,'jsonb')
  ) expected(signature,body_hash,definer,callable,result_type)
  left join pg_catalog.pg_proc p on p.oid=to_regprocedure(expected.signature)
  left join pg_catalog.pg_language l on l.oid=p.prolang
  where p.oid is null or md5(replace(p.prosrc,chr(13),'')) is distinct from body_hash
   or p.prosecdef is distinct from definer or p.prorettype is distinct from to_regtype(result_type)
   or l.lanname is distinct from 'plpgsql' or p.provolatile is distinct from case when expected.signature in ('payment_internal.assess_charge_reconciliation(uuid)','payment_internal.list_payment_attention(uuid,timestamptz,uuid,integer)','payment_internal.read_payment_attention(uuid,uuid)','public.read_payment_attempt_restart(uuid,uuid)','payment_internal.materialize_payment_request_envelope(uuid,uuid)','payment_internal.resolve_quarantined_payment_receipt(uuid)') then 's'::"char" else 'v'::"char" end
   or p.prokind<>'f' or p.proretset or p.proisstrict or p.proleakproof
   or pg_get_expr(p.proargdefaults,0) is distinct from
       case when expected.signature='public.bind_booking_payment_source(uuid,uuid,uuid)' then 'NULL::uuid' else null end
   or p.proconfig is distinct from case when expected.signature in ('public.confirm_succeeded_payment(uuid)','payment_internal.confirm_scoped_payment(uuid)','lumin.flow_actor(uuid,uuid,boolean)') then array['search_path=pg_catalog']::text[] else array['search_path=""']::text[] end
   or has_function_privilege('anon',p.oid,'EXECUTE')
   or has_function_privilege('authenticated',p.oid,'EXECUTE')
   or has_function_privilege('service_role',p.oid,'EXECUTE') is distinct from callable
 )
 and not exists (
  select 1 from (values
   ('public.payment_reviews','8b562116a3e7adf936412067079410e0','b2fb849820e41b56c513c86673c4dd66',true,true),
   ('public.payment_source_scopes','96e48352c93b624ea052b3a504ab13d1','84624bd36f97fbeb9b4ccefa1bab27f2',false,true),
   ('public.booking_payment_attempt_sources','bce2ef71457770c4d35af77f30b47153','76853adecba0ee6c786470d8677ee97f',false,true),
   ('public.payment_attempt_requests','5db031fb03010cb550d4d845d4512b60','3d50be9625422227dd27d95eabc522ea',false,false),
   ('public.payment_attempt_intents','1d21391177c75b2ff03c4cadbe9a85bb','ae693d0d2ae8b537ce28aa53d8275f88',false,false),
   ('public.payment_request_envelopes','9b067f2c3c65dbc8badbb1831e596f32','e77717aaefb57e32ce2d768acae5c936',false,false)
,
   ('payment_internal.event_receipts','b4962bb2f8363ec9869a348a05f75277','f0590faf04b294edf93503487cf23169',false,false)
,
   ('payment_internal.event_receipt_conflicts','c6a44eb2d328f7bc9d8c16f4f157b4d9','69a5136618c862ae46f6db45b1f63179',false,false)
,
   ('payment_internal.payment_attention','f05376b2940ea8e37f6f47879088f19d','ad3a0abb7214105975fb2b869b725ca3',false,false)
   ,('payment_internal.payment_attention_acknowledgments','544d8c517790f9a01427f67155dfa301','f7efdf94919180622baffe1a4323a86f',false,false)
   ,('payment_internal.charge_anchors','730918ffa5e29535ab274e3acec50cc1','a42e70225a9b43cdb8e1a4f74469773d',false,false)
   ,('payment_internal.refund_anchors','e4ecf676500f1a767b409ac31e9c981a','da54ff57e77eb0e50203c369122dea28',false,false)
   ,('payment_internal.charge_anchor_conflicts','49856299182899cf0a5b8cc5e22d0c3a','7cb1c9466bf0f566f34d44b3552880b7',false,false)
   ,('payment_internal.refund_anchor_conflicts','49856299182899cf0a5b8cc5e22d0c3a','5dc08df78319997d73cc03626f76e497',false,false)
  ) expected(name,columns_hash,constraints_hash,review_writes,service_reads)
  left join pg_catalog.pg_class c on c.oid=to_regclass(expected.name)
  where c.oid is null or c.relkind<>'r' or not c.relrowsecurity or not c.relforcerowsecurity
   or exists(select 1 from pg_catalog.pg_policy where polrelid=c.oid)
   or (select md5(string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text,',' order by a.attnum))
       from pg_catalog.pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) is distinct from columns_hash
   -- PG18 adds NOT NULL catalog constraints; attnotnull above covers these on
   -- all supported versions, so exclude their representation from this digest.
   -- Pin bytewise ordering: default linguistic collation reorders identical
   -- definitions and otherwise changes this fingerprint across databases.
   or (select md5(string_agg(pg_get_constraintdef(k.oid),',' order by pg_get_constraintdef(k.oid) collate "C"))
       from pg_catalog.pg_constraint k where k.conrelid=c.oid and k.contype<>'n') is distinct from constraints_hash
   or exists(select 1 from pg_catalog.pg_constraint k where k.conrelid=c.oid and not k.convalidated)
   or exists(select 1 from unnest(array['anon','authenticated']) r,
       unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) v
       where has_table_privilege(r,c.oid,v))
   -- Table ACLs alone miss column-only grants. Check effective privileges
   -- (including inherited/PUBLIC grants) for every forbidden column verb.
   or exists(select 1 from unnest(array['anon','authenticated']) r,
       unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) v
       where has_any_column_privilege(r,c.oid,v))
   or has_any_column_privilege('service_role',c.oid,'REFERENCES')
   or (not review_writes and
       (has_any_column_privilege('service_role',c.oid,'INSERT')
        or has_any_column_privilege('service_role',c.oid,'UPDATE')))
   or has_table_privilege('service_role',c.oid,'SELECT') is distinct from service_reads
   or (not service_reads and has_any_column_privilege('service_role',c.oid,'SELECT'))
   or has_table_privilege('service_role',c.oid,'INSERT') is distinct from review_writes
   or has_table_privilege('service_role',c.oid,'UPDATE') is distinct from review_writes
   or has_table_privilege('service_role',c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER')
 )
 and not exists (
  -- New ledgers also pin defaults/identity/generated expressions. This avoids
  -- an added default silently altering the immutable snapshot or observation.
  select 1 from (values
   ('public.payment_attempt_requests','152fed2d788febb7e7f46c1abe9a5c83'),
   ('public.payment_attempt_intents','e2f0e51df5caa2f76bddee84e53e2e73'),
   ('public.payment_request_envelopes','fe82cd4d92264ab165815f3efb915f92')
,
   ('payment_internal.event_receipts','472464dae8348f85fd82601491f0ee52')
,
   ('payment_internal.event_receipt_conflicts','4af9cd5b24189d38189191d950549072')
,
   ('payment_internal.payment_attention','970dd93e36814704410360d6646810b4')
   ,('payment_internal.payment_attention_acknowledgments','63d910a0749e8abac97549c0eda6aa1b')
   ,('payment_internal.charge_anchors','792e3cdd603b94f045bbc269eec77430')
   ,('payment_internal.refund_anchors','7d36f05833ef7de8c9ca71058c961306')
   ,('payment_internal.charge_anchor_conflicts','56de838ac23706d69755c267e257fc0e')
   ,('payment_internal.refund_anchor_conflicts','56de838ac23706d69755c267e257fc0e')
  ) expected(name,defaults_hash)
  where (select md5(string_agg(a.attname||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),'<none>')||':'||a.attidentity::text||':'||a.attgenerated::text,',' order by a.attnum))
   from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
   where a.attrelid=to_regclass(expected.name) and a.attnum>0 and not a.attisdropped) is distinct from defaults_hash
 )
 and not exists (
  select 1 from (values
   ('public.payment_reviews','payment_review_writer_guard','lumin.guard_payment_review_writer()',31),
   ('public.payment_source_scopes','payment_source_scopes_immutable','lumin.guard_payment_source_immutable()',27),
   ('public.booking_payment_attempt_sources','booking_payment_attempt_sources_immutable','lumin.guard_payment_source_immutable()',27),
   ('public.payment_attempt_requests','payment_attempt_requests_immutable','lumin.guard_payment_source_immutable()',27),
   ('public.payment_attempt_intents','payment_attempt_intents_immutable','lumin.guard_payment_source_immutable()',27),
   ('public.payment_request_envelopes','payment_request_envelopes_immutable','lumin.guard_payment_source_immutable()',27)
,
   ('payment_internal.payment_attention','payment_attention_immutable','lumin.guard_payment_source_immutable()',27),
   ('payment_internal.event_receipts','event_receipts_immutable','lumin.guard_payment_source_immutable()',27)
,
   ('payment_internal.event_receipt_conflicts','event_receipt_conflicts_immutable','lumin.guard_payment_source_immutable()',27)
,
   ('public.payments','payment_provenance_guard','lumin.guard_payment_provenance()',31)
,
   ('public.payments','payment_identity_admission_guard','lumin.guard_payment_identity_admission()',23)
   ,('payment_internal.payment_attention_acknowledgments','payment_attention_acknowledgments_immutable','lumin.guard_payment_source_immutable()',27)
   ,('payment_internal.charge_anchors','charge_anchors_immutable','lumin.guard_payment_source_immutable()',27)
   ,('payment_internal.refund_anchors','refund_anchors_immutable','lumin.guard_payment_source_immutable()',27)
   ,('payment_internal.charge_anchor_conflicts','charge_anchor_conflicts_immutable','lumin.guard_payment_source_immutable()',27)
   ,('payment_internal.refund_anchor_conflicts','refund_anchor_conflicts_immutable','lumin.guard_payment_source_immutable()',27)
  ) expected(relation,name,signature,event_bits)
  left join pg_catalog.pg_trigger t on t.tgrelid=to_regclass(relation) and t.tgname=name
  where t.oid is null or t.tgenabled<>'O' or t.tgfoid is distinct from to_regprocedure(signature)
   or t.tgtype<>event_bits or t.tgqual is not null or t.tgnargs<>0 or t.tgisinternal
 )
 and exists(select 1 from pg_catalog.pg_constraint c join pg_catalog.pg_index i on i.indexrelid=c.conindid where c.conrelid='public.payments'::regclass and c.conname='payments_attempt_unique' and not c.condeferrable and i.indisunique and i.indisvalid and i.indisready)
 and (select md5(string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text,',' order by a.attnum)) from pg_catalog.pg_attribute a where a.attrelid='public.payments'::regclass and a.attnum>0 and not a.attisdropped)='5f2b2eac3f4a51720519c39da560f1ad'
 and (select md5(string_agg(pg_get_constraintdef(k.oid),',' order by pg_get_constraintdef(k.oid) collate "C")) from pg_catalog.pg_constraint k where k.conrelid='public.payments'::regclass and k.contype<>'n')='8ae085561a90f5933523b2bf9cfb2024'
 and not exists(select 1 from pg_catalog.pg_constraint k where k.conrelid='public.payments'::regclass and not k.convalidated)
 and not exists(select 1 from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid='public.payments'::regclass and a.attname in ('source_scope_id','attempt_id') and (d.oid is not null or a.attidentity<>'' or a.attgenerated<>''))
 and not exists(select 1 from (values ('public.payments_legacy_intent_unique','17001ea698550db6e565f20051d6f30e'),('public.payments_scoped_intent_unique','2961250c1ba01b710d8582d14c82c419')) expected(name,hash) left join pg_catalog.pg_index i on i.indexrelid=to_regclass(expected.name) where i.indexrelid is null or i.indrelid<>'public.payments'::regclass or not i.indisunique or not i.indisvalid or not i.indisready or md5(pg_get_indexdef(i.indexrelid)) is distinct from expected.hash)
 and not exists(select 1 from pg_catalog.pg_proc p, lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where p.oid in (to_regprocedure('payment_internal.apply_payment_failure(uuid)'),to_regprocedure('payment_internal.confirm_scoped_payment(uuid)'),to_regprocedure('payment_internal.apply_payment_success(uuid,bigint)'),to_regprocedure('payment_internal.park_scoped_payment(uuid,text,bigint)')) and a.grantee<>p.proowner)
 and exists(select 1 from pg_catalog.pg_proc p
 join pg_catalog.pg_language l on l.oid=p.prolang
 join pg_catalog.pg_extension e on e.extname='pgcrypto'
 join pg_catalog.pg_namespace n on n.oid=e.extnamespace
 where p.oid=to_regprocedure('lumin.reserve_resource_quantity(uuid,uuid,timestamptz,timestamptz,uuid,interval,integer)')
 and md5(replace(p.prosrc,chr(13),''))=case n.nspname when 'public' then 'f025db45871bcc937c4a61adbe3d4733' when 'extensions' then 'b697e91737f9f5d8b1a8ca128b70bfa6' else null end
 and p.prosecdef and p.proretset and p.prorettype='record'::regtype and p.provolatile='v' and l.lanname='plpgsql'
 and p.prokind='f' and not p.proisstrict and not p.proleakproof and p.pronargs=7 and p.pronargdefaults=0
 and p.proconfig=array['search_path=""']::text[]
 and pg_get_function_result(p.oid)='TABLE(result text, reservation_id uuid, reservation_status text, reservation_expires_at timestamp with time zone)'
 and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE')
 and has_function_privilege('service_role',p.oid,'EXECUTE'))
 and exists(select 1 from pg_catalog.pg_index i where i.indexrelid=to_regclass('payment_internal.payment_attention_tenant_cursor_idx') and i.indrelid=to_regclass('payment_internal.payment_attention') and i.indisvalid and i.indisready and not i.indisunique and md5(pg_get_indexdef(i.indexrelid))='94d6c979972c9222818e9a0acb1ff3f4')
 and exists(select 1 from pg_catalog.pg_proc p where p.oid=to_regprocedure('payment_internal.list_payment_attention(uuid,timestamptz,uuid,integer)')
  and p.proowner=(select oid from pg_catalog.pg_roles where rolname='postgres')
  and not exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
   where a.grantee<>p.proowner and (a.grantee<>(select oid from pg_catalog.pg_roles where rolname='service_role') or a.is_grantable)))
 and not exists(select 1 from pg_catalog.pg_proc p, lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
  where p.oid in (to_regprocedure('payment_internal.acknowledge_payment_attention(uuid,uuid,uuid)'),to_regprocedure('lumin.flow_actor(uuid,uuid,boolean)'),to_regprocedure('payment_internal.record_quarantined_event(jsonb)'),to_regprocedure('payment_internal.associate_refund_receipt(uuid)'),to_regprocedure('payment_internal.assess_charge_reconciliation(uuid)'))
  and (p.proowner<>(select oid from pg_catalog.pg_roles where rolname='postgres') or (a.grantee<>p.proowner and (a.grantee<>(select oid from pg_catalog.pg_roles where rolname='service_role') or a.is_grantable))))
 and exists(select 1 from pg_catalog.pg_class c where c.oid=to_regclass('payment_internal.payment_attention_acknowledgments')
  and c.relowner=(select oid from pg_catalog.pg_roles where rolname='postgres')
  and not exists(select 1 from pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a where a.grantee<>c.relowner)
  and not exists(select 1 from pg_catalog.pg_attribute col,lateral pg_catalog.aclexplode(col.attacl) a where col.attrelid=c.oid and a.grantee<>c.relowner))
 and not exists(select 1 from pg_catalog.pg_class c where c.oid in (to_regclass('payment_internal.charge_anchors'),to_regclass('payment_internal.refund_anchors'),to_regclass('payment_internal.charge_anchor_conflicts'),to_regclass('payment_internal.refund_anchor_conflicts'))
  and (c.relowner<>(select oid from pg_catalog.pg_roles where rolname='postgres')
   or exists(select 1 from pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a where a.grantee<>c.relowner)
   or exists(select 1 from pg_catalog.pg_attribute col,lateral pg_catalog.aclexplode(col.attacl) a where col.attrelid=c.oid and a.grantee<>c.relowner)
   or exists(select 1 from pg_catalog.pg_constraint k left join pg_catalog.pg_index i on i.indexrelid=k.conindid where k.conrelid=c.oid and k.contype in ('p','u') and (k.condeferrable or i.indexrelid is null or not i.indisunique or not i.indisvalid or not i.indisready))))
 -- The service-only Detailing adapter creates a one-transaction permit; the
 -- hold trigger consumes it. Neither grants direct access to the permit table.
 and not exists (
  select 1 from (values
   ('public.pay_detailing_fulfillment_mock(text,text,jsonb,text,jsonb,jsonb,timestamptz,jsonb)','0dcd62da4b527446690a9b6a72376ae1','jsonb',true,true),
   ('lumin.guard_unactivated_detailing_fulfillment_hold()','7f505ce0e46d05f32e229803a66d3330','trigger',true,false),
   ('lumin.reject_flow_version_mutation()','fa61883013ed08023f73691c84d44ccd','trigger',false,false)
  ) expected(signature,body_hash,result_type,definer,service_callable)
  left join pg_catalog.pg_proc p on p.oid=to_regprocedure(expected.signature)
  left join pg_catalog.pg_language l on l.oid=p.prolang
  where p.oid is null or md5(replace(p.prosrc,chr(13),'')) is distinct from expected.body_hash
   or p.proowner<>(select oid from pg_catalog.pg_roles where rolname='postgres')
   or p.prorettype is distinct from to_regtype(expected.result_type)
   or p.prosecdef is distinct from expected.definer or p.proretset or p.proisstrict or p.proleakproof or p.pronargdefaults<>0
   or p.provolatile<>'v' or p.prokind<>'f' or l.lanname is distinct from 'plpgsql'
   or p.proconfig is distinct from array['search_path=pg_catalog']::text[]
   or has_function_privilege('anon',p.oid,'EXECUTE')
   or has_function_privilege('authenticated',p.oid,'EXECUTE')
   or has_function_privilege('service_role',p.oid,'EXECUTE') is distinct from expected.service_callable
   or exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
      where a.grantee<>p.proowner and (not expected.service_callable or a.is_grantable
       or a.grantee<>(select oid from pg_catalog.pg_roles where rolname='service_role')))
 )
 and exists (
  select 1 from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.confirm_succeeded_payment(uuid)')
   and p.proowner=(select oid from pg_catalog.pg_roles where rolname='postgres')
   and not exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
       where a.grantee<>p.proowner and (a.is_grantable or a.grantee<>(select oid from pg_catalog.pg_roles where rolname='service_role')))
 )
 -- The generic confirmation wrapper also depends on the immutable request link
 -- for distinguishing V2 Detailing from ordinary service confirmations.
 and not exists (
  select 1 from (values
    ('public.capacity_holds','guard_detailing_fulfillment_hold','lumin.guard_unactivated_detailing_fulfillment_hold()',31),
    ('public.detailing_fulfillment_requests','detailing_fulfillment_requests_immutable','lumin.reject_flow_version_mutation()',27)
  ) expected(relation,trigger_name,signature,event_bits)
  left join pg_catalog.pg_trigger t on t.tgrelid=to_regclass(expected.relation) and t.tgname=expected.trigger_name
  where t.oid is null or t.tgfoid is distinct from to_regprocedure(expected.signature)
   or t.tgtype<>expected.event_bits or t.tgenabled<>'O' or t.tgqual is not null or t.tgnargs<>0 or t.tgisinternal
   or t.tgattr<>''::int2vector
 )
 and not exists (
  select 1 from (values
    ('lumin.detailing_fulfillment_confirmation_permits','7643f9f1dc54524102f1d9c44c49bd6d','a7c7f54069b84b3f78acc14b7a3c8096'),
    ('public.detailing_fulfillment_requests','bb4c16a0ff3b77cab60a1fbc4aaae9b8','f4f0e86cef25fd8d64ce71bd118b4480')
  ) expected(relation,columns_hash,constraints_hash)
  left join pg_catalog.pg_class c on c.oid=to_regclass(expected.relation)
  where c.oid is null or c.relkind<>'r' or not c.relrowsecurity or not c.relforcerowsecurity
   or c.relowner<>(select oid from pg_catalog.pg_roles where rolname='postgres')
   or exists(select 1 from pg_catalog.pg_policy where polrelid=c.oid)
   or exists(select 1 from pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a where a.grantee<>c.relowner)
   or exists(select 1 from pg_catalog.pg_attribute col,lateral pg_catalog.aclexplode(col.attacl) a
       where col.attrelid=c.oid and a.grantee<>c.relowner)
   or exists(select 1 from pg_catalog.pg_attrdef where adrelid=c.oid)
   or exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=c.oid and (a.attidentity<>'' or a.attgenerated<>''))
   or (select md5(string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text,',' order by a.attnum))
       from pg_catalog.pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) is distinct from expected.columns_hash
   or (select md5(string_agg(pg_get_constraintdef(k.oid),',' order by pg_get_constraintdef(k.oid) collate "C"))
       from pg_catalog.pg_constraint k where k.conrelid=c.oid and k.contype<>'n') is distinct from expected.constraints_hash
   or exists(select 1 from pg_catalog.pg_constraint k where k.conrelid=c.oid and not k.convalidated)
   or exists(select 1 from pg_catalog.pg_constraint k left join pg_catalog.pg_index i on i.indexrelid=k.conindid
       where k.conrelid=c.oid and k.contype in ('p','u')
       and (k.condeferrable or i.indexrelid is null or not i.indisunique or not i.indisvalid or not i.indisready))
 )
 and exists(select 1 from pg_catalog.pg_namespace where nspname='payment_internal')
 and not has_schema_privilege('anon','payment_internal','USAGE,CREATE')
 and not has_schema_privilege('authenticated','payment_internal','USAGE,CREATE')
 and has_schema_privilege('service_role','payment_internal','USAGE')
 and not has_schema_privilege('service_role','payment_internal','CREATE'),false);
$contract$;
revoke all on function lumin.payment_readiness_contract() from public,anon,authenticated,service_role;
grant execute on function lumin.payment_readiness_contract() to service_role;

do $check$
begin
 if not lumin.payment_readiness_contract() then
  raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
 end if;
 if not exists(select 1 from public.booking_lumin_schema_attestation
   where id=true and migration_head='0139_charge_reconciliation_assessment_attestation' and evidence='core_schema_contract') then
  raise exception 'MIGRATION_ATTESTATION_PREDECESSOR_MISMATCH';
 end if;
end $check$;
alter table public.booking_lumin_schema_attestation drop constraint booking_lumin_schema_attestation_migration_head_check;
update public.booking_lumin_schema_attestation
 set migration_head='0151_detailing_payment_authority_attestation',applied_at=timezone('utc',now()) where id=true;
alter table public.booking_lumin_schema_attestation add constraint booking_lumin_schema_attestation_migration_head_check
 check(migration_head='0151_detailing_payment_authority_attestation');
commit;
