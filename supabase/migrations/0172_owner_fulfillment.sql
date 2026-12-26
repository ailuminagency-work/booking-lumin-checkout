-- Owner operations on committed website bookings. The price, selection, quote,
-- customer and payment are immutable. All allocation changes happen inside the
-- same transaction as the owner revision, activity and booking state trigger.
begin;

-- The published operating mode distinguishes equipment currently checked
-- out from a guest checked in to an ordinary tour. A later catalog edit
-- must not change whether an outstanding rental still occupies its unit.
create view lumin.units_in_use with (security_invoker=true) as
  select a.tenant_id,a.booking_id,a.service_id,a.resource_id,a.units,a.starts_at,a.ends_at,a.occupied_end
  from lumin.website_allocations a
    join lumin.owner_fulfillment f using(tenant_id,booking_id)
  where f.phase='IN_USE' or (f.phase='CHECKED_IN' and exists(
    select from public.website_installations i
      join public.owner_journey_versions v using(tenant_id,flow_id,version_id)
      where i.tenant_id=a.tenant_id and i.id=a.site_id and i.version_id=a.version_id
        and v.contract->>'mode'='DATE_RANGE_RESOURCE'));
revoke all on lumin.units_in_use from public,anon,authenticated,service_role;

-- When the return is overdue, the next free instant is unknown. Keep the
-- existing calendar projection and add an assignment for the uncovered tail
-- of this request. After return, the actual occupied end takes precedence over
-- the scheduled end, without changing the customer's booked interval.
alter function lumin.calendar_occupancy(uuid,timestamptz,timestamptz,timestamptz)
  rename to scheduled_calendar_occupancy;
create function lumin.calendar_occupancy(p_tenant uuid,p_now timestamptz,p_from timestamptz,p_to timestamptz)
returns table(event_id text,kind text,service_id uuid,resource_id uuid,booking_id uuid,quantity integer,
  starts_at timestamptz,ends_at timestamptz,occupied_start timestamptz,occupied_end timestamptz,label text)
language sql stable set search_path=pg_catalog as $$
  select e.event_id,e.kind,e.service_id,e.resource_id,e.booking_id,e.quantity,
    e.starts_at,coalesce(f.return_at,f.turnaround_until-(a.occupied_end-a.ends_at),e.ends_at),
    e.occupied_start,coalesce(f.turnaround_until,e.occupied_end),e.label
  from lumin.scheduled_calendar_occupancy(p_tenant,p_now,p_from,p_to) e
  left join lumin.owner_fulfillment f on f.tenant_id=p_tenant and f.booking_id=e.booking_id
    and f.turnaround_until is not null and e.kind='completed'
  left join lumin.website_allocations a on a.tenant_id=p_tenant and a.booking_id=f.booking_id
  union all
  select 'overdue:'||a.booking_id,'assignment',a.service_id,a.resource_id,a.booking_id,a.units,
    a.occupied_end,p_to,a.occupied_end,p_to,'Return overdue · '||left(r.name,200)
  from lumin.units_in_use a
    join public.resources r on r.tenant_id=p_tenant and r.id=a.resource_id
  where a.tenant_id=p_tenant and a.ends_at<=p_now and a.occupied_end<p_to
$$;
revoke all on function lumin.calendar_occupancy(uuid,timestamptz,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

-- Enforce the same rule on allocation and confirmation after the advertised
-- return time, including a hold acquired before the earlier rental ran late.
create function lumin.guard_overdue_resource() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists(select from lumin.units_in_use a
      where a.tenant_id=new.tenant_id and a.resource_id=new.resource_id
        and a.booking_id<>new.booking_id
        and a.ends_at<=clock_timestamp() and new.slot_end>a.occupied_end)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.guard_overdue_resource() from public,anon,authenticated,service_role;
create trigger guard_overdue_resource before insert or update on public.resource_reservations
  for each row when (new.status in ('held','consumed')) execute function lumin.guard_overdue_resource();

-- Inventory normally protects a consumed unit until its scheduled release.
-- An overdue vehicle remains assigned until the return is actually recorded.
create function lumin.guard_in_use_inventory() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists(select from lumin.units_in_use a where a.tenant_id=old.tenant_id and a.resource_id=old.id)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.guard_in_use_inventory() from public,anon,authenticated,service_role;
create trigger guard_in_use_inventory before update of active,capacity,kind,inventory on public.resources
  for each row when ((old.active,old.capacity,old.kind,old.inventory)
    is distinct from (new.active,new.capacity,new.kind,new.inventory))
  execute function lumin.guard_in_use_inventory();

-- A generic booking-state writer cannot release an allocation or skip an
-- in-progress job. Website cancellations and completions must use the same
-- compare-and-set transition as the fulfillment record.
create function lumin.require_website_fulfillment() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists(select from lumin.website_allocations x where x.booking_id=old.id)
     and not exists(select from lumin.owner_fulfillment f
        where f.tenant_id=old.tenant_id and f.booking_id=old.id
          and case when new.state='cancelled' then f.phase='CANCELLED'
                   else f.phase in ('COMPLETED','RETURNED') end)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.require_website_fulfillment() from public,anon,authenticated,service_role;
create trigger require_website_fulfillment before update of state on public.bookings
  for each row when (old.state='confirmed' and new.state in ('cancelled','completed'))
  execute function lumin.require_website_fulfillment();

-- The API validates the current calendar grid, price and duration using the
-- same engines as acquisition. Recheck the actual occupied interval, eligible
-- units and competing claims under the service, tenant and resource locks.
create function lumin.move_website_allocation(x lumin.website_allocations,s public.services,zone text,
  op text,candidate jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare
  starts timestamptz:=(candidate->>'start')::timestamptz;
  ends timestamptz:=(candidate->>'end')::timestamptz;
  chosen_unit uuid:=(candidate->>'resourceId')::uuid;
  rental boolean:=s.inventory->>'mode'='DATE_RANGE_RESOURCE';
  pooled boolean:=s.inventory->>'categoryId' is not null;
  cal public.owner_calendar_scopes;
  r public.resources;
  occupied_from timestamptz;
  occupied_to timestamptz;
  stamp timestamptz:=clock_timestamp();
  service_units bigint;
  resource_units bigint;
  schedules jsonb;
begin
  if starts is null or ends is null or not isfinite(starts) or not isfinite(ends)
    or starts<=stamp or ends<=starts or ends-starts>interval '365 days'
    or starts<>date_trunc('minute',starts) or ends<>date_trunc('minute',ends)
    or (x.resource_id is null)<>(chosen_unit is null)
    or (starts,ends,chosen_unit) is not distinct from (x.starts_at,x.ends_at,x.resource_id)
    or (op='reschedule' and ends-starts<>x.ends_at-x.starts_at)
    or (op='extend' and (not rental or starts<>x.starts_at or ends<=x.ends_at
      or chosen_unit is distinct from x.resource_id))
    or s.inventory->>'active' is distinct from 'true'
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if rental and (mod(extract(epoch from ends-starts),60*(s.rental->>'periodMinutes')::integer)<>0
     or extract(epoch from ends-starts)/(60*(s.rental->>'periodMinutes')::integer)
        not between (s.rental->>'minPeriods')::integer and (s.rental->>'maxPeriods')::integer)
  then raise exception 'CONFLICT' using errcode='40001'; end if;

  select * into cal from public.owner_calendar_scopes
    where tenant_id=x.tenant_id and scope='service' and target_id=s.id for share;
  if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
  if chosen_unit is not null then
    select * into r from public.resources
      where tenant_id=x.tenant_id and id=chosen_unit and active and capacity>=x.units for share;
    if not found or r.inventory is null
      or (s.inventory->>'locationId' is not null and s.inventory->>'locationId' is distinct from r.inventory->>'locationId')
      or (r.inventory->>'locationId' is not null and not exists(select from public.locations l
        where l.tenant_id=x.tenant_id and l.id::text=r.inventory->>'locationId' and l.active))
      or (pooled and (s.inventory->>'categoryId' is distinct from r.inventory->>'categoryId'
        or not exists(select from public.inventory_categories k where k.tenant_id=x.tenant_id
           and k.id::text=s.inventory->>'categoryId' and k.active)))
      or (not pooled and not exists(select from public.service_resources sr
          where sr.tenant_id=x.tenant_id and sr.service_id=s.id and sr.resource_id=chosen_unit and sr.quantity_required=1))
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  occupied_from:=starts-make_interval(mins=>cal.prep_minutes+cal.travel_minutes);
  occupied_to:=ends+make_interval(mins=>cal.cleanup_minutes+cal.travel_minutes+
    greatest((s.inventory->>'turnaroundMinutes')::int,(r.inventory->>'turnaroundMinutes')::int,0));
  schedules:=lumin.calendar_schedules(x.tenant_id);
  if (candidate->>'occupiedStart')::timestamptz is distinct from occupied_from
    or (candidate->>'occupiedEnd')::timestamptz is distinct from occupied_to
    or occupied_from<stamp
    or not exists(select from jsonb_array_elements(schedules) where value->>'scope'='business')
    or exists(select from jsonb_array_elements(schedules)
      where (value->>'scope'='business' or value->>'scope'='service' and value->>'targetId'=s.id::text
          or value->>'scope'='resource' and value->>'targetId'=chosen_unit::text)
        and not lumin.calendar_hours_cover(value,zone,case when rental then starts else occupied_from end,
          case when rental then ends else occupied_to end,rental))
    or exists(select from public.owner_calendar_blocks where tenant_id=x.tenant_id
      and starts_at<occupied_to and ends_at>occupied_from and
      (scope='business' or scope='service' and target_id=s.id or scope='resource' and target_id=chosen_unit))
  then raise exception 'CONFLICT' using errcode='40001'; end if;

  -- Mirror calendar-allocation.ts. Missing unit assignments on older bookings
  -- must still consume capacity. Exclude only this booking's existing claim.
  with hits as (
    select o.* from lumin.calendar_occupancy(x.tenant_id,stamp,occupied_from,occupied_to) o
      where o.booking_id is distinct from x.booking_id and o.kind<>'cancelled'
        and o.occupied_start<occupied_to and o.occupied_end>occupied_from
  )
  select coalesce(sum(coalesce(nullif(h.quantity,0),cal.capacity))
      filter(where h.resource_id is null and h.service_id=s.id),0),
    coalesce(sum(coalesce(nullif(h.quantity,0),r.capacity)) filter(where h.resource_id=chosen_unit or
      (chosen_unit is not null and h.resource_id is null
        and not exists(select from public.resource_reservations rr where rr.tenant_id=x.tenant_id
          and rr.booking_id=h.booking_id and (rr.status='consumed' or rr.status='held' and rr.expires_at>stamp))
        and exists(select from lumin.calendar_units(x.tenant_id,h.service_id,h.booking_id,stamp) u
          where u.unit_id=chosen_unit))),0)
    into service_units,resource_units from hits h;
  if (not rental and service_units+x.units>case when s.inventory->>'mode'='SCHEDULED_CAPACITY'
        then least(cal.capacity,(s.inventory->>'capacity')::int) else cal.capacity end)
    or (chosen_unit is not null and resource_units+x.units>r.capacity)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  -- Extending a positive per-period rate would require a new payment.
  if op='extend' and s.rental->>'pricePerPeriod' is distinct from '0'
  then raise exception 'CONFLICT' using errcode='40001'; end if;

  -- Neither release nor recreate the paid claims. 0031 still enforces
  -- exclusivity and 0095/0169 check the revised receipt on the final write.
  update public.capacity_holds set slot_start=starts,slot_end=ends
    where tenant_id=x.tenant_id and id=x.hold_id and booking_id=x.booking_id and status='consumed';
  update public.resource_reservations set slot_start=occupied_from,slot_end=occupied_to,resource_id=chosen_unit
    where tenant_id=x.tenant_id and id=x.reservation_id and booking_id=x.booking_id and status='consumed';
  update lumin.website_allocations set starts_at=starts,ends_at=ends,resource_id=chosen_unit,
    occupied_start=occupied_from,occupied_end=occupied_to
    where tenant_id=x.tenant_id and booking_id=x.booking_id;
  update public.bookings set slot_start=starts,slot_end=ends
    where tenant_id=x.tenant_id and id=x.booking_id and state='confirmed';
  if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
end $$;
revoke all on function lumin.move_website_allocation(lumin.website_allocations,public.services,text,text,jsonb)
  from public,anon,authenticated,service_role;

create function public.apply_owner_fulfillment(actor uuid,t uuid,bid uuid,expected_revision integer,command jsonb)
returns void language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  x lumin.website_allocations;
  f lumin.owner_fulfillment;
  s public.services;
  b public.bookings;
  r public.resources;
  zone text;
  op text:=command->>'action';
  mode text;
  mobile boolean;
  chosen uuid;
  at_time timestamptz;
  stamp timestamptz;
  reading integer;
  details jsonb;
  new_state text;
  blocked_pickup boolean;
begin
  if actor is null or t is null or bid is null or expected_revision is null or op is null
    or jsonb_typeof(command) is distinct from 'object'
    or op not in ('arrive','dispatch','start','checkIn','complete','pickup','return','cancel','note','reschedule','extend')
    or (op='note' or command ? 'note') and (jsonb_typeof(command->'note') is distinct from 'string'
      or length(btrim(command->>'note')) not between 1 and 1000 or command->>'note' ~ '[[:cntrl:]]')
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;

  -- Repeat authorization and service/tenant locking even on direct RPC use.
  perform public.owner_operation_scope(actor,t,bid);
  if op in ('reschedule','cancel','extend') and exists(
    select from public.website_group_receipts g where g.tenant_id=t and bid=any(g.booking_ids))
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  select timezone into zone from public.tenants where id=t;
  select * into x from lumin.website_allocations where tenant_id=t and booking_id=bid for update;
  if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  select * into b from public.bookings where id=bid and tenant_id=t and payment_id=x.payment_id
    and customer_id=x.customer_id for update;
  if not found or (op<>'note' and b.state<>'confirmed')
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  select * into s from public.services where tenant_id=t and id=x.service_id for share;
  if not found or s.inventory is null then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  select v.contract->>'mode' into strict mode from public.owner_journey_versions v
    join public.website_installations i using(tenant_id,flow_id,version_id)
    where i.tenant_id=t and i.id=x.site_id and i.version_id=x.version_id;
  if op in ('reschedule','extend') and mode is distinct from s.inventory->>'mode'
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  mobile:=mode='CONFIGURABLE_PACKAGE' and x.answers_snapshot->>'location'='mobile';
  insert into lumin.owner_fulfillment(tenant_id,booking_id) values(t,bid) on conflict(booking_id) do nothing;
  select * into f from lumin.owner_fulfillment where tenant_id=t and booking_id=bid for update;
  if not found or f.revision<>expected_revision then raise exception 'CONFLICT' using errcode='40001'; end if;
  if op<>'note' then
    for chosen in select distinct u from unnest(array[x.resource_id,
        case when op in ('reschedule','extend') then (command->>'resourceId')::uuid end]) u
        where u is not null order by u
    loop
      perform pg_advisory_xact_lock(hashtextextended('lumin:resource-capacity:'||t||':'||chosen,0));
    end loop;
    perform 1 from public.capacity_holds where tenant_id=t and id=x.hold_id for update;
    perform 1 from public.resource_reservations where tenant_id=t and id=x.reservation_id for update;
    perform lumin.assert_website_allocation(b);
  end if;

  stamp:=clock_timestamp();
  -- If the previous driver still has this vehicle, a missed pickup must
  -- remain resolvable. Never allow cancellation of a rental in progress.
  -- One physical vehicle can also be assigned to a timed experience.
  -- The conflict follows the unit, regardless of the later offering mode.
  blocked_pickup:=x.starts_at<=stamp and exists(
    select from lumin.units_in_use prior
    where prior.tenant_id=t and prior.resource_id=x.resource_id and prior.starts_at<x.starts_at);
  details:=jsonb_strip_nulls(jsonb_build_object('note',btrim(command->>'note'),'fromPhase',f.phase));
  if op='note' then
    null; -- Persist in private history only, never in customer-facing notes.
  elsif op='cancel' and f.phase='UPCOMING' and (x.starts_at>stamp or blocked_pickup) then
    f.phase:='CANCELLED';
    new_state:='cancelled';
    update public.capacity_holds set status='released' where tenant_id=t and id=x.hold_id and status='consumed';
    update public.resource_reservations set status='released'
      where tenant_id=t and id=x.reservation_id and status='consumed';
  elsif op in ('reschedule','extend') and f.phase='UPCOMING' and (x.starts_at>stamp or op='reschedule' and blocked_pickup) then
    perform lumin.move_website_allocation(x,s,zone,op,command);
    details:=details||jsonb_build_object(
      'previous',jsonb_build_object('resourceId',x.resource_id,'start',x.starts_at,'end',x.ends_at,
        'occupiedStart',x.occupied_start,'occupiedEnd',x.occupied_end),
      'next',jsonb_build_object('resourceId',command->>'resourceId','start',command->>'start','end',command->>'end',
        'occupiedStart',command->>'occupiedStart','occupiedEnd',command->>'occupiedEnd'));
  elsif stamp<x.starts_at or blocked_pickup then
    raise exception 'CONFLICT' using errcode='40001';
  elsif op='dispatch' and f.phase='UPCOMING' and (mobile or mode='TIME_SLOT_SERVICE') then
    f.phase:='DISPATCHED';
  elsif op='arrive' and mode in ('CONFIGURABLE_PACKAGE','TIME_SLOT_SERVICE')
    and (f.phase='DISPATCHED' or f.phase='UPCOMING' and not mobile) then
    f.phase:='ARRIVED';
  elsif op='start' and mode in ('CONFIGURABLE_PACKAGE','TIME_SLOT_SERVICE')
    and f.phase in ('ARRIVED','DISPATCHED') then
    f.phase:='IN_SERVICE';
  elsif op='checkIn' and f.phase='UPCOMING' and (mode in ('EXCLUSIVE_RESOURCE_SLOT','SCHEDULED_CAPACITY')
    or (mode='DATE_RANGE_RESOURCE' and stamp<x.ends_at and not blocked_pickup and exists(
      select from public.resources u where u.tenant_id=t and u.id=x.resource_id and u.active
        and u.inventory->>'mode'='exclusive' and u.inventory->>'vehicle' is null))) then
    f.phase:='CHECKED_IN';
  elsif op='complete' and f.phase in ('CHECKED_IN','IN_SERVICE') then
    if mode='DATE_RANGE_RESOURCE' then
      -- Unmetered equipment returns use the time of explicit completion.
      at_time:=stamp;
      details:=details||jsonb_build_object('at',at_time,'resourceId',x.resource_id);
    end if;
    f.phase:='COMPLETED';
    new_state:='completed';
  elsif mode='DATE_RANGE_RESOURCE' and
    (op='pickup' and f.phase='UPCOMING' or op='return' and f.phase='IN_USE') then
    select * into r from public.resources where tenant_id=t and id=x.resource_id for update;
    if not found or r.inventory->>'mode' is distinct from 'exclusive'
      or r.inventory#>>'{vehicle,odometer}' is null
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    at_time:=(command->>'at')::timestamptz;
    reading:=(command->>'odometer')::integer;
    if at_time is null or not isfinite(at_time) or at_time>stamp or at_time<x.starts_at
      or jsonb_typeof(command->'odometer') is distinct from 'number' or reading not between 0 and 10000000
      or reading<(r.inventory#>>'{vehicle,odometer}')::integer
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    details:=details||jsonb_build_object('at',at_time,'odometer',reading,'resourceId',r.id);
    if op='pickup' then
      if not r.active or at_time>=x.ends_at or stamp>=x.ends_at
        or exists(select from lumin.units_in_use a where a.tenant_id=t and a.resource_id=r.id)
      then raise exception 'CONFLICT' using errcode='40001'; end if;
      f.maintenance_at:=lumin.vehicle_next_maintenance(t,r.id);
      if f.maintenance_at is not null and (command->>'maintenanceAt')::integer>f.maintenance_at
      then raise exception 'CONFLICT' using errcode='40001'; end if;
      f.maintenance_at:=coalesce((command->>'maintenanceAt')::integer,f.maintenance_at);
      if f.maintenance_at<=reading or f.maintenance_at>10000000 then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
      f.phase:='IN_USE';
      f.pickup_at:=at_time;
      f.start_odometer:=reading;
      details:=details||jsonb_build_object('maintenanceAt',f.maintenance_at);
    else
      if at_time<=f.pickup_at or reading<f.start_odometer then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
      f.phase:='RETURNED';
      new_state:='completed';
      f.return_at:=at_time;
      f.end_odometer:=reading;
      f.maintenance_due:=f.maintenance_at is not null and reading>=f.maintenance_at;
      details:=details||jsonb_build_object('tripMileage',reading-f.start_odometer,'maintenanceDue',f.maintenance_due);
    end if;
  else
    raise exception 'CONFLICT' using errcode='40001';
  end if;

  -- Both kinds of rental retain the booked buffer after actual handback.
  -- A late handback cannot overwrite another reservation.
  if new_state='completed' and mode='DATE_RANGE_RESOURCE' then
    f.turnaround_until:=at_time+(x.occupied_end-x.ends_at);
    if at_time is null or at_time<=x.starts_at or exists(
      select from public.resource_reservations rr where rr.tenant_id=t and rr.resource_id=x.resource_id
        and rr.booking_id<>bid and rr.slot_start<f.turnaround_until and rr.slot_end>x.occupied_start
        and (rr.status='consumed' or rr.status='held' and rr.expires_at>stamp))
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    update public.resource_reservations set slot_end=f.turnaround_until
      where tenant_id=t and id=x.reservation_id and status='consumed';
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
    details:=details||jsonb_build_object('turnaroundUntil',f.turnaround_until,'reservedUntil',x.occupied_end);
  end if;

  update lumin.owner_fulfillment set revision=f.revision+1,phase=f.phase,pickup_at=f.pickup_at,
    return_at=f.return_at,start_odometer=f.start_odometer,end_odometer=f.end_odometer,
    maintenance_at=f.maintenance_at,maintenance_due=f.maintenance_due,turnaround_until=f.turnaround_until
    where booking_id=bid and tenant_id=t and revision=expected_revision;
  if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
  if new_state is not null then
    update public.bookings set state=new_state where tenant_id=t and id=bid and state='confirmed';
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  if op='return' then
    -- Advance the Wave 3 inventory revision so a stale editor cannot undo
    -- mileage. Wave 4 still protects other outstanding assignments from an
    -- unexpected deactivation. Any conflict rolls back the whole return.
    insert into public.inventory_receipts(tenant_id,revision,actor_id,mutation_id,request_hash,action,object_id)
      select t,coalesce(max(revision),0)+1,actor,'vehicle-return-'||bid,
        sha256(convert_to(details::text,'UTF8')),'resource',r.id from public.inventory_receipts where tenant_id=t;
    update public.resources set inventory=jsonb_set(inventory,'{vehicle,odometer}',to_jsonb(reading))||
      jsonb_build_object('maintenance',f.maintenance_due or (inventory->>'maintenance')::boolean),
      active=active and not f.maintenance_due where tenant_id=t and id=r.id;
  end if;
  -- The history row and real outbox envelope are committed together. A
  -- private note cannot fan out into a guest update. No payment mutation.
  if new_state is not null then
    insert into public.audit_events(tenant_id,name,data) values(t,'booking.'||new_state,
      jsonb_build_object('bookingId',bid,'revision',f.revision+1));
  end if;
  if new_state is not null or op in ('reschedule','extend') then
    details:=details||jsonb_build_object('eventId',public.outbox_enqueue(t,bid,'booking.changed',gen_random_uuid()));
  end if;
  insert into lumin.operation_history(tenant_id,booking_id,actor_id,revision,action,details)
    values(t,bid,actor,f.revision+1,op,details||jsonb_build_object('toPhase',f.phase));
end $$;
revoke all on function public.apply_owner_fulfillment(uuid,uuid,uuid,integer,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.apply_owner_fulfillment(uuid,uuid,uuid,integer,jsonb) to service_role;

commit;
