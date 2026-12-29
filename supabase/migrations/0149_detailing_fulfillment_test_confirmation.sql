-- Private simulated evidence for an already held V2 Detailing draft.
-- The existing canonical payment confirmation function retains every state write.
begin;

create table lumin.detailing_fulfillment_confirmation_permits (
  booking_id uuid primary key,
  transaction_id xid8 not null,
  hold_id uuid not null,
  payment_id uuid not null,
  tenant_id uuid not null,
  service_id uuid not null,
  slot_start timestamptz not null,
  slot_end timestamptz not null
);
alter table lumin.detailing_fulfillment_confirmation_permits enable row level security;
alter table lumin.detailing_fulfillment_confirmation_permits force row level security;
revoke all on lumin.detailing_fulfillment_confirmation_permits from public, anon, authenticated, service_role;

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
    if not exists (select 1 from public.detailing_fulfillment_requests r
                   where r.booking_id in (old.booking_id, new.booking_id)) then return new; end if;
    if (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
      raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
    end if;
    if new.status is not distinct from old.status or
       (old.status = 'active' and new.status in ('expired', 'released')) then return new; end if;
    if old.status = 'active' and new.status = 'consumed' and old.expires_at > clock_timestamp() then
      delete from lumin.detailing_fulfillment_confirmation_permits permit using public.payments p
      where (permit.booking_id, permit.hold_id, permit.tenant_id, permit.service_id,
             permit.slot_start, permit.slot_end, permit.transaction_id) =
            (old.booking_id, old.id, old.tenant_id, old.service_id,
             old.slot_start, old.slot_end, pg_current_xact_id())
        and p.id = permit.payment_id and p.booking_id = old.booking_id and p.tenant_id = old.tenant_id
        and p.provider = 'staging_mock' and p.state = 'succeeded'
        and p.provider_intent_id = 'staging_detailing_fulfillment:' || old.booking_id::text;
      if found then return new; end if;
    end if;
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;
  if exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id = new.booking_id) then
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

-- Keep the existing generic/legacy adapter closed to exact V2 booking identities.
-- Its canonical dispatch and all original table/row/provider fences stay intact.
create or replace function public.confirm_succeeded_payment(p_payment_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog as $$
declare
  p public.payments%rowtype;
begin
  perform lumin.group_prefix(false);
  lock table public.service_resources, public.refunds in share mode;
  if p_payment_id is null then raise exception 'CONFIRMATION_INVALID' using errcode = '22023'; end if;
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'CONFIRMATION_NOT_FOUND' using errcode = 'P0002'; end if;
  if p.source_scope_id is not null or p.attempt_id is not null or
     exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id = p.booking_id) then
    raise exception 'SCOPED_PAYMENT_PROCESSING_DISABLED' using errcode = '42501';
  end if;
  return payment_internal.confirm_scoped_payment(p_payment_id);
end;
$$;

create function public.pay_detailing_fulfillment_mock(
  hash text, customer_origin text, approved_origins jsonb, request_key text,
  choice jsonb, customer jsonb, start_at timestamptz, address_input jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  session_row public.detailing_fulfillment_sessions;
  request_row public.detailing_fulfillment_requests;
  booking public.bookings;
  hold public.capacity_holds;
  payment public.payments;
  payment_count integer;
  requirement jsonb;
  published_service jsonb;
  normalized_address jsonb;
  model jsonb;
  total bigint;
  currency text;
  intent text;
  confirmation jsonb;
  fresh boolean;
begin
  if hash is null or hash !~ '^[0-9a-f]{64}$'
     or request_key is null or request_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  perform lumin.group_prefix(false);
  lock table public.service_resources, public.refunds in share mode;
  -- Serialize this request first, before any payment, tenant or booking row.
  -- Existing confirmation does not lock the dedicated V2 session table.
  select * into session_row from public.detailing_fulfillment_sessions s where s.token_hash = hash for update;
  if not found or session_row.origin is distinct from customer_origin or session_row.expires_at <= clock_timestamp()
     or not (approved_origins ? customer_origin) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into request_row from public.detailing_fulfillment_requests r
  where r.session_hash = hash and r.tenant_id = session_row.tenant_id;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;

  -- Preserve payment-before-booking order and exclude unrelated mock writers.
  lock table public.payments in share row exclusive mode;
  perform 1 from public.payments p where p.booking_id = request_row.booking_id order by p.id for update;
  select count(*) into payment_count from public.payments p where p.booking_id = request_row.booking_id;
  select * into payment from public.payments p where p.booking_id = request_row.booking_id;
  -- A legacy owner may already hold a tenant SHARE lock while waiting for the
  -- mock-writer table lock. Return a retryable clash instead of waiting on it.
  perform 1 from public.tenants t where t.id = session_row.tenant_id and t.status = 'active' for update nowait;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  requirement := public.read_detailing_location_address_requirement(hash, customer_origin, approved_origins, choice->>'locationId');
  if (requirement->>'addressRequired')::boolean then
    normalized_address := lumin.normalize_detailing_booking_address(address_input);
  elsif address_input is not null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  select v.service_snapshot into strict published_service from public.bound_flow_versions v
  where (v.tenant_id, v.flow_id, v.version_id, v.service_id) =
        (session_row.tenant_id, session_row.flow_id, session_row.version_id, session_row.service_id);
  model := lumin.detailing_request_model(published_service, choice, customer, start_at);
  if request_row.request_key is distinct from request_key or request_row.request_digest is distinct from
      encode(sha256(convert_to(jsonb_build_array(hash, model->'payload', normalized_address)::text, 'UTF8')), 'hex') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  total := (model#>>'{pricing,total,amount}')::bigint;
  currency := model#>>'{pricing,total,currency}';
  if total is null or total <= 0 or total > 9007199254740991 or currency is null or currency !~ '^[A-Z]{3}$' then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;

  select * into booking from public.bookings b where b.tenant_id = session_row.tenant_id and b.id = request_row.booking_id for update;
  if not found or booking.state not in ('draft', 'confirmed')
     or booking.idempotency_key is distinct from 'paid-journey:detailing-fulfillment:' || hash
     or booking.selection is distinct from model->'selection' or booking.pricing is distinct from model->'pricing'
     or booking.slot_start is distinct from start_at or booking.slot_end is distinct from (model#>>'{slot,end}')::timestamptz
     or booking.address is distinct from normalized_address
     or not exists (select 1 from public.customers c where c.tenant_id = booking.tenant_id and c.id = booking.customer_id
                     and c.email = customer->>'email') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:' || booking.tenant_id::text || ':' ||
                                                session_row.service_id::text, 0));
  select * into hold from public.capacity_holds h where h.booking_id = booking.id for update;
  fresh := booking.state = 'draft';
  if not found or (hold.tenant_id, hold.service_id, hold.slot_start, hold.slot_end) is distinct from
       (booking.tenant_id, session_row.service_id, booking.slot_start, booking.slot_end)
     or hold.group_id is not null or hold.group_generation is not null or not isfinite(hold.expires_at)
     or hold.expires_at > least(booking.slot_start, session_row.expires_at)
     or (fresh and (hold.status <> 'active' or hold.expires_at <= clock_timestamp()))
     or (not fresh and hold.status <> 'consumed') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if session_row.expires_at <= clock_timestamp() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;

  intent := 'staging_detailing_fulfillment:' || booking.id::text;
  if fresh then
    if payment_count <> 0 or booking.payment_id is not null then raise exception 'CONFLICT' using errcode = '40001'; end if;
    insert into public.payments (tenant_id, booking_id, provider, provider_intent_id, state, amount, currency)
    values (booking.tenant_id, booking.id, 'staging_mock', intent, 'succeeded', total, currency) returning * into payment;
    insert into lumin.detailing_fulfillment_confirmation_permits
      (booking_id, transaction_id, hold_id, payment_id, tenant_id, service_id, slot_start, slot_end)
    values (booking.id, pg_current_xact_id(), hold.id, payment.id, booking.tenant_id,
            session_row.service_id, hold.slot_start, hold.slot_end);
  elsif payment_count <> 1 or payment.id is distinct from booking.payment_id or payment.tenant_id <> booking.tenant_id
     or payment.provider <> 'staging_mock' or payment.provider_intent_id <> intent or payment.state <> 'succeeded'
     or payment.amount <> total or payment.currency <> currency or payment.source_scope_id is not null or payment.attempt_id is not null
     or exists (select 1 from public.refunds r where r.tenant_id = booking.tenant_id
                 and (r.booking_id = booking.id or r.payment_id = payment.id)) then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;

  -- This unchanged authority consumes the hold, confirms and enqueues exactly once.
  confirmation := payment_internal.confirm_scoped_payment(payment.id);
  if confirmation->>'bookingId' is distinct from booking.id::text or confirmation->>'paymentId' is distinct from payment.id::text
     or confirmation->>'state' is distinct from 'confirmed' or confirmation->'replayed' is distinct from to_jsonb(not fresh)
     or exists (select 1 from lumin.detailing_fulfillment_confirmation_permits p where p.booking_id = booking.id)
     or (fresh and hold.expires_at <= clock_timestamp()) then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if public.read_detailing_location_address_requirement(hash, customer_origin, approved_origins, choice->>'locationId')
       is distinct from requirement or session_row.expires_at <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return confirmation || jsonb_build_object(
    'schemaVersion', 2, 'versionId', session_row.version_id, 'installationId', session_row.installation_id,
    'serviceId', session_row.service_id, 'holdId', hold.id, 'reference', booking.reference, 'slot', model->'slot',
    'provider', 'staging_mock', 'simulated', true, 'realPayment', false, 'productionMoney', false,
    'total', model#>'{pricing,total}'
  );
end;
$$;

revoke all on function public.pay_detailing_fulfillment_mock(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.pay_detailing_fulfillment_mock(text, text, jsonb, text, jsonb, jsonb, timestamptz, jsonb)
  to service_role;
commit;
