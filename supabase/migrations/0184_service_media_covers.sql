-- One optional reference per owner inventory service. Never publish private bytes.
begin;
set local lock_timeout = '3s';
create unique index media_assets_tenant_asset on public.media_assets (tenant_id, id);
create table public.media_service_covers (
  tenant_id uuid not null,
  service_id uuid not null,
  asset_id uuid not null,
  primary key (tenant_id, service_id),
  foreign key (tenant_id, service_id) references public.services (tenant_id, id) on delete cascade,
  foreign key (tenant_id, asset_id) references public.media_assets (tenant_id, id) on delete cascade
);
create index media_service_covers_asset on public.media_service_covers (tenant_id, asset_id);
alter table public.media_service_covers enable row level security;
alter table public.media_service_covers force row level security;
revoke all on public.media_service_covers from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.media_service_covers to service_role;
commit;
