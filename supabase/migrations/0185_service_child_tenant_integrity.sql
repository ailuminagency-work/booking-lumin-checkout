-- Whatever is added to a service belongs to the same business as that service.
-- service_resources and service_areas have had this rule since 0014. The older
-- keys on service_id only prove that the service exists, so they stay as they are.
-- Hours and rules for a whole business have no service_id and are not affected.
--
-- Every existing row is checked. One that does not fit stops this step, and
-- nothing is changed. Its repair is a decision of its own.
begin;
set local lock_timeout = '3s';
lock table public.services in share row exclusive mode;

alter table public.service_items
  add constraint service_items_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;
alter table public.service_addons
  add constraint service_addons_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;
alter table public.service_questions
  add constraint service_questions_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;
alter table public.availability_rules
  add constraint availability_rules_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;
alter table public.availability_overrides
  add constraint availability_overrides_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;
alter table public.scheduling_policies
  add constraint scheduling_policies_tenant_service_fk foreign key (tenant_id, service_id)
  references public.services (tenant_id, id) on delete cascade;

commit;
