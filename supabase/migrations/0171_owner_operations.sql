-- Fulfillment is subordinate to the existing booking. The absence of a row
-- is revision zero, so historical commits need no backfill.
begin;
create table lumin.owner_fulfillment (
  booking_id uuid primary key, tenant_id uuid not null,
  revision integer not null default 0 check(revision>=0),
  phase text not null default 'UPCOMING' check(phase in (
    'UPCOMING','DISPATCHED','ARRIVED','IN_SERVICE','CHECKED_IN','COMPLETED','IN_USE','RETURNED','CANCELLED')),
  pickup_at timestamptz, return_at timestamptz, start_odometer integer, end_odometer integer,
  maintenance_due boolean not null default false, maintenance_at integer, turnaround_until timestamptz,
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id) on delete cascade,
  check((pickup_at is not null)=(phase in ('IN_USE','RETURNED')) and (pickup_at is null)=(start_odometer is null)),
  check((return_at is not null)=(phase='RETURNED') and (return_at is null)=(end_odometer is null)),
  check(start_odometer>=0 and end_odometer>=start_odometer and return_at>pickup_at)
);
create table lumin.operation_history (
  id bigint generated always as identity primary key,
  tenant_id uuid not null, booking_id uuid not null, actor_id uuid not null,
  revision integer not null check(revision>0), action text not null, details jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp(),
  unique(booking_id,revision),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id) on delete cascade
);
create table lumin.owner_leads (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, service_id uuid not null,
  revision integer not null default 0 check(revision>=0), name text not null, email text not null,
  phone text, requested_date date, notes text, created_at timestamptz not null default clock_timestamp(),
  state text not null default 'NEW' check(state in ('NEW','CONTACTED','CLOSED','CONVERTED')),
  booking_id uuid unique, customer_id uuid,
  foreign key(tenant_id,service_id) references public.services(tenant_id,id),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id),
  check((state='CONVERTED')=(booking_id is not null) and (booking_id is null)=(customer_id is null))
);
create index owner_leads_by_tenant on lumin.owner_leads(tenant_id,created_at);
create table lumin.operation_receipts (
  tenant_id uuid not null references public.tenants(id) on delete cascade, actor_id uuid not null,
  mutation_id uuid not null, request_digest text not null check(length(request_digest)=64),
  action text not null, object_id uuid not null, revision integer not null check(revision>=0),
  created_at timestamptz not null default clock_timestamp(),primary key(tenant_id,mutation_id)
);
revoke all on lumin.owner_fulfillment,lumin.operation_history,lumin.owner_leads,lumin.operation_receipts
  from public, anon, authenticated, service_role;
grant select,insert on lumin.operation_receipts,lumin.owner_leads to service_role;
grant update(state,revision,booking_id,customer_id) on lumin.owner_leads to service_role;

-- Take the same locks in the same order as website_booking_scope, including
-- before a movement preview. Actor and tenant are checked again at mutation.
create function public.owner_operation_scope(actor uuid,t uuid,bid uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare sid uuid;
begin
  if bid is not null then
    select service_id into sid from lumin.website_allocations where tenant_id=t and booking_id=bid;
    if found then
      perform pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||t||':'||sid,0));
    end if;
  end if;
  perform 1 from public.tenants where id=t and status='active' for update;
  perform lumin.flow_actor(actor,t,true);
end $$;

-- Project only the booking-specific contact, answers and immutable Journey.
-- Never grant the API role general read access to private allocation rows.
-- A threshold follows the physical vehicle, even if the next rental uses
-- another package. The last completed handover supersedes older thresholds.
create function lumin.vehicle_next_maintenance(t uuid,unit uuid) returns integer
language sql stable set search_path=pg_catalog as $$
  select case when not f.maintenance_due then f.maintenance_at end
  from lumin.owner_fulfillment f join lumin.website_allocations x using(tenant_id,booking_id)
  where f.tenant_id=t and x.resource_id=unit and f.phase='RETURNED'
  order by f.return_at desc,f.booking_id limit 1
$$;
revoke all on function lumin.vehicle_next_maintenance(uuid,uuid) from public,anon,authenticated,service_role;
create function public.owner_operations_snapshot(actor uuid,t uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform lumin.flow_actor(actor,t,true);
  return jsonb_build_object(
    'websites',coalesce((select jsonb_object_agg(i.service_id,i.origin) from public.website_installations i
      where i.tenant_id=t and i.active),'{}'),
    'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'email',c.email,'phone',c.phone,
      'earlier',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'reference',b.reference,'state',b.state,
        'start',b.slot_start,'end',b.slot_end) order by b.slot_start desc,b.id) from public.bookings b
        where b.tenant_id=c.tenant_id and b.customer_id=c.id and b.state in ('confirmed','completed','cancelled','refunded')
          and not exists(select from lumin.website_allocations x where x.tenant_id=c.tenant_id and x.booking_id=b.id)),'[]'))
      order by c.name,c.id) from public.customers c where c.tenant_id=t),'[]'),
    'bookings',coalesce((select jsonb_agg(to_jsonb(q) order by q.slot_start desc,q.id) from (
      select b.id,b.reference,b.state,b.slot_start,b.slot_end,b.pricing,b.customer_id,b.payment_id,
        p.provider,p.state payment_state,p.amount,p.currency,x.quote_id,x.resource_id,x.units,
        x.customer_snapshot,x.answers_snapshot,x.version_id,x.service_id,v.contract,
        exists(select from public.website_group_receipts g where g.tenant_id=t and b.id=any(g.booking_ids)) grouped,
        coalesce(f.revision,0) revision,coalesce(f.phase,'UPCOMING') phase,
        f.pickup_at,f.return_at,f.start_odometer,f.end_odometer,
        case when coalesce(f.phase,'UPCOMING')='UPCOMING' and x.resource_id is not null
          and v.contract->>'mode'='DATE_RANGE_RESOURCE' then lumin.vehicle_next_maintenance(t,x.resource_id)
          else f.maintenance_at end maintenance_at,
        coalesce(f.maintenance_due,false) maintenance_due,f.turnaround_until,
        (select jsonb_agg(jsonb_build_object('at',e.at,'action',e.action,'note',e.note,
           'previous',e.previous,'next',e.next)
           order by e.at,case e.action when 'draft' then 1 when 'hold' then 2 when 'pending_payment' then 3
             when 'payment_succeeded' then 4 when 'confirmed' then 5 else 6 end,e.ord)
           from (
             select h.at,h.to_state as action,null::text as note,h.id as ord,null::jsonb as previous,null::jsonb as next
               from public.booking_state_history h where h.booking_id=b.id
             union all select a.created_at,a.action,a.details->>'note',a.id,a.details->'previous',a.details->'next'
               from lumin.operation_history a where a.tenant_id=t and a.booking_id=b.id
             union all select coalesce(ch.created_at,rr.created_at),'hold',null,0,null,null
               where coalesce(ch.created_at,rr.created_at) is not null
             union all select p.updated_at,'payment_'||p.state,null,0,null,null
           ) e) history
      from lumin.website_allocations x join public.bookings b on b.tenant_id=t and b.id=x.booking_id
      join public.payments p on p.tenant_id=t and p.id=x.payment_id and p.booking_id=b.id
      join public.website_installations w on w.tenant_id=t and w.id=x.site_id and w.version_id=x.version_id
      join public.owner_journey_versions v on v.tenant_id=t and v.flow_id=w.flow_id and v.version_id=x.version_id
      left join lumin.owner_fulfillment f on f.tenant_id=t and f.booking_id=b.id
      left join public.capacity_holds ch on ch.tenant_id=t and ch.id=x.hold_id
      left join public.resource_reservations rr on rr.tenant_id=t and rr.id=x.reservation_id
      where x.tenant_id=t
    ) q),'[]'));
end $$;
revoke all on function public.owner_operation_scope(uuid,uuid,uuid),public.owner_operations_snapshot(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.owner_operation_scope(uuid,uuid,uuid),public.owner_operations_snapshot(uuid,uuid)
 to service_role;
-- Customer readback is bound to the already admitted checkout identity.
-- It projects neither the owner notes nor the private vehicle record.
create function lumin.website_current_assignment(t uuid,bid uuid,pid uuid,site uuid,version uuid,qid uuid)
returns table(resource_id uuid,resource_name text) language sql stable security definer set search_path=pg_catalog as $$
  select a.resource_id,coalesce(r.name,'') from lumin.website_allocations a
  left join public.resources r on r.id=a.resource_id and r.tenant_id=a.tenant_id
  where a.tenant_id=t and a.booking_id=bid and a.payment_id=pid and a.site_id=site
    and a.version_id=version and a.quote_id=qid
$$;
revoke all on function lumin.website_current_assignment(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function lumin.website_current_assignment(uuid,uuid,uuid,uuid,uuid,uuid) to service_role;
commit;
