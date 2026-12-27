-- Owner-only Booking Form preferences. This does not publish a form or
-- supersede a guided-link design, site installation or payment attestation.
begin;
create table lumin.booking_appearances (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  revision bigint not null default 0 check (revision between 0 and 9007199254740991),
  mutation_id uuid,
  design text check (length(design) between 6 and 1800 and design collate "C" ~ '^#bl5-[a-zA-Z0-9_-]+$'),
  check ((revision=0 and mutation_id is null and design is null) or (revision>0 and mutation_id is not null))
);
create table lumin.booking_appearance_themes (
  tenant_id uuid not null references lumin.booking_appearances(tenant_id) on delete cascade,
  name text collate "C" not null check (length(name) between 1 and 64 and name=btrim(name)
    and name !~ U&'[\0001-\001f\007f-\009f\2028-\202e\2066-\2069]'
    and name !~ U&'^[\00a0\1680\2000-\200a\202f\205f\3000\feff]|[\00a0\1680\2000-\200a\202f\205f\3000\feff]$'),
  design text not null check (length(design) between 6 and 1800 and design collate "C" ~ '^#bl5-[a-zA-Z0-9_-]+$'),
  primary key(tenant_id,name)
);
alter table lumin.booking_appearances enable row level security;
alter table lumin.booking_appearances force row level security;
alter table lumin.booking_appearance_themes enable row level security;
alter table lumin.booking_appearance_themes force row level security;
revoke all on lumin.booking_appearances,lumin.booking_appearance_themes from public,anon,authenticated,service_role;

-- One revision guards both the business default and its reusable themes. A
-- theme write never selects it or replaces the saved business appearance.
-- The caller cannot choose a user id. Reads of empty businesses create no row.
create function public.booking_appearance(p_tenant uuid,p_expected_revision bigint,
  p_design text,p_name text,p_mutation uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  saved lumin.booking_appearances;
  items jsonb;
begin
  perform lumin.flow_actor(auth.uid(),p_tenant,true);
  if p_design is null then
    if p_name is not null or p_expected_revision is not null or p_mutation is not null then
      raise exception 'INVALID_APPEARANCE_READ' using errcode='22023';
    end if;
    -- The default and theme collection must reflect one snapshot, including
    -- a concurrent first save when there is no preferences row to lock.
    select * into saved from lumin.booking_appearances where tenant_id=p_tenant for share;
    if not found then
      return jsonb_build_object('tenantId',p_tenant,'revision',0,'mutationId',null,'design',null,'themes','[]'::jsonb);
    end if;
  else
    if p_expected_revision is null or p_expected_revision not between 0 and 9007199254740990
       or p_mutation is null or length(p_design) not between 6 and 1800
       or p_design collate "C" !~ '^#bl5-[a-zA-Z0-9_-]+$' then
      raise exception 'INVALID_APPEARANCE' using errcode='22023';
    end if;
    -- Racing first saves contend on the same tenant key before revision comparison.
    insert into lumin.booking_appearances(tenant_id) values(p_tenant) on conflict do nothing;
    select * into strict saved from lumin.booking_appearances where tenant_id=p_tenant for update;
    if saved.revision<>p_expected_revision or saved.mutation_id=p_mutation then
      raise exception 'APPEARANCE_CHANGED' using errcode='40001';
    end if;
    if p_name is not null then
      if (select count(*) from lumin.booking_appearance_themes
          where tenant_id=p_tenant and name<>p_name)>=24 then
        raise exception 'APPEARANCE_THEME_LIMIT' using errcode='22023';
      end if;
      insert into lumin.booking_appearance_themes(tenant_id,name,design) values(p_tenant,p_name,p_design)
        on conflict(tenant_id,name) do update set design=excluded.design;
    end if;
    update lumin.booking_appearances set revision=revision+1,mutation_id=p_mutation,
      design=case when p_name is null then p_design else design end
      where tenant_id=p_tenant returning * into saved;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'design',design) order by name),'[]'::jsonb)
    into items from lumin.booking_appearance_themes where tenant_id=p_tenant;
  return jsonb_build_object('tenantId',p_tenant,'revision',saved.revision,'mutationId',saved.mutation_id,
    'design',saved.design,'themes',items);
end $$;
revoke all on function public.booking_appearance(uuid,bigint,text,text,uuid) from public,anon,service_role;
grant execute on function public.booking_appearance(uuid,bigint,text,text,uuid) to authenticated;
commit;
