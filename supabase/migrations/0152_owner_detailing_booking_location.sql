-- Read the recorded address and fulfillment mode for the owner of a V2 booking.
-- Historical reads use the pinned policy, independently of the current catalog/session.
begin;

create function public.owner_detailing_booking_location(p_actor uuid, p_tenant uuid, p_booking uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  booking public.bookings;
  pinned record;
  choices jsonb;
  location_id text;
  mode text;
  matches bigint;
  normalized jsonb;
  unverified constant jsonb := '{"mode":"unverified"}'::jsonb;
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);

  select * into booking from public.bookings b where b.tenant_id=p_tenant and b.id=p_booking;
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;
  if (booking.idempotency_key like 'paid-journey:detailing-fulfillment:%') is not true then return null; end if;

  select s.service_id, p.policy, v.service_snapshot into pinned
    from public.detailing_fulfillment_requests r
    join public.detailing_fulfillment_sessions s
      on (s.tenant_id,s.token_hash)=(r.tenant_id,r.session_hash)
    join public.detailing_fulfillment_policies p
      on (p.tenant_id,p.flow_id,p.version_id)=(s.tenant_id,s.flow_id,s.version_id)
    join public.bound_flow_versions v
      on (v.tenant_id,v.flow_id,v.version_id,v.service_id)=(s.tenant_id,s.flow_id,s.version_id,s.service_id)
    where r.tenant_id=p_tenant and r.booking_id=booking.id
      and booking.idempotency_key='paid-journey:detailing-fulfillment:'||s.token_hash
      and booking.selection->>'serviceId'=s.service_id::text
      and v.service_snapshot->>'id'=s.service_id::text;
  if not found then return unverified; end if;

  choices := booking.selection#>'{answers,location,choiceIds}';
  if jsonb_typeof(choices) is distinct from 'array' then return unverified; end if;
  if jsonb_array_length(choices)<>1 or jsonb_typeof(choices->0) is distinct from 'string' then return unverified; end if;
  location_id := choices->>0;
  if pinned.policy->'schemaVersion' is distinct from '1'::jsonb
     or jsonb_typeof(pinned.policy->'locations') is distinct from 'array'
     or pinned.service_snapshot#>>'{questions,2,id}' is distinct from 'location'
     or jsonb_typeof(pinned.service_snapshot#>'{questions,2,choices}') is distinct from 'array' then
    return unverified;
  end if;
  if not exists (select 1 from jsonb_array_elements(pinned.service_snapshot#>'{questions,2,choices}') option
                 where option->>'id'=location_id) then return unverified; end if;
  select count(*), min(rule->>'mode') into matches, mode
    from jsonb_array_elements(pinned.policy->'locations') rule where rule->>'locationId'=location_id;
  if matches<>1 then return unverified; end if;

  if mode='shop' and booking.address is null then
    return jsonb_build_object('mode','shop','serviceId',pinned.service_id,'address',null);
  end if;
  if mode is distinct from 'mobile' or booking.address is null then return unverified; end if;
  begin
    normalized := lumin.normalize_detailing_booking_address(booking.address);
  exception when sqlstate '22023' then
    return unverified;
  end;
  if normalized is distinct from booking.address then return unverified; end if;
  return jsonb_build_object('mode','mobile','serviceId',pinned.service_id,'address',normalized);
end;
$$;

revoke all on function public.owner_detailing_booking_location(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.owner_detailing_booking_location(uuid,uuid,uuid) to service_role;

commit;