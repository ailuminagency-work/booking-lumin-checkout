-- A separate request-bound credential can read a test result after the original writer expires.
begin;

create table public.detailing_fulfillment_payment_recoveries (
  recovery_hash text primary key check (recovery_hash ~ '^[a-f0-9]{64}$'),
  session_hash text not null unique references public.detailing_fulfillment_requests (session_hash),
  hold_id uuid not null,
  expires_at timestamptz not null check (isfinite(expires_at)),
  check (recovery_hash <> session_hash)
);
alter table public.detailing_fulfillment_payment_recoveries enable row level security;
alter table public.detailing_fulfillment_payment_recoveries force row level security;
revoke all on table public.detailing_fulfillment_payment_recoveries from public, anon, authenticated, service_role;

create function public.prepare_detailing_fulfillment_payment_recovery(
  session_digest text, installation uuid, customer_origin text, approved_origins jsonb, recovery_digest text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  issued public.detailing_fulfillment_sessions;
  work jsonb;
  target_hold public.capacity_holds;
  retained public.detailing_fulfillment_payment_recoveries;
begin
  if session_digest is null or session_digest !~ '^[a-f0-9]{64}$'
     or recovery_digest is null or recovery_digest !~ '^[a-f0-9]{64}$'
     or session_digest = recovery_digest or installation is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  select * into issued from public.detailing_fulfillment_sessions s
  where s.token_hash = session_digest and s.installation_id = installation and s.origin = customer_origin
    and s.expires_at > clock_timestamp()
  for share;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;

  work := lumin.detailing_fulfillment_session_context(installation, customer_origin, approved_origins);
  if (issued.tenant_id, issued.flow_id, issued.version_id, issued.service_id) is distinct from
     ((work->>'tenantId')::uuid, (work->>'flowId')::uuid, (work->>'versionId')::uuid, (work->>'serviceId')::uuid) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select h.* into target_hold
  from public.detailing_fulfillment_requests r
  join public.bookings b on (b.tenant_id, b.id) = (r.tenant_id, r.booking_id)
  join public.capacity_holds h on (h.tenant_id, h.booking_id, h.service_id, h.slot_start, h.slot_end)
    = (b.tenant_id, b.id, issued.service_id, b.slot_start, b.slot_end)
  where r.session_hash = session_digest and r.tenant_id = issued.tenant_id
    and b.idempotency_key = 'paid-journey:detailing-fulfillment:' || session_digest
    and b.selection->>'serviceId' = issued.service_id::text and b.state = 'draft' and b.payment_id is null
    and h.status = 'active' and h.group_id is null and h.group_generation is null
    and h.expires_at > clock_timestamp() and h.expires_at <= least(b.slot_start, issued.expires_at)
    and not exists (select 1 from public.payments p where p.booking_id = b.id)
  for share of b, h;
  if not found or issued.expires_at <= clock_timestamp() then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;

  insert into public.detailing_fulfillment_payment_recoveries (recovery_hash, session_hash, hold_id, expires_at)
    values (recovery_digest, session_digest, target_hold.id, issued.expires_at + interval '30 minutes')
    on conflict (session_hash) do nothing;
  select * into strict retained from public.detailing_fulfillment_payment_recoveries r
  where r.session_hash = session_digest;
  if (retained.recovery_hash, retained.hold_id, retained.expires_at) is distinct from
     (recovery_digest, target_hold.id, issued.expires_at + interval '30 minutes') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if least(issued.expires_at, target_hold.expires_at) <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object('schemaVersion', 2, 'installationId', issued.installation_id,
    'versionId', issued.version_id, 'serviceId', issued.service_id,
    'sessionExpiresAt', to_char(issued.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt', to_char(retained.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end;
$$;

create function public.read_detailing_fulfillment_payment_recovery(
  recovery_digest text, installation uuid, customer_origin text, approved_origins jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  issued public.detailing_fulfillment_sessions;
  retained public.detailing_fulfillment_payment_recoveries;
  work jsonb;
  evidence jsonb;
begin
  if recovery_digest is null or recovery_digest !~ '^[a-f0-9]{64}$' or installation is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  select * into retained from public.detailing_fulfillment_payment_recoveries r
  where r.recovery_hash = recovery_digest and r.expires_at > clock_timestamp();
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  select * into issued from public.detailing_fulfillment_sessions s
  where s.token_hash = retained.session_hash and s.installation_id = installation and s.origin = customer_origin
    and retained.expires_at = s.expires_at + interval '30 minutes';
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;

  -- Resolve the still-published policy and current tenant without using the expired writer token.
  work := lumin.detailing_fulfillment_session_context(installation, customer_origin, approved_origins);
  if (issued.tenant_id, issued.flow_id, issued.version_id, issued.service_id) is distinct from
     ((work->>'tenantId')::uuid, (work->>'flowId')::uuid, (work->>'versionId')::uuid, (work->>'serviceId')::uuid) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select jsonb_build_object('schemaVersion', 2, 'status', 'confirmed', 'simulated', true,
      'installationId', issued.installation_id, 'versionId', issued.version_id, 'serviceId', issued.service_id,
      'reference', b.reference, 'total', b.pricing->'total',
      'slot', jsonb_build_object(
        'start', to_char(b.slot_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'end', to_char(b.slot_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
    into evidence
    from public.detailing_fulfillment_requests r
    join public.bookings b on (b.tenant_id, b.id) = (r.tenant_id, r.booking_id)
    join public.payments p on (p.tenant_id, p.booking_id, p.id) = (b.tenant_id, b.id, b.payment_id)
    join public.capacity_holds h on (h.tenant_id, h.booking_id, h.service_id, h.slot_start, h.slot_end)
      = (b.tenant_id, b.id, issued.service_id, b.slot_start, b.slot_end)
    where r.session_hash = issued.token_hash and r.tenant_id = issued.tenant_id
      and h.id = retained.hold_id and h.status = 'consumed' and h.group_id is null and h.group_generation is null
      and b.idempotency_key = 'paid-journey:detailing-fulfillment:' || issued.token_hash
      and b.reference collate "C" ~ '^LMN-[A-Z0-9]{6,32}$'
      and b.state = 'confirmed' and b.selection->>'serviceId' = issued.service_id::text
      and p.provider = 'staging_mock' and p.state = 'succeeded'
      and p.provider_intent_id = 'staging_detailing_fulfillment:' || b.id::text
      and p.source_scope_id is null and p.attempt_id is null
      and p.amount between 1 and 9007199254740991
      and b.pricing->'total' = jsonb_build_object('amount', p.amount, 'currency', p.currency)
      and (select count(*) from public.payments other where other.booking_id = b.id) = 1
      and (select count(*) from public.booking_state_history history
           where history.booking_id = b.id and history.to_state = 'confirmed') = 1
      and not exists (select 1 from public.refunds refund where refund.booking_id = b.id or refund.payment_id = p.id);

  if retained.expires_at <= clock_timestamp() then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  return coalesce(evidence, jsonb_build_object('schemaVersion', 2, 'status', 'unverified'));
end;
$$;

revoke all on function public.prepare_detailing_fulfillment_payment_recovery(text, uuid, text, jsonb, text),
  public.read_detailing_fulfillment_payment_recovery(text, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.prepare_detailing_fulfillment_payment_recovery(text, uuid, text, jsonb, text),
  public.read_detailing_fulfillment_payment_recovery(text, uuid, text, jsonb) to service_role;

commit;
