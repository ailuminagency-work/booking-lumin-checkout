-- Strictly disposable provider authorization. Real providers and credentials
-- cannot be selected by these RPCs. The existing connection tables remain
-- the authority for the actual relationship. Store only intent digests here.
begin;
create table lumin.test_provider_settings (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null check(provider in ('payment','calendar','email','sms')),
  revision integer not null default 0 check (revision >= 0),
  actor_id uuid references auth.users(id),
  state_hash text unique check(state_hash ~ '^[a-f0-9]{64}$'),
  challenge text check(challenge ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz,
  account_id text unique check(account_id ~ '^acct_mock_[0-9a-f]{24}$'),
  checked_at timestamptz,
  outcome text not null default 'NOT_CONNECTED'
    check(outcome in ('NOT_CONNECTED','CONNECTED','DEGRADED','ACTION_REQUIRED','DISCONNECTED','UNKNOWN')),
  primary key(tenant_id,provider),
  check ((state_hash is null)=(challenge is null) and (state_hash is null)=(expires_at is null)
     and (state_hash is null)=(actor_id is null)),
  check (outcome not in ('CONNECTED','DEGRADED') or (account_id is not null and checked_at is not null))
);
alter table lumin.test_provider_settings enable row level security;
alter table lumin.test_provider_settings force row level security;
revoke all on lumin.test_provider_settings from public,anon,authenticated,service_role;

-- 0007 permits owners to write ordinary calendar and notification settings.
-- Reserve the simulator labels to this server path (including label changes).
do $policies$
declare target text;
begin
  foreach target in array array['calendar_connections','notification_connections'] loop
    execute format('create policy test_provider_insert on public.%I as restrictive for insert to authenticated
      with check (provider not in (''staging_mock_calendar'',''staging_mock_email'',''staging_mock_sms''))',target);
    execute format('create policy test_provider_update on public.%I as restrictive for update to authenticated
      using (provider not in (''staging_mock_calendar'',''staging_mock_email'',''staging_mock_sms''))
      with check (provider not in (''staging_mock_calendar'',''staging_mock_email'',''staging_mock_sms''))',target);
    execute format('create policy test_provider_delete on public.%I as restrictive for delete to authenticated
      using (provider not in (''staging_mock_calendar'',''staging_mock_email'',''staging_mock_sms''))',target);
  end loop;
end $policies$;

create function public.test_provider_context(p_actor uuid,p_tenant uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare rows jsonb;
begin
  if current_database() !~ '^lumin_phase_a_' or inet_server_addr() is null
     or host(inet_server_addr()) not in ('127.0.0.1','::1') then
    raise exception 'UNSUPPORTED_CONFIG' using errcode='0A000';
  end if;
  perform lumin.flow_actor(p_actor,p_tenant,true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('test-provider:'||p_tenant::text,0));
  select coalesce(jsonb_agg(jsonb_build_object(
    'provider',s.provider,'revision',s.revision,'actor',s.actor_id,'challenge',s.challenge,
    'digest',s.state_hash,'expiry',s.expires_at,'expired',coalesce(s.expires_at<=clock_timestamp(),false),
    'outcome',s.outcome,'account',s.account_id,'checked',s.checked_at,
    'recorded',case when s.provider='payment' then
      (select x || jsonb_build_object('checkedAt',c.last_check_at)
       from jsonb_array_elements(public.payment_connection_facts(p_actor,p_tenant)->'connections') x
       join public.payment_connections c on c.tenant_id=p_tenant and c.provider=x->>'provider'
       where x->>'provider'='staging_mock')
    when s.provider='calendar' then
      (select jsonb_build_object('status',c.status,'accountId',c.config->>'reference','checkedAt',c.last_check_at)
       from public.calendar_connections c where c.tenant_id=p_tenant and c.provider='staging_mock_calendar')
    else
      (select jsonb_build_object('status',c.status,'accountId',c.config->>'reference','checkedAt',c.last_check_at)
       from public.notification_connections c where c.tenant_id=p_tenant and c.provider='staging_mock_'||s.provider)
    end)), '[]'::jsonb) into rows
  from lumin.test_provider_settings s where tenant_id=p_tenant;
  return rows;
end $fn$;

-- 0093 retains the last real observation on an inconclusive provider read.
-- Its older four-state owner API has no UNKNOWN. Suppress a previously good
-- verdict there until the mock account is verified again. This is a freshness
-- check only, and cannot change payment facts or enable a charge.
create function public.test_payment_health_current(p_actor uuid,p_tenant uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $fn$
begin
  perform lumin.flow_actor(p_actor,p_tenant,false);
  return not exists(
    select 1 from lumin.test_provider_settings s
    join public.payment_connections c on c.tenant_id=s.tenant_id and c.provider='staging_mock'
    where s.tenant_id=p_tenant and s.provider='payment' and c.status='connected'
      and (s.account_id is distinct from c.account_id or s.checked_at is null
        or s.checked_at is distinct from c.last_observed_at or s.checked_at is distinct from c.last_check_at
        or s.outcome not in ('CONNECTED','DEGRADED') or not c.onboarding_complete
        or (s.outcome='DEGRADED' and c.payouts_enabled))
  );
end $fn$;

-- Called in the same transaction after test_provider_context acquires the
-- tenant lock. The proof is challenge + hashed nonce, never a browser verdict.
create function public.test_provider_apply(
  p_actor uuid,p_tenant uuid,p_provider text,p_revision integer,p_action text,
  p_hash text,p_challenge text,p_outcome text,p_account text,p_facts jsonb
) returns void language plpgsql security definer set search_path=pg_catalog as $fn$
declare
  s lumin.test_provider_settings;
  stamp timestamptz;
  label text;
  storage_status text;
  observed jsonb;
  callback boolean;
begin
  perform public.test_provider_context(p_actor,p_tenant);
  if p_provider is null or p_provider not in ('payment','calendar','email','sms')
     or p_action is null or p_action not in ('begin','approve','deny','close','refresh','disconnect')
     or p_revision is null then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  insert into lumin.test_provider_settings(tenant_id,provider) values(p_tenant,p_provider)
    on conflict (tenant_id,provider) do nothing;
  select * into strict s from lumin.test_provider_settings where tenant_id=p_tenant and provider=p_provider for update;
  if s.revision<>p_revision then raise exception 'CONFLICT' using errcode='40001'; end if;
  stamp:=clock_timestamp();
  callback:=p_action in ('approve','deny','close');
  if callback and (s.actor_id is distinct from p_actor or s.state_hash is distinct from p_hash
     or s.challenge is distinct from p_challenge or s.expires_at is null or s.expires_at<=stamp) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if p_action='begin' then
    if p_hash is null or p_challenge is null then raise exception 'INVALID_REQUEST' using errcode='22023';end if;
    s.actor_id:=p_actor;
    s.state_hash:=p_hash;
    s.challenge:=p_challenge;
    s.expires_at:=stamp+interval '5 minutes';
    if p_provider='payment' then
      observed:=public.begin_payment_connection(p_actor,p_tenant,'staging_mock',p_hash,p_hash,s.expires_at);
      if observed->>'handoffId' is distinct from p_hash then raise exception 'CONFLICT' using errcode='40001'; end if;
    end if;
  else
    if p_action not in ('deny','close') then
      if p_action='refresh' and (s.account_id is null or s.outcome in ('DISCONNECTED','ACTION_REQUIRED')
         or s.state_hash is not null) then raise exception 'CONFLICT' using errcode='40001';end if;
      if p_action='disconnect' then
        s.outcome:='DISCONNECTED';
      elsif p_outcome in ('CONNECTED','DEGRADED','ACTION_REQUIRED','UNKNOWN') then
        s.outcome:=p_outcome;
      else raise exception 'INVALID_REQUEST' using errcode='22023';
      end if;
      s.checked_at:=stamp;
      if p_account is not null then
        if p_account !~ '^acct_mock_[0-9a-f]{24}$' or
           (p_action<>'approve' and s.account_id is distinct from p_account) or
           (s.account_id is not null and s.account_id<>p_account) then
          raise exception 'FORBIDDEN' using errcode='42501';
        end if;
        s.account_id:=p_account;
        if p_provider='payment' then
          if p_facts->>'accountId' is distinct from p_account or p_facts->>'provider' is distinct from 'staging_mock'
             or (s.outcome='DISCONNECTED' and p_facts->>'blockedReason' is distinct from 'credentials_invalid') then
            raise exception 'FORBIDDEN' using errcode='42501';
          end if;
          if p_action='approve' then
            observed:=public.record_payment_connection(p_actor,p_tenant,s.state_hash,p_account,
              (p_facts->>'chargesEnabled')::boolean,(p_facts->>'payoutsEnabled')::boolean,
              (p_facts->>'onboardingComplete')::boolean,p_facts->>'blockedReason',stamp);
          else
            observed:=public.observe_payment_connection(p_tenant,p_account,
              (p_facts->>'chargesEnabled')::boolean,(p_facts->>'payoutsEnabled')::boolean,
              (p_facts->>'onboardingComplete')::boolean,p_facts->>'blockedReason',stamp);
          end if;
          if s.outcome='CONNECTED' and observed->>'status' is distinct from 'connected' then
            raise exception 'CONFLICT' using errcode='40001';
          end if;
        else
          label:='staging_mock_'||p_provider;
          storage_status:=case s.outcome when 'CONNECTED' then 'connected'
            when 'DISCONNECTED' then 'not_connected' when 'ACTION_REQUIRED' then 'revoked' else 'error' end;
          if p_provider='calendar' then
            insert into public.calendar_connections(tenant_id,provider,status,config,last_check_at)
              values(p_tenant,label,storage_status,jsonb_build_object('reference',p_account),stamp)
              on conflict (tenant_id,provider) do update set
                status=excluded.status,config=excluded.config,last_check_at=excluded.last_check_at;
          else
            insert into public.notification_connections(tenant_id,provider,status,config,last_check_at)
              values(p_tenant,label,storage_status,jsonb_build_object('reference',p_account),stamp)
              on conflict (tenant_id,provider) do update set
                status=excluded.status,config=excluded.config,last_check_at=excluded.last_check_at;
          end if;
        end if;
      elsif s.outcome in ('CONNECTED','DEGRADED') or (p_action='disconnect' and s.account_id is not null) then
        raise exception 'INVALID_REQUEST' using errcode='22023';
      end if;
    end if;
    s.actor_id:=null;
    s.state_hash:=null;
    s.challenge:=null;
    s.expires_at:=null;
  end if;
  update lumin.test_provider_settings set
    actor_id=s.actor_id,state_hash=s.state_hash,challenge=s.challenge,expires_at=s.expires_at,
    account_id=s.account_id,checked_at=s.checked_at,outcome=s.outcome,revision=p_revision+1
  where tenant_id=p_tenant and provider=p_provider;
  insert into public.audit_events(tenant_id,name,data)
    values(p_tenant,case when p_action='disconnect' then 'integration.disconnected'
         when p_action='approve' and s.outcome='CONNECTED' then 'integration.connected'
         else 'tenant.settings_updated' end,
      jsonb_build_object('mode','TEST','actorId',p_actor,'provider',p_provider,
        'action',p_action,'revision',p_revision+1,'outcome',case when p_action='begin' then 'AUTHORIZING' else s.outcome end));
end $fn$;

revoke all on function public.test_provider_context(uuid,uuid),
 public.test_payment_health_current(uuid,uuid),
 public.test_provider_apply(uuid,uuid,text,integer,text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.test_provider_context(uuid,uuid),
 public.test_payment_health_current(uuid,uuid),
 public.test_provider_apply(uuid,uuid,text,integer,text,text,text,text,text,jsonb) to service_role;
commit;
