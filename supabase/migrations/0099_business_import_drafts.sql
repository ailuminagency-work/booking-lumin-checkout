-- Untrusted AI website extraction is private, pending owner-review evidence.
-- This migration adds no catalog, booking, payment or publication writer.
begin;

create function lumin.business_import_url_origin(p_url text) returns text
language plpgsql immutable set search_path=pg_catalog as $fn$
declare authority text; host text; port_text text; port_number integer;
begin
  if p_url is null or length(p_url) not between 12 and 2048
     or p_url !~ '^https://[^/?#@]+([/?].*)?$'
     or p_url ~ '[[:space:][:cntrl:]#]' then return null; end if;
  authority := substring(p_url from '^https://([^/?#@]+)');
  if authority is null or authority ~ '[\[\]]'
     or length(authority) - length(replace(authority, ':', '')) > 1 then return null; end if;
  host := lower(split_part(authority, ':', 1));
  if host !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
     or host ~ '^[0-9.]+$' or host like '%.local' or host like '%.localhost'
     or length(host) > 253 then return null; end if;
  if position(':' in authority) > 0 then
    port_text := split_part(authority, ':', 2);
    if port_text !~ '^[0-9]{1,5}$' then return null; end if;
    port_number := port_text::integer;
    if port_number not between 1 and 65535 then return null; end if;
    if port_number <> 443 then return 'https://' || host || ':' || port_number::text; end if;
  end if;
  return 'https://' || host;
end $fn$;
revoke all on function lumin.business_import_url_origin(text) from public, anon, authenticated, service_role;

create function lumin.business_import_draft_valid(p_draft jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog as $fn$
declare
  website_origin text; candidate jsonb; source jsonb; validation jsonb; value jsonb;
  candidate_kind text; validation_state text; group_key text; value_key text; fact_key text;
  observed_at text; observed_offset text;
  candidate_ids text[] := '{}'; facts text[] := '{}'; groups jsonb := '{}'::jsonb;
  group_name text; group_items jsonb; group_item jsonb;
begin
  if p_draft is null or jsonb_typeof(p_draft) <> 'object'
     or octet_length(p_draft::text) > 4194304 then return false; end if;
  if (select count(*) from jsonb_object_keys(p_draft)) <> 3
     or not (p_draft ?& array['schemaVersion','websiteUrl','candidates'])
     or p_draft->'schemaVersion' is distinct from '1'::jsonb
     or jsonb_typeof(p_draft->'websiteUrl') is distinct from 'string'
     or jsonb_typeof(p_draft->'candidates') is distinct from 'array' then return false; end if;
  website_origin := lumin.business_import_url_origin(p_draft->>'websiteUrl');
  if website_origin is null or jsonb_array_length(p_draft->'candidates') not between 1 and 100 then return false; end if;

  for candidate in select x.value from jsonb_array_elements(p_draft->'candidates') x loop
    if jsonb_typeof(candidate) is distinct from 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(candidate)) <> 8
       or not (candidate ?& array['id','fieldKey','kind','value','source','confidence','validation','decision'])
       or jsonb_typeof(candidate->'id') is distinct from 'string'
       or jsonb_typeof(candidate->'fieldKey') is distinct from 'string'
       or jsonb_typeof(candidate->'kind') is distinct from 'string'
       or jsonb_typeof(candidate->'confidence') is distinct from 'number'
       or candidate->'decision' is distinct from '"pending"'::jsonb then return false; end if;
    if length(candidate->>'id') not between 1 and 100
       or (candidate->>'id') !~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'
       or length(candidate->>'fieldKey') not between 1 and 100
       or (candidate->>'fieldKey') !~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'
       or (candidate->>'confidence')::numeric not between 0 and 1
       or (candidate->>'id') = any(candidate_ids) then return false; end if;
    candidate_ids := array_append(candidate_ids, candidate->>'id');

    source := candidate->'source'; validation := candidate->'validation';
    if jsonb_typeof(source) is distinct from 'object' or jsonb_typeof(validation) is distinct from 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(source)) not between 3 and 4
       or not (source ?& array['type','url','observedAt'])
       or (source ? 'excerpt') is distinct from ((select count(*) from jsonb_object_keys(source)) = 4)
       or jsonb_typeof(source->'type') is distinct from 'string'
       or source->>'type' not in ('website_page','website_image')
       or jsonb_typeof(source->'url') is distinct from 'string'
       or lumin.business_import_url_origin(source->>'url') is distinct from website_origin
       or jsonb_typeof(source->'observedAt') is distinct from 'string'
       or (source->>'observedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
       or (source ? 'excerpt' and (jsonb_typeof(source->'excerpt') is distinct from 'string'
           or not lumin.detailing_text(source->'excerpt', 2000))) then return false; end if;
    observed_at := source->>'observedAt';
    begin
      perform pg_catalog.make_date(substring(observed_at,1,4)::integer,
        substring(observed_at,6,2)::integer,substring(observed_at,9,2)::integer);
    exception when others then return false; end;
    if substring(observed_at,12,2)::integer > 23
       or substring(observed_at,15,2)::integer > 59
       or substring(observed_at,18,2)::integer > 59 then return false; end if;
    observed_offset := substring(observed_at from '([+-][0-9]{2}:[0-9]{2})$');
    if observed_offset is not null and (substring(observed_offset,2,2)::integer > 23
       or substring(observed_offset,5,2)::integer > 59) then return false; end if;
    if (select count(*) from jsonb_object_keys(validation)) not between 1 and 2
       or not (validation ? 'state')
       or (validation ? 'reason') is distinct from ((select count(*) from jsonb_object_keys(validation)) = 2)
       or jsonb_typeof(validation->'state') is distinct from 'string'
       or validation->>'state' not in ('unverified','needs_clarification','conflicting','unsupported','outdated')
       or (validation ? 'reason' and (jsonb_typeof(validation->'reason') is distinct from 'string'
           or not lumin.detailing_text(validation->'reason', 300))) then return false; end if;
    validation_state := validation->>'state';
    if validation_state <> 'unverified' and not (validation ? 'reason') then return false; end if;

    candidate_kind := candidate->>'kind'; value := candidate->'value';
    if candidate_kind = 'price' then
      if jsonb_typeof(value) is distinct from 'object' then return false; end if;
      if (select count(*) from jsonb_object_keys(value)) not between 2 and 4
         or not (value ?& array['subjectKey','quotedText'])
         or (select count(*) from jsonb_object_keys(value)) <> 2 + (value ? 'proposedMinorUnits')::integer + (value ? 'currency')::integer
         or jsonb_typeof(value->'subjectKey') is distinct from 'string'
         or length(value->>'subjectKey') not between 1 and 100
         or (value->>'subjectKey') !~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'
         or jsonb_typeof(value->'quotedText') is distinct from 'string'
         or not lumin.detailing_text(value->'quotedText', 500) then return false; end if;
      if value ? 'proposedMinorUnits' and
         (jsonb_typeof(value->'proposedMinorUnits') is distinct from 'number'
          or (value->>'proposedMinorUnits')::numeric not between 0 and 9007199254740991
          or (value->>'proposedMinorUnits')::numeric <> trunc((value->>'proposedMinorUnits')::numeric)) then return false; end if;
      if value ? 'currency' and (jsonb_typeof(value->'currency') is distinct from 'string'
          or (value->>'currency') !~ '^[A-Z]{3}$') then return false; end if;
      if (not (value ? 'proposedMinorUnits') or not (value ? 'currency'))
         and validation_state not in ('needs_clarification','conflicting') then return false; end if;
      group_key := 'price|' || (value->>'subjectKey');
      value_key := (value->>'subjectKey') || '|' || lower(value->>'quotedText') || '|'
        || coalesce(value->>'proposedMinorUnits','') || '|' || coalesce(value->>'currency','');
    else
      if candidate_kind not in ('business_name','business_type','contact','location','service','package',
                                'resource','service_area','business_hours','policy','customer_requirement',
                                'existing_form','booking_experience')
         or jsonb_typeof(value) is distinct from 'string'
         or not lumin.detailing_text(value, 4000) then return false; end if;
      if candidate_kind = 'business_type'
         and value#>>'{}' not in ('HOUSEKEEPING','AUTO_DETAILING','VEHICLE_RENTAL',
                                 'EQUIPMENT_RENTAL','EVENT_RENTAL','JUNK_REMOVAL')
         and validation_state not in ('unsupported','needs_clarification','conflicting') then return false; end if;
      group_key := case when candidate_kind in ('business_name','business_type') then candidate_kind
                        else candidate_kind || '|' || (candidate->>'fieldKey') end;
      value_key := lower(regexp_replace(value#>>'{}', '[[:space:]]+', ' ', 'g'));
    end if;
    fact_key := case when candidate_kind in ('business_name','business_type','service','package','resource')
                     then candidate_kind || '|' || value_key
                     else group_key || '|' || value_key || '|' || (source->>'url') end;
    if fact_key = any(facts) then return false; end if;
    facts := array_append(facts, fact_key);
    groups := jsonb_set(groups, array[group_key], coalesce(groups->group_key, '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object('value',value_key,'state',validation_state)));
  end loop;
  for group_name in select jsonb_object_keys(groups) loop
    group_items := groups->group_name;
    if (select count(distinct item->>'value') from jsonb_array_elements(group_items) item) > 1 then
      for group_item in select item from jsonb_array_elements(group_items) item loop
        if group_item->>'state' <> 'conflicting' then return false; end if;
      end loop;
    elsif exists(select 1 from jsonb_array_elements(group_items) item where item->>'state' = 'conflicting') then
      return false;
    end if;
  end loop;
  return true;
end $fn$;
revoke all on function lumin.business_import_draft_valid(jsonb) from public, anon, authenticated, service_role;

create table public.business_import_drafts(
  draft_id uuid primary key default pg_catalog.gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  actor_id uuid not null references auth.users(id),
  idempotency_key text not null check(length(idempotency_key) between 16 and 128
    and idempotency_key ~ '^[A-Za-z0-9_-]+$'),
  status text not null default 'pending' check(status = 'pending'),
  draft jsonb not null check(lumin.business_import_draft_valid(draft)),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(tenant_id,actor_id,idempotency_key),
  unique(tenant_id,draft_id)
);
alter table public.business_import_drafts enable row level security;
alter table public.business_import_drafts force row level security;
revoke all on public.business_import_drafts from public, anon, authenticated, service_role;

create function lumin.reject_business_import_draft_mutation() returns trigger
language plpgsql set search_path=pg_catalog as $fn$
begin raise exception 'BUSINESS_IMPORT_EVIDENCE_IMMUTABLE' using errcode='55000'; end $fn$;
revoke all on function lumin.reject_business_import_draft_mutation() from public, anon, authenticated, service_role;
create trigger business_import_drafts_immutable before update or delete on public.business_import_drafts
for each row execute function lumin.reject_business_import_draft_mutation();

create function public.save_business_import_draft(p_actor uuid,p_tenant uuid,p_draft jsonb,p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare stored public.business_import_drafts;
begin
  -- The API supplies p_actor only after verifying the bearer identity. No
  -- identity or tenant claim inside the untrusted draft can grant authority.
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if p_idempotency_key is null or length(p_idempotency_key) not between 16 and 128
     or p_idempotency_key !~ '^[A-Za-z0-9_-]+$'
     or not coalesce(lumin.business_import_draft_valid(p_draft),false) then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  -- Hash collisions only serialize unrelated attempts; exact rows decide replay.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_tenant::text || ':' || p_actor::text || ':' || p_idempotency_key,0));
  select * into stored from public.business_import_drafts
    where tenant_id=p_tenant and actor_id=p_actor and idempotency_key=p_idempotency_key for share;
  if found then
    if stored.draft is distinct from p_draft then raise exception 'CONFLICT' using errcode='40001'; end if;
  else
    insert into public.business_import_drafts(tenant_id,actor_id,idempotency_key,draft)
      values(p_tenant,p_actor,p_idempotency_key,p_draft) returning * into stored;
  end if;
  return jsonb_build_object('schemaVersion',1,'tenantId',stored.tenant_id,
    'draftId',stored.draft_id,'status',stored.status,
    'candidateCount',jsonb_array_length(stored.draft->'candidates'));
end $fn$;

create function public.get_business_import_draft(p_actor uuid,p_tenant uuid,p_draft_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare stored public.business_import_drafts;
begin
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if p_draft_id is null then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  select * into stored from public.business_import_drafts
    where tenant_id=p_tenant and draft_id=p_draft_id for share;
  if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  return jsonb_build_object('schemaVersion',1,'tenantId',stored.tenant_id,
    'draftId',stored.draft_id,'status',stored.status,
    'candidateCount',jsonb_array_length(stored.draft->'candidates'),'draft',stored.draft);
end $fn$;
revoke all on function public.save_business_import_draft(uuid,uuid,jsonb,text),
  public.get_business_import_draft(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_business_import_draft(uuid,uuid,jsonb,text),
  public.get_business_import_draft(uuid,uuid,uuid) to service_role;
commit;
