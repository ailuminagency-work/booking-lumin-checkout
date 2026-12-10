-- A V2 Detailing draft gets a hold only through its own immutable request
-- proof. Keep the existing capacity primitive and its overlap serialization.
begin;

create table lumin.detailing_fulfillment_hold_permits (
  booking_id uuid primary key,
  transaction_id xid8 not null,
  tenant_id uuid not null,
  service_id uuid not null,
  slot_start timestamptz not null,
  slot_end timestamptz not null
);
alter table lumin.detailing_fulfillment_hold_permits enable row level security;
alter table lumin.detailing_fulfillment_hold_permits force row level security;
revoke all on lumin.detailing_fulfillment_hold_permits from public, anon, authenticated, service_role;

-- Check before the existing-hold replay branch, as well as at INSERT.
-- The normal planning and group protections remain in the shared primitive.
create or replace function lumin.reserve_capacity(
  p_tenant_id uuid, p_service_id uuid, p_slot_start timestamptz, p_slot_end timestamptz,
  p_booking_id uuid, p_capacity integer, p_ttl interval
) returns table(result text, hold_id uuid, hold_status text, hold_expires_at timestamptz)
language plpgsql volatile security definer set search_path = pg_catalog as $$
declare
  actual_booking public.bookings;
begin
  perform lumin.group_legacy_guard(p_booking_id);
  lock table public.allocation_policies in share mode;
  select * into actual_booking from public.bookings where id = p_booking_id for share;
  if exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id = p_booking_id)
     and not exists (select 1 from lumin.detailing_fulfillment_hold_permits p where
       (p.booking_id, p.tenant_id, p.service_id, p.slot_start, p.slot_end, p.transaction_id) =
       (p_booking_id, p_tenant_id, p_service_id, p_slot_start, p_slot_end, pg_current_xact_id())) then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;
  if exists (select 1 from public.allocation_policies p where p.service_id = p_service_id
    or (p.tenant_id = actual_booking.tenant_id and p.service_id = lumin.planning_service_id(actual_booking.selection))
    or exists (select 1 from public.capacity_holds h where h.booking_id = p_booking_id and h.service_id = p.service_id)) then
    raise exception 'PLANNING_ONLY_SERVICE' using errcode = '0A000';
  end if;
  return query select * from lumin.reserve_capacity_nonplanning(
    p_tenant_id, p_service_id, p_slot_start, p_slot_end, p_booking_id, p_capacity, p_ttl);
end;
$$;

create or replace function lumin.guard_unactivated_detailing_fulfillment_hold() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id = old.booking_id) then
      raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id in (old.booking_id, new.booking_id))
       and ((to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status')
            or (new.status is distinct from old.status
                and not (old.status = 'active' and new.status in ('expired', 'released')))) then
      raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
    end if;
    return new;
  end if;
  if exists (select 1 from public.detailing_fulfillment_requests r
             where r.booking_id = new.booking_id) then
    if new.group_id is not null or new.group_generation is not null or new.status <> 'active' then
      raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
    end if;
    delete from lumin.detailing_fulfillment_hold_permits p
    where (p.booking_id, p.tenant_id, p.service_id, p.slot_start, p.slot_end, p.transaction_id) =
          (new.booking_id, new.tenant_id, new.service_id, new.slot_start, new.slot_end, pg_current_xact_id());
    if not found then raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000'; end if;
  end if;
  return new;
end;
$$;
drop trigger guard_unactivated_detailing_fulfillment_hold on public.capacity_holds;
create trigger guard_detailing_fulfillment_hold
  before insert or update or delete on public.capacity_holds
  for each row execute function lumin.guard_unactivated_detailing_fulfillment_hold();

-- Read and lock the exact published request and draft. Partial evidence,
-- including an address on a different location or stale publication, cannot
-- reach the writer. The output is internal scheduling data with no PII.
create function public.detailing_fulfillment_hold_target(
  hash text, customer_origin text, approved_origins jsonb, request_key text,
  choice jsonb, customer jsonb, start_at timestamptz, address_input jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  session_row public.detailing_fulfillment_sessions;
  request_row public.detailing_fulfillment_requests;
  booking public.bookings;
  hold public.capacity_holds;
  requirement jsonb;
  published_service jsonb;
  scheduling jsonb;
  normalized_address jsonb;
  model jsonb;
  output jsonb;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$'
     or request_key is null or request_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.group_prefix(false);
  select * into session_row from public.detailing_fulfillment_sessions s where s.token_hash = hash for update;
  if not found or session_row.origin is distinct from customer_origin or session_row.expires_at <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  requirement := public.read_detailing_location_address_requirement(hash, customer_origin, approved_origins, choice->>'locationId');
  if (requirement->>'addressRequired')::boolean then
    normalized_address := lumin.normalize_detailing_booking_address(address_input);
  elsif address_input is not null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  select b.service_snapshot, p.scheduling_snapshot into strict published_service, scheduling
  from public.bound_flow_versions b join public.detailing_publications p using (tenant_id, flow_id, version_id)
  where (b.tenant_id, b.flow_id, b.version_id, b.service_id) =
        (session_row.tenant_id, session_row.flow_id, session_row.version_id, session_row.service_id);
  model := lumin.detailing_request_model(published_service, choice, customer, start_at);
  select * into request_row from public.detailing_fulfillment_requests r
  where r.session_hash = hash and r.tenant_id = session_row.tenant_id;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  if request_row.request_key is distinct from request_key or request_row.request_digest is distinct from
      encode(sha256(convert_to(jsonb_build_array(hash, model->'payload', normalized_address)::text, 'UTF8')), 'hex') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  select * into booking from public.bookings b where b.tenant_id = session_row.tenant_id and b.id = request_row.booking_id for update;
  if not found or booking.state <> 'draft' or booking.payment_id is not null
     or booking.idempotency_key is distinct from 'paid-journey:detailing-fulfillment:' || hash
     or booking.selection is distinct from model->'selection'
     or booking.pricing is distinct from model->'pricing'
     or booking.slot_start is distinct from start_at
     or booking.slot_end is distinct from (model#>>'{slot,end}')::timestamptz
     or booking.address is distinct from normalized_address
     or exists (select 1 from public.payments p where p.booking_id = booking.id)
     or not exists (select 1 from public.customers c where c.tenant_id = booking.tenant_id and c.id = booking.customer_id
                     and c.email = customer->>'email') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if session_row.expires_at <= clock_timestamp() or start_at <= clock_timestamp() then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  select * into hold from public.capacity_holds h where h.booking_id = booking.id for update;
  if found then
    if (hold.tenant_id, hold.service_id, hold.slot_start, hold.slot_end) is distinct from
         (booking.tenant_id, session_row.service_id, booking.slot_start, booking.slot_end)
       or hold.group_id is not null or hold.group_generation is not null or hold.status <> 'active'
       or hold.expires_at <= clock_timestamp() or hold.expires_at > least(booking.slot_start, session_row.expires_at) then
      raise exception 'CONFLICT' using errcode = '40001';
    end if;
  elsif start_at < clock_timestamp() + make_interval(mins => (scheduling#>>'{policy,leadTimeMinutes}')::integer)
     or start_at > clock_timestamp() + make_interval(hours => 24 * (scheduling#>>'{policy,horizonDays}')::integer) then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  output := jsonb_build_object(
    'schemaVersion', 2, 'versionId', session_row.version_id, 'installationId', session_row.installation_id,
    'serviceId', session_row.service_id, 'bookingId', booking.id, 'slot', model->'slot'
  );
  return jsonb_build_object(
    'target', output,
    'tenantId', booking.tenant_id, 'timezone', scheduling->>'timezone', 'durationMinutes', published_service->'durationMinutes',
    'sessionExpiresAt', to_char(session_row.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'activeHold', case when hold.id is not null then output || jsonb_build_object(
      'holdId', hold.id, 'status', hold.status,
      'expiresAt', to_char(hold.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) end
  );
end;
$$;

create function public.reserve_detailing_fulfillment_hold(
  hash text, customer_origin text, approved_origins jsonb, request_key text,
  choice jsonb, customer jsonb, start_at timestamptz, address_input jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  binding jsonb;
  target jsonb;
  held record;
  tenant uuid;
  service uuid;
  booking uuid;
  slot_end timestamptz;
  ttl interval;
begin
  binding := public.detailing_fulfillment_hold_target(hash, customer_origin, approved_origins, request_key, choice, customer, start_at, address_input);
  if binding->'activeHold' <> 'null'::jsonb then return binding->'activeHold'; end if;

  target := binding->'target';
  tenant := (binding->>'tenantId')::uuid;
  service := (target->>'serviceId')::uuid;
  booking := (target->>'bookingId')::uuid;
  slot_end := (target#>>'{slot,end}')::timestamptz;
  ttl := least(interval '5 minutes', start_at - transaction_timestamp(),
    (binding->>'sessionExpiresAt')::timestamptz - transaction_timestamp());
  if transaction_timestamp() + ttl <= clock_timestamp() then raise exception 'CONFLICT' using errcode = '40001'; end if;

  insert into lumin.detailing_fulfillment_hold_permits
    (booking_id, transaction_id, tenant_id, service_id, slot_start, slot_end)
  values (booking, pg_current_xact_id(), tenant, service, start_at, slot_end);
  -- The Detailing publication fence only admits supported schedules with one
  -- capacity unit per weekday window. The trusted TS reader proves slot eligibility.
  select * into strict held from public.reserve_capacity(tenant, service, start_at, slot_end, booking, 1, ttl);
  if held.result <> 'GRANTED' or held.hold_status <> 'active' or held.expires_at <= clock_timestamp()
     or exists (select 1 from lumin.detailing_fulfillment_hold_permits p where p.booking_id = booking) then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  binding := public.detailing_fulfillment_hold_target(hash, customer_origin, approved_origins, request_key, choice, customer, start_at, address_input);
  if (binding#>>'{activeHold,holdId}')::uuid is distinct from held.hold_id then raise exception 'CONFLICT' using errcode = '40001'; end if;
  return binding->'activeHold';
end;
$$;

revoke all on function public.detailing_fulfillment_hold_target(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb),
  public.reserve_detailing_fulfillment_hold(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.detailing_fulfillment_hold_target(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb),
  public.reserve_detailing_fulfillment_hold(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb) to service_role;
commit;
