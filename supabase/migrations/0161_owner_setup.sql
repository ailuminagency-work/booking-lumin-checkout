-- A first owner has no tenant yet. Only the authenticated API may load their
-- private setup document. Its reviewed snapshot becomes immutable on creation.
begin;
create table public.owner_setup_documents (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  capabilities jsonb not null check (jsonb_typeof(capabilities) = 'array'),
  tenant_id uuid unique references public.business_profiles(tenant_id),
  updated_at timestamptz not null default now(),
  check (tenant_id is null or (document->>'step' = 'review' and jsonb_array_length(capabilities) > 0))
);
alter table public.owner_setup_documents enable row level security;
alter table public.owner_setup_documents force row level security;
revoke all on public.owner_setup_documents from public, anon, authenticated, service_role;

-- p_actor comes from a verified bearer. p_capabilities is calculated from
-- the shared profile contract by the API, never accepted from browser JSON.
create function public.owner_setup(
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
       or t.name is distinct from s.document->>'name'
       or t.slug is distinct from s.document->>'slug'
       or t.currency::text is distinct from s.document->>'currency'
       or t.timezone is distinct from s.document->>'timezone' then
      raise exception 'CONFLICT' using errcode='40001';
    end if;
  end if;

  return jsonb_build_object(
    'revision',coalesce(s.revision,0),'document',s.document,
    'capabilities',coalesce(s.capabilities,'[]'::jsonb),'profile',profile
  );
end $$;
revoke all on function public.owner_setup(uuid,text,integer,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.owner_setup(uuid,text,integer,jsonb,jsonb) to service_role;
commit;
