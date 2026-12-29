-- Wave 2. Identity and setup preferences do not enable pricing, capacity,
-- service locations, or calendar schedules. Keep money currency immutable.
begin;
alter table public.locations
  add column location_type text not null default 'other'
    check(location_type in ('shop','pickup','office','departure','other')),
  add column active boolean not null default true;

-- A direct PostgREST write would bypass revision, authorization and audit.
revoke insert,update,delete on public.tenant_settings, public.locations from anon,authenticated;
create policy operating_settings_owner_read on public.tenant_settings as restrictive
  for select to authenticated using (lumin.tenant_role(tenant_id)='BUSINESS_OWNER' and lumin.tenant_is_active(tenant_id));
create policy operating_locations_owner_read on public.locations as restrictive
  for select to authenticated using (lumin.tenant_role(tenant_id)='BUSINESS_OWNER' and lumin.tenant_is_active(tenant_id));

-- Keep request identities after subsequent saves so an old key cannot be
-- recycled. Store no raw contacts, addresses or website content in receipts.
create table public.operating_settings_mutations (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  revision integer not null check(revision > 0),
  actor_id uuid not null,
  mutation_id text not null check(mutation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_hash bytea not null check(octet_length(request_hash)=32),
  location_id uuid,
  primary key(tenant_id,revision),
  unique(tenant_id,mutation_id)
);
alter table public.operating_settings_mutations enable row level security;
alter table public.operating_settings_mutations force row level security;
revoke all on public.operating_settings_mutations from public,anon,authenticated,service_role;

-- Existing records can refer to a zone implicitly. Do not reinterpret those
-- records. A later migration workflow, outside this API, is required then.
create function lumin.operating_timezone_locked(p_tenant uuid)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists(select from public.services where tenant_id=p_tenant)
    or exists(select from public.resources where tenant_id=p_tenant)
    or exists(select from public.availability_rules where tenant_id=p_tenant)
    or exists(select from public.availability_overrides where tenant_id=p_tenant)
    or exists(select from public.scheduling_policies where tenant_id=p_tenant)
    or exists(select from public.bookings where tenant_id=p_tenant)
    or exists(select from public.capacity_holds where tenant_id=p_tenant)
    or exists(select from public.resource_reservations where tenant_id=p_tenant)
    or exists(select from public.calendar_connections where tenant_id=p_tenant)
    or exists(select from public.flow_installations where tenant_id=p_tenant);
$$;
revoke all on function lumin.operating_timezone_locked(uuid) from public,anon,authenticated,service_role;

-- p_actor is resolved by the API. A null request is read-only. All updates
-- serialize by tenant and share a version across all three settings sections.
create function public.operating_settings(p_actor uuid,p_tenant uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  t public.tenants;
  current_settings jsonb;
  current_revision integer;
  prior public.operating_settings_mutations;
  last_update public.operating_settings_mutations;
  operation text:=p_request->>'action';
  key text:=p_request->>'idempotencyKey';
  request_hash bytea:=sha256(convert_to(p_request::text,'UTF8'));
  entry jsonb:=p_request->'location';
  target uuid;
  policy jsonb:=p_request->'defaults';
  timezone_locked boolean;
  setup jsonb;
begin
  -- Precheck before taking the lock, and recheck membership after locking.
  select * into t from public.tenants where id=p_tenant and status='active'
    and exists(select from public.tenant_members where tenant_id=p_tenant
      and user_id=p_actor and role='BUSINESS_OWNER') for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  select settings->'operating' into current_settings from public.tenant_settings
    where tenant_id=p_tenant for update;
  current_settings:=coalesce(current_settings,'{}'::jsonb);
  current_revision:=coalesce((current_settings->>'revision')::integer,0);
  timezone_locked:=lumin.operating_timezone_locked(p_tenant);

  if p_request is not null then
    if jsonb_typeof(p_request) is distinct from 'object'
       or operation is null or operation not in ('identity','location','defaults')
       or key is null or key !~ '^[A-Za-z0-9_-]{16,128}$'
       or jsonb_typeof(p_request->'revision') is distinct from 'number'
       or (p_request->>'revision') !~ '^[0-9]{1,10}$'
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;

    select * into prior from public.operating_settings_mutations
      where tenant_id=p_tenant and mutation_id=key;
    if found then
      if prior.actor_id<>p_actor or prior.request_hash<>request_hash or prior.revision<>current_revision then
        raise exception 'CONFLICT' using errcode='40001';
      end if;
    else
      if (p_request->>'revision')::integer<>current_revision then
        raise exception 'CONFLICT' using errcode='40001';
      end if;

      if operation='identity' then
        if not p_request ?& array['name','phone','email','websiteUrl','locale','timezone','acknowledgeTimezone']
           or (select count(*) from jsonb_object_keys(p_request))<>10
           or exists(select from jsonb_each(p_request) where jsonb_each.key not in ('revision','acknowledgeTimezone') and jsonb_typeof(value)<>'string')
           or length(p_request->>'name') not between 1 and 200 or p_request->>'name'<>btrim(p_request->>'name')
           or p_request->>'phone' !~ '^\+[1-9][0-9]{7,14}$'
           or length(p_request->>'email')>254 or length(p_request->>'locale')>35
           or length(p_request->>'websiteUrl')>2048
           or (p_request->>'websiteUrl'<>'' and p_request->>'websiteUrl' !~ '^https://[^?#/@]+(/[^?#]*)?$')
           or jsonb_typeof(p_request->'acknowledgeTimezone') is distinct from 'boolean'
        then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        if p_request->>'timezone'<>t.timezone then
          if timezone_locked then raise exception 'CONFLICT' using errcode='40001'; end if;
          if p_request->'acknowledgeTimezone' is distinct from 'true'::jsonb
             or p_request->>'timezone' !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
             or not exists(select from pg_catalog.pg_timezone_names where name=p_request->>'timezone')
          then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        end if;
        update public.tenants set name=p_request->>'name',timezone=p_request->>'timezone' where id=p_tenant;
        current_settings:=current_settings||jsonb_build_object(
          'email',p_request->>'email','phone',p_request->>'phone',
          'websiteUrl',p_request->>'websiteUrl','locale',p_request->>'locale');
      elsif operation='defaults' then
        if (select count(*) from jsonb_object_keys(p_request))<>4 or policy is null
           or jsonb_typeof(policy) not in ('null','object')
        then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        if policy<>'null'::jsonb and (
          not policy ?& array['leadTimeMinutes','horizonDays','slotIntervalMinutes']
          or (select count(*) from jsonb_object_keys(policy))<>3
          or exists(select from jsonb_each(policy) where jsonb_typeof(value)<>'number')
          or (policy->>'leadTimeMinutes')::integer not between 0 and 10080
          or (policy->>'horizonDays')::integer not between 1 and 30
          or (policy->>'slotIntervalMinutes')::integer not in (15,30,60)
          or (policy->>'leadTimeMinutes')::integer >= (policy->>'horizonDays')::integer*1440
        ) then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        current_settings:=jsonb_set(current_settings,'{defaults}',policy);
      else
        if (select count(*) from jsonb_object_keys(p_request))<>4
           or jsonb_typeof(entry) is distinct from 'object'
           or not entry ?& array['id','name','address','type','active']
           or (select count(*) from jsonb_object_keys(entry))<>5
           or exists(select from jsonb_each(entry) where jsonb_each.key not in ('active','id') and jsonb_typeof(value)<>'string')
           or jsonb_typeof(entry->'active') is distinct from 'boolean'
           or entry->>'type' not in ('shop','pickup','office','departure','other')
           or length(btrim(entry->>'name')) not between 1 and 120
           or length(btrim(entry->>'address')) not between 1 and 300
        then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        if entry->'id'='null'::jsonb then
          insert into public.locations(tenant_id,name,address,location_type,active)
            values(p_tenant,entry->>'name',jsonb_build_object('display',entry->>'address'),entry->>'type',(entry->>'active')::boolean)
            returning id into target;
        else
          update public.locations set name=entry->>'name',
            address=jsonb_set(address,'{display}',entry->'address'),location_type=entry->>'type',active=(entry->>'active')::boolean
            where id=(entry->>'id')::uuid and tenant_id=p_tenant returning id into target;
          if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
        end if;
      end if;

      current_revision:=current_revision+1;
      current_settings:=jsonb_set(current_settings,'{revision}',to_jsonb(current_revision));
      insert into public.tenant_settings(tenant_id,settings)
        values(p_tenant,jsonb_build_object('operating',current_settings))
        on conflict(tenant_id) do update set settings=jsonb_set(public.tenant_settings.settings,'{operating}',current_settings);
      insert into public.operating_settings_mutations(tenant_id,revision,actor_id,mutation_id,request_hash,location_id)
        values(p_tenant,current_revision,p_actor,key,request_hash,target);
      insert into public.audit_events(tenant_id,name,data) values(
        p_tenant,'tenant.settings_updated',jsonb_build_object('section',operation,'revision',current_revision,'actorId',p_actor)
      );
    end if;
  end if;

  -- Read actual stored rows even on replay. Preserve immutable creation facts.
  select * into strict t from public.tenants where id=p_tenant;
  select settings->'operating' into current_settings from public.tenant_settings where tenant_id=p_tenant;
  select * into last_update from public.operating_settings_mutations
    where tenant_id=p_tenant order by revision desc limit 1;
  if coalesce((current_settings->>'revision')::integer,0)<>coalesce(last_update.revision,0) then
    raise exception 'CONFLICT' using errcode='40001';
  end if;
  select document into setup from public.owner_setup_documents where tenant_id=p_tenant;
  return jsonb_build_object(
    'tenantId',t.id,'status',t.status,'revision',coalesce(last_update.revision,0),
    'lastMutationId',last_update.mutation_id,'lastLocationId',last_update.location_id,
    'name',t.name,'slug',t.slug,'currency',t.currency,'timezone',t.timezone,
    'timezoneLocked',timezone_locked,'businessType',(select business_type from public.business_profiles where tenant_id=t.id),
    'setupSource',setup->>'source','setupWebsiteUrl',coalesce(split_part(setup->>'websiteUrl','?',1),''),
    'email',coalesce(current_settings->>'email',''),'phone',coalesce(current_settings->>'phone',''),
    'websiteUrl',coalesce(current_settings->>'websiteUrl',''),'locale',coalesce(current_settings->>'locale',''),
    'defaults',current_settings->'defaults',
    'locations',coalesce((select jsonb_agg(jsonb_build_object(
      'id',l.id,'name',l.name,'address',coalesce(l.address->>'display',l.address->>'line1',''),
      'type',l.location_type,'active',l.active) order by l.created_at,l.id)
      from public.locations l where l.tenant_id=p_tenant),'[]'::jsonb)
  );
end $$;
revoke all on function public.operating_settings(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.operating_settings(uuid,uuid,jsonb) to service_role;

-- Replace 0161's final comparison only. On the original creation verify
-- current tenant fields; subsequent reads/replays use the immutable creation
-- fields on business_profiles so an authorized name/timezone edit cannot
-- invalidate an earlier owner's creation receipt or rewrite that receipt.
create or replace function public.owner_setup(
  p_actor uuid, p_action text, p_revision integer, p_document jsonb, p_capabilities jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  s public.owner_setup_documents;
  t public.tenants;
  profile jsonb;
  replay boolean;
begin
  if p_action is null or p_action not in ('read','save','create')
     or (p_action <> 'read' and (
       p_revision is null or p_revision < 0 or p_revision >= 2147483647
       or jsonb_typeof(p_document) is distinct from 'object'
       or jsonb_typeof(p_capabilities) is distinct from 'array'
     ))
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;

  -- A first save has no draft row to lock. Use the actor row as the
  -- serialization point, shared with create_staging_business's FOR SHARE.
  perform 1 from auth.users where id = p_actor for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;

  select * into s from public.owner_setup_documents where actor_id = p_actor for update;
  if s.tenant_id is not null then
    perform lumin.flow_actor(p_actor,s.tenant_id,true);
  end if;
  if s.tenant_id is null and (
    exists (select 1 from public.tenant_members where user_id = p_actor)
    or exists (select 1 from public.business_profiles where creator_id = p_actor)
  ) then raise exception 'FORBIDDEN' using errcode='42501'; end if;

  replay := s.actor_id is not null and s.revision = p_revision + 1
    and s.document = p_document and s.capabilities = p_capabilities
    and ((p_action='create' and s.tenant_id is not null)
      or (p_action='save' and s.tenant_id is null));

  if p_action <> 'read' and not replay then
    if s.tenant_id is not null or p_revision <> coalesce(s.revision,0) then
      raise exception 'CONFLICT' using errcode='40001';
    end if;
    if p_action='save' then
      insert into public.owner_setup_documents(actor_id,revision,document,capabilities)
      values(p_actor,p_revision+1,p_document,p_capabilities)
      on conflict(actor_id) do update set
        revision=excluded.revision,document=excluded.document,
        capabilities=excluded.capabilities,updated_at=now()
      returning * into s;
    else
      -- Never create from an unreviewed or replaced draft. The existing
      -- creation RPC handles all tenant, membership and permanent type writes.
      if s.document is distinct from p_document or s.capabilities is distinct from p_capabilities
         or s.document->>'step' is distinct from 'review'
         or jsonb_array_length(s.capabilities)=0 then
        raise exception 'CONFLICT' using errcode='40001';
      end if;
      profile := public.create_staging_business(
        p_actor,gen_random_uuid(),s.document->>'name',s.document->>'slug',
        s.document->>'timezone',s.document->>'currency',s.document->>'businessType',
        'owner-setup-v1-' || p_actor::text || '-' || p_revision::text
      );
      update public.owner_setup_documents set tenant_id=(profile->>'tenantId')::uuid,
        revision=revision+1,updated_at=now()
      where actor_id=p_actor returning * into s;
    end if;
  end if;

  if s.tenant_id is not null then
    -- Includes current owner role and active tenant authorization, also for
    -- lost acknowledgments. No stale or unverified local receipt is returned.
    profile := public.owner_business_profile(p_actor,s.tenant_id);
    select * into strict t from public.tenants where id=s.tenant_id;
    if profile->>'businessType' is distinct from s.document->>'businessType'
       or not exists (select from public.business_profiles b where b.tenant_id=s.tenant_id
          and b.creation_name=s.document->>'name' and b.creation_timezone=s.document->>'timezone')
       or (p_action='create' and not replay and (t.name is distinct from s.document->>'name'
          or t.timezone is distinct from s.document->>'timezone'))
       or t.slug is distinct from s.document->>'slug'
       or t.currency::text is distinct from s.document->>'currency' then
      raise exception 'CONFLICT' using errcode='40001';
    end if;
  end if;

  return jsonb_build_object(
    'revision',coalesce(s.revision,0),'document',s.document,
    'capabilities',coalesce(s.capabilities,'[]'::jsonb),'profile',profile
  );
end $$;

commit;
