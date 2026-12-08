-- Requests under a policy-bearing publication can create a draft, but cannot
-- proceed to a hold or payment until those writers verify the V2 binding.
begin;

alter table public.detailing_fulfillment_sessions
  add constraint detailing_fulfillment_sessions_tenant_hash_key unique (tenant_id, token_hash);

create table public.detailing_fulfillment_requests (
  session_hash text primary key,
  tenant_id uuid not null,
  booking_id uuid not null unique,
  request_key text not null check (request_key ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_digest text not null check (request_digest ~ '^[0-9a-f]{64}$'),
  foreign key (tenant_id, session_hash) references public.detailing_fulfillment_sessions (tenant_id, token_hash),
  foreign key (tenant_id, booking_id) references public.bookings (tenant_id, id)
);

alter table public.detailing_fulfillment_requests enable row level security;
alter table public.detailing_fulfillment_requests force row level security;
revoke all on public.detailing_fulfillment_requests from public, anon, authenticated, service_role;
create trigger detailing_fulfillment_requests_immutable
  before update or delete on public.detailing_fulfillment_requests
  for each row execute function lumin.reject_flow_version_mutation();

create function lumin.normalize_detailing_booking_address(address_input jsonb) returns jsonb
language plpgsql immutable set search_path = pg_catalog as $$
declare
  field record;
  value text;
  max_length integer;
  normalized jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(address_input) is distinct from 'object'
     or not (address_input ?& array['line1', 'city', 'country']) then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  for field in select * from jsonb_each(address_input) loop
    max_length := case field.key
      when 'line1' then 300 when 'line2' then 300
      when 'city' then 100 when 'region' then 100
      when 'postalCode' then 30 when 'country' then 2
    end;
    if max_length is null or jsonb_typeof(field.value) is distinct from 'string' then
      raise exception 'INVALID_REQUEST' using errcode = '22023';
    end if;
    value := btrim(field.value #>> '{}');
    if length(value) not between 1 and max_length or value ~ U&'[\0001-\001F\007F-\009F]' then
      raise exception 'INVALID_REQUEST' using errcode = '22023';
    end if;
    if field.key = 'country' then
      if value collate "C" !~ '^[A-Za-z]{2}$' then
        raise exception 'INVALID_REQUEST' using errcode = '22023';
      end if;
      value := upper(value collate "C");
    end if;
    normalized := normalized || jsonb_build_object(field.key, value);
  end loop;
  return normalized;
end;
$$;

create function public.submit_detailing_fulfillment_reservation(
  hash text, customer_origin text, approved_origins jsonb, request_key text,
  choice jsonb, customer jsonb, start_at timestamptz, address_input jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  session_row public.detailing_fulfillment_sessions;
  request_row public.detailing_fulfillment_requests;
  booking public.bookings;
  requirement jsonb;
  published_service jsonb;
  scheduling jsonb;
  normalized_address jsonb;
  model jsonb;
  draft_key text;
  digest text;
  slot_end timestamptz;
  booking_id uuid;
  replayed boolean;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$'
     or request_key is null or request_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  -- Follow Detailing's planning lock order and serialize requests per session.
  perform lumin.group_prefix(false);
  select * into session_row from public.detailing_fulfillment_sessions s
  where s.token_hash = hash for update;
  if not found or session_row.origin is distinct from customer_origin
     or session_row.expires_at <= clock_timestamp() then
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
  slot_end := (model #>> '{slot,end}')::timestamptz;

  -- The normalized address belongs only to the booking. The private digest
  -- binds it and the entire canonical payload to this session without copying PII.
  digest := encode(sha256(convert_to(jsonb_build_array(hash, model->'payload', normalized_address)::text, 'UTF8')), 'hex');
  -- The generic mock-payment writer already excludes this reserved prefix.
  draft_key := 'paid-journey:detailing-fulfillment:' || hash;
  select * into request_row from public.detailing_fulfillment_requests r
  where r.session_hash = hash;
  replayed := found;
  if replayed then
    if request_row.tenant_id is distinct from session_row.tenant_id
       or request_row.request_key is distinct from request_key
       or request_row.request_digest is distinct from digest then
      raise exception 'CONFLICT' using errcode = '40001';
    end if;
    booking_id := request_row.booking_id;
  else
    if start_at <= clock_timestamp() then raise exception 'INVALID_REQUEST' using errcode = '22023'; end if;
    if exists (select 1 from public.bookings b where b.tenant_id = session_row.tenant_id and b.idempotency_key = draft_key) then
      raise exception 'CONFLICT' using errcode = '40001';
    end if;
    select d.booking_id into strict booking_id
    from public.create_booking_draft(session_row.tenant_id, draft_key, model->'selection', start_at, slot_end,
      customer, normalized_address, null) d;
  end if;

  select * into booking from public.bookings b
  where b.tenant_id = session_row.tenant_id and b.id = booking_id for update;
  if not found or booking.idempotency_key is distinct from draft_key
     or booking.state <> 'draft' or booking.payment_id is not null
     or booking.selection is distinct from model->'selection'
     or booking.slot_start is distinct from start_at or booking.slot_end is distinct from slot_end
     or booking.address is distinct from normalized_address
     or exists (select 1 from public.payments p where p.tenant_id = booking.tenant_id and p.booking_id = booking.id)
     or exists (select 1 from public.capacity_holds h where h.tenant_id = booking.tenant_id and h.booking_id = booking.id)
     or not exists (select 1 from public.customers c where c.tenant_id = booking.tenant_id and c.id = booking.customer_id
                     and c.email = customer->>'email') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if replayed then
    if booking.pricing is distinct from model->'pricing' then raise exception 'CONFLICT' using errcode = '40001'; end if;
  else
    if booking.pricing is distinct from '{}'::jsonb then raise exception 'CONFLICT' using errcode = '40001'; end if;
    update public.bookings b set pricing = model->'pricing' where b.tenant_id = booking.tenant_id and b.id = booking.id;
    insert into public.detailing_fulfillment_requests (session_hash, tenant_id, booking_id, request_key, request_digest)
    values (hash, booking.tenant_id, booking.id, request_key, digest);
    -- No notification or payment job is emitted by the dormant draft boundary.
  end if;
  if session_row.expires_at <= clock_timestamp() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;

  return jsonb_build_object('receipt', jsonb_build_object(
    'schemaVersion', 2, 'versionId', session_row.version_id, 'installationId', session_row.installation_id,
    'serviceId', session_row.service_id, 'bookingId', booking.id, 'reference', booking.reference,
    'selection', model#>'{payload,selection}', 'pricing', model->'pricing', 'slot', model->'slot',
    'state', 'draft', 'confirmed', false, 'paymentMode', 'unavailable'
  ), 'replayed', replayed, 'availabilityScope', jsonb_build_object(
    'tenantId', session_row.tenant_id, 'timezone', scheduling->>'timezone',
    'durationMinutes', published_service->'durationMinutes'
  ));
end;
$$;

create function lumin.guard_unactivated_detailing_fulfillment_hold() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if exists (select 1 from public.detailing_fulfillment_requests r
             where r.booking_id = new.booking_id and r.tenant_id = new.tenant_id) then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;
  return new;
end;
$$;
create trigger guard_unactivated_detailing_fulfillment_hold
  before insert on public.capacity_holds
  for each row execute function lumin.guard_unactivated_detailing_fulfillment_hold();

revoke all on function lumin.normalize_detailing_booking_address(jsonb),
  lumin.guard_unactivated_detailing_fulfillment_hold(),
  public.submit_detailing_fulfillment_reservation(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_detailing_fulfillment_reservation(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb)
  to service_role;
commit;
