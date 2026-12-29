-- Owner-authored calendars for inventory configuration only. No publication,
-- payment permission or change to legacy offer scheduling.
begin;
-- 0004 service_id NULL is public and applies to ALL legacy services. Keep
-- business and unit windows private. For service schedules the existing
-- 0004 tables are authoritative for hours, grid, lead time and horizon.
create table public.owner_calendar_scopes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  scope text not null check(scope in ('business','service','resource')),
  target_id uuid, windows jsonb, special jsonb,
  capacity integer check(capacity between 1 and 100000),
  prep_minutes integer check(prep_minutes between 0 and 10080),
  cleanup_minutes integer check(cleanup_minutes between 0 and 10080),
  travel_minutes integer check(travel_minutes between 0 and 10080),
  unique nulls not distinct(tenant_id,scope,target_id),
  check((scope='business')=(target_id is null)),
  check(case when scope='service' then windows is null and special is null
      and num_nonnulls(capacity,prep_minutes,cleanup_minutes,travel_minutes)=4
    else windows is not null and special is not null
      and jsonb_typeof(windows)='array' and jsonb_array_length(windows)<=7
      and jsonb_typeof(special)='array' and jsonb_array_length(special)<=100
      and num_nonnulls(capacity,prep_minutes,cleanup_minutes,travel_minutes)=0 end)
);
create table public.owner_calendar_blocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  scope text not null check(scope in ('business','service','resource')),
  target_id uuid,kind text not null check(kind in ('closure','maintenance','unavailable')),
  starts_at timestamptz not null,ends_at timestamptz not null,
  label text not null check(length(btrim(label)) between 1 and 140),
  check((scope='business')=(target_id is null)),
  check((scope='resource')=(kind<>'closure')),
  check(isfinite(starts_at) and isfinite(ends_at) and starts_at<ends_at
    and date_trunc('minute',starts_at)=starts_at and date_trunc('minute',ends_at)=ends_at),
  unique nulls not distinct(tenant_id,scope,target_id,starts_at,ends_at)
);
create table public.owner_calendar_receipts (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  revision integer not null check(revision>0), actor_id uuid not null,
  mutation_id text not null check(mutation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_hash bytea not null check(octet_length(request_hash)=32),
  action text not null check(action in ('schedule','block','remove')),
  object_id uuid not null, target_id uuid, writer_tx bigint not null default txid_current(),
  primary key(tenant_id,revision), unique(tenant_id,mutation_id)
);
create index owner_calendar_tx on public.owner_calendar_receipts(tenant_id,writer_tx,target_id);
alter table public.owner_calendar_scopes enable row level security;
alter table public.owner_calendar_scopes force row level security;
alter table public.owner_calendar_blocks enable row level security;
alter table public.owner_calendar_blocks force row level security;
alter table public.owner_calendar_receipts enable row level security;
alter table public.owner_calendar_receipts force row level security;
revoke all on public.owner_calendar_scopes,public.owner_calendar_blocks,public.owner_calendar_receipts
  from public,anon,authenticated,service_role;

-- Preserve 0162's timezone guard even before the first service/resource.
create or replace function lumin.operating_timezone_locked(p_tenant uuid)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists(select from public.services where tenant_id=p_tenant)
    or exists(select from public.resources where tenant_id=p_tenant)
    or exists(select from public.availability_rules where tenant_id=p_tenant)
    or exists(select from public.availability_overrides where tenant_id=p_tenant)
    or exists(select from public.scheduling_policies where tenant_id=p_tenant)
    or exists(select from public.bookings where tenant_id=p_tenant)
    or exists(select from public.capacity_holds where tenant_id=p_tenant)
    or exists(select from public.resource_reservations where tenant_id=p_tenant)
    or exists(select from public.calendar_connections where tenant_id=p_tenant)
    or exists(select from public.flow_installations where tenant_id=p_tenant)
    or exists(select from public.owner_calendar_scopes where tenant_id=p_tenant)
    or exists(select from public.owner_calendar_blocks where tenant_id=p_tenant);
$$;
revoke all on function lumin.operating_timezone_locked(uuid) from public,anon,authenticated,service_role;

-- Keep legacy records usable. A new inventory service can only be scheduled
-- by an owner transaction carrying the current operation's private receipt.
create function lumin.guard_inventory_schedule() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
declare image jsonb; target uuid;
begin
  foreach image in array array[
    case when tg_op<>'INSERT' then to_jsonb(old) end,
    case when tg_op<>'DELETE' then to_jsonb(new) end
  ] loop
    target:=(image->>'service_id')::uuid;
    if target is not null and exists(select from public.services where id=target and inventory is not null)
      and not exists(select from public.owner_calendar_receipts where tenant_id=(image->>'tenant_id')::uuid
        and target_id=target and writer_tx=txid_current() and action='schedule')
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function lumin.guard_inventory_schedule() from public,anon,authenticated,service_role;
do $block$
declare tab text;
begin
  foreach tab in array array['availability_rules','availability_overrides','scheduling_policies'] loop
    execute format('create trigger guard_inventory_schedule before insert or update or delete on public.%I
      for each row execute function lumin.guard_inventory_schedule()',tab);
    execute format('create policy inventory_schedule_parent on public.%I as restrictive for select to authenticated
      using(service_id is null or exists(select from public.services s where s.id=service_id))',tab);
  end loop;
end $block$;

-- Changing the operating model of a scheduled service can silently change
-- the interpretation of its saved capacity. Keep the original binding.
create function lumin.guard_calendar_binding() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
  if old.inventory is not null and new.inventory->>'mode' is distinct from old.inventory->>'mode'
    and (exists(select from public.owner_calendar_scopes where tenant_id=old.tenant_id and scope='service' and target_id=old.id)
      or exists(select from public.owner_calendar_blocks where tenant_id=old.tenant_id and scope='service' and target_id=old.id))
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.guard_calendar_binding() from public,anon,authenticated,service_role;
create trigger guard_calendar_binding before update of inventory on public.services
  for each row execute function lumin.guard_calendar_binding();

-- An inventory service can inherit all weekly hours from the business. In
-- that case there are no 0004 rule rows for 0095 to identify as scheduled.
-- Require the identical consumed-hold evidence on this additional scope.
-- Rental services retain 0095's separate, exact resource-reservation guard.
create function lumin.guard_inherited_calendar_confirmation() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare sid uuid:=lumin.booking_service_id(new.selection);
begin
  if exists(select from public.owner_calendar_scopes c
       join public.services s on s.tenant_id=c.tenant_id and s.id=c.target_id
       where c.tenant_id=new.tenant_id and c.scope='service'
         and (sid is null or (c.target_id=sid and s.archetype<>'rental')))
    and (sid is null or not exists(select from public.capacity_holds h
       where h.tenant_id=new.tenant_id and h.booking_id=new.id and h.service_id=sid
         and h.slot_start=new.slot_start and h.slot_end=new.slot_end and h.status='consumed'))
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.guard_inherited_calendar_confirmation() from public,anon,authenticated,service_role;
create trigger guard_inherited_calendar_confirmation before insert or update on public.bookings
  for each row when (new.state='confirmed') execute function lumin.guard_inherited_calendar_confirmation();

create function lumin.calendar_schedules(p_tenant uuid) returns jsonb language sql stable
set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'scope',c.scope,'targetId',c.target_id,
    'windows',coalesce(c.windows,(select jsonb_agg(jsonb_build_object(
        'weekday',weekday,'startMinute',start_minute,'endMinute',end_minute) order by weekday)
      from public.availability_rules where tenant_id=p_tenant and service_id=c.target_id),'[]'::jsonb),
    'special',coalesce(c.special,(select jsonb_agg(jsonb_build_object(
        'date',date,'startMinute',start_minute,'endMinute',end_minute) order by date)
      from public.availability_overrides where tenant_id=p_tenant and service_id=c.target_id),'[]'::jsonb),
    'policy',case when c.scope='service' then jsonb_build_object(
      'leadTimeMinutes',p.lead_time_minutes,'horizonDays',p.horizon_days,
      'slotIntervalMinutes',p.slot_interval_minutes,'capacity',c.capacity,
      'prepMinutes',c.prep_minutes,'cleanupMinutes',c.cleanup_minutes,'travelMinutes',c.travel_minutes) end
  ) order by c.scope,c.target_id),'[]'::jsonb)
  from public.owner_calendar_scopes c left join public.scheduling_policies p
    on c.scope='service' and p.tenant_id=p_tenant and p.service_id=c.target_id
  where c.tenant_id=p_tenant
$$;
revoke all on function lumin.calendar_schedules(uuid) from public,anon,authenticated,service_role;

-- Older or partially fulfilled commitments may have only a service-level
-- claim. Until a unit is actually assigned, protect every matching unit
-- just as the allocation proof does. An expired hold is not an assignment.
create function lumin.calendar_units(p_tenant uuid,p_service uuid,p_booking uuid,p_now timestamptz)
returns table(unit_id uuid,turnaround integer,location_id uuid)
language sql stable set search_path=pg_catalog as $$
  with assigned as (
    select rr.resource_id from public.resource_reservations rr
    where rr.tenant_id=p_tenant and rr.booking_id=p_booking
      and (rr.status='consumed' or (rr.status='held' and rr.expires_at>p_now))
  )
  select r.id,(r.inventory->>'turnaroundMinutes')::int,(r.inventory->>'locationId')::uuid
  from public.resources r where r.tenant_id=p_tenant and (
    r.id in (select resource_id from assigned)
    or (not exists(select from assigned) and exists(
      select from public.services s where s.tenant_id=p_tenant and s.id=p_service and s.inventory is not null
        and (s.inventory->>'locationId' is null or r.inventory->>'locationId'=s.inventory->>'locationId')
        and (r.inventory->>'categoryId'=s.inventory->>'categoryId' or exists(
          select from public.service_resources sr where sr.tenant_id=p_tenant
            and sr.service_id=p_service and sr.resource_id=r.id)))))
$$;
revoke all on function lumin.calendar_units(uuid,uuid,uuid,timestamptz) from public,anon,authenticated,service_role;

-- One service consumer per booking. Capacity holds retain their exact 0095
-- visible interval. Allocation checks use expanded occupancy instead. Unit
-- reservations already contain the occupied interval and must not be padded
-- a second time. Do not serialize customer, address, payment or worker data.
create function lumin.calendar_occupancy(p_tenant uuid,p_now timestamptz,p_from timestamptz,p_to timestamptz)
returns table(event_id text,kind text,service_id uuid,resource_id uuid,booking_id uuid,quantity integer,
  starts_at timestamptz,ends_at timestamptz,occupied_start timestamptz,occupied_end timestamptz,label text)
language sql stable set search_path=pg_catalog as $$
  with events as (
    select 'hold:'||h.id as event_id,'held' as kind,h.service_id,b.id booking_id,
      h.slot_start,h.slot_end,b.selection#>>'{answers,guests,quantity}' guests
    from public.capacity_holds h join public.bookings b on b.tenant_id=p_tenant and b.id=h.booking_id
    where h.tenant_id=p_tenant and h.status='active' and h.expires_at>p_now
      and h.slot_start<p_to+interval '14 days' and h.slot_end>p_from-interval '21 days'
    union all
    select 'booking:'||b.id,case when b.state='pending_payment' then 'pending' else b.state end,
      lumin.planning_service_id(b.selection),b.id,b.slot_start,b.slot_end,b.selection#>>'{answers,guests,quantity}'
    from public.bookings b
    where b.tenant_id=p_tenant and b.state in ('confirmed','completed','pending_payment','cancelled')
      and b.slot_start<p_to+interval '14 days' and b.slot_end>p_from-interval '21 days'
      and (b.state='cancelled' or not exists(select from public.capacity_holds h where h.tenant_id=p_tenant
        and h.booking_id=b.id and h.status='active' and h.expires_at>p_now))
  )
  select e.event_id,e.kind,s.id,null::uuid,e.booking_id,
    case when s.inventory->>'mode'='SCHEDULED_CAPACITY' then
      case when e.guests ~ '^[1-9][0-9]{0,5}$' then e.guests::integer
        else greatest((s.inventory->>'capacity')::integer,c.capacity,1) end
      else 1 end,
    e.slot_start,e.slot_end,
    e.slot_start-make_interval(mins=>coalesce(c.prep_minutes+c.travel_minutes,0)),
    e.slot_end+make_interval(mins=>coalesce(c.cleanup_minutes+c.travel_minutes,0)+greatest(
      (s.inventory->>'turnaroundMinutes')::integer,0,
      (select max(turnaround) from lumin.calendar_units(p_tenant,s.id,e.booking_id,p_now)))),
    left(coalesce(s.name,'Booking'),200)
  from events e left join public.services s on s.id=e.service_id and s.tenant_id=p_tenant
    left join public.owner_calendar_scopes c on c.scope='service' and c.target_id=s.id and c.tenant_id=p_tenant
  union all
  select 'allocation:'||rr.id,case when rr.status='held' then 'held' else 'assignment' end,
    s.id,r.id,b.id,rr.quantity,rr.slot_start,rr.slot_end,rr.slot_start,rr.slot_end,left(r.name,200)
  from public.resource_reservations rr join public.resources r on r.id=rr.resource_id and r.tenant_id=p_tenant
    join public.bookings b on b.id=rr.booking_id and b.tenant_id=p_tenant
    left join public.services s on s.id=lumin.planning_service_id(b.selection) and s.tenant_id=p_tenant
  where rr.tenant_id=p_tenant and (rr.status='consumed' or (rr.status='held' and rr.expires_at>p_now))
    and rr.slot_start<p_to and rr.slot_end>p_from
  union all
  select 'crew:'||g.id||':'||g.generation,'job',g.service_id,null::uuid,g.booking_id,g.worker_count,
    g.requested_start,g.requested_end,g.occupied_start,g.occupied_end,'Crew reservation'
  from public.allocation_groups g where g.tenant_id=p_tenant and g.status='held' and g.expires_at>p_now
    and g.occupied_start<p_to and g.occupied_end>p_from
$$;
revoke all on function lumin.calendar_occupancy(uuid,timestamptz,timestamptz,timestamptz) from public,anon,authenticated,service_role;

-- Extend the Wave 3 reservation guard to service obligations still waiting
-- for an allocation. Do not block fixing a disabled unit or editing its name.
create function lumin.guard_calendar_assignment() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
declare instant timestamptz:=clock_timestamp();
begin
  if tg_table_name='resources' then
    if old.inventory is null or not (
        (old.active and not new.active) or old.capacity<>new.capacity or old.kind<>new.kind
        or old.inventory->'categoryId' is distinct from new.inventory->'categoryId'
        or old.inventory->'locationId' is distinct from new.inventory->'locationId'
        or old.inventory->'mode' is distinct from new.inventory->'mode'
        or old.inventory->'turnaroundMinutes' is distinct from new.inventory->'turnaroundMinutes')
    then return new; end if;
  elsif old.address is not distinct from new.address and old.location_type=new.location_type then
    return new;
  end if;
  if exists(select from lumin.calendar_occupancy(old.tenant_id,instant,instant,'infinity') o
    cross join lateral lumin.calendar_units(old.tenant_id,o.service_id,o.booking_id,instant) u
    where o.resource_id is null and o.kind in ('held','pending','confirmed') and o.occupied_end>instant
      and (case when tg_table_name='resources' then u.unit_id else u.location_id end)=old.id)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  return new;
end $$;
revoke all on function lumin.guard_calendar_assignment() from public,anon,authenticated,service_role;
create trigger guard_calendar_assignment before update of active,capacity,kind,inventory on public.resources
  for each row execute function lumin.guard_calendar_assignment();
create trigger guard_calendar_assignment before update of address,location_type on public.locations
  for each row execute function lumin.guard_calendar_assignment();

-- A narrowed schedule must not strand a held or confirmed reservation.
-- Date-range rental handovers must be inside hours. The intervening nights
-- are still protected from every dated closure and maintenance block.
create function lumin.calendar_hours_cover(s jsonb,zone text,first_at timestamptz,last_at timestamptz,rental boolean)
returns boolean language plpgsql stable set search_path=pg_catalog as $$
declare
  first_local timestamp:=first_at at time zone zone;
  last_local timestamp:=last_at at time zone zone;
  day date:=first_local::date;
  final_day date:=case when rental then last_local::date else (last_local-interval '1 microsecond')::date end;
  w jsonb;
begin
  if not isfinite(first_at) or not isfinite(last_at) or last_local<=first_local then return false; end if;
  while day<=final_day loop
    select value into w from jsonb_array_elements(s->'special') where (value->>'date')::date=day;
    if w is null then
      select value into w from jsonb_array_elements(s->'windows') where (value->>'weekday')::int=extract(dow from day);
    end if;
    if w is null then
      if s->>'scope'='business' or jsonb_array_length(s->'windows')>0 then return false; end if;
    elsif ((not rental or day=first_local::date)
          and greatest(first_local,day::timestamp)<day+make_interval(mins=>(w->>'startMinute')::integer))
       or ((not rental or day=final_day)
          and least(last_local,(day+1)::timestamp)>day+make_interval(mins=>(w->>'endMinute')::integer))
       or (rental and day=first_local::date and first_local>=day+make_interval(mins=>(w->>'endMinute')::integer))
       or (rental and day=final_day and last_local<day+make_interval(mins=>(w->>'startMinute')::integer))
    then return false; end if;
    day:=case when rental and day<final_day then final_day else day+1 end;
  end loop;
  return true;
end $$;
revoke all on function lumin.calendar_hours_cover(jsonb,text,timestamptz,timestamptz,boolean) from public,anon,authenticated,service_role;

create function lumin.calendar_commitments(p_tenant uuid,p_zone text,p_now timestamptz,op text,entry jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  target uuid:=(entry->>'targetId')::uuid;
  level text:=entry->>'scope';
  prior public.owner_calendar_scopes;
  e record;
begin
  select * into prior from public.owner_calendar_scopes c where c.tenant_id=p_tenant
    and c.scope=level and c.target_id is not distinct from target;
  for e in
    select o.*,s.inventory->>'mode'='DATE_RANGE_RESOURCE' as rental,b.slot_start,b.slot_end
    from lumin.calendar_occupancy(p_tenant,p_now,p_now,'infinity') o
      left join public.services s on s.tenant_id=p_tenant and s.id=o.service_id
      left join public.resources r on r.tenant_id=p_tenant and r.id=o.resource_id
      join public.bookings b on b.tenant_id=p_tenant and b.id=o.booking_id
    where o.kind not in ('cancelled','completed') and o.occupied_end>p_now
      and (s.inventory is not null or r.inventory is not null)
      and (level='business' or (level='resource' and (o.resource_id=target or
          (o.resource_id is null and exists(select from lumin.calendar_units(p_tenant,o.service_id,o.booking_id,p_now)
            where unit_id=target))))
        or (level='service' and o.service_id=target))
  loop
    if op='block' then
      if (entry->>'start')::timestamptz<e.occupied_end and (entry->>'end')::timestamptz>e.occupied_start
      then raise exception 'CONFLICT' using errcode='40001'; end if;
    else
      -- Never reinterpret existing buffers or decrease committed capacity.
      if level='service' and (
          (entry#>>'{policy,prepMinutes}')::integer<>coalesce(prior.prep_minutes,0)
          or (entry#>>'{policy,cleanupMinutes}')::integer<>coalesce(prior.cleanup_minutes,0)
          or (entry#>>'{policy,travelMinutes}')::integer<>coalesce(prior.travel_minutes,0)
          or (entry#>>'{policy,capacity}')::integer<coalesce(prior.capacity,e.quantity))
      then raise exception 'CONFLICT' using errcode='40001'; end if;
      if not lumin.calendar_hours_cover(entry,p_zone,
          case when e.rental then e.slot_start else e.occupied_start end,
          case when e.rental then e.slot_end else e.occupied_end end,coalesce(e.rental,false))
      then raise exception 'CONFLICT' using errcode='40001'; end if;
    end if;
  end loop;
end $$;
revoke all on function lumin.calendar_commitments(uuid,text,timestamptz,text,jsonb) from public,anon,authenticated,service_role;

create function lumin.write_calendar_schedule(p_tenant uuid,object_id uuid,entry jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  level text:=entry->>'scope';
  target uuid:=(entry->>'targetId')::uuid;
  policy jsonb:=entry->'policy';
  cap integer:=(policy->>'capacity')::integer;
  item jsonb;
begin
  if jsonb_typeof(entry->'windows') is distinct from 'array' or jsonb_array_length(entry->'windows')>7
     or jsonb_typeof(entry->'special') is distinct from 'array' or jsonb_array_length(entry->'special')>100
     or (level='service') is distinct from (jsonb_typeof(policy)='object')
     or (select count(distinct value->>'weekday') from jsonb_array_elements(entry->'windows'))<>jsonb_array_length(entry->'windows')
     or (select count(distinct value->>'date') from jsonb_array_elements(entry->'special'))<>jsonb_array_length(entry->'special')
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements((entry->'windows')||(entry->'special')) loop
    if not item ?& array['startMinute','endMinute'] or (item->>'startMinute')::int not between 0 and 1439
       or (item->>'endMinute')::int not between (item->>'startMinute')::int+1 and 1440
       or (item->>'weekday')::int not between 0 and 6
       or (item->>'date')::date not between '1900-01-01'::date and '9998-12-31'::date
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  end loop;
  if level='service' then
    if (policy->>'horizonDays')::int not between 1 and 365
      or (policy->>'slotIntervalMinutes')::int not between 5 and 1440
      or (policy->>'leadTimeMinutes')::int not between 0 and (policy->>'horizonDays')::int*1440-1
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    if not exists(select from public.owner_calendar_scopes where tenant_id=p_tenant and scope='service' and target_id=target)
      and (exists(select from public.availability_rules where tenant_id=p_tenant and service_id=target)
       or exists(select from public.availability_overrides where tenant_id=p_tenant and service_id=target)
       or exists(select from public.scheduling_policies where tenant_id=p_tenant and service_id=target))
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    delete from public.availability_rules where tenant_id=p_tenant and service_id=target;
    delete from public.availability_overrides where tenant_id=p_tenant and service_id=target;
    insert into public.availability_rules(tenant_id,service_id,weekday,start_minute,end_minute,capacity)
      select p_tenant,target,(value->>'weekday')::int,(value->>'startMinute')::int,(value->>'endMinute')::int,cap
      from jsonb_array_elements(entry->'windows');
    insert into public.availability_overrides(tenant_id,service_id,date,kind,start_minute,end_minute,capacity)
      select p_tenant,target,(value->>'date')::date,'open',(value->>'startMinute')::int,(value->>'endMinute')::int,cap
      from jsonb_array_elements(entry->'special');
    insert into public.scheduling_policies(tenant_id,service_id,lead_time_minutes,horizon_days,slot_interval_minutes)
      values(p_tenant,target,(policy->>'leadTimeMinutes')::int,(policy->>'horizonDays')::int,(policy->>'slotIntervalMinutes')::int)
      on conflict(tenant_id,service_id) do update set lead_time_minutes=excluded.lead_time_minutes,
        horizon_days=excluded.horizon_days,slot_interval_minutes=excluded.slot_interval_minutes;
  end if;
  insert into public.owner_calendar_scopes(id,tenant_id,scope,target_id,windows,special,capacity,prep_minutes,cleanup_minutes,travel_minutes)
    values(object_id,p_tenant,level,target,case when level<>'service' then entry->'windows' end,
      case when level<>'service' then entry->'special' end,cap,
      (policy->>'prepMinutes')::integer,(policy->>'cleanupMinutes')::integer,(policy->>'travelMinutes')::integer)
    on conflict(tenant_id,scope,target_id) do update set windows=excluded.windows,special=excluded.special,
      capacity=excluded.capacity,prep_minutes=excluded.prep_minutes,
      cleanup_minutes=excluded.cleanup_minutes,travel_minutes=excluded.travel_minutes;
end $$;
revoke all on function lumin.write_calendar_schedule(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function lumin.write_owner_calendar(actor uuid,p_tenant uuid,zone text,req jsonb,p_now timestamptz)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  op text:=req->>'action';
  entry jsonb:=req->op;
  level text:=entry->>'scope';
  target uuid:=(entry->>'targetId')::uuid;
  object_uuid uuid;
  prior public.owner_calendar_receipts;
  hash bytea:=sha256(convert_to(req::text,'UTF8'));
  rev integer;
begin
  if not req ?& array['action','timezone','idempotencyKey','revision','inventoryRevision']
    or op not in ('schedule','block','remove')
    or req->>'idempotencyKey' !~ '^[A-Za-z0-9_-]{16,128}$'
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  if req->>'timezone' is distinct from zone
    or (req->>'inventoryRevision')::int is distinct from
      (select coalesce(max(revision),0) from public.inventory_receipts where tenant_id=p_tenant)
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  select coalesce(max(revision),0) into rev from public.owner_calendar_receipts where tenant_id=p_tenant;
  select * into prior from public.owner_calendar_receipts where tenant_id=p_tenant and mutation_id=req->>'idempotencyKey';
  if found then
    if prior.request_hash<>hash or prior.actor_id<>actor or prior.revision<>rev
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    return;
  end if;
  if (req->>'revision')::int is distinct from rev then raise exception 'CONFLICT' using errcode='40001'; end if;
  if op='remove' then
    delete from public.owner_calendar_blocks where tenant_id=p_tenant and id=(req->>'blockId')::uuid
      returning id,target_id,scope into object_uuid,target,level;
    if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  else
    if level is null or level not in ('business','resource','service') or (level='business')<>(target is null)
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    if (level='service' and not exists(select from public.services where tenant_id=p_tenant and id=target
        and inventory->>'mode'<>'RESERVATION_GROUP'))
      or (level='resource' and not exists(select from public.resources where tenant_id=p_tenant and id=target
        and inventory is not null))
    then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
    perform lumin.calendar_commitments(p_tenant,zone,p_now,op,entry);
    if op='schedule' then
      select id into object_uuid from public.owner_calendar_scopes where tenant_id=p_tenant and scope=level
        and target_id is not distinct from target;
      object_uuid:=coalesce(object_uuid,gen_random_uuid());
    else
      insert into public.owner_calendar_blocks(tenant_id,scope,target_id,kind,starts_at,ends_at,label)
        values(p_tenant,level,target,entry->>'kind',(entry->>'start')::timestamptz,(entry->>'end')::timestamptz,entry->>'label')
        returning id into object_uuid;
    end if;
  end if;
  insert into public.owner_calendar_receipts(tenant_id,revision,actor_id,mutation_id,request_hash,action,object_id,target_id)
    values(p_tenant,rev+1,actor,req->>'idempotencyKey',hash,op,object_uuid,target);
  if op='schedule' then perform lumin.write_calendar_schedule(p_tenant,object_uuid,entry); end if;
  insert into public.audit_events(tenant_id,name,data) values(p_tenant,'tenant.settings_updated',
    jsonb_build_object('section','calendar','actorId',actor,'action',op,
      'objectId',object_uuid,'scope',level,'revision',rev+1));
end $$;
revoke all on function lumin.write_owner_calendar(uuid,uuid,text,jsonb,timestamptz) from public,anon,authenticated,service_role;

-- Day and week ranges are local calendar boundaries, not fixed UTC durations.
-- Proof carries the full candidate interval plus worst-case configuration
-- buffers instead of accidentally limiting a rental to a visible week.
create function public.owner_calendar(p_actor uuid,p_tenant uuid,p_date date,p_days integer,p_request jsonb,p_proof jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  zone text; instant timestamptz; first_day date; from_at timestamptz; to_at timestamptz;
  latest public.owner_calendar_receipts; events jsonb; duration integer; periods integer;
begin
  select timezone into zone from public.tenants where id=p_tenant and status='active'
    and exists(select from public.tenant_members where tenant_id=p_tenant
      and user_id=p_actor and role='BUSINESS_OWNER') for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if not exists(select from public.business_profiles where tenant_id=p_tenant)
  then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  instant:=clock_timestamp();
  first_day:=coalesce(p_date,(instant at time zone zone)::date);
  if p_days is null or p_days not in (1,7) or first_day not between '1900-01-01' and '9998-12-31'
     or (p_request is not null and p_proof is not null)
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  if p_request is not null then perform lumin.write_owner_calendar(p_actor,p_tenant,zone,p_request,instant); end if;
  select * into latest from public.owner_calendar_receipts where tenant_id=p_tenant order by revision desc limit 1;
  if p_proof is null then
    from_at:=first_day::timestamp at time zone zone;
    to_at:=(first_day+p_days)::timestamp at time zone zone;
  else
    select duration_minutes into duration from public.services where tenant_id=p_tenant
      and id=(p_proof->>'serviceId')::uuid and inventory->>'mode'<>'RESERVATION_GROUP';
    if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
    periods:=(p_proof->>'periods')::integer;
    if periods not between 1 and 10000 or not isfinite((p_proof->>'start')::timestamptz)
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    from_at:=(p_proof->>'start')::timestamptz-interval '14 days';
    to_at:=(p_proof->>'start')::timestamptz+(duration::bigint*periods)*interval '1 minute'+interval '21 days';
  end if;
  with projected as (
    select event_id,kind,service_id,resource_id,booking_id,quantity,label,
      case when p_proof is null then starts_at else occupied_start end as lo,
      case when p_proof is null then ends_at else occupied_end end as hi
    from lumin.calendar_occupancy(p_tenant,instant,from_at,to_at)
    union all
    select 'block:'||id,kind,case when scope='service' then target_id end,
      case when scope='resource' then target_id end,null::uuid,0,label,starts_at,ends_at
      from public.owner_calendar_blocks where tenant_id=p_tenant and p_proof is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',event_id,'kind',kind,'serviceId',service_id,
    'resourceId',resource_id,'bookingId',booking_id,'quantity',quantity,
    'label',label,'start',lo,'end',hi) order by lo,event_id),'[]'::jsonb)
    into events from projected where lo<to_at and hi>from_at;
  return jsonb_build_object(
    'tenantId',p_tenant,'timezone',zone,'inventory',lumin.inventory_state(p_tenant),
    'revision',coalesce(latest.revision,0),'lastMutationId',latest.mutation_id,
    'defaults',(select settings#>'{operating,defaults}' from public.tenant_settings where tenant_id=p_tenant),
    'schedules',lumin.calendar_schedules(p_tenant),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'scope',scope,'targetId',target_id,'kind',kind,
      'start',starts_at,'end',ends_at,'label',label) order by starts_at,id)
      from public.owner_calendar_blocks where tenant_id=p_tenant),'[]'::jsonb),
    'date',first_day,'days',p_days,'now',instant,'events',events);
end $$;
revoke all on function public.owner_calendar(uuid,uuid,date,integer,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.owner_calendar(uuid,uuid,date,integer,jsonb,jsonb) to service_role;
commit;
