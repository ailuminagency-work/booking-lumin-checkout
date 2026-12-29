-- One workflow per managed service. Its preview publication has no legacy
-- service bindings, sale authority or public admission into payment sessions.
begin;
-- Keep the legacy authoring paths, including their list RPCs, isolated.
alter table public.flows drop constraint flows_status_check,
  add constraint flows_status_check check(status in ('draft','active','archived','journey'));
alter table public.flow_drafts drop constraint flow_drafts_authoring_version_check,
  drop constraint flow_draft_authoring_shape,
  add constraint flow_drafts_authoring_version_check check(authoring_version in (1,2,3)),
  add constraint flow_draft_authoring_shape check(((authoring_version in (1,3) and authoring is null)
    or (authoring_version=2 and authoring is not null and jsonb_typeof(authoring)='object'
      and authoring->'authoringVersion'='2'::jsonb and authoring->'config'=config)) is true);

create table public.owner_journeys (
  tenant_id uuid not null, service_id uuid not null, flow_id uuid not null,
  draft jsonb not null check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=131072
    and (draft->>'serviceId'=service_id::text) is true),
  primary key(tenant_id,service_id),unique(tenant_id,flow_id),
  foreign key(tenant_id,service_id) references public.services(tenant_id,id),
  foreign key(tenant_id,flow_id) references public.flows(tenant_id,id)
);
create table public.owner_journey_receipts (
  tenant_id uuid not null, flow_id uuid not null, revision integer not null check(revision>0),
  actor_id uuid not null, mutation_id text not null check(mutation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  action text not null check(action in ('save','publish','rollback')),
  request_hash bytea not null check(octet_length(request_hash)=32),
  writer_tx xid8 not null default pg_current_xact_id(),
  primary key(tenant_id,flow_id,revision),unique(tenant_id,mutation_id),
  foreign key(tenant_id,flow_id) references public.flows(tenant_id,id) deferrable initially deferred
);
create index owner_journey_writer on public.owner_journey_receipts(tenant_id,flow_id,writer_tx);
create table public.owner_journey_versions (
  tenant_id uuid not null, flow_id uuid not null, version_id uuid not null,
  published_at timestamptz not null default clock_timestamp(),
  binding_hash bytea not null check(octet_length(binding_hash)=32),
  document jsonb not null check(jsonb_typeof(document)='object' and octet_length(document::text)<=131072),
  contract jsonb not null check(jsonb_typeof(contract)='object' and octet_length(contract::text)<=262144
    and (contract->>'tenantId'=tenant_id::text and document->'serviceId'=contract->'serviceId') is true),
  primary key(tenant_id,flow_id,version_id),
  foreign key(tenant_id,flow_id) references public.owner_journeys(tenant_id,flow_id),
  foreign key(tenant_id,flow_id,version_id) references public.flow_versions(tenant_id,flow_id,id)
);
create trigger owner_journey_versions_immutable before update or delete on public.owner_journey_versions
  for each row execute function lumin.reject_flow_version_mutation();

-- A stable installation points to today's active version. Existing sessions
-- reference the immutable published version independently of this pointer.
alter table public.flow_installations add unique(tenant_id,flow_id,id);
create table public.owner_journey_sessions (
  token_hash text primary key check(token_hash ~ '^[0-9a-f]{64}$'),
  tenant_id uuid not null,flow_id uuid not null,version_id uuid not null,installation_id uuid not null,
  origin text not null,expires_at timestamptz not null,revoked boolean not null default false,
  foreign key(tenant_id,flow_id,version_id) references public.owner_journey_versions(tenant_id,flow_id,version_id),
  foreign key(tenant_id,flow_id,installation_id) references public.flow_installations(tenant_id,flow_id,id)
);
create index owner_journey_session_expiry on public.owner_journey_sessions(expires_at);
alter table public.owner_journeys enable row level security;
alter table public.owner_journeys force row level security;
alter table public.owner_journey_receipts enable row level security;
alter table public.owner_journey_receipts force row level security;
alter table public.owner_journey_versions enable row level security;
alter table public.owner_journey_versions force row level security;
alter table public.owner_journey_sessions enable row level security;
alter table public.owner_journey_sessions force row level security;
revoke all on public.owner_journeys,public.owner_journey_receipts,public.owner_journey_versions,
  public.owner_journey_sessions from public,anon,authenticated,service_role;

-- Existing grants are member-readable. Owner Journey requires live owner
-- verification through the backend even for read access.
create policy hide_owner_journeys on public.flows as restrictive for select to authenticated
  using(status<>'journey');
create policy hide_owner_journey_drafts on public.flow_drafts as restrictive for select to authenticated
  using(authoring_version<>3);
create policy hide_owner_journey_versions on public.flow_versions as restrictive for select to authenticated
  using(exists(select from public.flows where id=flow_versions.flow_id and tenant_id=flow_versions.tenant_id));
create policy hide_owner_journey_installations on public.flow_installations as restrictive for select to authenticated
  using(exists(select from public.flows where id=flow_installations.flow_id and tenant_id=flow_installations.tenant_id));

-- A private receipt in this transaction identifies the only authorized
-- mutation path. Old definer RPCs may never bind or republish these flows.
create function lumin.journey_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
declare
  image jsonb:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  t uuid:=(image->>'tenant_id')::uuid;
  f uuid:=(image->>case when tg_table_name='flows' then 'id' else 'flow_id' end)::uuid;
begin
  if (tg_table_name='flows' and (image->>'status'='journey' or (tg_op='UPDATE' and to_jsonb(old)->>'status'='journey')))
    or exists(select from public.flows where tenant_id=t and id=f and status='journey')
  then
    if tg_table_name in ('bound_flow_versions','bound_flow_services') or tg_op='DELETE'
      or not exists(select from public.owner_journey_receipts
           where tenant_id=t and flow_id=f and writer_tx=pg_current_xact_id())
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function lumin.journey_guard() from public,anon,authenticated,service_role;
do $guard$
declare tab text;
begin
  foreach tab in array array['flows','flow_drafts','flow_versions','flow_installations',
    'bound_flow_versions','bound_flow_services'] loop
    execute format('create trigger journey_guard before insert or update or delete on public.%I
      for each row execute function lumin.journey_guard()',tab);
  end loop;
end $guard$;

-- Global revisions protect editor writes against stale tabs. Publication
-- compatibility depends on this offering's actual operating inputs. Include
-- all pricing (even when omitted from the public contract), pool membership,
-- locations and applicable scheduling policies. A hold, dated closure or
-- booking is live availability, never an edit to an implementation contract.
create function lumin.journey_binding(inventory jsonb,schedules jsonb,zone text,service_id uuid)
returns bytea language sql immutable strict set search_path=pg_catalog as $$
  with offer as (
    select value as item,value->>'resourceId' as resource,
      value#>>'{settings,categoryId}' as category,value#>>'{settings,locationId}' as location
    from jsonb_array_elements(inventory->'services') where value#>>'{service,id}'=service_id::text
  ), members as (
    select r.value as item,r.value->>'id' as id from offer o,jsonb_array_elements(inventory->'resources') r
    where r.value->>'id'=o.resource or r.value->>'categoryId'=o.category
  )
  select sha256(convert_to(jsonb_build_object(
    'tenantId',inventory->'tenantId','businessType',inventory->'businessType','currency',inventory->'currency',
    'timezone',zone,'offering',o.item,
    'category',(select value-'description' from jsonb_array_elements(inventory->'categories') where value->>'id'=o.category),
    'resources',(select jsonb_agg(item-'vehicle' order by id) from members),
    'locations',(select jsonb_agg(value order by value->>'id') from jsonb_array_elements(inventory->'locations')
      where value->>'id'=o.location or value->>'id' in (select item->>'locationId' from members)),
    'schedules',(select jsonb_agg(value order by value->>'scope',value->>'targetId') from jsonb_array_elements(schedules)
      where value->>'scope'='business' or (value->>'scope'='service' and value->>'targetId'=service_id::text)
        or (value->>'scope'='resource' and value->>'targetId' in (select id from members)))
  )::text,'UTF8')) from offer o
$$;
revoke all on function lumin.journey_binding(jsonb,jsonb,text,uuid) from public,anon,authenticated,service_role;

-- The workflow compiler runs inside the exact authenticated transaction.
-- Storage checks the projection against the locked tenant/service revisions,
-- service identity and the saved workflow rather than treating it as input.
create function public.owner_journey(p_actor uuid,p_tenant uuid,p_service uuid,p_origin text,
  p_request jsonb,p_projection jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  business public.tenants; offering public.services;
  j public.owner_journeys; d public.flow_drafts; i public.flow_installations;
  prior public.owner_journey_receipts;
  inv integer; cal integer; rev integer; fid uuid; selected uuid; history jsonb; binding bytea;
  op text:=p_request->>'action'; mkey text:=p_request->>'idempotencyKey';
  digest bytea:=sha256(convert_to(p_request::text,'UTF8')); origins jsonb:=jsonb_build_array(p_origin);
begin
  select * into business from public.tenants where id=p_tenant and status='active'
    and exists(select from public.tenant_members where tenant_id=p_tenant
      and user_id=p_actor and role='BUSINESS_OWNER') for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if p_origin is null or not lumin.flow_origins_storage_valid(origins)
  then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into offering from public.services where tenant_id=p_tenant and id=p_service
    and inventory->>'mode'<>'RESERVATION_GROUP';
  if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  select coalesce(max(revision),0) into inv from public.inventory_receipts where tenant_id=p_tenant;
  select coalesce(max(revision),0) into cal from public.owner_calendar_receipts where tenant_id=p_tenant;
  select * into j from public.owner_journeys where tenant_id=p_tenant and service_id=p_service;
  fid:=j.flow_id;
  if fid is not null then
    select * into d from public.flow_drafts where tenant_id=p_tenant and flow_id=fid and authoring_version=3;
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
    select published_version_id into selected from public.flows where tenant_id=p_tenant and id=fid and status='journey';
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
    select * into i from public.flow_installations where tenant_id=p_tenant and flow_id=fid;
    if selected is distinct from i.version_id or (i.id is not null and i.allowed_origins<>origins)
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  rev:=coalesce(d.revision,0);
  if (p_request is null and selected is not null) or op in ('publish','rollback') then
    binding:=lumin.journey_binding(lumin.inventory_state(p_tenant),lumin.calendar_schedules(p_tenant),business.timezone,p_service);
    if binding is null then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  if p_request is not null then
    if op is null or op not in ('save','publish','rollback') or mkey is null or mkey !~ '^[A-Za-z0-9_-]{16,128}$'
      or p_request->>'serviceId' is distinct from p_service::text
      or (op='save' and p_request#>>'{document,serviceId}' is distinct from p_service::text)
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    if (p_request->>'inventoryRevision')::int is distinct from inv
      or (p_request->>'calendarRevision')::int is distinct from cal
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    select * into prior from public.owner_journey_receipts where tenant_id=p_tenant and mutation_id=mkey;
    if found then
      if prior.flow_id is distinct from fid or prior.actor_id<>p_actor or prior.request_hash<>digest or prior.revision<>rev
      then raise exception 'CONFLICT' using errcode='40001'; end if;
    else
      if (p_request->>'revision')::integer is distinct from rev or (op<>'save' and fid is null)
      then raise exception 'CONFLICT' using errcode='40001'; end if;
      fid:=coalesce(fid,gen_random_uuid());
      rev:=rev+1;
      insert into public.owner_journey_receipts(tenant_id,flow_id,revision,actor_id,mutation_id,action,request_hash)
        values(p_tenant,fid,rev,p_actor,mkey,op,digest);
      if op='save' then
        if p_projection->>'key' is distinct from p_service::text or not lumin.flow_config_storage_valid(p_projection)
        then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
        if j.flow_id is null then
          insert into public.flows(id,tenant_id,name,status) values(fid,p_tenant,offering.name,'journey');
          insert into public.owner_journeys(tenant_id,service_id,flow_id,draft)
            values(p_tenant,p_service,fid,p_request->'document');
          insert into public.flow_drafts(tenant_id,flow_id,revision,config,authoring_version)
            values(p_tenant,fid,rev,p_projection,3);
        else
          update public.owner_journeys set draft=p_request->'document' where tenant_id=p_tenant and flow_id=fid;
          update public.flow_drafts set revision=rev,config=p_projection where tenant_id=p_tenant and flow_id=fid;
        end if;
      else
        if offering.inventory->'active' is distinct from 'true'::jsonb
          or p_projection->>'tenantId' is distinct from p_tenant::text
          or p_projection->>'serviceId' is distinct from p_service::text
          or p_projection->>'serviceName' is distinct from offering.name
          or p_projection->>'mode' is distinct from offering.inventory->>'mode'
          or (op='publish' and (p_projection->'inventoryRevision' is distinct from to_jsonb(inv)
            or p_projection->'calendarRevision' is distinct from to_jsonb(cal)))
          or p_projection->>'currency' is distinct from business.currency::text
          or p_projection->>'timezone' is distinct from business.timezone
          or p_projection->>'paymentMode' is distinct from 'staging_mock'
          or p_projection->>'runtimeScope' is distinct from 'preview_only'
          or not exists(select from public.owner_calendar_scopes where tenant_id=p_tenant and scope='business')
          or not exists(select from public.owner_calendar_scopes where tenant_id=p_tenant and scope='service' and target_id=p_service)
        then raise exception 'CONFLICT' using errcode='40001'; end if;
        if op='publish' then
          if p_projection->'workflow' is distinct from d.config
          then raise exception 'CONFLICT' using errcode='40001'; end if;
          selected:=gen_random_uuid();
          insert into public.flow_versions(id,tenant_id,flow_id,source_revision,submission_mode,config)
            values(selected,p_tenant,fid,rev,'unconfirmed_request',d.config);
          insert into public.owner_journey_versions(tenant_id,flow_id,version_id,document,contract,binding_hash)
            values(p_tenant,fid,selected,j.draft,p_projection,binding);
        else
          selected:=(p_request->>'versionId')::uuid;
          if i.id is null or selected is not distinct from i.version_id
            or not exists(select from public.owner_journey_versions where tenant_id=p_tenant and flow_id=fid
              and version_id=selected and contract=p_projection and binding_hash=binding)
          then raise exception 'CONFLICT' using errcode='40001'; end if;
        end if;
        update public.flow_drafts set revision=rev where tenant_id=p_tenant and flow_id=fid;
        update public.flows set published_version_id=selected,name=offering.name where tenant_id=p_tenant and id=fid;
        if i.id is null then
          insert into public.flow_installations(id,tenant_id,flow_id,version_id,allowed_origins)
            values(gen_random_uuid(),p_tenant,fid,selected,origins);
        else
          update public.flow_installations set version_id=selected where id=i.id and tenant_id=p_tenant and flow_id=fid;
        end if;
      end if;
      insert into public.audit_events(tenant_id,name,data) values(p_tenant,'tenant.settings_updated',
        jsonb_build_object('section','journey','actorId',p_actor,'serviceId',p_service,'revision',rev,
          'action',op,'activeVersionId',selected));
    end if;
    -- Reconcile every persisted pointer and revision, including lost ACKs.
    return public.owner_journey(p_actor,p_tenant,p_service,p_origin,null,null);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('versionId',v.id,'revision',v.source_revision,
      'publishedAt',to_char(x.published_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'contract',x.contract,'document',x.document,'config',v.config,'currentBinding',x.binding_hash=binding)
      order by v.source_revision desc),'[]')
    into history from public.owner_journey_versions x join public.flow_versions v
      on v.tenant_id=x.tenant_id and v.flow_id=x.flow_id and v.id=x.version_id
    where x.tenant_id=p_tenant and x.flow_id=fid;
  return jsonb_build_object('tenantId',p_tenant,'serviceId',p_service,'revision',rev,
    'inventoryRevision',inv,'calendarRevision',cal,'checkoutOrigin',p_origin,
    'lastMutationId',(select mutation_id from public.owner_journey_receipts
      where tenant_id=p_tenant and flow_id=fid and revision=rev and actor_id=p_actor),
    'draft',j.draft,'config',d.config,'activeVersionId',selected,'installationId',i.id,'versions',history);
end $$;
revoke all on function public.owner_journey(uuid,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.owner_journey(uuid,uuid,uuid,text,jsonb,jsonb) to service_role;

-- Only the API sees this internal projection. The issuer re-compiles from
-- today's catalog + schedules before commit, without impersonating an owner.
-- No round trip grants a quote, hold, customer read, payment or booking.
create function public.owner_journey_session(p_installation uuid,p_origin text,p_hash text,p_start boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  t uuid; zone text; i public.flow_installations; v public.owner_journey_versions;
  sess public.owner_journey_sessions; selected uuid; stamp timestamptz; snapshot jsonb;
begin
  if p_start is null or p_origin is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
  then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select b.id,b.timezone into t,zone from public.tenants b join public.flow_installations x on x.tenant_id=b.id
    join public.owner_journeys j on j.tenant_id=x.tenant_id and j.flow_id=x.flow_id
    where x.id=p_installation and x.allowed_origins=jsonb_build_array(p_origin) and b.status='active'
    for share of b;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  -- Re-read after locking in case a publish/rollback just committed.
  select x.* into i from public.flow_installations x join public.flows f on f.id=x.flow_id and f.tenant_id=x.tenant_id
    where x.id=p_installation and x.tenant_id=t and x.allowed_origins=jsonb_build_array(p_origin)
      and f.status='journey' and f.published_version_id=x.version_id;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  stamp:=clock_timestamp();
  if p_start then
    selected:=i.version_id;
  else
    select * into sess from public.owner_journey_sessions where tenant_id=t and flow_id=i.flow_id
      and installation_id=i.id and token_hash=p_hash and origin=p_origin and not revoked and expires_at>stamp for share;
    if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    selected:=sess.version_id;
  end if;
  select x.* into v from public.owner_journey_versions x
    join public.owner_journeys j on j.tenant_id=x.tenant_id and j.flow_id=x.flow_id
    join public.flow_versions y on y.tenant_id=x.tenant_id and y.flow_id=x.flow_id and y.id=x.version_id
    where x.tenant_id=t and x.flow_id=i.flow_id and x.version_id=selected
      and x.contract->>'serviceId'=j.service_id::text and x.contract->'workflow'=y.config;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_start then
    snapshot:=jsonb_build_object('tenantId',t,'timezone',zone,'inventory',lumin.inventory_state(t),
      'revision',coalesce((select max(revision) from public.owner_calendar_receipts where tenant_id=t),0),
      'lastMutationId',(select mutation_id from public.owner_calendar_receipts where tenant_id=t order by revision desc limit 1),
      'defaults',null,'schedules',lumin.calendar_schedules(t),'blocks','[]'::jsonb,
      'date',(stamp at time zone zone)::date,'days',1,'now',stamp,'events','[]'::jsonb);
    if v.binding_hash is distinct from lumin.journey_binding(snapshot->'inventory',snapshot->'schedules',
      zone,(v.contract->>'serviceId')::uuid)
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    insert into public.owner_journey_sessions(token_hash,tenant_id,flow_id,version_id,installation_id,origin,expires_at)
      values(p_hash,t,i.flow_id,selected,i.id,p_origin,date_trunc('milliseconds',stamp+interval '30 minutes'))
      returning * into sess;
  end if;
  return jsonb_build_object('installationId',i.id,'versionId',v.version_id,'contract',v.contract,
    'expiresAt',to_char(sess.expires_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'document',v.document,'calendar',snapshot);
end $$;
revoke all on function public.owner_journey_session(uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.owner_journey_session(uuid,text,text,boolean) to service_role;
commit;
