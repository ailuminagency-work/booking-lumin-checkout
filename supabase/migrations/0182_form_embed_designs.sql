-- Presentation-only owner preference. Core payment attestation is unchanged.
begin;
create table lumin.form_embed_designs (
 tenant_id uuid not null,
 flow_id uuid not null,
 revision bigint not null check (revision between 1 and 9007199254740991),
 design text not null check (length(design)=23 and design ~ '^#bl1-[01][012]{3}[01][012]{13}$'),
 primary key(tenant_id,flow_id),
 foreign key(tenant_id,flow_id) references public.paid_simple_drafts(tenant_id,flow_id) on delete cascade
);
alter table lumin.form_embed_designs enable row level security;
alter table lumin.form_embed_designs force row level security;
revoke all on lumin.form_embed_designs from public,anon,authenticated,service_role;

-- Self-scoped (no actor parameter). Check the current draft and previous
-- preference revision under one lock. Null input is a read, never a reset.
create function public.booking_form_design(p_tenant uuid,p_flow uuid,p_draft_revision bigint,
  p_expected_revision bigint,p_design text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare current_revision bigint; item lumin.form_embed_designs;
begin
 perform lumin.flow_actor(auth.uid(),p_tenant,true);
 select revision into current_revision from public.paid_simple_drafts
   where tenant_id=p_tenant and flow_id=p_flow for update;
 if not found or current_revision is distinct from p_draft_revision then
   raise exception 'DRAFT_CHANGED' using errcode='40001';
 end if;
 select * into item from lumin.form_embed_designs where tenant_id=p_tenant and flow_id=p_flow;
 if p_design is not null then
   if length(p_design)<>23 or p_design !~ '^#bl1-[01][012]{3}[01][012]{13}$' then
     raise exception 'INVALID_DESIGN' using errcode='22023';
   end if;
   if coalesce(item.revision,0) is distinct from p_expected_revision then
     raise exception 'DESIGN_CHANGED' using errcode='40001';
   end if;
   insert into lumin.form_embed_designs(tenant_id,flow_id,revision,design)
     values(p_tenant,p_flow,p_expected_revision+1,p_design)
     on conflict(tenant_id,flow_id) do update set revision=excluded.revision,design=excluded.design
     returning * into item;
 end if;
 return jsonb_build_object('tenantId',p_tenant,'flowId',p_flow,'draftRevision',current_revision,
   'revision',coalesce(item.revision,0),'design',item.design);
end $$;
revoke all on function public.booking_form_design(uuid,uuid,bigint,bigint,text) from public,anon,service_role;
grant execute on function public.booking_form_design(uuid,uuid,bigint,bigint,text) to authenticated;
commit;
