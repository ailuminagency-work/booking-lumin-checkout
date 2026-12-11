-- Compare application catalog definitions without OIDs, restore-session defaults, or data.
with app_relations as (
  select c.*, n.nspname
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'lumin', 'payment_internal')
    and c.relkind in ('r', 'p', 'v', 'm', 'S')
), catalog as (
  select 'relation' kind, concat_ws('.', nspname, relname) identity,
    jsonb_build_array(relkind, relrowsecurity, relforcerowsecurity, relpersistence, reloptions, relacl::text) value
  from app_relations
  union all
  select 'column', concat_ws('.', r.nspname, r.relname, a.attname),
    jsonb_build_array(
      a.attnum, pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attgenerated, a.attidentity,
      a.attacl::text, pg_catalog.pg_get_expr(d.adbin, d.adrelid)
    )
  from app_relations r
  join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  union all
  select 'view', concat_ws('.', nspname, relname), to_jsonb(pg_catalog.pg_get_viewdef(oid))
  from app_relations where relkind in ('v', 'm')
  union all
  select 'sequence', concat_ws('.', r.nspname, r.relname),
    jsonb_build_array(s.seqstart, s.seqincrement, s.seqmax, s.seqmin, s.seqcache, s.seqcycle)
  from app_relations r join pg_catalog.pg_sequence s on s.seqrelid = r.oid
  union all
  select 'constraint', concat_ws('.', r.nspname, r.relname, c.conname),
    jsonb_build_array(pg_catalog.pg_get_constraintdef(c.oid), c.convalidated)
  from app_relations r join pg_catalog.pg_constraint c on c.conrelid = r.oid
  union all
  select 'index', concat_ws('.', r.nspname, index_relation.relname),
    jsonb_build_array(pg_catalog.pg_get_indexdef(i.indexrelid), i.indisvalid, i.indisready)
  from app_relations r join pg_catalog.pg_index i on i.indrelid = r.oid
  join pg_catalog.pg_class index_relation on index_relation.oid = i.indexrelid
  union all
  select 'trigger', concat_ws('.', r.nspname, r.relname, t.tgname),
    jsonb_build_array(pg_catalog.pg_get_triggerdef(t.oid), t.tgenabled)
  from app_relations r join pg_catalog.pg_trigger t on t.tgrelid = r.oid and not t.tgisinternal
  union all
  select 'policy', concat_ws('.', schemaname, tablename, policyname),
    jsonb_build_array(permissive, roles, cmd, qual, with_check)
  from pg_catalog.pg_policies where schemaname in ('public', 'lumin', 'payment_internal')
  union all
  select 'routine', concat_ws('.', n.nspname, p.proname) || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
    jsonb_build_array(pg_catalog.pg_get_functiondef(p.oid), p.proacl::text)
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'lumin', 'payment_internal') and p.prokind in ('f', 'p', 'w')
)
select kind, identity, value from catalog order by kind, identity, value;
