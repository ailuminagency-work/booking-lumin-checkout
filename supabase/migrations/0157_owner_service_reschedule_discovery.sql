-- Read the current authority for an ordinary confirmed service-slot move.
-- The independent reservation transfer still validates and locks the write.
begin;

create function public.owner_service_slot_reschedule_scope(p_actor uuid, p_tenant uuid, p_booking uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  booking public.bookings;
  service public.services;
  selected_service_id uuid;
  revision bigint;
  zone text;
  iso constant text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor, p_tenant, true);
  select * into booking from public.bookings where tenant_id = p_tenant and id = p_booking for share;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;

  selected_service_id := lumin.booking_service_id(booking.selection);
  if booking.state <> 'confirmed' or not isfinite(booking.slot_start) or not isfinite(booking.slot_end)
     or date_trunc('milliseconds', booking.slot_start) is distinct from booking.slot_start
     or date_trunc('milliseconds', booking.slot_end) is distinct from booking.slot_end
     or booking.slot_start <= clock_timestamp()
     or selected_service_id is null or booking.selection is distinct from jsonb_build_object('serviceId', selected_service_id)
     or public.owner_booking_cancellation_eligibility(p_actor, p_tenant, p_booking) is not true
     or exists (select 1 from public.flow_requests r where r.booking_id = p_booking)
     or exists (select 1 from public.mode_flow_requests r where r.booking_id = p_booking)
     or exists (select 1 from public.paid_journey_requests r where r.booking_id = p_booking)
     or exists (select 1 from public.paid_journey_customer_field_requests r where r.booking_id = p_booking)
     or exists (select 1 from public.detailing_request_receipts r where r.booking_id = p_booking)
     or exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id = p_booking)
     or not exists (
       select 1 from public.payments p where p.id = booking.payment_id and p.booking_id = p_booking
         and p.tenant_id = p_tenant and p.provider = 'staging_mock'
         and p.provider_intent_id = 'staging_mock:' || p_booking::text and p.state = 'succeeded'
     )
     or exists (select 1 from public.payments p where p.booking_id = p_booking and p.id <> booking.payment_id)
     or exists (select 1 from public.refunds r where r.booking_id = p_booking or r.payment_id = booking.payment_id)
     or not exists (
       select 1 from public.capacity_holds h where h.booking_id = p_booking and h.tenant_id = p_tenant
         and h.service_id = selected_service_id and h.group_id is null and h.status = 'consumed'
         and (h.slot_start, h.slot_end) = (booking.slot_start, booking.slot_end)
     ) then
    return null;
  end if;

  select s.* into service from public.services s where s.tenant_id = p_tenant and s.id = selected_service_id
    and s.active and s.archetype = 'simple' and s.rental is null
    and booking.slot_end - booking.slot_start = make_interval(mins => s.duration_minutes);
  if not found or not exists (
    select 1 from public.scheduling_policies p where p.tenant_id = p_tenant
      and (p.service_id = selected_service_id or p.service_id is null)
  ) then return null; end if;

  select coalesce(max(m.schedule_revision), 0) into revision
    from public.service_booking_reschedules m where m.tenant_id = p_tenant and m.booking_id = p_booking;
  if revision >= 9007199254740991 then return null; end if;
  select t.timezone into zone from public.tenants t where t.id = p_tenant;
  return jsonb_build_object(
    'tenantId', p_tenant, 'bookingId', p_booking, 'serviceId', selected_service_id,
    'scheduleRevision', revision, 'timezone', zone, 'durationMinutes', service.duration_minutes,
    'currentSlot', jsonb_build_object(
      'start', to_char(booking.slot_start at time zone 'UTC', iso),
      'end', to_char(booking.slot_end at time zone 'UTC', iso)
    )
  );
end;
$$;

revoke all on function public.owner_service_slot_reschedule_scope(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.owner_service_slot_reschedule_scope(uuid,uuid,uuid) to service_role;
commit;
