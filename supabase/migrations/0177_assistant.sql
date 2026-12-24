-- One private assistant per business: its settings, notes, conversations,
-- proposals and usage. This adds NO catalog, calendar, booking, payment or
-- publication writer. An approved proposal still runs through the existing
-- owner functions, inside the transaction that marks it as applied.
-- Browser roles have no access to any of it.
begin;

-- The API role service_role bypasses row level security, so a forgotten filter
-- in the API would show one business another one's conversations. The
-- assistant's own tables are therefore reached only through this role, which
-- sees nothing until assistant_scope() has checked the owner.
do $role$
declare login text;
begin
  begin
    create role lumin_assistant nologin noinherit;
  exception when duplicate_object then null;
  end;
  -- Whoever applies migrations and every login that can already act as
  -- service_role may switch to it, so the API needs no extra step. The API roles
  -- themselves belong to no other role (0024 refuses that on the next database
  -- of the same server). The login of browsers and those of the platform stay out.
  for login in select r.rolname from pg_roles r where not r.rolsuper and r.rolname !~ '^(authenticator$|supabase_)' and (r.rolname=current_user
      or r.rolcanlogin and exists(select from pg_auth_members m where m.member=r.oid and m.roleid='service_role'::regrole)) loop
    execute format('grant lumin_assistant to %I',login)||
      case when current_setting('server_version_num')::integer>=160000 then ' with inherit false, set true' else '' end;
  end loop;
end $role$;
grant usage on schema lumin to lumin_assistant;

create function lumin.assistant_tenant() returns uuid language sql stable set search_path=pg_catalog as $$
  select nullif(current_setting('lumin.assistant_tenant',true),'')::uuid
$$;
create function lumin.assistant_actor() returns uuid language sql stable set search_path=pg_catalog as $$
  select nullif(current_setting('lumin.assistant_actor',true),'')::uuid
$$;

create table lumin.assistant_profiles (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  revision integer not null default 0 check(revision>=0),
  last_mutation_id text check(last_mutation_id ~ '^[A-Za-z0-9_-]{16,128}$'),
  enabled boolean not null default true,
  name text not null default 'Lumin' check(length(btrim(name)) between 1 and 40 and name !~ '[[:cntrl:]]'),
  tone text not null default 'friendly' check(tone in ('friendly','professional','concise')),
  -- Written by the owner in the settings only. The assistant cannot propose a change to it.
  instructions text not null default '' check(length(instructions)<=2000),
  share_contact_details boolean not null default false,
  -- Random label for the abuse checks of the AI provider, instead of an id or an address.
  model_label uuid not null default gen_random_uuid() unique,
  -- For the platform operator, who can stop a business from using the shared sender.
  sending_blocked boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  check((revision=0)=(last_mutation_id is null))
);

-- Every business has its assistant from the moment it exists, whichever path
-- creates it. Owner and business type are not known yet at this point.
create function lumin.create_assistant_profile() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into lumin.assistant_profiles(tenant_id) values(new.id) on conflict do nothing;
  return null;
end $$;
create trigger tenants_create_assistant after insert on public.tenants
  for each row execute function lumin.create_assistant_profile();
insert into lumin.assistant_profiles(tenant_id) select id from public.tenants on conflict do nothing;

create table lumin.assistant_notes (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  id uuid not null,
  revision integer not null default 1 check(revision>0),
  title text not null check(length(btrim(title)) between 1 and 120 and title !~ '[[:cntrl:]]'),
  body text not null check(length(btrim(body)) between 1 and 4000),
  source text not null check(source in ('owner','assistant')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(tenant_id,id)
);

-- A conversation belongs to the owner who started it. The browser chooses the
-- id, so it is unique only inside the business.
create table lumin.assistant_conversations (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  id uuid not null,
  actor_id uuid not null references auth.users(id) on delete cascade,
  title text not null check(length(btrim(title)) between 1 and 120 and title !~ '[[:cntrl:]]'),
  turn_count integer not null default 0 check(turn_count>=0),
  message_count integer not null default 0 check(message_count>=0),
  proposal_count integer not null default 0 check(proposal_count>=0),
  -- Size of the last request to the model.
  context_tokens bigint not null default 0 check(context_tokens>=0),
  is_full boolean not null default false,
  -- Stored messages never change. These say what is left out when they are sent
  -- to the model again: look-up results up to one message, reasoning up to another.
  trimmed_through integer not null default 0 check(trimmed_through>=0),
  unreasoned_through integer not null default 0 check(unreasoned_through>=trimmed_through),
  -- Prompt, tools and model the reasoning belongs to.
  prompt_version text check(length(prompt_version)<=100),
  -- Guests' own words stay out once the provider has declined a turn that contained them.
  withhold_guest_text boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(tenant_id,id),
  unique(tenant_id,actor_id,id)
);
create index assistant_conversations_by_owner on lumin.assistant_conversations(tenant_id,actor_id,updated_at desc,id);

-- Child rows repeat tenant and owner, and the keys guarantee that they match.
-- They reference the conversation, not the tenant: owner functions lock the
-- tenant row even to read, and storing a step must not wait for that.
create table lumin.assistant_turns (
  tenant_id uuid not null,
  id uuid not null,
  actor_id uuid not null,
  conversation_id uuid not null,
  number integer not null check(number>0),
  mode text not null check(mode in ('explain','act')),
  status text not null default 'running' check(status in ('running','completed','stopped','failed','interrupted')),
  -- Null when the owner asked to carry on.
  request text check(length(request) between 1 and 4000),
  reply text not null default '' check(octet_length(reply)<=262144),
  question boolean not null default false,
  activities jsonb not null default '[]'::jsonb check(jsonb_typeof(activities)='array' and octet_length(activities::text)<=65536),
  -- Whose words were read, such as notes of customers. A card that is drafted later says so.
  sources text[] not null default '{}' check(cardinality(sources)<=20),
  problem jsonb check(jsonb_typeof(problem)='object'),
  -- The provider declined this turn. Nothing of it is ever sent again, or every later question would be declined too.
  declined boolean not null default false,
  -- One process runs a turn and renews its lease. An expired lease means that process is gone.
  lease_token uuid,
  lease_until timestamptz,
  stop_requested boolean not null default false,
  model_calls integer not null default 0 check(model_calls>=0),
  units bigint not null default 0 check(units>=0),
  -- What is booked for the request that is running, and the day it is booked on.
  reserved bigint not null default 0 check(reserved>=0),
  reserved_on date,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  -- What was looked up for it has been erased. The model knows nothing of it any more, the owner can still read it.
  forgotten boolean not null default false,
  primary key(tenant_id,id),
  unique(tenant_id,conversation_id,id),
  unique(tenant_id,conversation_id,number),
  foreign key(tenant_id,actor_id,conversation_id) references lumin.assistant_conversations(tenant_id,actor_id,id) on delete cascade,
  check((status='running')=(finished_at is null)),
  check((status='running')=(lease_token is not null and lease_until is not null)),
  check(status='running' or reserved=0),
  check(case when status in ('failed','interrupted') then problem is not null when status='completed' then true else problem is null end)
);
create unique index assistant_turns_one_running on lumin.assistant_turns(tenant_id,conversation_id) where status='running';
create index assistant_turns_recent on lumin.assistant_turns(tenant_id,started_at desc);
create index assistant_turns_to_forget on lumin.assistant_turns(finished_at) where not forgotten and finished_at is not null;

-- Exactly what the model was sent and what it answered, in order. `json`, not
-- `jsonb`: the text must come back byte for byte, because a reordered key
-- would invalidate everything the model reasoned after it.
create table lumin.assistant_messages (
  tenant_id uuid not null,
  actor_id uuid not null,
  conversation_id uuid not null,
  sequence integer not null check(sequence>0),
  turn_id uuid not null,
  role text not null check(role in ('user','assistant','system')),
  content json not null check(json_typeof(content)='array' and octet_length(content::text)<=2097152),
  created_at timestamptz not null default clock_timestamp(),
  primary key(tenant_id,conversation_id,sequence),
  foreign key(tenant_id,actor_id,conversation_id) references lumin.assistant_conversations(tenant_id,actor_id,id) on delete cascade,
  foreign key(tenant_id,conversation_id,turn_id) references lumin.assistant_turns(tenant_id,conversation_id,id) on delete cascade
);
create function lumin.reject_assistant_message_update() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin raise exception 'ASSISTANT_MESSAGE_IMMUTABLE' using errcode='55000'; end $$;
create trigger assistant_messages_append_only before update on lumin.assistant_messages
  for each row execute function lumin.reject_assistant_message_update();

-- What the owner was shown and decided. It outlives the conversation, because
-- it is the record of who approved what.
create table lumin.assistant_proposals (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_id uuid not null,
  conversation_id uuid,
  turn_id uuid,
  number integer not null check(number>0),
  tool_use_id text not null check(length(tool_use_id) between 1 and 128),
  -- A name the assistant gave it, to refer to it and to replace it while it waits.
  ref text check(ref ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- What the owner is shown, and what is executed. Both are covered by the digest.
  view jsonb not null check(jsonb_typeof(view)='object' and octet_length(view::text)<=1048576),
  steps jsonb not null check(jsonb_typeof(steps)='array' and jsonb_array_length(steps) between 1 and 20 and octet_length(steps::text)<=1048576),
  -- Temporary ids of what it will create, and such ids that it uses itself.
  creates uuid[] not null default '{}' check(cardinality(creates)<=20),
  needs uuid[] not null default '{}' check(cardinality(needs)<=60),
  -- Earlier proposals about the same thing. They only have to be decided first.
  after uuid[] not null default '{}' check(cardinality(after)<=60),
  digest text not null check(digest ~ '^[a-f0-9]{64}$'),
  status text not null default 'waiting'
    check(status in ('waiting','applied','rejected','withdrawn','stale','failed','expired')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid,
  -- Real ids of what was created, by temporary id.
  objects jsonb not null default '{}'::jsonb check(jsonb_typeof(objects)='object'),
  receipt jsonb check(jsonb_typeof(receipt)='object'),
  problem jsonb check(jsonb_typeof(problem)='object'),
  unique(tenant_id,id),
  unique(tenant_id,conversation_id,number),
  unique(tenant_id,conversation_id,tool_use_id),
  foreign key(tenant_id,actor_id,conversation_id) references lumin.assistant_conversations(tenant_id,actor_id,id)
    on delete set null (conversation_id),
  foreign key(tenant_id,conversation_id,turn_id) references lumin.assistant_turns(tenant_id,conversation_id,id)
    on delete set null (turn_id),
  check((status='applied')=(receipt is not null)),
  check((status in ('waiting','expired'))=(decided_at is null)),
  check(status not in ('applied','rejected') or decided_by is not null),
  check(status not in ('stale','failed') or problem is not null)
);
create index assistant_proposals_by_owner on lumin.assistant_proposals(tenant_id,actor_id,created_at desc,id);
create index assistant_proposals_waiting on lumin.assistant_proposals(tenant_id,actor_id) where status='waiting';
create index assistant_proposals_with_messages on lumin.assistant_proposals(created_at) where view->'message'<>'null'::jsonb;

-- A card and its commands without the words and addresses of messages to
-- customers. That is all that is ever taken out of an old one.
create function lumin.card_without_messages(p_view jsonb) returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_set(p_view,'{message}','null') $$;
create function lumin.steps_without_messages(p_steps jsonb) returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_agg(case when step->>'kind'='messages.send' then step||'{"command":null,"facts":null}' else step end order by n)
    from jsonb_array_elements(p_steps) with ordinality x(step,n) $$;

-- What the owner read is what runs, and it runs at most once. This does not
-- depend on any application code.
create function lumin.guard_assistant_proposal() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if (new.id,new.tenant_id,new.actor_id,new.number,new.tool_use_id,new.ref,new.creates,new.needs,
      new.after,new.digest,new.created_at,new.expires_at)
     is distinct from
     (old.id,old.tenant_id,old.actor_id,old.number,old.tool_use_id,old.ref,old.creates,old.needs,
      old.after,old.digest,old.created_at,old.expires_at)
    or (new.view,new.steps) is distinct from (old.view,old.steps) and (old.status='waiting' or (new.view,new.steps)
      is distinct from (lumin.card_without_messages(old.view),lumin.steps_without_messages(old.steps)))
    or new.conversation_id is not null and new.conversation_id is distinct from old.conversation_id
    or new.turn_id is not null and new.turn_id is distinct from old.turn_id
    or old.status<>'waiting' and (new.status,new.decided_at,new.decided_by,new.objects,new.receipt,new.problem)
      is distinct from (old.status,old.decided_at,old.decided_by,old.objects,old.receipt,old.problem)
    or old.status='waiting' and new.status='waiting' and (new.decided_at,new.decided_by,new.objects,new.receipt,new.problem)
      is distinct from (old.decided_at,old.decided_by,old.objects,old.receipt,old.problem)
  then raise exception 'ASSISTANT_PROPOSAL_IMMUTABLE' using errcode='55000'; end if;
  return new;
end $$;
create trigger assistant_proposals_decided_once before update on lumin.assistant_proposals
  for each row execute function lumin.guard_assistant_proposal();

-- Units are one number that follows cost. The worst case of a request is added
-- before it is sent and corrected afterwards, so nobody can use more than the
-- limit by stopping answers or asking several things at once.
create table lumin.assistant_usage (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  period date not null check(period=date_trunc('month',period)::date),
  turns integer not null default 0 check(turns>=0),
  model_calls bigint not null default 0 check(model_calls>=0),
  input_tokens bigint not null default 0 check(input_tokens>=0),
  output_tokens bigint not null default 0 check(output_tokens>=0),
  cache_read_tokens bigint not null default 0 check(cache_read_tokens>=0),
  cache_write_tokens bigint not null default 0 check(cache_write_tokens>=0),
  units bigint not null default 0 check(units>=0),
  primary key(tenant_id,period)
);
-- All businesses together, per day, for the operator's own ceiling.
create table lumin.assistant_platform_usage (
  day date primary key,
  units bigint not null default 0 check(units>=0)
);

-- Checks the owner without a lock and opens this transaction for exactly this
-- business and this owner. Until then the role above sees no row at all.
create function lumin.assistant_scope(p_actor uuid,p_tenant uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
  select jsonb_build_object('name',t.name,'timezone',t.timezone,'currency',btrim(t.currency::text),'type',b.business_type,
      -- The business's own addresses, the only ones a link in an answer may lead to.
      'sites',(select coalesce(jsonb_agg(distinct x.site),'[]'::jsonb) from (
        select s.settings->'operating'->>'websiteUrl' as site from public.tenant_settings s where s.tenant_id=t.id
        union all select a.profile->>'origin' from public.website_adaptations a where a.tenant_id=t.id) x where x.site<>'')) into result
    from public.tenants t left join public.business_profiles b on b.tenant_id=t.id
    where t.id=p_tenant and t.status='active' and exists(select from public.tenant_members m
      where m.tenant_id=p_tenant and m.user_id=p_actor and m.role='BUSINESS_OWNER');
  if result is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  perform set_config('lumin.assistant_tenant',p_tenant::text,true),set_config('lumin.assistant_actor',p_actor::text,true);
  return result;
end $$;

-- What the assistant may know about the business that no owner function
-- returns: the frozen answers from the day it was created, and the state of
-- every booking form and website in one look, without locking the business.
create function lumin.assistant_snapshot() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare t uuid:=lumin.assistant_tenant(); zone text; inv jsonb; hours jsonb; d jsonb;
begin
  if t is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select timezone into zone from public.tenants where id=t;
  inv:=lumin.inventory_state(t);
  hours:=lumin.calendar_schedules(t);
  select document into d from public.owner_setup_documents where tenant_id=t;
  return jsonb_build_object(
    'answers',coalesce(d->'answers','{}'::jsonb),
    'facts',coalesce((select jsonb_agg(jsonb_build_object('key',f->'key','value',f->'value'))
      from jsonb_array_elements(coalesce(d->'facts','[]'::jsonb)) f where f->>'status'='confirmed'),'[]'::jsonb),
    'forms',coalesce((select jsonb_agg(jsonb_build_object(
        'serviceId',j.service_id,'versionId',f.published_version_id,
        -- False when the saved draft has changes that are not published yet.
        'draftIsLive',coalesce(v.document=j.draft,false),
        -- False when price, hours, units or names changed after publishing. The form is offline then.
        'current',coalesce(v.binding_hash=lumin.journey_binding(inv,hours,zone,j.service_id),false),
        'origin',a.profile->>'origin',
        'site',case when w.id is not null then jsonb_build_object('id',w.id,'origin',w.origin,
          'current',w.version_id=f.published_version_id,'lastLoadedAt',w.last_loaded_at) end)
        order by j.service_id)
      from public.owner_journeys j join public.flows f on f.tenant_id=j.tenant_id and f.id=j.flow_id
        left join public.owner_journey_versions v on v.tenant_id=j.tenant_id and v.flow_id=j.flow_id and v.version_id=f.published_version_id
        left join public.website_adaptations a on a.tenant_id=j.tenant_id and a.service_id=j.service_id
        left join public.website_installations w on w.tenant_id=j.tenant_id and w.service_id=j.service_id and w.active
      where j.tenant_id=t),'[]'::jsonb),
    -- Every address on which a form has ever loaded, also with a connection that has been replaced since.
    'loadedOrigins',coalesce((select jsonb_agg(distinct w.origin) from public.website_installations w
      where w.tenant_id=t and w.last_loaded_at is not null),'[]'::jsonb));
end $$;

-- An owner function answers only CONFLICT when a customer is in the middle of
-- a checkout. This tells "try again in ten minutes" apart from a real refusal.
-- Only a checkout of this service or on this unit counts, the same ones that
-- 0164 refuses for. Without either it is a change of the whole business.
create function lumin.assistant_checkout_running(p_service uuid,p_resource uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.capacity_holds h where h.tenant_id=lumin.assistant_tenant()
      and h.status='active' and h.expires_at>clock_timestamp()
      and (coalesce(p_service,p_resource) is null or h.service_id=p_service))
    or exists(select from public.resource_reservations r
      left join public.bookings b on b.tenant_id=r.tenant_id and b.id=r.booking_id
      where r.tenant_id=lumin.assistant_tenant() and r.status='held' and r.expires_at>clock_timestamp()
      and (coalesce(p_service,p_resource) is null or r.resource_id=p_resource or b.selection->>'serviceId'=p_service::text))
    or exists(select from public.bookings b where b.tenant_id=lumin.assistant_tenant() and b.state='pending_payment'
      and b.updated_at>clock_timestamp()-interval '30 minutes'
      and (coalesce(p_service,p_resource) is null or b.selection->>'serviceId'=p_service::text))
$$;

-- Ids and fixed words only. What was changed is in the proposal itself.
create function lumin.assistant_audit(p_action text,p_proposal uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_action is null or p_action not in ('applied','rejected') or not exists(select from lumin.assistant_proposals
    where id=p_proposal and tenant_id=lumin.assistant_tenant() and status=p_action)
  then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  insert into public.audit_events(tenant_id,name,data) values(lumin.assistant_tenant(),'tenant.settings_updated',
    jsonb_build_object('section','assistant','action',p_action,'proposalId',p_proposal,'actorId',lumin.assistant_actor()));
end $$;

do $lock$
declare tab text; f regprocedure;
begin
  foreach tab in array array['assistant_profiles','assistant_notes','assistant_conversations','assistant_turns',
    'assistant_messages','assistant_proposals','assistant_usage','assistant_platform_usage'] loop
    execute format('alter table lumin.%I enable row level security',tab);
    execute format('alter table lumin.%I force row level security',tab);
    execute format('revoke all on lumin.%I from public,anon,authenticated,service_role,lumin_assistant',tab);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='lumin'::regnamespace and p.proname in (
    'assistant_tenant','assistant_actor','create_assistant_profile','reject_assistant_message_update','guard_assistant_proposal',
    'card_without_messages','steps_without_messages','assistant_scope','assistant_snapshot','assistant_checkout_running','assistant_audit') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role,lumin_assistant',f);
  end loop;
end $lock$;

-- Business records: every owner of the business.
create policy same_business on lumin.assistant_profiles to lumin_assistant
  using(tenant_id=lumin.assistant_tenant()) with check(tenant_id=lumin.assistant_tenant());
create policy same_business on lumin.assistant_notes to lumin_assistant
  using(tenant_id=lumin.assistant_tenant()) with check(tenant_id=lumin.assistant_tenant());
create policy same_business on lumin.assistant_usage to lumin_assistant
  using(tenant_id=lumin.assistant_tenant()) with check(tenant_id=lumin.assistant_tenant());
-- Conversations and the proposals made in them: only the owner they belong to.
create policy same_owner on lumin.assistant_conversations to lumin_assistant
  using(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor())
  with check(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor());
create policy same_owner on lumin.assistant_turns to lumin_assistant
  using(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor())
  with check(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor());
create policy same_owner on lumin.assistant_messages to lumin_assistant
  using(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor())
  with check(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor());
create policy same_owner on lumin.assistant_proposals to lumin_assistant
  using(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor())
  with check(tenant_id=lumin.assistant_tenant() and actor_id=lumin.assistant_actor());
-- One number per day without any business in it.
create policy platform_total on lumin.assistant_platform_usage to lumin_assistant using(true) with check(true);

-- Only the verbs and columns the API uses. Contents are never updatable.
grant select,update(revision,last_mutation_id,enabled,name,tone,instructions,share_contact_details,updated_at)
  on lumin.assistant_profiles to lumin_assistant;
grant select,insert,update(revision,title,body,updated_at),delete on lumin.assistant_notes to lumin_assistant;
grant select,insert,update(title,turn_count,message_count,proposal_count,context_tokens,is_full,trimmed_through,
  unreasoned_through,prompt_version,withhold_guest_text,updated_at),delete on lumin.assistant_conversations to lumin_assistant;
grant select,insert,update(status,reply,question,activities,problem,declined,lease_token,lease_until,stop_requested,
  sources,model_calls,units,reserved,reserved_on,finished_at) on lumin.assistant_turns to lumin_assistant;
grant select,insert on lumin.assistant_messages to lumin_assistant;
grant select,insert,update(status,decided_at,decided_by,objects,receipt,problem) on lumin.assistant_proposals to lumin_assistant;
grant select,insert,update on lumin.assistant_usage,lumin.assistant_platform_usage to lumin_assistant;
grant execute on function lumin.assistant_tenant(),lumin.assistant_actor(),lumin.assistant_scope(uuid,uuid),lumin.assistant_snapshot(),
  lumin.assistant_checkout_running(uuid,uuid),lumin.assistant_audit(text,uuid),
  -- Used by the trigger on proposals.
  lumin.card_without_messages(jsonb),lumin.steps_without_messages(jsonb) to lumin_assistant;
commit;
