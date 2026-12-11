-- Read immutable schedule changes for the active owner and exact booking.
begin;

create function lumin.owner_booking_schedule_activity(p_actor uuid, p_tenant uuid, p_booking uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  result jsonb;
  iso constant text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;

  perform lumin.flow_actor(p_actor, p_tenant, true);
  perform 1 from public.bookings where tenant_id = p_tenant and id = p_booking for share;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;

  with recent as (
    select schedule_revision, original_start, destination_start, rescheduled_at
    from public.service_booking_reschedules
    where tenant_id = p_tenant and booking_id = p_booking
    order by schedule_revision desc
    limit 26
  ), numbered as (
    select recent.*, row_number() over (order by schedule_revision desc) as position
    from recent
  )
  select jsonb_build_object(
    'schemaVersion', 1, 'tenantId', p_tenant, 'bookingId', p_booking,
    'events', coalesce(jsonb_agg(jsonb_build_object(
      'revision', schedule_revision,
      'previousStart', to_char(original_start at time zone 'UTC', iso),
      'newStart', to_char(destination_start at time zone 'UTC', iso),
      'recordedAt', to_char(rescheduled_at at time zone 'UTC', iso)
    ) order by schedule_revision desc) filter (where position <= 25), '[]'::jsonb),
    'hasOlderEvents', count(*) > 25
  )
  into result
  from numbered;
  return result;
end;
$$;

revoke all on function lumin.owner_booking_schedule_activity(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function lumin.owner_booking_schedule_activity(uuid,uuid,uuid) to service_role;

commit;
