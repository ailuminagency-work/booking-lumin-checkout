-- Add a structural type only. No tenant, price, inventory, or service is seeded.
-- Keep 0054 creation and initialization, and 0140 pending import validation,
-- aligned with the same set of accepted permanent profile codes.
begin;

create function lumin.supported_business_type(p_type text) returns boolean
language sql immutable strict set search_path = pg_catalog as $fn$
  select p_type in ('HOUSEKEEPING','AUTO_DETAILING','VEHICLE_RENTAL',
                    'EQUIPMENT_RENTAL','EVENT_RENTAL','JUNK_REMOVAL','TOURS_EXPERIENCES')
$fn$;
revoke all on function lumin.supported_business_type(text) from public,anon,authenticated,service_role;

alter table public.business_profiles
  drop constraint business_profiles_business_type_check,
  add constraint business_profiles_business_type_check
    check (lumin.supported_business_type(business_type));
alter table public.business_profile_initializations
  drop constraint business_profile_initializations_business_type_check,
  add constraint business_profile_initializations_business_type_check
    check (lumin.supported_business_type(business_type));

create or replace function lumin.enforce_single_business_membership()
returns trigger
language plpgsql
volatile
security definer
set search_path = pg_catalog
as $fn$
begin
  -- Competing creations can have different idempotency keys. Serialize the
  -- membership check by account, including writes outside the creation RPC.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('single-business:' || new.user_id::text, 0));
  -- A membership in the SAME business is not a second business (and a duplicate is
  -- already refused by tenant_members_pkey). Only a DIFFERENT business is the breach.
  if exists (
    select 1 from public.tenant_members m
     where m.user_id = new.user_id
       and m.tenant_id <> new.tenant_id
  ) then
    raise exception 'ACCOUNT_ALREADY_HAS_BUSINESS'
      using errcode = '42501',
            detail  = format('account %s already belongs to a business; one Booking Lumin account belongs to exactly one business', new.user_id);
  end if;
  return new;
end
$fn$;

create or replace function public.initialize_staging_business_profile(p_actor uuid,p_tenant uuid,p_type text,p_key text) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare t public.tenants;b public.business_profiles;r public.business_profile_initializations;
begin
 if p_actor is null or p_tenant is null or p_type is null or not lumin.supported_business_type(p_type)
 or p_key is null or length(p_key) not between 16 and 128 or p_key !~ '^[A-Za-z0-9_-]+$' then raise exception 'INVALID_REQUEST' using errcode='22023';end if;
 -- Same prefix as new-business creation prevents cross-operation key races.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text||':'||p_key,0));
 select * into t from public.tenants where id=p_tenant for update;
 perform lumin.flow_actor(p_actor,p_tenant,true);
 select * into r from public.business_profile_initializations where actor_id=p_actor and idempotency_key=p_key;
 select * into b from public.business_profiles where tenant_id=p_tenant;
 if r.tenant_id is not null then
  if r.tenant_id<>p_tenant or r.business_type<>p_type or b.tenant_id is null or b.creator_id<>p_actor or b.idempotency_key<>p_key or b.business_type<>p_type then raise exception 'CONFLICT' using errcode='40001';end if;
  return public.owner_business_profile(p_actor,p_tenant);
 end if;
 if b.tenant_id is not null or exists(select 1 from public.business_profiles where creator_id=p_actor and idempotency_key=p_key) then raise exception 'CONFLICT' using errcode='40001';end if;
 if t.timezone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$' or not exists(select 1 from pg_catalog.pg_timezone_names where name=t.timezone) then raise exception 'INVALID_REQUEST' using errcode='22023';end if;
 insert into public.business_profiles(tenant_id,business_type,creator_id,idempotency_key,creation_name,creation_slug,creation_timezone,creation_currency) values(p_tenant,p_type,p_actor,p_key,t.name,t.slug,t.timezone,t.currency);
 insert into public.business_profile_initializations(tenant_id,actor_id,idempotency_key,business_type) values(p_tenant,p_actor,p_key,p_type);
 return public.owner_business_profile(p_actor,p_tenant);
end$$;
revoke all on function public.initialize_staging_business_profile(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.initialize_staging_business_profile(uuid,uuid,text,text) to service_role;
create or replace function public.create_staging_business(p_actor uuid,p_tenant uuid,p_name text,p_slug text,p_timezone text,p_currency text,p_type text,p_key text) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b public.business_profiles;
begin
 -- Identity comes exclusively from the verified server caller, never authoring JSON.
 perform 1 from auth.users where id=p_actor for share;
 if not found then raise exception 'FORBIDDEN' using errcode='42501';end if;
 if p_tenant is null or p_name is null or length(p_name) not between 1 and 200 or p_name<>btrim(p_name)
 or p_slug is null or length(p_slug) not between 2 and 100 or p_slug !~ '^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$'
 or p_currency is null or p_currency !~ '^[A-Z]{3}$'
 or p_type is null or not lumin.supported_business_type(p_type)
 or p_key is null or length(p_key) not between 16 and 128 or p_key !~ '^[A-Za-z0-9_-]+$'
 or p_timezone is null or length(p_timezone)>100 or p_timezone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
 or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone)
 then raise exception 'INVALID_REQUEST' using errcode='22023';end if;
 -- Hash collisions only serialize unrelated attempts; exact columns remain authority.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text||':'||p_key,0));
 select * into b from public.business_profiles where creator_id=p_actor and idempotency_key=p_key;
 if found then
  if exists(select 1 from public.business_profile_initializations where tenant_id=b.tenant_id) then raise exception 'CONFLICT' using errcode='40001';end if;
  if b.creation_name<>p_name or b.creation_slug<>p_slug or b.creation_timezone<>p_timezone or b.creation_currency<>p_currency or b.business_type<>p_type then raise exception 'CONFLICT' using errcode='40001';end if;
  return public.owner_business_profile(p_actor,b.tenant_id);
 end if;
 insert into public.tenants(id,name,slug,timezone,currency) values(p_tenant,p_name,p_slug,p_timezone,p_currency);
 insert into public.tenant_members(tenant_id,user_id,role) values(p_tenant,p_actor,'BUSINESS_OWNER');
 insert into public.business_profiles(tenant_id,business_type,creator_id,idempotency_key,creation_name,creation_slug,creation_timezone,creation_currency) values(p_tenant,p_type,p_actor,p_key,p_name,p_slug,p_timezone,p_currency);
 return public.owner_business_profile(p_actor,p_tenant);
end$$;

create or replace function lumin.business_import_draft_valid(p_draft jsonb) returns boolean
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
         and not lumin.supported_business_type(value#>>'{}')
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

commit;
