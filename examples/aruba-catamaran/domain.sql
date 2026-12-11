-- Install on the verified staging database using a single connection.
-- Before this script: SET aruba_catamaran.target = 'booking-lumin-staging';
-- The deployment must already permit simulated evidence for the shared confirmer.
begin;
set local search_path = pg_catalog;
set local timezone = 'UTC';

do $guard$
declare
  pilot_schema oid := to_regnamespace('aruba_life_charter_staging');
  pilot_rpc oid := to_regprocedure('public.aruba_catamaran_pilot(text,jsonb,text)');
begin
  if current_setting('aruba_catamaran.target', true) is distinct from 'booking-lumin-staging'
     or not exists (select 1 from public.confirmable_payment_providers where provider = 'staging_mock') then
    raise exception 'STAGING_TARGET_REQUIRED';
  end if;
  if pilot_schema is null then
    if pilot_rpc is not null or exists (
      select 1 from public.tenants where id = '68aae252-b39c-46b7-93af-9827b496ca01'
          or slug = 'aruba-life-catamaran-staging'
    ) then raise exception 'PILOT_INSTALL_CONFLICT'; end if;
  elsif obj_description(pilot_schema, 'pg_namespace') is distinct from 'Aruba Life staging charter pilot v1'
     or obj_description(pilot_rpc, 'pg_proc') is distinct from 'Aruba Life staging charter pilot v1' then
    raise exception 'PILOT_INSTALL_CONFLICT';
  end if;
end;
$guard$;

create schema if not exists aruba_life_charter_staging;
comment on schema aruba_life_charter_staging is 'Aruba Life staging charter pilot v1';
revoke all on schema aruba_life_charter_staging from public, anon, authenticated, service_role;

create or replace function aruba_life_charter_staging.tenant_id() returns uuid
language sql immutable set search_path = pg_catalog as $$
  select '68aae252-b39c-46b7-93af-9827b496ca01'::uuid
$$;

-- The public resource counts whole vessels. The passenger limit applies to the
-- private charter party and the rental service sells exactly one whole period.
create or replace function aruba_life_charter_staging.fixtures()
returns table(slug text, vessel text, capacity integer, departure time,
              minutes integer, price integer, service_id uuid, resource_id uuid)
language sql immutable set search_path = pg_catalog as $$
  values
    ('sea-glass', 'Sea Glass', 42, time '09:00', 120, 84000,
      '68aae252-b39c-46b7-93af-9827b496ca11'::uuid, '68aae252-b39c-46b7-93af-9827b496ca21'::uuid),
    ('blue-horizon', 'Blue Horizon', 60, time '14:00', 180, 126000,
      '68aae252-b39c-46b7-93af-9827b496ca12'::uuid, '68aae252-b39c-46b7-93af-9827b496ca22'::uuid)
$$;

do $seed$
declare
  tenant constant uuid := aruba_life_charter_staging.tenant_id();
  installing boolean := to_regprocedure('public.aruba_catamaran_pilot(text,jsonb,text)') is null;
  f record;
  terms jsonb;
begin
  if installing then
    insert into public.tenants(id, name, slug, timezone, currency)
    values(tenant, 'Aruba Life Catamaran Staging', 'aruba-life-catamaran-staging', 'America/Aruba', 'USD');
  end if;
  if not exists (select 1 from public.tenants t where t.id = tenant and
      (t.name,t.slug,t.timezone,t.currency,t.status) =
      ('Aruba Life Catamaran Staging','aruba-life-catamaran-staging','America/Aruba','USD','active')) then
    raise exception 'PILOT_INSTALL_CONFLICT';
  end if;
  for f in select * from aruba_life_charter_staging.fixtures() loop
    terms := jsonb_build_object('periodMinutes', f.minutes, 'pricePerPeriod', f.price,
                                'minPeriods', 1, 'maxPeriods', 1, 'depositAmount', 0);
    if installing then
      insert into public.services(id, tenant_id, name, archetype, currency, base_price, duration_minutes, tax_rate_bp, rental)
      values(f.service_id, tenant, f.vessel, 'rental', 'USD', 0, f.minutes, 0, terms);
      insert into public.resources(id, tenant_id, name, kind, capacity)
      values(f.resource_id, tenant, f.vessel, 'vessel', 1);
      insert into public.service_resources(tenant_id, service_id, resource_id, quantity_required)
      values(tenant, f.service_id, f.resource_id, 1);
    end if;
    if not exists (
        select 1 from public.services s join public.service_resources sr on (sr.tenant_id,sr.service_id) = (s.tenant_id,s.id)
        join public.resources r on (r.tenant_id,r.id) = (sr.tenant_id,sr.resource_id)
        where (s.tenant_id,s.id,r.id) = (tenant,f.service_id,f.resource_id)
          and s.name = f.vessel and s.archetype = 'rental' and s.currency = 'USD' and s.active
          and s.base_price = 0 and s.tax_rate_bp = 0 and s.duration_minutes = f.minutes and s.rental = terms
          and r.name = f.vessel and r.kind = 'vessel' and r.capacity = 1 and r.active and sr.quantity_required = 1
      ) or exists (select 1 from public.service_resources where service_id = f.service_id and resource_id <> f.resource_id)
      then raise exception 'PILOT_INSTALL_CONFLICT'; end if;
  end loop;
end;
$seed$;

create table if not exists aruba_life_charter_staging.charters (
  tenant_id uuid not null check (tenant_id = '68aae252-b39c-46b7-93af-9827b496ca01'),
  booking_id uuid primary key,
  reservation_id uuid unique not null references public.resource_reservations(id),
  session_hash text not null check (session_hash ~ '^[0-9a-f]{64}$'),
  attempt_key text not null,
  departure_id text not null,
  vessel text not null,
  capacity integer not null,
  guests integer not null check (guests between 1 and capacity),
  guest_name text,
  guest_email text,
  unique(session_hash, attempt_key),
  foreign key(tenant_id, booking_id) references public.bookings(tenant_id, id),
  check ((guest_name is null) = (guest_email is null))
);
alter table aruba_life_charter_staging.charters enable row level security;
alter table aruba_life_charter_staging.charters force row level security;
revoke all on aruba_life_charter_staging.charters from public, anon, authenticated, service_role;

create or replace function aruba_life_charter_staging.departures(as_of timestamptz)
returns table(departure_id text, vessel text, capacity integer, starts_at timestamptz, ends_at timestamptz,
              total_cents bigint, currency text, service_id uuid, resource_id uuid, available boolean)
language sql stable set search_path = pg_catalog as $$
  select f.slug || ':' || to_char(d.local_date, 'YYYY-MM-DD'), s.name, f.capacity, slot.starts_at, slot.ends_at,
         (s.rental->>'pricePerPeriod')::bigint, s.currency::text, s.id, r.id,
         not exists (
           select 1 from public.resource_reservations rr
           where rr.tenant_id = t.id and rr.resource_id = r.id
             and rr.slot_start < slot.ends_at and rr.slot_end > slot.starts_at
             and (rr.status = 'consumed' or (rr.status = 'held' and rr.expires_at > as_of))
         )
  from aruba_life_charter_staging.fixtures() f
  join public.tenants t on t.id = aruba_life_charter_staging.tenant_id()
       and t.status = 'active' and t.timezone = 'America/Aruba' and t.currency = 'USD'
  join public.services s on (s.tenant_id,s.id) = (t.id,f.service_id)
       and s.active and s.archetype = 'rental' and s.currency = 'USD' and s.name = f.vessel
       and s.duration_minutes = f.minutes and s.base_price = 0 and s.tax_rate_bp = 0
       and s.rental = jsonb_build_object('periodMinutes', f.minutes, 'pricePerPeriod', f.price,
                                          'minPeriods', 1, 'maxPeriods', 1, 'depositAmount', 0)
  join public.service_resources sr on (sr.tenant_id,sr.service_id,sr.resource_id) = (t.id,s.id,f.resource_id)
       and sr.quantity_required = 1
  join public.resources r on (r.tenant_id,r.id) = (t.id,sr.resource_id) and r.active
       and r.kind = 'vessel' and r.name = f.vessel and r.capacity = 1
  cross join generate_series(0,30) day_number(n)
  cross join lateral (select (as_of at time zone 'America/Aruba')::date + day_number.n as local_date) d
  cross join lateral (select (d.local_date + f.departure) at time zone 'America/Aruba' as starts_at,
                             ((d.local_date + f.departure) at time zone 'America/Aruba')
                               + f.minutes * interval '1 minute' as ends_at) slot
  where slot.starts_at > as_of and slot.starts_at <= as_of + interval '720 hours'
    and not exists (select 1 from public.service_resources extra where extra.service_id = s.id and extra.resource_id <> r.id)
$$;

create or replace function aruba_life_charter_staging.receipt(charter_booking uuid, session_key text)
returns jsonb language plpgsql volatile set search_path = pg_catalog as $$
declare
  result jsonb;
  checked_at timestamptz := clock_timestamp();
begin
  select jsonb_build_object(
    'reference', b.reference, 'state',
      case when b.state = 'confirmed' then 'confirmed'
           when rr.status = 'held' and least(rr.expires_at, b.slot_start) > checked_at then 'held'
           else 'expired' end,
    'expiresAt', least(rr.expires_at,b.slot_start), 'departureId', c.departure_id, 'vessel', c.vessel,
    'start', b.slot_start, 'end', b.slot_end, 'guests', c.guests, 'capacity', c.capacity,
    'totalCents', b.pricing#>'{total,amount}', 'currency', b.pricing#>>'{total,currency}',
    'paymentState', coalesce(p.state,'unpaid'), 'guest', case when c.guest_email is not null then
       jsonb_build_object('name', c.guest_name, 'email', c.guest_email) end
  ) into result from aruba_life_charter_staging.charters c
  join public.bookings b on (b.tenant_id,b.id) = (c.tenant_id,c.booking_id)
  join public.resource_reservations rr on (rr.tenant_id,rr.booking_id,rr.id) = (c.tenant_id,b.id,c.reservation_id)
    and (rr.slot_start,rr.slot_end,rr.quantity,rr.is_exclusive) = (b.slot_start,b.slot_end,1,true)
  left join public.payments p on (p.tenant_id,p.booking_id,p.id) = (c.tenant_id,b.id,b.payment_id)
    and p.provider = 'staging_mock' and p.provider_intent_id = 'aruba_catamaran_staging:' || b.id::text
  where c.tenant_id = aruba_life_charter_staging.tenant_id() and b.id = charter_booking and c.session_hash = session_key
    and (
      (b.state = 'confirmed' and rr.status = 'consumed' and p.state = 'succeeded' and c.guest_email is not null
        and b.pricing->'total' = jsonb_build_object('amount',p.amount,'currency',p.currency))
      or (b.state = 'draft' and b.payment_id is null and c.guest_email is null
        and (rr.status = 'held' or (rr.status = 'expired' and least(rr.expires_at,b.slot_start) <= checked_at))
        and not exists (select 1 from public.payments other where other.tenant_id = b.tenant_id and other.booking_id = b.id))
    );
  if result is null then raise exception 'PILOT_UNAVAILABLE'; end if;
  return result;
end;
$$;

create or replace function public.aruba_catamaran_pilot(operation text, payload jsonb, guest_session text)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog set timezone = 'UTC' as $rpc$
declare
  tenant constant uuid := aruba_life_charter_staging.tenant_id();
  d record;
  reservation record;
  c aruba_life_charter_staging.charters%rowtype;
  guest_count integer;
  name_input text;
  email_input text;
  booking uuid;
  payment uuid;
  customer uuid;
  total jsonb;
  zero_money jsonb;
  result jsonb;
  confirmation jsonb;
  ttl interval;
begin
  if guest_session is null or guest_session !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 2048 then
    raise exception 'INVALID_INPUT';
  end if;
  if operation = 'catalog' then
    if payload <> '{}'::jsonb then raise exception 'INVALID_INPUT'; end if;
    select jsonb_build_object('departures', coalesce(jsonb_agg(jsonb_build_object(
      'id', o.departure_id, 'vessel', o.vessel, 'start', o.starts_at, 'end', o.ends_at,
      'capacity', o.capacity, 'totalCents', o.total_cents, 'currency', o.currency,
      'available', o.available) order by o.starts_at), '[]'::jsonb))
      into result from aruba_life_charter_staging.departures(clock_timestamp()) o;
    return result;
  elsif operation = 'hold' then
    if payload - array['departureId','guests','attempt'] <> '{}'::jsonb
       or jsonb_typeof(payload->'departureId') is distinct from 'string'
       or payload->>'departureId' !~ '^(sea-glass|blue-horizon):[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or jsonb_typeof(payload->'guests') is distinct from 'number' or payload->>'guests' !~ '^[1-9][0-9]?$'
       or jsonb_typeof(payload->'attempt') is distinct from 'string' or payload->>'attempt' !~ '^[a-zA-Z0-9_-]{8,128}$' then
      raise exception 'INVALID_INPUT';
    end if;
    guest_count := (payload->>'guests')::integer;
    perform pg_advisory_xact_lock(hashtextextended('aruba-charter-attempt:' || guest_session || ':' || (payload->>'attempt'),0));
    select x.* into c from aruba_life_charter_staging.charters x
      where x.session_hash = guest_session and x.attempt_key = payload->>'attempt';
    if found then
      if c.departure_id <> payload->>'departureId' or c.guests <> guest_count then raise exception 'CONFLICT'; end if;
      return aruba_life_charter_staging.receipt(c.booking_id,guest_session);
    end if;
    select o.* into d from aruba_life_charter_staging.departures(clock_timestamp()) o
      where o.departure_id = payload->>'departureId';
    if not found then raise exception 'UNAVAILABLE'; end if;
    if guest_count > d.capacity then raise exception 'INVALID_INPUT'; end if;
    if not d.available then raise exception 'UNAVAILABLE'; end if;

    booking := gen_random_uuid();
    total := jsonb_build_object('amount',d.total_cents,'currency',d.currency);
    zero_money := jsonb_build_object('amount',0,'currency',d.currency);
    insert into public.bookings(id,tenant_id,reference,idempotency_key,selection,pricing,slot_start,slot_end)
    values(booking,tenant,'ALC-' || upper(substr(replace(booking::text,'-',''),1,16)),
      'aruba-charter-staging:' || booking::text,
      jsonb_build_object('serviceId',d.service_id,'rentalPeriods',1,'itemQuantities','{}'::jsonb,'addonIds','[]'::jsonb,'answers','{}'::jsonb),
      jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('code','rental','label',d.vessel || ' rental','amount',total,'quantity',1)),
                         'subtotal',total,'tax',zero_money,'deposit',zero_money,'total',total),
      d.starts_at,d.ends_at);
    ttl := least(interval '10 minutes', d.starts_at - clock_timestamp());
    if ttl <= interval '0' then raise exception 'UNAVAILABLE'; end if;
    select h.* into reservation from public.reserve_resource(tenant,d.resource_id,d.starts_at,d.ends_at,booking,ttl) h;
    if not found or reservation.result is distinct from 'GRANTED' or reservation.reservation_status is distinct from 'held'
       or d.starts_at <= clock_timestamp() then raise exception 'UNAVAILABLE'; end if;
    if reservation.expires_at > d.starts_at then
      update public.resource_reservations set expires_at = d.starts_at
        where tenant_id = tenant and id = reservation.reservation_id and booking_id = booking;
    end if;
    insert into aruba_life_charter_staging.charters
      (tenant_id,booking_id,reservation_id,session_hash,attempt_key,departure_id,vessel,capacity,guests)
    values(tenant,booking,reservation.reservation_id,guest_session,payload->>'attempt',d.departure_id,d.vessel,d.capacity,guest_count);
    return aruba_life_charter_staging.receipt(booking,guest_session);
  elsif operation is null or operation not in ('confirm','read') then
    raise exception 'INVALID_INPUT';
  end if;

  if jsonb_typeof(payload->'reference') is distinct from 'string' then raise exception 'INVALID_INPUT'; end if;
  if operation = 'read' then
    if payload - 'reference' <> '{}'::jsonb then raise exception 'INVALID_INPUT'; end if;
  else
    if payload - array['reference','name','email'] <> '{}'::jsonb
       or jsonb_typeof(payload->'name') is distinct from 'string' or jsonb_typeof(payload->'email') is distinct from 'string' then
      raise exception 'INVALID_INPUT';
    end if;
    name_input := btrim(payload->>'name');
    email_input := lower(btrim(payload->>'email'));
    if length(name_input) not between 1 and 80 or name_input ~ '[[:cntrl:]]'
       or length(email_input) > 254 or email_input !~ '^[a-z0-9_+.%=-]{1,64}@(example[.](com|org|net)|([a-z0-9-]+[.])+(test|invalid))$' then
      raise exception 'INVALID_INPUT';
    end if;
  end if;
  select x.* into c from aruba_life_charter_staging.charters x
    join public.bookings b on (b.tenant_id,b.id) = (x.tenant_id,x.booking_id)
    where x.session_hash = guest_session and x.tenant_id = tenant and b.reference = payload->>'reference'
    for update of x;
  if not found then raise exception 'NOT_FOUND'; end if;
  result := aruba_life_charter_staging.receipt(c.booking_id,guest_session);
  if result is null then raise exception 'PILOT_UNAVAILABLE'; end if;
  if operation = 'read' then return result; end if;
  if result->>'state' = 'confirmed' then
    if (name_input,email_input) is distinct from (c.guest_name,c.guest_email) then raise exception 'CONFLICT'; end if;
    return result;
  end if;
  if result->>'state' <> 'held' then raise exception 'EXPIRED'; end if;
  -- This existing per-deployment allowlist is read-only to the pilot. The
  -- canonical confirmer repeats this check and consumes the vessel atomically.
  perform 1 from public.confirmable_payment_providers where provider = 'staging_mock' for share;
  if not found then raise exception 'PILOT_UNAVAILABLE'; end if;
  if exists (select 1 from public.payments p where p.tenant_id = tenant and p.booking_id = c.booking_id) then
    raise exception 'CONFLICT';
  end if;
  insert into public.customers(tenant_id,name,email) values(tenant,name_input,email_input)
    on conflict (tenant_id,email) do nothing;
  select id into strict customer from public.customers where tenant_id = tenant and email = email_input;
  -- Keep the submitted contact on the charter so that a returning guest cannot
  -- change the name printed on an earlier receipt which shares the same email.
  update aruba_life_charter_staging.charters set guest_name = name_input, guest_email = email_input
    where booking_id = c.booking_id and tenant_id = tenant;
  update public.bookings set customer_id = customer where id = c.booking_id and tenant_id = tenant and state = 'draft';
  if not found then raise exception 'CONFLICT'; end if;
  insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
  values(tenant,c.booking_id,'staging_mock','aruba_catamaran_staging:' || c.booking_id::text,
         'succeeded',(result->>'totalCents')::bigint,result->>'currency') returning id into payment;
  confirmation := public.confirm_succeeded_payment(payment);
  if confirmation->>'state' is distinct from 'confirmed' or confirmation->>'bookingId' is distinct from c.booking_id::text then
    raise exception 'PILOT_UNAVAILABLE';
  end if;
  result := aruba_life_charter_staging.receipt(c.booking_id,guest_session);
  if result->>'state' is distinct from 'confirmed' then raise exception 'PILOT_UNAVAILABLE'; end if;
  return result;
exception
  when exclusion_violation then raise exception 'UNAVAILABLE';
  when serialization_failure then
    if sqlerrm = 'CONFIRMATION_HOLD_INVALID' and (result->>'expiresAt')::timestamptz <= clock_timestamp() then
      raise exception 'EXPIRED';
    end if;
    raise exception 'CONFLICT';
  when deadlock_detected or lock_not_available then raise exception 'CONFLICT';
  when others then
    if sqlstate = 'P0001' and sqlerrm in ('INVALID_INPUT','UNAVAILABLE','EXPIRED','CONFLICT','NOT_FOUND','PILOT_UNAVAILABLE') then raise; end if;
    raise log 'Aruba staging charter operation failed with SQLSTATE %', sqlstate;
    raise exception 'PILOT_UNAVAILABLE';
end;
$rpc$;
comment on function public.aruba_catamaran_pilot(text,jsonb,text) is 'Aruba Life staging charter pilot v1';
revoke all on all functions in schema aruba_life_charter_staging from public, anon, authenticated, service_role;
revoke all on function public.aruba_catamaran_pilot(text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.aruba_catamaran_pilot(text,jsonb,text) to service_role;
notify pgrst, 'reload schema';
commit;
