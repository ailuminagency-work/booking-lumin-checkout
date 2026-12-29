begin;

create index detailing_drafts_owner_cursor on public.detailing_drafts(tenant_id,actor_id,flow_id);

-- Discover existing drafts and owner-authored scheduled offers without a client-supplied flow ID.
create function public.owner_detailing_booking_form_workspace(p_actor uuid, p_tenant uuid, p_cursor text, p_flow uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  offers jsonb;
  drafts jsonb;
  installations jsonb;
  next_cursor text;
  page_drafts uuid[];
  cursor_kind integer := -1;
  cursor_id uuid;
begin
  if p_actor is null or p_tenant is null or (p_cursor is not null and p_flow is not null) then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  if p_cursor is not null then
    if p_cursor !~ '^(offer|draft):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'INVALID_REQUEST' using errcode = '22023';
    end if;
    cursor_kind := case split_part(p_cursor,':',1) when 'offer' then 0 else 1 end;
    cursor_id := split_part(p_cursor,':',2)::uuid;
  end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  if public.owner_business_profile(p_actor,p_tenant)->>'businessType' is distinct from 'AUTO_DETAILING' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  with candidates as (
    (
      select 0 kind,s.id item_id,jsonb_build_object('serviceId',s.id,'name',s.name,
        'locations',(select jsonb_agg(jsonb_build_object('id',l.value->'id','label',l.value->'label') order by l.position)
          from jsonb_array_elements(c.creation_body->'locations') with ordinality l(value,position))) data
      from public.owner_detailing_catalog_creations c
      join public.owner_detailing_scheduling sc on (sc.tenant_id,sc.service_id,sc.actor_id)=(c.tenant_id,c.service_id,c.actor_id)
      join public.services s on (s.tenant_id,s.id)=(c.tenant_id,c.service_id)
      where p_flow is null and c.tenant_id=p_tenant and c.actor_id=p_actor and s.active and s.archetype='configurable'
        and jsonb_array_length(c.creation_body->'locations') between 1 and 3
        and (cursor_kind<0 or (cursor_kind=0 and s.id>cursor_id))
      order by s.id limit 101
    ) union all (
      select 1 kind,d.flow_id item_id,jsonb_build_object('schemaVersion',1,'businessType','AUTO_DETAILING',
        'flowId',d.flow_id,'serviceId',d.service_id,'revision',d.revision,'name',d.name,
        'presentation',jsonb_build_object('accentColor',d.accent_color,'layout',d.layout)) data
      from public.detailing_drafts d where d.tenant_id=p_tenant and d.actor_id=p_actor
        and (p_flow is null or d.flow_id=p_flow)
        and (cursor_kind<1 or d.flow_id>cursor_id)
      order by d.flow_id limit 101
    )
  ), page as materialized (
    select kind,item_id,data,row_number() over (order by kind,item_id) position
    from candidates order by kind,item_id limit 101
  )
  select
    coalesce(jsonb_agg(data order by item_id) filter (where kind=0 and position<=100),'[]'),
    coalesce(jsonb_agg(data order by item_id) filter (where kind=1 and position<=100),'[]'),
    coalesce(array_agg(item_id) filter (where kind=1 and position<=100),'{}'),
    case when count(*)=101 then
      max((case kind when 0 then 'offer:' else 'draft:' end)||item_id::text) filter (where position=100)
    end into offers,drafts,page_drafts,next_cursor
  from page;

  -- Only bridge the actual persisted origin to the versioned recovery receipt.
  -- The individual recovery operation still verifies publication usability.
  select coalesce(jsonb_agg(jsonb_build_object('flowId',d.flow_id,'draftRevision',d.revision,
    'versionId',i.version_id,'installationId',i.id,'allowedOrigins',i.allowed_origins) order by d.flow_id),'[]')
    into installations
  from public.detailing_drafts d
  join public.flows f on (f.tenant_id,f.id)=(d.tenant_id,d.flow_id)
  join public.flow_versions v on (v.tenant_id,v.flow_id,v.id)=(f.tenant_id,f.id,f.published_version_id)
  join public.flow_installations i on (i.tenant_id,i.flow_id,i.version_id)=(v.tenant_id,v.flow_id,v.id)
  join public.detailing_fulfillment_policies p on (p.tenant_id,p.flow_id,p.version_id)=(v.tenant_id,v.flow_id,v.id)
  join public.bound_flow_versions b on (b.tenant_id,b.flow_id,b.version_id,b.service_id)=(v.tenant_id,v.flow_id,v.id,d.service_id)
  where d.tenant_id=p_tenant and d.actor_id=p_actor and d.flow_id=any(page_drafts) and f.status='active'
    and v.render_schema_version=7 and v.source_revision=d.revision
    and v.detailing_snapshot#>>'{publication,name}'=d.name
    and v.detailing_snapshot#>>'{publication,presentation,accentColor}'=d.accent_color
    and v.detailing_snapshot#>>'{publication,presentation,layout}'=d.layout
    and (select count(*) from public.flow_installations sibling
         where (sibling.tenant_id,sibling.flow_id,sibling.version_id)=(i.tenant_id,i.flow_id,i.version_id))=1;

  return jsonb_build_object('schemaVersion',1,'tenantId',p_tenant,'offers',offers,'drafts',drafts,
    'installations',installations,'nextCursor',next_cursor);
end;
$$;

revoke all on function public.owner_detailing_booking_form_workspace(uuid,uuid,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.owner_detailing_booking_form_workspace(uuid,uuid,text,uuid) to service_role;

commit;
