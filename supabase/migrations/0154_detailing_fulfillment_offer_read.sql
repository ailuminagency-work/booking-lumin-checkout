-- Scope quote and availability inputs to the current address-aware session.
begin;

create function public.resolve_detailing_fulfillment_offer(
  hash text, customer_origin text, approved_origins jsonb, location_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  requirement jsonb;
  projected jsonb;
begin
  -- This verifier locks the current version and installation and rechecks the
  -- published catalog, scheduling snapshot, origin and location policy.
  requirement := public.read_detailing_location_address_requirement(hash, customer_origin, approved_origins, location_id);
  select jsonb_build_object(
    'requirement', requirement, 'service', b.service_snapshot,
    'catalog', v.detailing_snapshot->'catalog', 'scheduling', p.scheduling_snapshot
  ) into strict projected
  from public.flow_installations i
  join public.flow_versions v on (v.tenant_id,v.flow_id,v.id)=(i.tenant_id,i.flow_id,i.version_id)
  join public.bound_flow_versions b on (b.tenant_id,b.flow_id,b.version_id)=(i.tenant_id,i.flow_id,i.version_id)
  join public.detailing_publications p on (p.tenant_id,p.flow_id,p.version_id)=(i.tenant_id,i.flow_id,i.version_id)
  where i.id=(requirement->>'installationId')::uuid
    and i.version_id=(requirement->>'versionId')::uuid
    and b.service_id=(requirement->>'serviceId')::uuid;
  return projected;
end;
$$;

revoke all on function public.resolve_detailing_fulfillment_offer(text,text,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_detailing_fulfillment_offer(text,text,jsonb,text)
  to service_role;

commit;
