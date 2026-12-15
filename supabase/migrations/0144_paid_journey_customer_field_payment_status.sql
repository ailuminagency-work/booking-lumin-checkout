-- Same-session V9 reconciliation. Only the existing writer can settle a payment.
begin;

create function public.read_paid_journey_customer_field_payment_status(p_hash text, p_origin text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  context jsonb;
  evidence jsonb;
begin
  context := public.resolve_paid_journey_customer_field_session(p_hash, p_origin);

  -- One snapshot of committed evidence. A concurrent or rolled-back write
  -- can yield unverified, never an assertion that it is safe to pay again.
  select jsonb_build_object(
      'schemaVersion', 2, 'status', 'confirmed',
      'installationId', r.installation_id, 'versionId', r.version_id, 'serviceId', r.service_id,
      'reference', b.reference, 'amount', p.amount, 'currency', p.currency, 'simulated', true)
    into evidence
    from public.paid_journey_customer_field_requests r
    join public.bookings b on b.id = r.booking_id and b.tenant_id = r.tenant_id
    join public.payments p on p.id = b.payment_id and p.booking_id = b.id and p.tenant_id = b.tenant_id
    join public.capacity_holds h on h.booking_id = b.id and h.tenant_id = b.tenant_id and h.service_id = r.service_id
    where r.token_hash = p_hash
      and row(r.tenant_id, r.flow_id, r.version_id, r.installation_id, r.service_id, r.publication_generation)
        = row((context->>'tenantId')::uuid, (context->>'flowId')::uuid, (context->>'versionId')::uuid,
              (context->>'installationId')::uuid, (context->>'serviceId')::uuid, (context->>'publicationGeneration')::bigint)
      and r.published_render = context->'render'
      and b.reference = 'LMN-' || upper(replace(b.id::text, '-', ''))
      and b.idempotency_key = 'paid-journey:fields:' || p_hash
      and b.state = 'confirmed'
      and b.selection = jsonb_build_object('serviceId', r.service_id)
      and b.slot_start = (r.canonical_payload->>'requestedStart')::timestamptz
      and b.slot_end = b.slot_start + make_interval(mins => (context#>>'{render,service,durationMinutes}')::integer)
      and b.pricing->'total' = context#>'{render,service,price}'
      and h.status = 'consumed' and h.group_id is null
      and h.slot_start = b.slot_start and h.slot_end = b.slot_end
      and p.state = 'succeeded' and p.provider = 'staging_mock'
      and p.provider_intent_id = 'staging_journey_fields:' || b.id::text
      and p.amount between 1 and 9007199254740991
      and jsonb_build_object('amount', p.amount, 'currency', p.currency) = context#>'{render,service,price}'
      and (select count(*) from public.payments additional where additional.booking_id = b.id) = 1
      and (select count(*) from public.booking_state_history history
           where history.booking_id = b.id and history.to_state = 'confirmed') = 1
      and not exists (select 1 from public.refunds refund where refund.booking_id = b.id or refund.payment_id = p.id);

  if (context->>'expiresAt')::timestamptz <= clock_timestamp() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce(evidence, jsonb_build_object('schemaVersion', 2, 'status', 'unverified'));
end;
$$;

revoke all on function public.read_paid_journey_customer_field_payment_status(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.read_paid_journey_customer_field_payment_status(text, text) to service_role;

commit;
