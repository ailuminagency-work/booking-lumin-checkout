-- Policy-aware Detailing sessions have their own credential store. Existing
-- request, hold, and payment functions cannot resolve one as a legacy session.
begin;

create table public.detailing_fulfillment_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  tenant_id uuid not null,
  flow_id uuid not null,
  version_id uuid not null,
  installation_id uuid not null,
  service_id uuid not null,
  origin text not null check (lumin.flow_origins_storage_valid(jsonb_build_array(origin))),
  issued_at timestamptz not null check (isfinite(issued_at)),
  expires_at timestamptz not null check (isfinite(expires_at)),
  check (expires_at = issued_at + interval '15 minutes'),
  foreign key (tenant_id, flow_id, version_id)
    references public.detailing_fulfillment_policies (tenant_id, flow_id, version_id),
  foreign key (tenant_id, flow_id, version_id, installation_id)
    references public.flow_installations (tenant_id, flow_id, version_id, id),
  foreign key (tenant_id, flow_id, version_id, service_id)
    references public.bound_flow_versions (tenant_id, flow_id, version_id, service_id)
);

alter table public.detailing_fulfillment_sessions enable row level security;
alter table public.detailing_fulfillment_sessions force row level security;
revoke all on public.detailing_fulfillment_sessions from public, anon, authenticated, service_role;
create trigger detailing_fulfillment_sessions_immutable
  before update or delete on public.detailing_fulfillment_sessions
  for each row execute function lumin.reject_flow_version_mutation();

create function lumin.detailing_fulfillment_session_context(
  installation_id uuid, customer_origin text, approved_origins jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  installation public.flow_installations;
  context jsonb;
  fulfillment_policy jsonb;
begin
  if lumin.flow_origins_storage_valid(jsonb_build_array(customer_origin)) is distinct from true
     or lumin.flow_origins_storage_valid(approved_origins) is distinct from true then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  select * into installation from public.flow_installations where id = installation_id;
  if not found or not (installation.allowed_origins ? customer_origin)
     or not (installation.allowed_origins <@ approved_origins) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select p.policy into fulfillment_policy from public.detailing_fulfillment_policies p
  where (p.tenant_id, p.flow_id, p.version_id) =
        (installation.tenant_id, installation.flow_id, installation.version_id);
  if not found then raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000'; end if;

  -- Use the original catalog/profile/version fence before locking the current flow.
  context := lumin.detailing_version(installation.tenant_id, installation.flow_id, installation.version_id);
  perform 1 from public.flows f
  where f.tenant_id = installation.tenant_id and f.id = installation.flow_id
    and f.status = 'active' and f.published_version_id = installation.version_id
  for share;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;

  select * into installation from public.flow_installations i
  where i.id = installation_id
    and (i.tenant_id, i.flow_id, i.version_id) =
        (installation.tenant_id, installation.flow_id, installation.version_id)
  for share;
  if not found or not lumin.flow_origins_storage_valid(installation.allowed_origins)
     or not (installation.allowed_origins ? customer_origin)
     or not (installation.allowed_origins <@ approved_origins)
     or (select count(*) from public.flow_installations i
         where (i.tenant_id, i.flow_id, i.version_id) =
               (installation.tenant_id, installation.flow_id, installation.version_id)) <> 1 then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'tenantId', installation.tenant_id, 'flowId', installation.flow_id,
    'versionId', installation.version_id, 'installationId', installation.id,
    'serviceId', context#>>'{service,id}', 'render', context->'render',
    'fulfillmentPolicy', fulfillment_policy
  );
end;
$$;

create function public.issue_detailing_fulfillment_session(
  installation_id uuid, hash text, customer_origin text, approved_origins jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  context jsonb;
  issued timestamptz;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$' then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  context := lumin.detailing_fulfillment_session_context(installation_id, customer_origin, approved_origins);
  issued := clock_timestamp();
  insert into public.detailing_fulfillment_sessions (
    token_hash, tenant_id, flow_id, version_id, installation_id, service_id, origin, issued_at, expires_at
  ) values (
    hash, (context->>'tenantId')::uuid, (context->>'flowId')::uuid, (context->>'versionId')::uuid,
    installation_id, (context->>'serviceId')::uuid, customer_origin, issued, issued + interval '15 minutes'
  );
  return jsonb_build_object(
    'schemaVersion', 2, 'installationId', installation_id,
    'expiresAt', issued + interval '15 minutes', 'render', context->'render'
  );
end;
$$;

create function public.read_detailing_location_address_requirement(
  hash text, customer_origin text, approved_origins jsonb, location_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  session public.detailing_fulfillment_sessions;
  context jsonb;
  location_mode text;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$' or location_id is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  select * into session from public.detailing_fulfillment_sessions s where s.token_hash = hash;
  if not found or session.origin is distinct from customer_origin or session.expires_at <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  context := lumin.detailing_fulfillment_session_context(session.installation_id, customer_origin, approved_origins);
  if (session.tenant_id, session.flow_id, session.version_id, session.installation_id, session.service_id)
     is distinct from ((context->>'tenantId')::uuid, (context->>'flowId')::uuid, (context->>'versionId')::uuid,
                       (context->>'installationId')::uuid, (context->>'serviceId')::uuid)
     or session.expires_at <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select entry->>'mode' into location_mode
  from jsonb_array_elements(context#>'{fulfillmentPolicy,locations}') as p(entry)
  where entry->>'locationId' = location_id;
  if not found or location_mode is null or location_mode not in ('shop', 'mobile') then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'schemaVersion', 2, 'installationId', session.installation_id, 'versionId', session.version_id,
    'serviceId', session.service_id, 'expiresAt', session.expires_at, 'locationId', location_id,
    'mode', location_mode, 'addressRequired', location_mode = 'mobile'
  );
end;
$$;

revoke all on function lumin.detailing_fulfillment_session_context(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.issue_detailing_fulfillment_session(uuid, text, text, jsonb),
  public.read_detailing_location_address_requirement(text, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.issue_detailing_fulfillment_session(uuid, text, text, jsonb),
  public.read_detailing_location_address_requirement(text, text, jsonb, text) to service_role;

-- The v1 owner's recovery operation must never offer an installation that the
-- v1 customer issuer is required to reject.
create or replace function public.owner_detailing_publication(a uuid,t uuid,f_id uuid,approved jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  d public.detailing_drafts;
  f public.flows;
  v public.flow_versions;
  i public.flow_installations;
begin
  select * into d from public.detailing_drafts where tenant_id = t and flow_id = f_id and actor_id = a;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  perform lumin.detailing_context(a, t, d.service_id);
  select * into d from public.detailing_drafts where tenant_id = t and flow_id = f_id and actor_id = a for share;
  select * into f from public.flows where tenant_id = t and id = f_id and status = 'active' for share;
  select * into v from public.flow_versions where tenant_id = t and flow_id = f_id and id = f.published_version_id;
  if not found or v.source_revision <> d.revision or v.render_schema_version <> 7
     or v.detailing_snapshot#>>'{publication,name}' <> d.name
     or v.detailing_snapshot#>>'{publication,presentation,accentColor}' <> d.accent_color
     or v.detailing_snapshot#>>'{publication,presentation,layout}' <> d.layout then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.detailing_fulfillment_policies p
    where p.tenant_id = t and p.flow_id = f_id and p.version_id = v.id
  ) then raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000'; end if;
  perform lumin.detailing_version(t, f_id, v.id);
  if (select count(*) from public.flow_installations where tenant_id = t and flow_id = f_id and version_id = v.id) <> 1 then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  select * into i from public.flow_installations where tenant_id = t and flow_id = f_id and version_id = v.id for share;
  if not (i.allowed_origins <@ approved) or not lumin.flow_origins_storage_valid(i.allowed_origins)
     or (select count(distinct value) from jsonb_array_elements(i.allowed_origins)) <> jsonb_array_length(i.allowed_origins) then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  return jsonb_build_object('flowId', f_id, 'draftRevision', d.revision, 'versionId', v.id, 'installationId', i.id, 'renderSchemaVersion', 7);
end;
$$;

commit;
