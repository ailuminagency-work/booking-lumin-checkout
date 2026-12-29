-- Owner media metadata and object bytes. No hosted bucket is created here.
-- Object keys stay tenant-scoped. Browser roles cannot read or write these tables.
begin;
create table public.media_assets (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('image','video','document')),
  storage_key text not null,
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp')),
  bytes integer not null check (bytes > 0 and bytes <= 1500000),
  alt_text text check (alt_text is null or length(alt_text) between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, storage_key),
  check (storage_key = 't/' || tenant_id::text || '/assets/' || id::text || '/original.' ||
    case mime_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end)
);
create index media_assets_tenant on public.media_assets(tenant_id, created_at desc);
create table public.media_object_bytes (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  storage_key text not null,
  content_type text not null,
  body bytea not null check (octet_length(body) between 1 and 1500000),
  primary key (tenant_id, storage_key),
  check (storage_key like 't/' || tenant_id::text || '/%')
);
alter table public.media_assets enable row level security;
alter table public.media_assets force row level security;
alter table public.media_object_bytes enable row level security;
alter table public.media_object_bytes force row level security;
revoke all on public.media_assets, public.media_object_bytes from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.media_assets, public.media_object_bytes to service_role;
commit;
