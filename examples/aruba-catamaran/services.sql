-- Apply after domain.sql on the verified isolated pilot connection.
-- SET aruba_catamaran.target = 'booking-lumin-staging';
begin;
set local search_path = pg_catalog;

do $guard$
declare
  marker constant text := 'Aruba Life staging service enquiries v1';
  namespace oid := to_regnamespace('aruba_life_services_staging');
  signature text;
  routine oid;
begin
  if current_setting('aruba_catamaran.target', true) is distinct from 'booking-lumin-staging'
     or not exists (select 1 from public.confirmable_payment_providers where provider = 'staging_mock') then
    raise exception 'STAGING_TARGET_REQUIRED';
  end if;
  if obj_description(to_regnamespace('aruba_life_charter_staging'), 'pg_namespace')
       is distinct from 'Aruba Life staging charter pilot v1'
     or not exists (select 1 from public.tenants where id = '68aae252-b39c-46b7-93af-9827b496ca01'
         and slug = 'aruba-life-catamaran-staging' and status = 'active')
     or (namespace is not null and obj_description(namespace, 'pg_namespace') is distinct from marker) then
    raise exception 'PILOT_INSTALL_CONFLICT';
  end if;
  foreach signature in array array['public.aruba_life_service_pilot(text,jsonb,text)',
    'public.aruba_life_service_owner()', 'public.aruba_life_service_review(jsonb)']
  loop
    routine := to_regprocedure(signature);
    if routine is not null and (namespace is null or obj_description(routine,'pg_proc') is distinct from marker) then
      raise exception 'PILOT_INSTALL_CONFLICT';
    end if;
  end loop;
end;
$guard$;

create schema if not exists aruba_life_services_staging;
comment on schema aruba_life_services_staging is 'Aruba Life staging service enquiries v1';
revoke all on schema aruba_life_services_staging from public, anon, authenticated, service_role;

create table if not exists aruba_life_services_staging.services (
  id text primary key,
  name text not null,
  display_order integer unique not null
);
insert into aruba_life_services_staging.services (id,name,display_order) values
  ('jet-ski','Jet Ski Adventures',1),
  ('private-charter','Coral Private Boat Charter',2),
  ('the-bonanza-lounge','The Bonanza Lounge',3),
  ('party-bus','Party Bus & Group Celebrations',4),
  ('waterpark-transport','Aruba Waterpark Experiences',5)
on conflict (id) do nothing;

create table if not exists aruba_life_services_staging.requests (
  reference uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id)
    check (tenant_id = '68aae252-b39c-46b7-93af-9827b496ca01'),
  service_id text not null references aruba_life_services_staging.services(id),
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  request_key text not null check (request_key ~ '^[A-Za-z0-9_-]{12,128}$'),
  preferred_date date not null,
  guests integer not null check (guests between 1 and 999),
  guest_name text not null,
  guest_email text not null,
  notes text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  unique (session_hash, request_key)
);
alter table aruba_life_services_staging.services enable row level security;
alter table aruba_life_services_staging.services force row level security;
alter table aruba_life_services_staging.requests enable row level security;
alter table aruba_life_services_staging.requests force row level security;
revoke all on all tables in schema aruba_life_services_staging from public, anon, authenticated, service_role;

create or replace function aruba_life_services_staging.receipt(r aruba_life_services_staging.requests)
returns jsonb language sql stable set search_path = pg_catalog as $$
  select jsonb_build_object('reference',r.reference,'serviceId',r.service_id,'serviceName',s.name,
    'date',to_char(r.preferred_date,'YYYY-MM-DD'),'guests',r.guests,
    'status',case when r.reviewed_at is null then 'requested' else 'reviewed' end)
  from aruba_life_services_staging.services s where s.id = r.service_id
$$;

create or replace function aruba_life_services_staging.reference(payload jsonb)
returns uuid language plpgsql immutable set search_path = pg_catalog as $$
begin
  if jsonb_typeof(payload) is distinct from 'object' or payload - 'reference' <> '{}'::jsonb
     or jsonb_typeof(payload->'reference') is distinct from 'string'
     or payload->>'reference' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
    raise exception 'INVALID_INPUT';
  end if;
  return (payload->>'reference')::uuid;
end;
$$;

create or replace function public.aruba_life_service_pilot(operation text,payload jsonb,guest_session text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  tenant constant uuid := '68aae252-b39c-46b7-93af-9827b496ca01';
  r aruba_life_services_staging.requests;
  request_ref uuid;
  wanted date;
  today date := (statement_timestamp() at time zone 'America/Aruba')::date;
  input_name text;
  input_email text;
  input_notes text;
  service text;
  quantity integer;
begin
  if guest_session is null or guest_session !~ '^[a-f0-9]{64}$'
     or jsonb_typeof(payload) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  if operation = 'service_catalog' then
    if payload <> '{}'::jsonb then raise exception 'INVALID_INPUT'; end if;
    return (select jsonb_build_object('services',jsonb_agg(jsonb_build_object('id',id,'name',name) order by display_order))
            from aruba_life_services_staging.services);
  elsif operation = 'service_read' then
    request_ref := aruba_life_services_staging.reference(payload);
    select * into r from aruba_life_services_staging.requests x
      where x.reference=request_ref and x.tenant_id=tenant and x.session_hash=guest_session;
    if not found then raise exception 'NOT_FOUND'; end if;
    return aruba_life_services_staging.receipt(r);
  elsif operation is distinct from 'service_request' then raise exception 'INVALID_INPUT';
  end if;
  if payload - array['serviceId','date','guests','name','email','notes','requestKey'] <> '{}'::jsonb
     or jsonb_typeof(payload->'requestKey') is distinct from 'string'
     or payload->>'requestKey' !~ '^[A-Za-z0-9_-]{12,128}$'
     or jsonb_typeof(payload->'serviceId') is distinct from 'string'
     or jsonb_typeof(payload->'date') is distinct from 'string' or payload->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or jsonb_typeof(payload->'guests') is distinct from 'number' or payload->>'guests' !~ '^[1-9][0-9]{0,2}$'
     or jsonb_typeof(payload->'name') is distinct from 'string' or jsonb_typeof(payload->'email') is distinct from 'string'
     or (payload ? 'notes' and jsonb_typeof(payload->'notes') is distinct from 'string') then raise exception 'INVALID_INPUT'; end if;
  begin
    wanted := (payload->>'date')::date;
  exception when datetime_field_overflow or invalid_datetime_format then raise exception 'INVALID_INPUT';
  end;
  service := payload->>'serviceId';
  quantity := (payload->>'guests')::integer;
  input_name := btrim(payload->>'name');
  input_email := lower(btrim(payload->>'email'));
  input_notes := btrim(coalesce(payload->>'notes',''));
  if length(input_name) not between 1 and 100 or input_name ~ '[[:cntrl:]]'
     or length(input_email)>254 or input_email !~ '^[a-z0-9_+.%=-]{1,64}@(example[.](com|org|net)|([a-z0-9-]+[.])+(test|invalid))$'
     or length(input_notes)>1000 or translate(input_notes,E'\r\n\t','') ~ '[[:cntrl:]]'
     or not exists (select 1 from aruba_life_services_staging.services where id=service) then
    raise exception 'INVALID_INPUT';
  end if;

  -- Preserve one receipt across simultaneous retries, including after its date has passed.
  perform pg_advisory_xact_lock(hashtextextended('aruba-life-services/' || guest_session || '/' || (payload->>'requestKey'),0));
  select * into r from aruba_life_services_staging.requests x
    where x.tenant_id=tenant and x.session_hash=guest_session and x.request_key=payload->>'requestKey';
  if found then
    if (r.service_id,r.preferred_date,r.guests,r.guest_name,r.guest_email,r.notes)
       is distinct from (service,wanted,quantity,input_name,input_email,input_notes) then raise exception 'CONFLICT'; end if;
  else
    if wanted not between today and today+365 then raise exception 'INVALID_INPUT'; end if;
    insert into aruba_life_services_staging.requests
      (tenant_id,service_id,session_hash,request_key,preferred_date,guests,guest_name,guest_email,notes)
      values (tenant,service,guest_session,payload->>'requestKey',wanted,quantity,input_name,input_email,input_notes)
      returning * into r;
  end if;
  return aruba_life_services_staging.receipt(r);
end;
$$;

create or replace function public.aruba_life_service_owner()
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select jsonb_build_object('requests',coalesce(jsonb_agg(last_requests.receipt order by created_at desc,reference desc),'[]'::jsonb))
  from (
    select r.reference,r.created_at,aruba_life_services_staging.receipt(r) ||
      jsonb_build_object('name',r.guest_name,'email',r.guest_email,'notes',r.notes) as receipt
    from aruba_life_services_staging.requests r where r.tenant_id='68aae252-b39c-46b7-93af-9827b496ca01'
    order by r.created_at desc,r.reference desc limit 100
  ) last_requests
$$;

create or replace function public.aruba_life_service_review(payload jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  request_ref uuid := aruba_life_services_staging.reference(payload);
  r aruba_life_services_staging.requests;
begin
  select * into r from aruba_life_services_staging.requests x
    where x.reference=request_ref and x.tenant_id='68aae252-b39c-46b7-93af-9827b496ca01' for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if r.reviewed_at is null then
    update aruba_life_services_staging.requests set reviewed_at=clock_timestamp() where reference=request_ref returning * into r;
  end if;
  return aruba_life_services_staging.receipt(r);
end;
$$;
comment on function public.aruba_life_service_pilot(text,jsonb,text) is 'Aruba Life staging service enquiries v1';
comment on function public.aruba_life_service_owner() is 'Aruba Life staging service enquiries v1';
comment on function public.aruba_life_service_review(jsonb) is 'Aruba Life staging service enquiries v1';
revoke all on all functions in schema aruba_life_services_staging from public, anon, authenticated, service_role;
revoke all on function public.aruba_life_service_pilot(text,jsonb,text), public.aruba_life_service_owner(),
  public.aruba_life_service_review(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.aruba_life_service_pilot(text,jsonb,text), public.aruba_life_service_owner(),
  public.aruba_life_service_review(jsonb) to service_role;
notify pgrst,'reload schema';
commit;
