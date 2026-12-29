-- Record explicit fulfillment requirements alongside a newly published Detailing version.
-- The versioned publisher is reserved for the address-aware request rollout.
begin;

create table public.detailing_fulfillment_policies (
  tenant_id uuid not null,
  flow_id uuid not null,
  version_id uuid not null,
  policy jsonb not null,
  primary key (tenant_id, flow_id, version_id),
  foreign key (tenant_id, flow_id, version_id)
    references public.detailing_publications (tenant_id, flow_id, version_id),
  check (jsonb_typeof(policy) = 'object' and octet_length(policy::text) <= 2048)
);

alter table public.detailing_fulfillment_policies enable row level security;
alter table public.detailing_fulfillment_policies force row level security;
revoke all on public.detailing_fulfillment_policies from public, anon, authenticated, service_role;
create trigger detailing_fulfillment_policies_immutable
  before update or delete on public.detailing_fulfillment_policies
  for each row execute function lumin.reject_flow_version_mutation();

create function public.publish_detailing_draft_with_fulfillment(
  actor_id uuid, tenant uuid, flow uuid, expected_revision bigint,
  new_version uuid, new_installation uuid, origins jsonb, requested_policy jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  published jsonb;
  published_version uuid;
  catalog_locations jsonb;
  canonical_policy jsonb;
  existing_policy jsonb;
begin
  if jsonb_typeof(requested_policy) is distinct from 'object'
     or octet_length(requested_policy::text) > 2048 then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  if requested_policy - array['schemaVersion', 'locations'] <> '{}'::jsonb
     or requested_policy->'schemaVersion' is distinct from '1'::jsonb
     or jsonb_typeof(requested_policy->'locations') is distinct from 'array' then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  if jsonb_array_length(requested_policy->'locations') not between 1 and 3
     or exists (
       select 1 from jsonb_array_elements(requested_policy->'locations') as p(entry)
       where case when jsonb_typeof(entry) is distinct from 'object' then true
          else entry - array['locationId', 'mode'] <> '{}'::jsonb
            or jsonb_typeof(entry->'locationId') is distinct from 'string'
            or jsonb_typeof(entry->'mode') is distinct from 'string'
            or entry->>'mode' not in ('shop', 'mobile')
          end
     )
     or (select count(distinct entry->>'locationId')
         from jsonb_array_elements(requested_policy->'locations') as p(entry))
        <> jsonb_array_length(requested_policy->'locations') then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  -- The existing publisher remains the sole writer of flow versions and installations.
  -- A failure below rolls back its publication and pointer changes in the same transaction.
  published := public.publish_detailing_draft(
    actor_id, tenant, flow, expected_revision, new_version, new_installation, origins
  );
  published_version := (published->>'versionId')::uuid;
  select catalog_snapshot->'locations' into strict catalog_locations
  from public.detailing_publications p
  where p.tenant_id = tenant and p.flow_id = flow and p.version_id = published_version;

  if jsonb_array_length(requested_policy->'locations') <> jsonb_array_length(catalog_locations)
     or exists (
       select 1 from jsonb_array_elements(requested_policy->'locations') as p(entry)
       where not exists (
         select 1 from jsonb_array_elements(catalog_locations) as c(location_entry)
         where location_entry->>'id' = entry->>'locationId'
       )
     ) then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'schemaVersion', 1, 'locations', jsonb_agg(entry order by (entry->>'locationId') collate "C")
  ) into strict canonical_policy
  from jsonb_array_elements(requested_policy->'locations') as p(entry);

  if (published->>'replayed')::boolean then
    select p.policy into existing_policy
    from public.detailing_fulfillment_policies p
    where p.tenant_id = tenant and p.flow_id = flow and p.version_id = published_version;
    if not found or existing_policy is distinct from canonical_policy then
      raise exception 'CONFLICT' using errcode = '40001';
    end if;
  else
    insert into public.detailing_fulfillment_policies (tenant_id, flow_id, version_id, policy)
    values (tenant, flow, published_version, canonical_policy);
  end if;

  return jsonb_build_object('publication', published, 'fulfillmentPolicy', canonical_policy);
end;
$$;

revoke all on function public.publish_detailing_draft_with_fulfillment(
  uuid, uuid, uuid, bigint, uuid, uuid, jsonb, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.publish_detailing_draft_with_fulfillment(
  uuid, uuid, uuid, bigint, uuid, uuid, jsonb, jsonb
) to service_role;

-- Any new policy and its installation commit together. An installation carrying
-- that policy must wait for the address-aware issuer, including on older clients.
create or replace function public.issue_detailing_flow_session(
  i_id uuid, hash text, origin text, approved jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  installation public.flow_installations;
  context jsonb;
  expiry timestamptz;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$' or origin is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  select * into installation from public.flow_installations where id = i_id;
  if not found or not (installation.allowed_origins ? origin) or not (installation.allowed_origins <@ approved) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.detailing_fulfillment_policies p
    where p.tenant_id = installation.tenant_id
      and p.flow_id = installation.flow_id
      and p.version_id = installation.version_id
  ) then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;

  context := lumin.detailing_version(installation.tenant_id, installation.flow_id, installation.version_id);
  perform 1 from public.flows
  where tenant_id = installation.tenant_id and id = installation.flow_id and status = 'active'
  for share;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;

  expiry := clock_timestamp() + interval '15 minutes';
  insert into public.flow_sessions (token_hash, tenant_id, flow_id, version_id, installation_id, service_id, origin, expires_at)
  values (
    hash, installation.tenant_id, installation.flow_id, installation.version_id,
    installation.id, (context#>>'{service,id}')::uuid, origin, expiry
  );
  perform public.resolve_detailing_flow_session(hash, origin, approved);
  return jsonb_build_object('expiresAt', expiry, 'render', context->'render');
end;
$$;

commit;
