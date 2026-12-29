-- Staging rental reference publication and receipt binding. No payment or confirmation path.
begin;

create table public.rental_hold_reference_installations (
  installation_id uuid primary key,
  tenant_id uuid not null,
  flow_id uuid not null,
  version_id uuid not null,
  service_id uuid not null references public.services(id),
  resource_id uuid not null references public.resources(id),
  foreign key (tenant_id,flow_id,version_id,installation_id)
    references public.flow_installations(tenant_id,flow_id,version_id,id)
);
alter table public.rental_hold_reference_installations enable row level security;
alter table public.rental_hold_reference_installations force row level security;
revoke all on public.rental_hold_reference_installations from public, anon, authenticated, service_role;

create table public.rental_hold_reference_attempts (
  installation_id uuid not null references public.rental_hold_reference_installations(installation_id),
  origin text not null check(length(origin) between 9 and 2048),
  attempt_hash text not null check(attempt_hash ~ '^[a-f0-9]{64}$'),
  request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
  outcome text not null default 'held' check(outcome in('held','unavailable')),
  booking_id uuid unique references public.bookings(id),
  reservation_id uuid unique references public.resource_reservations(id),
  expires_at timestamptz check(isfinite(expires_at)),
  check((outcome='held' and booking_id is not null and reservation_id is not null and expires_at is not null)
     or (outcome='unavailable' and booking_id is null and reservation_id is null and expires_at is null)),
  primary key(installation_id,origin,attempt_hash)
);
alter table public.rental_hold_reference_attempts enable row level security;
alter table public.rental_hold_reference_attempts force row level security;
revoke all on public.rental_hold_reference_attempts from public, anon, authenticated, service_role;
grant select, insert on public.rental_hold_reference_attempts to service_role;

-- Only a separately provisioned rental-reference version can use this customer route.
-- The existing generic publication path requires a bound flow and remains unavailable for this reference.
create function public.read_rental_hold_reference_scope(p_installation uuid, p_origin text, p_hold boolean)
returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare tenant uuid; service uuid; payload jsonb;
begin
  if p_hold then
    select x.tenant_id,x.service_id into tenant,service
    from public.rental_hold_reference_installations x
    join public.flow_installations i on (i.tenant_id,i.flow_id,i.version_id,i.id)=(x.tenant_id,x.flow_id,x.version_id,x.installation_id)
    join public.flows f on (f.tenant_id,f.id,f.published_version_id)=(x.tenant_id,x.flow_id,x.version_id)
    where x.installation_id=p_installation and i.allowed_origins ? p_origin and f.status='active'
    for share of x,i,f;
    if not found then return null; end if;

    -- Existing rule rows are protected against updates or deletes. The tenant and
    -- pinned service key fences prevent new relevant rows through their foreign
    -- keys, including tenant-wide overrides that omit the service ID.
    perform 1 from public.tenants t where t.id=tenant and t.status='active' for update;
    if not found then return null; end if;
    perform 1 from public.services s where (s.tenant_id,s.id)=(tenant,service) and s.active for update;
    if not found then return null; end if;
    perform 1 from public.availability_rules a where a.tenant_id=tenant order by a.id for share;
    perform 1 from public.availability_overrides a where a.tenant_id=tenant order by a.id for share;
    perform 1 from public.scheduling_policies a where a.tenant_id=tenant order by a.id for share;
  end if;

  select jsonb_build_object('tenantId',x.tenant_id,'versionId',x.version_id,
      'serviceId',x.service_id,'resourceId',x.resource_id,'serviceName',s.name,'vehicleName',r.name,'rental',s.rental)
  into payload
  from public.rental_hold_reference_installations x
  join public.flow_installations i on (i.tenant_id,i.flow_id,i.version_id,i.id)=(x.tenant_id,x.flow_id,x.version_id,x.installation_id)
  join public.flows f on (f.tenant_id,f.id,f.published_version_id)=(x.tenant_id,x.flow_id,x.version_id)
  join public.flow_versions v on (v.tenant_id,v.flow_id,v.id)=(x.tenant_id,x.flow_id,x.version_id)
  join public.tenants t on t.id=x.tenant_id
  join public.business_profiles bp on bp.tenant_id=x.tenant_id
  join public.services s on (s.tenant_id,s.id)=(x.tenant_id,x.service_id)
  join public.service_resources sr on (sr.tenant_id,sr.service_id,sr.resource_id)=(x.tenant_id,x.service_id,x.resource_id)
  join public.resources r on (r.tenant_id,r.id)=(x.tenant_id,x.resource_id)
  where x.installation_id=p_installation and i.allowed_origins ? p_origin
    and f.status='active' and t.status='active' and t.timezone='UTC' and bp.business_type='VEHICLE_RENTAL'
    and v.render_schema_version=1 and v.config->>'key'='rental_hold_reference_v1'
    and s.active and s.archetype='rental' and r.active and r.kind='vehicle' and r.capacity=1 and sr.quantity_required=1
    and not exists(select 1 from public.bound_flow_versions b where b.tenant_id=x.tenant_id and b.flow_id=x.flow_id and b.version_id=x.version_id)
    and not exists(select 1 from public.allocation_policies a where a.tenant_id=x.tenant_id and a.service_id=x.service_id)
    and not exists(select 1 from public.service_resources other where other.service_id=x.service_id and other.id<>sr.id)
    and not exists(select 1 from public.service_items q where q.service_id=x.service_id and q.tenant_id=x.tenant_id)
    and not exists(select 1 from public.service_addons q where q.service_id=x.service_id and q.tenant_id=x.tenant_id)
    and not exists(select 1 from public.service_questions q where q.service_id=x.service_id and q.tenant_id=x.tenant_id)
  for share of x,i,f,v,t,bp,s,sr,r;
  return payload;
end;
$$;
revoke all on function public.read_rental_hold_reference_scope(uuid,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.read_rental_hold_reference_scope(uuid,text,boolean) to service_role;

commit;
