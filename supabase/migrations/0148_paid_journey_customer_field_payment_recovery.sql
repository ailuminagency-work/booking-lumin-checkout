-- Bind a separate read-only credential to an existing V9 test-payment attempt.
-- The browser retains the raw recovery credential. PostgreSQL retains only its digest.
begin;

create table public.paid_journey_customer_field_payment_recoveries (
  recovery_hash text primary key check (recovery_hash ~ '^[0-9a-f]{64}$'),
  session_hash text not null unique references public.paid_journey_customer_field_requests(token_hash),
  expires_at timestamptz not null check (isfinite(expires_at)),
  check (recovery_hash <> session_hash)
);
alter table public.paid_journey_customer_field_payment_recoveries enable row level security;
alter table public.paid_journey_customer_field_payment_recoveries force row level security;
revoke all on public.paid_journey_customer_field_payment_recoveries from public, anon, authenticated, service_role;

create function public.prepare_paid_journey_customer_field_payment_recovery(
  p_session_hash text, p_installation uuid, p_origin text, p_recovery_hash text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  target jsonb;
  hold_expiry timestamptz;
  bound public.paid_journey_customer_field_payment_recoveries;
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$'
     or p_recovery_hash is null or p_recovery_hash !~ '^[0-9a-f]{64}$'
     or p_recovery_hash = p_session_hash or p_installation is null
     or not lumin.flow_origins_storage_valid(jsonb_build_array(p_origin)) then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  -- Reuse the active V9 owner-publication/session and exact unpaid draft authority.
  -- This locks the original booking but does not reserve capacity or settle anything.
  target := public.paid_journey_customer_field_hold_target(p_session_hash, p_origin);
  if (target->>'installationId')::uuid is distinct from p_installation then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select h.expires_at into hold_expiry
    from public.capacity_holds h
    where h.booking_id = (target->>'bookingId')::uuid
      and h.tenant_id = (target->>'tenantId')::uuid
      and h.service_id = (target->>'serviceId')::uuid
      and h.slot_start = (target#>>'{slot,start}')::timestamptz
      and h.slot_end = (target#>>'{slot,end}')::timestamptz
      and h.status = 'active' and h.group_id is null and isfinite(h.expires_at)
    for share;
  if not found or hold_expiry <= clock_timestamp() then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  -- Only the original digest can replay, with the original deadline. Another
  -- session cannot bind that digest to its own request.
  insert into public.paid_journey_customer_field_payment_recoveries(recovery_hash, session_hash, expires_at)
    values (p_recovery_hash, p_session_hash, (target->>'sessionExpiresAt')::timestamptz)
    on conflict (session_hash) do nothing;
  select * into bound
    from public.paid_journey_customer_field_payment_recoveries
    where session_hash = p_session_hash;
  if bound.recovery_hash is distinct from p_recovery_hash then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if least(bound.expires_at, hold_expiry) <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object('schemaVersion', 2, 'installationId', p_installation,
    'expiresAt', to_char(bound.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end;
$$;

create function public.read_paid_journey_customer_field_payment_recovery(
  p_recovery_hash text, p_installation uuid, p_origin text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  bound public.paid_journey_customer_field_payment_recoveries;
  evidence jsonb;
begin
  if p_recovery_hash is null or p_recovery_hash !~ '^[0-9a-f]{64}$'
     or p_installation is null or not lumin.flow_origins_storage_valid(jsonb_build_array(p_origin)) then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  select recovery.* into bound
    from public.paid_journey_customer_field_payment_recoveries recovery
    join public.paid_journey_customer_field_sessions s on s.token_hash = recovery.session_hash
    where recovery.recovery_hash = p_recovery_hash
      and s.installation_id = p_installation and s.origin = p_origin
      and recovery.expires_at = s.expires_at and recovery.expires_at > clock_timestamp();
  if not found then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  -- 0144 verifies current tenant, publication, service, origin, and the single
  -- committed simulated payment and confirmation. Readback does not rotate or extend a credential.
  evidence := public.read_paid_journey_customer_field_payment_status(bound.session_hash, p_origin);
  if bound.expires_at <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return evidence;
end;
$$;

revoke all on function public.prepare_paid_journey_customer_field_payment_recovery(text, uuid, text, text),
  public.read_paid_journey_customer_field_payment_recovery(text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.prepare_paid_journey_customer_field_payment_recovery(text, uuid, text, text),
  public.read_paid_journey_customer_field_payment_recovery(text, uuid, text) to service_role;

commit;