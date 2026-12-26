-- Owner inventory. The existing service, option and resource rows remain the
-- authority. Configuration is NOT publication or a grant of availability.
begin;
alter table public.services add column inventory jsonb,
  add constraint inventory_not_published check(inventory is null or
    (not active and jsonb_typeof(inventory)='object' and inventory ? 'mode'));
alter table public.resources add column inventory jsonb,
  add constraint inventory_resource_eligibility check(inventory is null or (
    jsonb_typeof(inventory)='object' and inventory ?& array['mode','maintenance','active']
    and (inventory->>'mode'='pooled' or (inventory->>'mode'='exclusive' and capacity=1))
    and active=((inventory->>'active')::boolean and not (inventory->>'maintenance')::boolean)
  ));
create table public.inventory_categories (
  id uuid primary key, tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check(length(name) between 1 and 100),
  description text not null, active boolean not null, created_at timestamptz not null default now()
);
create index inventory_categories_tenant on public.inventory_categories(tenant_id);
create table public.inventory_receipts (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  revision integer not null check(revision>0), actor_id uuid not null,
  mutation_id text not null check(mutation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  request_hash bytea not null check(octet_length(request_hash)=32),
  action text not null check(action in ('service','resource','category')),
  object_id uuid not null, writer_tx bigint not null default txid_current(),
  primary key(tenant_id,revision), unique(tenant_id,mutation_id)
);
create index inventory_writer_idx on public.inventory_receipts(tenant_id,writer_tx,object_id);
alter table public.inventory_categories enable row level security;
alter table public.inventory_categories force row level security;
alter table public.inventory_receipts enable row level security;
alter table public.inventory_receipts force row level security;
revoke all on public.inventory_categories,public.inventory_receipts from public,anon,authenticated,service_role;

-- Legacy authenticated users may still read and manage their original rows.
-- In particular staff must never see fleet plates or internal notes.
create policy inventory_services_owner on public.services as restrictive for select to authenticated
  using(inventory is null or (lumin.tenant_is_active(tenant_id) and lumin.tenant_role(tenant_id)='BUSINESS_OWNER'));
create policy inventory_resources_owner on public.resources as restrictive for select to authenticated
  using(inventory is null or (lumin.tenant_is_active(tenant_id) and lumin.tenant_role(tenant_id)='BUSINESS_OWNER'));
do $block$
declare tab text;
begin
  foreach tab in array array['service_addons','service_items','service_questions','service_resources'] loop
    execute format('create policy inventory_parent on public.%I as restrictive for select to authenticated
      using(exists(select from public.services s where s.id=service_id))',tab);
  end loop;
end $block$;

-- Existing activation, catalog and direct PostgREST writers cannot mutate a
-- managed object or attach a managed unit to an unreviewed legacy service.
-- Check BOTH images to prevent reparenting. No client-controlled session flag.
create function lumin.inventory_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
declare
  row_data jsonb; tenant uuid; target uuid; kind text;
begin
  foreach row_data in array array[
    case when tg_op<>'INSERT' then to_jsonb(old) end,
    case when tg_op<>'DELETE' then to_jsonb(new) end
  ] loop
    if row_data is null then continue; end if;
    tenant:=(row_data->>'tenant_id')::uuid;
    if tg_table_name in ('services','resources') then
      if row_data->>'inventory' is null then continue; end if;
      target:=(row_data->>'id')::uuid;
      kind:=case when tg_table_name='services' then 'service' else 'resource' end;
    else
      kind:='service';
      target:=(row_data->>'service_id')::uuid;
      if not exists(select from public.services where id=target and inventory is not null)
        and not exists(select from public.resources where id=(row_data->>'resource_id')::uuid and inventory is not null)
      then continue; end if;
    end if;
    if tg_op='DELETE' and not exists(select from public.tenants where id=tenant) then continue; end if;
    if not exists(select from public.inventory_receipts where tenant_id=tenant and object_id=target
       and action=kind and writer_tx=txid_current())
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function lumin.inventory_guard() from public,anon,authenticated,service_role;
do $block$
declare tab text;
begin
  foreach tab in array array['services','resources','service_addons','service_questions','service_items','service_resources'] loop
    execute format('create trigger inventory_guard before insert or update or delete on public.%I
        for each row execute function lumin.inventory_guard()',tab);
  end loop;
end $block$;

-- Wave 2 and Wave 3 serialize on the same tenant row. A retired location
-- can remain on a disabled record, but may not acquire any new bindings.
create function lumin.inventory_location_guard() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
  if (tg_op='DELETE' or not new.active) and exists(select from public.tenants where id=old.tenant_id)
     and (exists(select from public.services where tenant_id=old.tenant_id and inventory->>'locationId'=old.id::text
              and (tg_op='DELETE' or (inventory->>'active')::boolean))
       or exists(select from public.resources where tenant_id=old.tenant_id and inventory->>'locationId'=old.id::text
              and (tg_op='DELETE' or (inventory->>'active')::boolean)))
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if tg_op='UPDATE' and (new.address is distinct from old.address or new.location_type<>old.location_type)
    and (exists(select from public.resources r join public.resource_reservations h on h.resource_id=r.id
        where r.tenant_id=old.tenant_id and r.inventory->>'locationId'=old.id::text and h.slot_end>now()
          and (h.status='consumed' or (h.status='held' and h.expires_at>now())))
      or exists(select from public.services s join public.bookings b
          on b.tenant_id=s.tenant_id and b.selection->>'serviceId'=s.id::text
        where s.tenant_id=old.tenant_id and s.inventory->>'locationId'=old.id::text and b.slot_end>now()
          and b.state in ('pending_payment','confirmed'))
      or exists(select from public.services s join public.capacity_holds h on h.service_id=s.id
        where s.tenant_id=old.tenant_id and s.inventory->>'locationId'=old.id::text
          and h.status='active' and h.expires_at>now()))
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function lumin.inventory_location_guard() from public,anon,authenticated,service_role;
create trigger inventory_location_guard before update of active,address,location_type or delete on public.locations
  for each row execute function lumin.inventory_location_guard();

-- Read only managed records. Assemble the same Service the pricing engine
-- consumes. The API reconciles this against its projection before COMMIT.
create function lumin.inventory_state(p_tenant uuid) returns jsonb language sql stable
set search_path=pg_catalog as $$
  select jsonb_build_object(
    'tenantId',t.id,'businessType',bp.business_type,'currency',t.currency,
    'revision',coalesce(last.revision,0),'lastObjectId',last.object_id,'lastMutationId',last.mutation_id,
    'locations',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'active',active) order by created_at,id)
      from public.locations where tenant_id=t.id),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'name',name,'description',description,'active',active) order by created_at,id)
      from public.inventory_categories where tenant_id=t.id),'[]'::jsonb),
    'resources',coalesce((select jsonb_agg(inventory||jsonb_build_object(
      'id',id,'name',name,'kind',kind,'capacity',capacity) order by created_at,id)
      from public.resources where tenant_id=t.id and inventory is not null),'[]'::jsonb),
    'services',coalesce((select jsonb_agg(jsonb_build_object(
      'settings',s.inventory,'resourceId',(select resource_id from public.service_resources
        where tenant_id=t.id and service_id=s.id),
      'service',jsonb_strip_nulls(jsonb_build_object(
        'id',s.id,'tenantId',s.tenant_id,'name',s.name,'description',s.description,'active',s.active,
        'archetype',s.archetype,'basePrice',s.base_price,'currency',s.currency,
        'durationMinutes',s.duration_minutes,'rental',s.rental,'taxRateBp',s.tax_rate_bp,
        'addons',coalesce((select jsonb_agg(jsonb_build_object(
          'id',addon_key,'name',name,'price',price) order by sort_order)
          from public.service_addons where tenant_id=t.id and service_id=s.id),'[]'::jsonb),
        'questions',coalesce((select jsonb_agg(jsonb_build_object(
          'id',question_key,'prompt',prompt,'kind',kind,'required',required,'choices',choices,
          'unitPrice',unit_price,'minQty',min_qty,'maxQty',max_qty) order by sort_order)
          from public.service_questions where tenant_id=t.id and service_id=s.id),'[]'::jsonb)
      ))) order by s.created_at,s.id)
      from public.services s where s.tenant_id=t.id and s.inventory is not null),'[]'::jsonb)
  ) from public.tenants t join public.business_profiles bp on bp.tenant_id=t.id
    left join lateral(select * from public.inventory_receipts where tenant_id=t.id order by revision desc limit 1) last on true
    where t.id=p_tenant
$$;
revoke all on function lumin.inventory_state(uuid) from public,anon,authenticated,service_role;

-- The normalized projection is produced by toInventoryService inside the API,
-- never accepted from HTTP. Reconciliation also catches any storage drift.
create function lumin.inventory_service(p_tenant uuid,p_target uuid,item jsonb,projection jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  mode text:=item->>'mode';
  unit_id uuid:=(item->>'resourceId')::uuid;
  pool_id uuid:=(item->>'categoryId')::uuid;
  location_id uuid:=(item->>'locationId')::uuid;
  enabled boolean:=(item->>'active')::boolean;
  meta jsonb:=jsonb_build_object(
    'mode',mode,'active',enabled,'locationId',location_id,'categoryId',pool_id,
    'capacity',item->'capacity','turnaroundMinutes',item->'turnaroundMinutes',
    'detailing',item->'detailing');
  old_service public.services;
  money text:=(select currency from public.tenants where id=p_tenant);
  business text:=(select business_type from public.business_profiles where tenant_id=p_tenant);
  member public.resources;
  eligible boolean:=false;
  old_unit uuid;
begin
  if item->>'id' is not null then
    select * into old_service from public.services where tenant_id=p_tenant and id=p_target
      and inventory is not null for update;
    if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
    select resource_id into old_unit from public.service_resources where tenant_id=p_tenant and service_id=p_target;
  end if;
  if not (case mode
    when 'CONFIGURABLE_PACKAGE' then business='AUTO_DETAILING'
    when 'TIME_SLOT_SERVICE' then business in ('AUTO_DETAILING','JUNK_REMOVAL','HOUSEKEEPING')
    when 'DATE_RANGE_RESOURCE' then business in ('VEHICLE_RENTAL','EQUIPMENT_RENTAL','EVENT_RENTAL','TOURS_EXPERIENCES')
    when 'SCHEDULED_CAPACITY' then business='TOURS_EXPERIENCES'
    when 'EXCLUSIVE_RESOURCE_SLOT' then business='TOURS_EXPERIENCES'
    when 'RESERVATION_GROUP' then business='TOURS_EXPERIENCES' and not enabled
    else false end)
    or (unit_id is not null and pool_id is not null)
    or (mode='DATE_RANGE_RESOURCE' and enabled and location_id is null)
    or (mode='SCHEDULED_CAPACITY' and pool_id is not null)
    or (mode='RESERVATION_GROUP' and (pool_id is not null or unit_id is not null))
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;

  -- Pool membership is an eligibility predicate, NEVER an instruction to
  -- reserve all members. Only a single explicit unit becomes a requirement.
  for member in select * from public.resources r where r.tenant_id=p_tenant and r.inventory is not null
    and (r.id=unit_id or r.inventory->>'categoryId'=pool_id::text)
  loop
    if (location_id is not null and member.inventory->>'locationId' is distinct from location_id::text)
      or (mode in ('DATE_RANGE_RESOURCE','EXCLUSIVE_RESOURCE_SLOT') and member.inventory->>'mode'<>'exclusive')
      or (mode='SCHEDULED_CAPACITY' and
          (member.inventory->>'mode'<>'pooled' or member.capacity<(item->>'capacity')::integer))
    then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
    eligible:=eligible or member.active;
  end loop;
  if (unit_id is not null and member.id is null)
    or (not eligible and (unit_id is not null or pool_id is not null) and
        (enabled or unit_id is distinct from old_unit
          or pool_id::text is distinct from old_service.inventory->>'categoryId'))
    or (enabled and not eligible and mode in ('SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','DATE_RANGE_RESOURCE'))
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;

  if mode='RESERVATION_GROUP' then
    -- The non-bookable outline has no Service projection. It uses the same
    -- service identity, never a public offer. Its owner duration is zero.
    projection:=jsonb_build_object('archetype','simple','basePrice',0,'durationMinutes',5,
      'taxRateBp',0,'questions','[]'::jsonb,'addons','[]'::jsonb);
  elsif projection is null or projection->>'tenantId' is distinct from p_tenant::text
     or projection->>'currency' is distinct from money
     or projection->>'name' is distinct from item->>'name'
     or projection->'durationMinutes' is distinct from item->'durationMinutes'
     or projection->'taxRateBp' is distinct from item->'taxRateBp'
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  if old_service.id is not null then
    -- No price or binding changes on an outstanding hold. Historical
    -- snapshots stay untouched; confirmed future bookings also keep their
    -- duration, activation and resource requirements.
    if exists(select from public.capacity_holds where tenant_id=p_tenant and service_id=p_target
          and status='active' and expires_at>now())
       or exists(select from public.bookings b where b.tenant_id=p_tenant and b.selection->>'serviceId'=p_target::text
          and (b.state='pending_payment' or exists(select from public.resource_reservations r where
              r.tenant_id=p_tenant and r.booking_id=b.id and r.status='held' and r.expires_at>now())
            or (b.state='confirmed' and b.slot_end>now() and (meta is distinct from old_service.inventory
              or (projection->>'durationMinutes')::integer<>old_service.duration_minutes
              or unit_id is distinct from old_unit))))
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    update public.services set name=item->>'name',description=item->>'description',
      archetype=projection->>'archetype',base_price=(projection->>'basePrice')::bigint,
      duration_minutes=(projection->>'durationMinutes')::integer,rental=projection->'rental',
      tax_rate_bp=(projection->>'taxRateBp')::integer,inventory=meta
      where tenant_id=p_tenant and id=p_target;
    delete from public.service_questions where tenant_id=p_tenant and service_id=p_target;
    delete from public.service_addons where tenant_id=p_tenant and service_id=p_target;
    delete from public.service_resources where tenant_id=p_tenant and service_id=p_target
      and resource_id is distinct from unit_id;
  else
    insert into public.services(id,tenant_id,name,description,archetype,currency,base_price,
        duration_minutes,rental,tax_rate_bp,active,inventory)
    values(p_target,p_tenant,item->>'name',item->>'description',projection->>'archetype',money,
      (projection->>'basePrice')::bigint,(projection->>'durationMinutes')::integer,projection->'rental',
      (projection->>'taxRateBp')::integer,false,meta);
  end if;
  insert into public.service_questions(tenant_id,service_id,question_key,prompt,kind,required,
    choices,unit_price,min_qty,max_qty,sort_order)
  select p_tenant,p_target,q->>'id',q->>'prompt',q->>'kind',(q->>'required')::boolean,
      q->'choices',(q->>'unitPrice')::bigint,(q->>'minQty')::integer,(q->>'maxQty')::integer,ord-1
    from jsonb_array_elements(projection->'questions') with ordinality as entries(q,ord);
  insert into public.service_addons(tenant_id,service_id,addon_key,name,price,sort_order)
  select p_tenant,p_target,a->>'id',a->>'name',(a->>'price')::bigint,ord-1
    from jsonb_array_elements(projection->'addons') with ordinality as entries(a,ord);
  if unit_id is not null then
    insert into public.service_resources(tenant_id,service_id,resource_id,quantity_required)
      values(p_tenant,p_target,unit_id,1) on conflict(service_id,resource_id) do nothing;
  end if;
end $$;
revoke all on function lumin.inventory_service(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

create function lumin.inventory_resource(p_tenant uuid,p_target uuid,item jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  prior public.resources;
  pool_id text:=item->>'categoryId';
  unit_kind text:=item->>'kind';
  units integer:=(item->>'capacity')::integer;
  meta jsonb:=item-array['id','name','kind','capacity'];
  enabled boolean:=(item->>'active')::boolean and not (item->>'maintenance')::boolean;
begin
  if item->>'id' is not null then
    select * into prior from public.resources where tenant_id=p_tenant and id=p_target
      and inventory is not null for update;
    if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
    -- reserve_resource_quantity (0020) takes FOR SHARE on the same row.
    -- Wait for any in-flight reservation before checking existing holds.
    if exists(select from public.resource_reservations where tenant_id=p_tenant and resource_id=p_target
        and slot_end>now() and (status='consumed' or (status='held' and expires_at>now())))
       and (prior.capacity<>units or prior.kind<>unit_kind or prior.active<>enabled
         or prior.inventory is distinct from meta)
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    if exists(select from public.service_resources where tenant_id=p_tenant and resource_id=p_target)
      and (prior.kind<>unit_kind or prior.inventory->>'mode'<>meta->>'mode'
        or prior.inventory->>'locationId' is distinct from meta->>'locationId')
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    if prior.inventory->>'categoryId' is not null
      and exists(select from public.services where tenant_id=p_tenant
        and inventory->>'categoryId'=prior.inventory->>'categoryId')
      and not exists(select from public.resources where tenant_id=p_tenant and id<>p_target
        and inventory->>'categoryId'=prior.inventory->>'categoryId')
      and (pool_id is distinct from prior.inventory->>'categoryId' or prior.kind<>unit_kind
        or prior.inventory->>'mode'<>meta->>'mode'
        or prior.inventory->>'locationId' is distinct from meta->>'locationId')
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  if exists(select from public.resources where tenant_id=p_tenant and id<>p_target
      and inventory->>'categoryId'=pool_id
      and (kind<>unit_kind or inventory->>'mode'<>meta->>'mode'
        or inventory->>'locationId' is distinct from meta->>'locationId'))
    or exists(select from public.services s where s.tenant_id=p_tenant and s.inventory is not null
      and (s.inventory->>'categoryId'=pool_id or exists(select from public.service_resources
         where tenant_id=p_tenant and service_id=s.id and resource_id=p_target))
      and ((s.inventory->>'locationId' is not null and s.inventory->>'locationId' is distinct from meta->>'locationId')
        or (s.inventory->>'mode' in ('DATE_RANGE_RESOURCE','EXCLUSIVE_RESOURCE_SLOT') and meta->>'mode'<>'exclusive')
        or (s.inventory->>'mode'='SCHEDULED_CAPACITY' and
          (meta->>'mode'<>'pooled' or units<(s.inventory->>'capacity')::integer))))
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  if prior.id is not null then
    update public.resources set name=item->>'name',kind=unit_kind,capacity=units,active=enabled,inventory=meta
      where tenant_id=p_tenant and id=p_target;
  else
    insert into public.resources(id,tenant_id,name,kind,capacity,active,inventory)
      values(p_target,p_tenant,item->>'name',unit_kind,units,enabled,meta);
  end if;
end $$;
revoke all on function lumin.inventory_resource(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.owner_inventory(p_actor uuid,p_tenant uuid,p_request jsonb,p_projection jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  current_revision integer;
  prior public.inventory_receipts;
  operation text:=p_request->>'action';
  item jsonb:=p_request->operation;
  previous jsonb;
  target uuid:=coalesce((item->>'id')::uuid,gen_random_uuid());
  key text:=p_request->>'idempotencyKey';
  digest bytea:=sha256(convert_to(p_request::text,'UTF8'));
begin
  perform 1 from public.tenants where id=p_tenant and status='active'
    and exists(select from public.tenant_members where tenant_id=p_tenant
      and user_id=p_actor and role='BUSINESS_OWNER') for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if not exists(select from public.business_profiles where tenant_id=p_tenant)
    then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  if p_request is null then return lumin.inventory_state(p_tenant); end if;
  if not p_request ?& array['action','revision','idempotencyKey',operation]
     or operation not in ('category','resource','service') or jsonb_typeof(item)<>'object'
     or (select count(*) from jsonb_object_keys(p_request))<>4
     or key is null or key !~ '^[A-Za-z0-9_-]{16,128}$'
     or item->>'name' is null or length(btrim(item->>'name')) not between 1 and 100
     or jsonb_typeof(item->'active') is distinct from 'boolean'
     or jsonb_typeof(p_request->'revision') is distinct from 'number'
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  select coalesce(max(revision),0) into current_revision from public.inventory_receipts where tenant_id=p_tenant;
  select * into prior from public.inventory_receipts where tenant_id=p_tenant and mutation_id=key;
  if found then
    if prior.actor_id<>p_actor or prior.request_hash<>digest or prior.revision<>current_revision
      then raise exception 'CONFLICT' using errcode='40001'; end if;
    return lumin.inventory_state(p_tenant);
  end if;
  if (p_request->>'revision')::integer<>current_revision then
    raise exception 'CONFLICT' using errcode='40001';
  end if;
  if operation='resource' then
    select inventory into previous from public.resources where tenant_id=p_tenant and id=target;
  elsif operation='service' then
    select inventory into previous from public.services where tenant_id=p_tenant and id=target;
  end if;
  if (item->>'locationId' is not null and not exists(select from public.locations
       where id=(item->>'locationId')::uuid and tenant_id=p_tenant and
         (active or (not (item->>'active')::boolean and previous->>'locationId'=item->>'locationId'))))
    or (item->>'categoryId' is not null and not exists(select from public.inventory_categories
       where id=(item->>'categoryId')::uuid and tenant_id=p_tenant and
         (active or (not (item->>'active')::boolean and previous->>'categoryId'=item->>'categoryId'))))
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  insert into public.inventory_receipts(tenant_id,revision,actor_id,mutation_id,request_hash,action,object_id)
    values(p_tenant,current_revision+1,p_actor,key,digest,operation,target);
  if operation='service' then
    perform lumin.inventory_service(p_tenant,target,item,p_projection);
  elsif operation='resource' then
    perform lumin.inventory_resource(p_tenant,target,item);
  elsif item->>'id' is null then
    insert into public.inventory_categories(id,tenant_id,name,description,active)
      values(target,p_tenant,item->>'name',item->>'description',(item->>'active')::boolean);
  else
    if not (item->>'active')::boolean and
      (exists(select from public.resources where tenant_id=p_tenant and inventory->>'categoryId'=target::text
          and (inventory->>'active')::boolean)
       or exists(select from public.services where tenant_id=p_tenant and inventory->>'categoryId'=target::text
          and (inventory->>'active')::boolean))
    then raise exception 'CONFLICT' using errcode='40001'; end if;
    update public.inventory_categories set name=item->>'name',description=item->>'description',
       active=(item->>'active')::boolean where tenant_id=p_tenant and id=target;
    if not found then raise exception 'NOT_AVAILABLE' using errcode='P0002'; end if;
  end if;
  insert into public.audit_events(tenant_id,name,data) values(p_tenant,'tenant.settings_updated',
    jsonb_build_object('section','inventory','actorId',p_actor,'action',operation,
      'objectId',target,'revision',current_revision+1));
  return lumin.inventory_state(p_tenant);
end $$;
revoke all on function public.owner_inventory(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.owner_inventory(uuid,uuid,jsonb,jsonb) to service_role;
commit;
