-- Test transactions are explicitly enabled per installation by the API.
-- A preview site alone never delegates a transaction capability.
begin;
create unique index website_runtime_identity on public.website_installations(tenant_id,id,version_id);
create table public.website_booking_sessions (
  session_hash text primary key check(session_hash ~ '^[0-9a-f]{64}$'),
  tenant_id uuid not null,site_id uuid not null,version_id uuid not null,
  quote_id uuid unique,booking_id uuid unique,record jsonb not null,
  expires_at timestamptz not null default clock_timestamp()+interval '24 hours',
  foreign key(tenant_id,site_id,version_id) references public.website_installations(tenant_id,id,version_id),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id),
  check(jsonb_typeof(record)='object' and (record#>>'{quote,id}')::uuid is not distinct from quote_id)
);
create table public.website_booking_receipts (
  session_hash text not null references public.website_booking_sessions,
  mutation_id uuid not null, request_digest text not null, quote_id uuid,
  primary key(session_hash,mutation_id)
);
-- Durable test-provider ledger. One stable attempt per draft. No cards, tokens
-- or refund capability. Success is independent of the booking commit.
create table public.website_test_attempts (
  id uuid primary key,tenant_id uuid not null,booking_id uuid not null unique,
  quote_id uuid not null unique,amount bigint not null check(amount>0),currency text not null,
  intent_id text not null unique,state text not null check(state in ('PROCESSING','SUCCEEDED','FAILED','UNKNOWN','ACTION_REQUIRED')),
  created_at timestamptz not null default clock_timestamp(),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id)
);
-- Future package orchestration stays server-only. A synchronous simulated
-- batch has one receipt and no externally visible intermediate leg state.
create table public.website_group_receipts (
  id uuid primary key, tenant_id uuid not null references public.tenants(id),
  digest text not null check(digest ~ '^[0-9a-f]{64}$'),
  amount bigint not null check(amount>0), currency text not null,
  booking_ids uuid[] not null check(cardinality(booking_ids) between 2 and 12),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.website_group_receipts enable row level security;
alter table public.website_group_receipts force row level security;
revoke all on public.website_group_receipts from public,anon,authenticated,service_role;
grant select,insert on public.website_group_receipts to service_role;

alter table public.website_booking_sessions enable row level security;
alter table public.website_booking_sessions force row level security;
alter table public.website_booking_receipts enable row level security;
alter table public.website_booking_receipts force row level security;
alter table public.website_test_attempts enable row level security;
alter table public.website_test_attempts force row level security;
revoke all on public.website_booking_sessions,public.website_booking_receipts,public.website_test_attempts
  from public,anon,authenticated,service_role;
grant select,insert on public.website_booking_sessions,public.website_booking_receipts,public.website_test_attempts to service_role;
grant update(record,quote_id,booking_id) on public.website_booking_sessions to service_role;
grant update(state) on public.website_test_attempts to service_role;
-- Delayed observations cannot turn settled money into a retryable attempt.
create function lumin.terminal_website_attempt() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if old.state in ('SUCCEEDED','FAILED') and new.state<>old.state then
    raise exception 'PAYMENT_OUTCOME_CONFLICT' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function lumin.terminal_website_attempt() from public,anon,authenticated,service_role;
create trigger terminal_website_attempt before update of state on public.website_test_attempts
  for each row execute function lumin.terminal_website_attempt();

-- Customer equivalent of the private calendar proof projection. No owner
-- impersonation. Lock exactly as the owner editors and capacity allocator do.
create function public.website_booking_scope(site uuid,host_origin text,checkout text,first_day date,last_day date)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  t uuid; offering uuid; zone text; i public.website_installations; target record;
  cfg public.website_adaptations; cal public.owner_calendar_receipts; setup jsonb;
  stamp timestamptz; lo timestamptz; hi timestamptz; events jsonb; enabled boolean;
begin
  select tenant_id,service_id into t,offering from public.website_installations
    where id=site and origin=host_origin;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||t||':'||offering,0));
  select timezone into zone from public.tenants where id=t and status='active' for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into i from public.website_installations where tenant_id=t and id=site and origin=host_origin;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform 1 from public.confirmable_payment_providers where provider='staging_mock' for share;
  enabled:=found;
  stamp:=clock_timestamp();
  first_day:=coalesce(first_day,(stamp at time zone zone)::date);
  last_day:=coalesce(last_day,first_day);
  if first_day not between '1900-01-01' and '9998-12-31' or last_day<first_day or last_day-first_day>370 then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  select * into cfg from public.website_adaptations where tenant_id=t and service_id=offering;
  select * into target from lumin.website_target(t,offering,checkout);
  select * into cal from public.owner_calendar_receipts where tenant_id=t order by revision desc limit 1;
  select document->'answers' into setup from public.owner_setup_documents where tenant_id=t;
  lo:=(first_day::timestamp at time zone zone)-interval '14 days';
  -- Includes elapsed-time rentals without an explicit return date. The
  -- transaction adapter rejects durations greater than 365 days.
  hi:=((greatest(last_day,first_day+365)+1)::timestamp at time zone zone)+interval '21 days';
  select coalesce(jsonb_agg(jsonb_build_object('id',event_id,'kind',kind,'serviceId',service_id,
    'resourceId',resource_id,'bookingId',booking_id,'quantity',quantity,'label',label,'start',occupied_start,'end',occupied_end)
    order by occupied_start,event_id),'[]'::jsonb) into events from lumin.calendar_occupancy(t,stamp,lo,hi)
    where occupied_start<hi and occupied_end>lo;
  return jsonb_build_object('tenantId',t,'serviceId',offering,'now',stamp,'setup',setup,
    'providerEnabled',enabled,'receiptAllowed',i.active and cfg.profile->>'origin'=host_origin,
    'active',i.active and i.compatibility=1 and i.flow_id=target.flow_id and i.installation_id=target.installation_id
      and i.version_id=target.version_id and cfg.profile->>'origin'=host_origin,
    'bound',target.bound,'document',(select document from public.owner_journey_versions
      where tenant_id=t and flow_id=i.flow_id and version_id=i.version_id),
    'website',jsonb_build_object('siteId',site,'installationId',i.installation_id,'versionId',i.version_id,
      'contract',target.contract,'profile',cfg.profile,'revision',cfg.revision),
    'calendar',jsonb_build_object('tenantId',t,'timezone',zone,'inventory',lumin.inventory_state(t),
      'revision',coalesce(cal.revision,0),'lastMutationId',cal.mutation_id,'defaults',null,
      'schedules',lumin.calendar_schedules(t),'date',first_day,'days',1,'now',stamp,'events',events,
      'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'scope',scope,'targetId',target_id,
        'kind',kind,'start',starts_at,'end',ends_at,'label',label)) from public.owner_calendar_blocks
        where tenant_id=t),'[]'::jsonb)));
end $$;
revoke all on function public.website_booking_scope(uuid,text,text,date,date) from public,anon,authenticated,service_role;
grant execute on function public.website_booking_scope(uuid,text,text,date,date) to service_role;
commit;
