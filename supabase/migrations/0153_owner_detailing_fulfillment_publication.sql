begin;

-- Recover an existing address-aware installation from the owner's current draft.
create function public.owner_detailing_fulfillment_publication(
  actor_id uuid, tenant uuid, flow uuid, approved_origins jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  draft jsonb;
  installation public.flow_installations;
  context jsonb;
  publication jsonb;
begin
  draft := public.get_detailing_draft(actor_id, tenant, flow);
  select i.* into installation from public.flow_installations i
    join public.flows f on (f.tenant_id, f.id, f.published_version_id) =
                           (i.tenant_id, i.flow_id, i.version_id)
    where i.tenant_id = tenant and i.flow_id = flow and f.status = 'active';
  if not found then raise exception 'NOT_AVAILABLE' using errcode = 'P0002'; end if;

  -- Reuse the customer issuer's current version, policy, origin and uniqueness checks.
  context := lumin.detailing_fulfillment_session_context(
    installation.id, installation.allowed_origins->>0, approved_origins
  );
  publication := context#>'{render,publication}';
  if context->>'serviceId' is distinct from draft->>'serviceId'
     or publication->'draftRevision' is distinct from draft->'revision'
     or publication->'name' is distinct from draft->'name'
     or publication->'presentation' is distinct from draft->'presentation' then
    raise exception 'NOT_AVAILABLE' using errcode = 'P0002';
  end if;
  return jsonb_build_object('flowId', flow, 'draftRevision', draft->'revision',
    'versionId', installation.version_id, 'installationId', installation.id, 'renderSchemaVersion', 7);
end;
$$;

revoke all on function public.owner_detailing_fulfillment_publication(uuid,uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.owner_detailing_fulfillment_publication(uuid,uuid,uuid,jsonb) to service_role;
commit;
