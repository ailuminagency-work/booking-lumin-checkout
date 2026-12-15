-- Website presentation is independent of reservation authority. One profile
-- belongs to one managed offering. Installation pins an existing immutable
-- preview publication and the owner-approved website origin.
begin;
create table public.website_adaptations (
  tenant_id uuid not null,service_id uuid not null,
  revision integer not null check(revision>0),
  profile_revision integer not null check(profile_revision between 1 and revision),
  profile jsonb not null check(jsonb_typeof(profile)='object' and octet_length(profile::text)<=32768
    and lumin.flow_origins_storage_valid(jsonb_build_array(profile->>'origin'))),
  primary key(tenant_id,service_id),
  foreign key(tenant_id,service_id) references public.services(tenant_id,id)
);
create table public.website_adaptation_receipts (
  tenant_id uuid not null,service_id uuid not null,
  revision integer not null check(revision>0),actor_id uuid not null,mutation_id uuid not null,
  action text not null check(action in ('save','install')),
  request_hash bytea not null check(octet_length(request_hash)=32),
  primary key(tenant_id,service_id,revision),unique(tenant_id,mutation_id),
  foreign key(tenant_id,service_id) references public.website_adaptations(tenant_id,service_id)
);
create unique index journey_site_identity on public.owner_journeys(tenant_id,service_id,flow_id);
create table public.website_installations (
  id uuid primary key default gen_random_uuid(),tenant_id uuid not null,service_id uuid not null,
  flow_id uuid not null,installation_id uuid not null,version_id uuid not null,
  origin text not null check(lumin.flow_origins_storage_valid(jsonb_build_array(origin))),
  compatibility integer not null default 1 check(compatibility=1),
  active boolean not null default true,
  -- A receipt is evidence of a verified preview response, never proof of
  -- rendering, design quality or an actual booking on a remote website.
  profile_revision integer,publication_revision integer,last_loaded_at timestamptz,
  check(num_nonnulls(profile_revision,publication_revision,last_loaded_at) in (0,3)),
  foreign key(tenant_id,service_id) references public.website_adaptations(tenant_id,service_id),
  foreign key(tenant_id,service_id,flow_id) references public.owner_journeys(tenant_id,service_id,flow_id),
  foreign key(tenant_id,flow_id,version_id) references public.owner_journey_versions(tenant_id,flow_id,version_id),
  foreign key(tenant_id,flow_id,installation_id) references public.flow_installations(tenant_id,flow_id,id)
);
create unique index website_active_installation on public.website_installations(tenant_id,service_id) where active;
alter table public.website_adaptations enable row level security;
alter table public.website_adaptations force row level security;
alter table public.website_adaptation_receipts enable row level security;
alter table public.website_adaptation_receipts force row level security;
alter table public.website_installations enable row level security;
alter table public.website_installations force row level security;
revoke all on public.website_adaptations,public.website_adaptation_receipts,public.website_installations
  from public,anon,authenticated,service_role;

-- Read after taking the tenant lock. Reuse the Wave 5 binding digest rather
-- than treating any unrelated inventory or schedule revision as a site edit.
create function lumin.website_target(t uuid,s uuid,checkout text) returns table(
  flow_id uuid,installation_id uuid,version_id uuid,publication_revision integer,bound boolean,contract jsonb)
language sql stable set search_path=pg_catalog as $$
  select j.flow_id,i.id,v.version_id,
    (select max(r.revision) from public.owner_journey_receipts r
      where r.tenant_id=t and r.flow_id=j.flow_id and r.action in ('publish','rollback')),
    v.binding_hash=lumin.journey_binding(lumin.inventory_state(t),lumin.calendar_schedules(t),b.timezone,s),
    v.contract
  from public.owner_journeys j
    join public.tenants b on b.id=j.tenant_id and b.status='active'
    join public.flows f on f.tenant_id=t and f.id=j.flow_id and f.status='journey'
    join public.owner_journey_versions v on v.tenant_id=t and v.flow_id=j.flow_id and v.version_id=f.published_version_id
    join public.flow_installations i on i.tenant_id=t and i.flow_id=j.flow_id and i.version_id=v.version_id
      and i.allowed_origins=jsonb_build_array(checkout)
  where j.tenant_id=t and j.service_id=s and v.contract->>'tenantId'=t::text and v.contract->>'serviceId'=s::text
    and v.contract->>'runtimeScope'='preview_only' and v.contract->>'paymentMode'='staging_mock'
$$;
revoke all on function lumin.website_target(uuid,uuid,text) from public,anon,authenticated,service_role;

-- The verified owner and validated, server-generated publication summary
-- come from the same owner API used by the Journey editor. Lock again after
-- its read, and compare both identities before granting installation.
create function public.owner_website(p_actor uuid,p_tenant uuid,p_service uuid,p_checkout text,
  p_expected jsonb,p_request jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  cfg public.website_adaptations; site public.website_installations; prior public.website_adaptation_receipts;
  target record; op text:=p_request->>'action'; input jsonb:=p_request->'profile';
  key_id uuid:=(p_request->>'idempotencyKey')::uuid; rev integer; ready boolean; fresh boolean:=false;
  digest bytea:=sha256(convert_to(p_request::text,'UTF8'));
begin
  perform from public.tenants where id=p_tenant and status='active'
    and exists(select from public.tenant_members where tenant_id=p_tenant and user_id=p_actor and role='BUSINESS_OWNER')
    for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if not exists(select from public.services where tenant_id=p_tenant and id=p_service
      and inventory->>'mode'<>'RESERVATION_GROUP')
  then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  select * into target from lumin.website_target(p_tenant,p_service,p_checkout);
  if p_expected is null or (p_expected->>'versionId')::uuid is distinct from target.version_id
    or (p_expected->>'installationId')::uuid is distinct from target.installation_id
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  ready:=target.bound is true and p_expected->'ready' is not distinct from 'true'::jsonb;
  select * into cfg from public.website_adaptations where tenant_id=p_tenant and service_id=p_service;
  select * into site from public.website_installations where tenant_id=p_tenant and service_id=p_service and active;
  rev:=coalesce(cfg.revision,0);
  if p_request is not null then
    if key_id is null or op is null or op not in ('save','install')
      or p_request->>'serviceId' is distinct from p_service::text
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    select * into prior from public.website_adaptation_receipts where tenant_id=p_tenant and mutation_id=key_id;
    if found then
      if prior.actor_id<>p_actor or prior.service_id<>p_service or prior.revision<>rev or prior.request_hash<>digest
      then raise exception 'CONFLICT' using errcode='40001'; end if;
    else
      if (p_request->>'revision')::integer is distinct from rev
      then raise exception 'CONFLICT' using errcode='40001'; end if;
      rev:=rev+1;
      if op='save' then
        if jsonb_typeof(input) is distinct from 'object'
          or input-array['origin','platform','headingFont','bodyFont','primary','secondary','surface','text',
            'radius','spacing','button','input','card','motion','tablet','desktop','mobile','componentRefs']<>'{}'::jsonb
          or not lumin.flow_origins_storage_valid(jsonb_build_array(input->>'origin'))
        then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        insert into public.website_adaptations(tenant_id,service_id,revision,profile_revision,profile)
          values(p_tenant,p_service,rev,rev,input)
          on conflict(tenant_id,service_id) do update set revision=excluded.revision,
            profile_revision=excluded.profile_revision,profile=excluded.profile;
      else
        if not ready or cfg.profile is null or target.version_id is null
          or (p_request->>'installationId')::uuid is distinct from target.installation_id
          or (p_request->>'versionId')::uuid is distinct from target.version_id
          or (site.id is not null and site.origin=cfg.profile->>'origin' and site.version_id=target.version_id
             and site.installation_id=target.installation_id)
        then raise exception 'CONFLICT' using errcode='40001'; end if;
        update public.website_adaptations set revision=rev where tenant_id=p_tenant and service_id=p_service;
        update public.website_installations set active=false where id=site.id and tenant_id=p_tenant;
        insert into public.website_installations(tenant_id,service_id,flow_id,installation_id,version_id,origin)
          values(p_tenant,p_service,target.flow_id,target.installation_id,target.version_id,cfg.profile->>'origin')
          returning * into site;
      end if;
      insert into public.website_adaptation_receipts(tenant_id,service_id,revision,actor_id,mutation_id,action,request_hash)
        values(p_tenant,p_service,rev,p_actor,key_id,op,digest);
      insert into public.audit_events(tenant_id,name,data) values(p_tenant,'tenant.settings_updated',
        jsonb_build_object('section','website','actorId',p_actor,'serviceId',p_service,'revision',rev,
          'action',op,'siteId',site.id,'versionId',site.version_id));
    end if;
    return public.owner_website(p_actor,p_tenant,p_service,p_checkout,p_expected,null);
  end if;
  if site.id is not null then
    fresh:=site.profile_revision=cfg.profile_revision and site.publication_revision=target.publication_revision
      and site.last_loaded_at between clock_timestamp()-interval '15 minutes' and clock_timestamp();
  end if;
  return jsonb_build_object('tenantId',p_tenant,'serviceId',p_service,'revision',rev,
    'lastMutationId',(select mutation_id from public.website_adaptation_receipts where tenant_id=p_tenant
      and service_id=p_service and revision=rev and actor_id=p_actor),
    'profile',cfg.profile,'ready',ready,'fresh',fresh is true,
    'installation',case when site.id is null then null else jsonb_build_object('siteId',site.id,
      'installationId',site.installation_id,'versionId',site.version_id,'origin',site.origin,
      'compatibility',site.compatibility) end);
end $$;
revoke all on function public.owner_website(uuid,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.owner_website(uuid,uuid,uuid,text,jsonb,jsonb) to service_role;

-- First resolve an exact site + Origin and its immutable publication. After
-- Wave 5 validates a fresh checkout preview, consume that internal session by
-- digest and re-check the site under the same tenant lock. The website gets
-- neither a reusable token nor a write path to any operational records.
create function public.website_preview(p_site uuid,p_origin text,p_checkout text,p_proof jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  t uuid; site public.website_installations; cfg public.website_adaptations; target record;
begin
  select b.id into t from public.tenants b join public.website_installations i on i.tenant_id=b.id
    where i.id=p_site and i.origin=p_origin and i.active and b.status='active' for share of b;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into site from public.website_installations where id=p_site and tenant_id=t and active and origin=p_origin;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into cfg from public.website_adaptations where tenant_id=t and service_id=site.service_id;
  select * into target from lumin.website_target(t,site.service_id,p_checkout);
  if cfg.profile->>'origin' is distinct from p_origin or site.compatibility<>1 or target.bound is not true
    or target.flow_id is distinct from site.flow_id or target.version_id is distinct from site.version_id
    or target.installation_id is distinct from site.installation_id
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if p_proof is not null then
    if (p_proof->>'revision')::int is distinct from cfg.revision
      or (p_proof->>'publicationRevision')::int is distinct from target.publication_revision
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    update public.owner_journey_sessions set revoked=true
      where token_hash=p_proof->>'digest' and tenant_id=t and flow_id=site.flow_id and origin=p_checkout
        and version_id=site.version_id and installation_id=site.installation_id
        and expires_at>clock_timestamp() and not revoked;
    if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    update public.website_installations set profile_revision=cfg.profile_revision,
      publication_revision=target.publication_revision,last_loaded_at=clock_timestamp()
      where id=p_site and tenant_id=t and active;
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  return jsonb_build_object('tenantId',t,'serviceId',site.service_id,'siteId',site.id,
    'installationId',site.installation_id,'versionId',site.version_id,
    'contract',target.contract,'profile',cfg.profile,'revision',cfg.revision,
    'publicationRevision',target.publication_revision);
end $$;
revoke all on function public.website_preview(uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.website_preview(uuid,text,text,jsonb) to service_role;
commit;
