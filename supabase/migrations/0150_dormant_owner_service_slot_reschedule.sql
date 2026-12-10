-- Dormant server-only transfer for confirmed ordinary simple staging service bookings.
-- The normal reservation/consumption path remains the sole capacity authority.
begin;

create table public.service_booking_reschedules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  booking_id uuid not null,
  service_id uuid not null,
  schedule_revision bigint not null check (schedule_revision between 1 and 9007199254740991),
  actor_id uuid not null,
  original_start timestamptz not null,
  original_end timestamptz not null,
  destination_start timestamptz not null,
  destination_end timestamptz not null,
  rescheduled_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, booking_id, schedule_revision),
  foreign key (tenant_id, booking_id) references public.bookings(tenant_id, id),
  foreign key (tenant_id, service_id) references public.services(tenant_id, id),
  check (original_start < original_end and destination_start < destination_end and original_start <> destination_start)
);
alter table public.service_booking_reschedules enable row level security;
alter table public.service_booking_reschedules force row level security;
revoke all on public.service_booking_reschedules from public, anon, authenticated, service_role;
create trigger service_booking_reschedules_immutable before update or delete on public.service_booking_reschedules
  for each row execute function lumin.reject_flow_version_mutation();

create function lumin.reschedule_owner_service_slot(
  p_actor uuid, p_tenant uuid, p_booking uuid, p_expected_revision bigint,
  p_expected_start timestamptz, p_expected_end timestamptz,
  p_target_start timestamptz, p_target_end timestamptz, p_schedule_capacity integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  b public.bookings;
  h public.capacity_holds;
  event public.service_booking_reschedules;
  service_id uuid;
  current_revision bigint;
  granted record;
  iso constant text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
begin
  if p_actor is null or p_tenant is null or p_booking is null
     or p_expected_revision is null or p_expected_revision not between 0 and 9007199254740990
     or p_expected_start is null or p_expected_end is null or p_target_start is null or p_target_end is null
     or not isfinite(p_expected_start) or not isfinite(p_expected_end) or not isfinite(p_target_start) or not isfinite(p_target_end)
     or p_expected_end <= p_expected_start or p_target_end <= p_target_start or p_expected_start = p_target_start
     or p_schedule_capacity is null or p_schedule_capacity < 1 then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  perform lumin.group_prefix(false);
  lock table public.service_resources, public.services, public.availability_rules, public.availability_overrides,
    public.scheduling_policies, public.refunds in share mode;
  perform lumin.flow_actor(p_actor, p_tenant, true);
  select * into b from public.bookings where id = p_booking and tenant_id = p_tenant for update;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  if b.state <> 'confirmed' or (b.slot_start,b.slot_end) is distinct from (p_expected_start,p_expected_end)
     or b.slot_start <= clock_timestamp() or p_target_start <= clock_timestamp() then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;

  -- The booking row lock serializes moves and anchors this monotonic ledger
  -- revision even when the exact same times recur after a round trip.
  select coalesce(max(m.schedule_revision),0) into current_revision
    from public.service_booking_reschedules m
    where m.tenant_id=p_tenant and m.booking_id=b.id;
  if current_revision <> p_expected_revision then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;

  service_id := lumin.booking_service_id(b.selection);
  if service_id is null or b.selection is distinct from jsonb_build_object('serviceId',service_id)
     or not exists (select 1 from public.services s where s.tenant_id=p_tenant and s.id=service_id and s.active
       and s.archetype='simple' and s.rental is null and p_target_end-p_target_start=make_interval(mins=>s.duration_minutes)
       and b.slot_end-b.slot_start=make_interval(mins=>s.duration_minutes))
     or public.owner_booking_cancellation_eligibility(p_actor,p_tenant,p_booking) is not true
     or exists (select 1 from public.flow_requests r where r.booking_id=b.id)
     or exists (select 1 from public.mode_flow_requests r where r.booking_id=b.id)
     or exists (select 1 from public.paid_journey_requests r where r.booking_id=b.id)
     or exists (select 1 from public.paid_journey_customer_field_requests r where r.booking_id=b.id)
     or exists (select 1 from public.detailing_request_receipts r where r.booking_id=b.id)
     or exists (select 1 from public.detailing_fulfillment_requests r where r.booking_id=b.id)
     or not exists (select 1 from public.payments p where p.id=b.payment_id and p.booking_id=b.id and p.tenant_id=b.tenant_id
       and p.provider='staging_mock' and p.provider_intent_id='staging_mock:'||b.id::text and p.state='succeeded')
     or exists (select 1 from public.payments p where p.booking_id=b.id and p.id<>b.payment_id)
     or exists (select 1 from public.refunds r where r.booking_id=b.id or r.payment_id=b.payment_id) then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;

  -- The ordinary hold writer uses this same tenant/service lock for every interval.
  perform pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||p_tenant::text||':'||service_id::text,0));
  if b.slot_start <= clock_timestamp() or p_target_start <= clock_timestamp() then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  select * into h from public.capacity_holds where booking_id=b.id for update;
  if not found or h.status<>'consumed' or h.group_id is not null
     or (h.tenant_id,h.service_id,h.slot_start,h.slot_end) is distinct from (b.tenant_id,service_id,b.slot_start,b.slot_end) then
    raise exception 'UNSUPPORTED_CONFIG' using errcode = '0A000';
  end if;

  -- Make the one row eligible for the canonical reservation function's check.
  -- Nothing outside this transaction can see the intermediate state. If the
  -- destination is unavailable the exception restores the entire original row.
  update public.capacity_holds set status='released' where id=h.id;
  select * into granted from public.reserve_capacity(p_tenant,service_id,p_target_start,p_target_end,b.id,p_schedule_capacity,interval '5 minutes');
  if granted.result is distinct from 'GRANTED' or granted.hold_id is distinct from h.id or granted.hold_status is distinct from 'active'
     or lumin.consume_hold(b.id) is not true or p_target_start <= clock_timestamp() then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  -- The existing 0095 backstop requires the new exact consumed hold.
  update public.bookings set slot_start=p_target_start,slot_end=p_target_end where id=b.id and tenant_id=b.tenant_id;
  insert into public.service_booking_reschedules(tenant_id,booking_id,service_id,schedule_revision,actor_id,original_start,original_end,destination_start,destination_end)
    values(p_tenant,b.id,service_id,current_revision+1,p_actor,b.slot_start,b.slot_end,p_target_start,p_target_end)
    returning * into event;

  return jsonb_build_object('schemaVersion',1,'tenantId',p_tenant,'bookingId',b.id,'serviceId',service_id,'state','confirmed',
    'originalSlot',jsonb_build_object('start',to_char(event.original_start at time zone 'UTC',iso),'end',to_char(event.original_end at time zone 'UTC',iso)),
    'slot',jsonb_build_object('start',to_char(event.destination_start at time zone 'UTC',iso),'end',to_char(event.destination_end at time zone 'UTC',iso)),
    'scheduleRevision',event.schedule_revision,'rescheduledAt',to_char(event.rescheduled_at at time zone 'UTC',iso));
end;
$$;

revoke all on function lumin.reschedule_owner_service_slot(uuid,uuid,uuid,bigint,timestamptz,timestamptz,timestamptz,timestamptz,integer)
  from public, anon, authenticated, service_role;
grant execute on function lumin.reschedule_owner_service_slot(uuid,uuid,uuid,bigint,timestamptz,timestamptz,timestamptz,timestamptz,integer)
  to service_role;

commit;