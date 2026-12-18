-- Read-only capability for the existing owner cancellation edge.
begin;

create function public.owner_booking_cancellation_eligibility(p_actor uuid, p_tenant uuid, p_booking uuid)
returns boolean
language plpgsql security definer
set search_path = pg_catalog
as $$
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor, p_tenant, true);

  -- The state writer retains its row lock and the final transition triggers.
  -- Check the same private planning exclusions without taking the mutation fence.
  -- The standard service-slot writer can't release resource reservations. Block
  -- both configured links and existing obligations, even after a link was removed.
  return exists (
    select 1
    from public.bookings b
    where b.id = p_booking and b.tenant_id = p_tenant and b.state = 'confirmed'
      and not exists (
        select 1 from public.allocation_group_heads h where h.booking_id = b.id
      )
      and not exists (
        select 1
        from public.allocation_policies p
        where p.tenant_id = b.tenant_id and p.service_id = lumin.planning_service_id(b.selection)
      )
      and not exists (
        select 1
        from public.service_resources sr
        where sr.tenant_id = b.tenant_id and sr.service_id = lumin.planning_service_id(b.selection)
      )
      and not exists (
        select 1
        from public.resource_reservations rr
        where rr.tenant_id = b.tenant_id and rr.booking_id = b.id and rr.status in ('held', 'consumed')
      )
  );
end;
$$;

revoke all on function public.owner_booking_cancellation_eligibility(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.owner_booking_cancellation_eligibility(uuid,uuid,uuid)
  to service_role;
comment on function public.owner_booking_cancellation_eligibility(uuid,uuid,uuid) is
  'Service-only narrow booking predicate for a freshly authorized owner. No write, refund, provider interaction, or direct access to planner data.';

commit;
