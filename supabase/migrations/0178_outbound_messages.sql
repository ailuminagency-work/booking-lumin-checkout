-- Emails and texts to customers: the ones an owner approved one by one, and
-- confirmations and reminders by a rule the owner switched on. One row is one
-- message to one person about that person's own booking or enquiry. A worker
-- sends them and records what happened. Every rule that must hold at the moment
-- of sending is checked here, in the statement that hands the message out.
begin;

alter table lumin.owner_leads add constraint owner_leads_same_business unique(tenant_id,id);

create table lumin.outbound_messages (
  -- Also the provider's idempotency key.
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  proposal_id uuid,
  approved_by uuid,
  -- `confirmation`, or `reminder:` and the name of the rule. Null for an approved message.
  automatic text check(automatic ~ '^(confirmation|reminder:[a-z][a-z0-9_-]{0,39})$'),
  channel text not null check(channel in ('email','sms')),
  booking_id uuid,
  lead_id uuid,
  -- What the text says about the booking. Once that is no longer true it is not sent.
  booking_state text check(booking_state in ('confirmed','completed','cancelled','refunded')),
  booking_start timestamptz,
  recipient_name text check(length(btrim(recipient_name)) between 1 and 400),
  -- The approved address, erased as soon as the outcome is final. The masked
  -- hint stays for the owner's record, the hash for the limits until the text is erased.
  address text check(length(address) between 3 and 254),
  address_hint text not null check(length(address_hint) between 1 and 254),
  address_hash text not null check(address_hash ~ '^[a-f0-9]{64}$'),
  sender_name text not null check(length(btrim(sender_name)) between 1 and 200 and sender_name !~ '[[:cntrl:]]'),
  reply_to text check(length(reply_to) between 3 and 254),
  subject text check(length(btrim(subject)) between 1 and 400 and subject !~ '[[:cntrl:]]'),
  body text check(length(btrim(body)) between 1 and 5000),
  state text not null default 'queued' check(state in ('queued','sending','sent','failed','unconfirmed','expired','cancelled')),
  attempts integer not null default 0 check(attempts between 0 and 10),
  first_attempt_at timestamptz,
  -- An attempt ended without an answer. So it may have arrived, whatever happens to it later.
  maybe_sent boolean not null default false,
  available_at timestamptz not null default clock_timestamp(),
  send_before timestamptz not null,
  lease_token uuid,
  lease_until timestamptz,
  provider text check(provider ~ '^[a-z_]{1,40}$'),
  provider_message_id text check(length(provider_message_id) between 1 and 200),
  -- A fixed reason, never a provider's text.
  problem text check(problem in ('OPTED_OUT','INVALID_ADDRESS','REFUSED','SENDER_REJECTED','RETRIES_EXHAUSTED','NOT_CONNECTED',
    'UNKNOWN_OUTCOME','TOO_LATE','TOO_LONG','BOOKING_CHANGED','LIMIT_REACHED','CANCELLED','NOT_ALLOWED')),
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  erased_at timestamptz,
  foreign key(tenant_id,proposal_id) references lumin.assistant_proposals(tenant_id,id) on delete set null (proposal_id),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id) on delete cascade,
  foreign key(tenant_id,lead_id) references lumin.owner_leads(tenant_id,id) on delete cascade,
  check(num_nonnulls(booking_id,lead_id)=1),
  check((booking_id is null)=(booking_state is null) and (booking_id is null)=(booking_start is null)),
  check((automatic is null)=(approved_by is not null) and (automatic is null or booking_id is not null)),
  check(erased_at is not null or body is not null and recipient_name is not null and (channel='email')=(subject is not null)),
  check((state='sending')=(lease_token is not null and lease_until is not null)),
  check((state in ('queued','sending'))=(finished_at is null)),
  check((state in ('queued','sending'))=(address is not null)),
  check((state in ('failed','unconfirmed','expired','cancelled'))=(problem is not null)),
  check(erased_at is null or finished_at is not null)
);
create index outbound_messages_by_business on lumin.outbound_messages(tenant_id,created_at desc,id);
create index outbound_messages_by_proposal on lumin.outbound_messages(tenant_id,proposal_id);
create index outbound_messages_recently_sent on lumin.outbound_messages(finished_at,tenant_id,address_hash) where state in ('sent','unconfirmed');
create index outbound_messages_due on lumin.outbound_messages(channel,available_at,id) where state in ('queued','sending');
create index outbound_messages_to_erase on lumin.outbound_messages(finished_at) where erased_at is null and finished_at is not null;
-- A booking gets each automatic message once for the same time.
create unique index outbound_messages_automatic_once on lumin.outbound_messages(booking_id,channel,automatic,booking_start)
  where automatic is not null;
-- To find what was confirmed a moment ago, however many bookings there are.
create index booking_state_history_confirmed_at on public.booking_state_history(at) where to_state='confirmed';

-- The approved words and person cannot change on the way out, a finished
-- message is never sent again, and its text can only be erased.
create function lumin.guard_outbound_message() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if (new.id,new.tenant_id,new.approved_by,new.automatic,new.channel,new.booking_id,new.lead_id,new.booking_state,new.booking_start,
      new.address_hint,new.sender_name,new.created_at,new.send_before)
     is distinct from
     (old.id,old.tenant_id,old.approved_by,old.automatic,old.channel,old.booking_id,old.lead_id,old.booking_state,old.booking_start,
      old.address_hint,old.sender_name,old.created_at,old.send_before)
    or new.erased_at is null and new.address_hash is distinct from old.address_hash
    or new.proposal_id is not null and new.proposal_id is distinct from old.proposal_id
    or new.address is not null and new.address is distinct from old.address
    or new.erased_at is null and (new.recipient_name,new.reply_to,new.subject,new.body)
      is distinct from (old.recipient_name,old.reply_to,old.subject,old.body)
    or new.erased_at is not null and num_nonnulls(new.recipient_name,new.reply_to,new.subject,new.body)>0
    or old.finished_at is not null and (new.state,new.finished_at,new.problem,new.provider,new.provider_message_id)
      is distinct from (old.state,old.finished_at,old.problem,old.provider,old.provider_message_id)
    or old.state='queued' and (new.state='sent' or new.state='unconfirmed' and not old.maybe_sent)
    or old.maybe_sent and not new.maybe_sent
  then raise exception 'OUTBOUND_MESSAGE_IMMUTABLE' using errcode='55000'; end if;
  return new;
end $$;
create trigger outbound_messages_fixed_once_written before update on lumin.outbound_messages
  for each row execute function lumin.guard_outbound_message();

-- People who opted out and addresses that do not work. For all businesses
-- together, because all of them send from the same address and number.
create table lumin.message_suppressions (
  channel text not null check(channel in ('email','sms')),
  address_hash text not null check(address_hash ~ '^[a-f0-9]{64}$'),
  reason text not null check(reason in ('OPTED_OUT','INVALID_ADDRESS')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(channel,address_hash)
);
-- An opt-out is kept for a month and renewed whenever the provider refuses the
-- number again. The provider keeps it as long as it holds, and lets the number
-- through once its owner has answered START. Only it hears of that.
create function lumin.is_suppressed(p_channel text,p_hash text) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select from lumin.message_suppressions where channel=p_channel and address_hash=p_hash and created_at>statement_timestamp()-interval '30 days')
$$;
-- For drafting: answers only about addresses the caller already has.
create function lumin.suppressed_addresses(p_channel text,p_hashes text[]) returns text[]
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(array_agg(hash),'{}') from unnest(p_hashes) hash where lumin.is_suppressed(p_channel,hash)
$$;

-- What may have left within a day: for one person of one business, for one
-- business, or for all together. What is just being sent counts as well.
create function lumin.outbound_count(p_tenant uuid,p_hash text) returns bigint
language sql stable set search_path=pg_catalog as $$
  select (select count(*) from lumin.outbound_messages where state in ('sent','unconfirmed') and finished_at>statement_timestamp()-interval '24 hours'
      and (p_tenant is null or tenant_id=p_tenant) and (p_hash is null or address_hash=p_hash))
    +(select count(*) from lumin.outbound_messages where state='sending' and (p_tenant is null or tenant_id=p_tenant) and (p_hash is null or address_hash=p_hash))
$$;

-- Hands out one message, or null when nothing is due. A message that may no
-- longer be sent gets its final state here instead. One at a time, so a process
-- that dies can leave only one message in doubt.
create function lumin.next_outbound_message(p_channel text,p_lease uuid,p_seconds integer,
  p_per_address integer,p_per_business integer,p_platform integer) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare m lumin.outbound_messages; b public.bookings; verdict text; outcome text; whole boolean; ids uuid[]; later timestamptz;
begin
  if p_channel not in ('email','sms') or p_lease is null or p_seconds not between 5 and 300
    or least(p_per_address,p_per_business,p_platform)<1 then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  -- One at a time for all servers together, so that no limit is passed by two at once.
  perform pg_advisory_xact_lock(hashtextextended('lumin.next_outbound_message',0));
  for i in 1..50 loop
    select * into m from lumin.outbound_messages
      where channel=p_channel and (state='queued' and available_at<=clock_timestamp() or state='sending' and lease_until<=clock_timestamp())
      order by available_at,id limit 1 for update skip locked;
    if not found then return null; end if;
    verdict:=null; outcome:='failed'; b:=null;
    -- The process that was sending it is gone, so nobody knows how that ended.
    if m.state='sending' then m.maybe_sent:=true; end if;
    if m.maybe_sent and (m.channel='sms' or m.attempts>=10 or m.first_attempt_at<clock_timestamp()-interval '23 hours') then
      -- A text cannot be repeated safely. An email can, but only while the provider still knows its key.
      verdict:='UNKNOWN_OUTCOME';
    elsif m.send_before<=clock_timestamp() then verdict:='TOO_LATE'; outcome:='expired';
    elsif not exists(select from public.tenants t join lumin.assistant_profiles p on p.tenant_id=t.id
        where t.id=m.tenant_id and t.status='active' and not p.sending_blocked)
      or m.approved_by is not null and not exists(select from public.tenant_members
        where tenant_id=m.tenant_id and user_id=m.approved_by and role='BUSINESS_OWNER') then verdict:='NOT_ALLOWED';
    elsif lumin.is_suppressed(m.channel,m.address_hash) then verdict:='OPTED_OUT';
    elsif m.state='queued' and (lumin.outbound_count(m.tenant_id,m.address_hash)>=p_per_address or lumin.outbound_count(m.tenant_id,null)>=p_per_business
      or lumin.outbound_count(null,null)>=p_platform) then
      -- It waits for a free place as long as it may still leave, and with it everything else of a business that has
      -- none left. One after the other, a few thousand messages would hold up all other businesses for minutes.
      whole:=lumin.outbound_count(m.tenant_id,null)>=p_per_business or lumin.outbound_count(null,null)>=p_platform;
      later:=clock_timestamp()+interval '15 minutes';
      select array_agg(id) into ids from (select id from lumin.outbound_messages where channel=p_channel and state='queued' and available_at<=clock_timestamp()
        and (id=m.id or whole and tenant_id=m.tenant_id and send_before>clock_timestamp()) for update skip locked) q;
      update lumin.outbound_messages set available_at=later where id=any(ids) and send_before>later;
      update lumin.outbound_messages set state=case when maybe_sent then 'unconfirmed' else 'failed' end,problem=case when maybe_sent then 'UNKNOWN_OUTCOME' else 'LIMIT_REACHED' end,
        finished_at=clock_timestamp(),address=null where id=any(ids) and send_before<=later;
      continue;
    elsif m.booking_id is not null then
      select * into b from public.bookings where tenant_id=m.tenant_id and id=m.booking_id;
      -- Paying the money back does not change that it is cancelled.
      if b.slot_start is distinct from m.booking_start or b.state is distinct from m.booking_state and not (m.booking_state='cancelled' and b.state='refunded')
        then verdict:='BOOKING_CHANGED'; end if;
    end if;
    if verdict is null then
      update lumin.outbound_messages set state='sending',attempts=attempts+1,maybe_sent=m.maybe_sent,lease_token=p_lease,
        first_attempt_at=coalesce(first_attempt_at,clock_timestamp()),
        lease_until=clock_timestamp()+make_interval(secs=>p_seconds) where id=m.id returning * into m;
      return jsonb_build_object('id',m.id,'tenantId',m.tenant_id,'channel',m.channel,'address',m.address,'addressHash',m.address_hash,
        'senderName',m.sender_name,'replyTo',m.reply_to,'subject',m.subject,'body',m.body,'attempts',m.attempts);
    end if;
    if m.maybe_sent then verdict:='UNKNOWN_OUTCOME'; outcome:='unconfirmed'; end if;
    update lumin.outbound_messages set state=outcome,problem=verdict,maybe_sent=m.maybe_sent,finished_at=clock_timestamp(),address=null,
      lease_token=null,lease_until=null where id=m.id;
  end loop;
  return null;
end $$;

-- What the provider answered. Only the process holding the lease may say so. A
-- repetition because of UNKNOWN_OUTCOME means that the answer got lost.
create function lumin.settle_outbound_message(p_id uuid,p_lease uuid,p_outcome text,p_problem text,p_provider text,
  p_provider_message_id text,p_retry_seconds integer) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare m lumin.outbound_messages;
begin
  if p_outcome not in ('sent','failed','unconfirmed','retry') or p_outcome in ('failed','unconfirmed') and p_problem is null or p_outcome='sent' and p_problem is not null
    or p_outcome='retry' and coalesce(p_problem,'UNKNOWN_OUTCOME')<>'UNKNOWN_OUTCOME' or (p_outcome='retry')<>(p_retry_seconds is not null) then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  select * into m from lumin.outbound_messages where id=p_id and state='sending' and lease_token=p_lease for update;
  if not found then return false; end if;
  m.maybe_sent:=m.maybe_sent or p_problem is not distinct from 'UNKNOWN_OUTCOME';
  if p_outcome='retry' and m.attempts<5 then
    update lumin.outbound_messages set state='queued',maybe_sent=m.maybe_sent,lease_token=null,lease_until=null,
      available_at=clock_timestamp()+make_interval(secs=>least(greatest(p_retry_seconds,1),3600)) where id=p_id;
    return true;
  end if;
  -- The provider has never seen what it refuses now. Everything else that follows a lost answer leaves it open.
  if p_outcome='retry' then p_outcome:='failed'; p_problem:='RETRIES_EXHAUSTED'; end if;
  if m.maybe_sent and p_problem in ('RETRIES_EXHAUSTED','SENDER_REJECTED','NOT_CONNECTED') then p_outcome:='unconfirmed'; p_problem:='UNKNOWN_OUTCOME'; end if;
  update lumin.outbound_messages set state=p_outcome,problem=p_problem,maybe_sent=m.maybe_sent,
    provider=p_provider,provider_message_id=p_provider_message_id,finished_at=clock_timestamp(),
    address=null,lease_token=null,lease_until=null where id=p_id;
  if p_problem in ('OPTED_OUT','INVALID_ADDRESS') then
    insert into lumin.message_suppressions(channel,address_hash,reason) values(m.channel,m.address_hash,p_problem)
      on conflict(channel,address_hash) do update set reason=excluded.reason,created_at=clock_timestamp();
  end if;
  return true;
end $$;

-- The automatic messages that owners have switched on, one row for each channel.
create function lumin.automatic_rules(p_tenant uuid) returns table(tenant_id uuid,config jsonb,automatic text,minutes integer,channel text)
language sql stable set search_path=pg_catalog as $$
  select c.tenant_id,c.config,'confirmation',null::integer,ch from public.tenant_notification_planner_configs c,
      jsonb_array_elements(c.config->'events') e,jsonb_array_elements_text(e->'channels') ch
    where e->>'event'='booking.confirmed' and (p_tenant is null or c.tenant_id=p_tenant)
  union all
  select c.tenant_id,c.config,'reminder:'||(r->>'id'),(r->>'offsetMinutes')::integer,ch from public.tenant_notification_planner_configs c,
      jsonb_array_elements(c.config->'reminders') r,jsonb_array_elements_text(r->'channels') ch
    where p_tenant is null or c.tenant_id=p_tenant
$$;

-- Confirmations and reminders that are due by the owner's own message settings
-- and were not queued yet. Only website bookings: they carry the contact the
-- customer gave for exactly this booking. Nothing older than six hours, so
-- switching this on never sends a flood of old messages.
create function lumin.due_automatic_messages(p_limit integer) returns jsonb
-- Compiling the plan would take twenty times as long as running it.
language sql stable security definer set search_path=pg_catalog set jit=off as $$
  with rules as materialized (select * from lumin.automatic_rules(null)), candidates as (
    -- Both parts begin with a few rows from an index, whatever the number of bookings.
    select r.*,b.id as booking_id from public.booking_state_history h join public.bookings b on b.id=h.booking_id join rules r on r.tenant_id=b.tenant_id and r.minutes is null
      where h.to_state='confirmed' and h.at>statement_timestamp()-interval '6 hours'
    union
    select r.*,b.id from rules r join public.bookings b on b.tenant_id=r.tenant_id
      and b.slot_start>statement_timestamp()+make_interval(mins=>r.minutes)-least(interval '2 hours',make_interval(mins=>r.minutes))
      and b.slot_start<=statement_timestamp()+make_interval(mins=>r.minutes)
      -- Whoever books later than that gets no reminder.
      and (select max(h.at) from public.booking_state_history h where h.booking_id=b.id and h.to_state='confirmed')<b.slot_start-make_interval(mins=>r.minutes)
  ), due as (
    select r.*,b.id,b.reference,b.state,b.slot_start,b.slot_end,b.pricing,x.customer_snapshot,s.name as service_name,
      t.name as tenant_name,t.timezone,ts.settings->'operating' as operating
    from candidates r join public.tenants t on t.id=r.tenant_id and t.status='active'
      left join public.tenant_settings ts on ts.tenant_id=r.tenant_id
      join lumin.assistant_profiles p on p.tenant_id=r.tenant_id and not p.sending_blocked
      join public.bookings b on b.id=r.booking_id and b.state='confirmed' and b.slot_start>statement_timestamp()
      join lumin.website_allocations x on x.tenant_id=r.tenant_id and x.booking_id=b.id
      join public.services s on s.tenant_id=r.tenant_id and s.id=x.service_id
    -- A moved booking gets its reminder for the new time. Its confirmation comes again only if the first one never left.
    where not exists(select from lumin.outbound_messages m where m.booking_id=b.id and m.channel=r.channel and m.automatic=r.automatic
        and (m.booking_start=b.slot_start or r.minutes is null and m.state in ('queued','sending','sent','unconfirmed')))
    order by b.slot_start,b.id limit least(greatest(p_limit,1),200)
  )
  select coalesce(jsonb_agg(jsonb_build_object('tenantId',tenant_id,'business',jsonb_build_object('name',tenant_name,'timezone',timezone,
      'email',coalesce(operating->>'email',''),'phone',coalesce(operating->>'phone','')),'config',config,
    'automatic',automatic,'channel',channel,'bookingId',id,'reference',reference,'state',state,'start',slot_start,'end',slot_end,
    'pricing',pricing,'serviceName',service_name,'customer',jsonb_build_object('name',customer_snapshot->>'name',
      'email',customer_snapshot->>'email','phone',customer_snapshot->>'phone'))),'[]'::jsonb) from due
$$;
-- Queues one of them. `p_problem` records why it cannot be sent, for example a missing number.
create function lumin.queue_automatic_message(p_message jsonb,p_problem text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into lumin.outbound_messages(id,tenant_id,automatic,channel,booking_id,booking_state,booking_start,recipient_name,
    address,address_hint,address_hash,sender_name,reply_to,subject,body,send_before,state,problem,finished_at)
  select (p_message->>'id')::uuid,b.tenant_id,p_message->>'automatic',p_message->>'channel',b.id,b.state,b.slot_start,p_message->>'recipientName',
    case when p_problem is null then p_message->>'address' end,p_message->>'addressHint',p_message->>'addressHash',
    p_message->>'senderName',p_message->>'replyTo',p_message->>'subject',p_message->>'body',
    -- "See you tomorrow" is wrong half a day later. The same limits as for messages an owner approves.
    least(b.slot_start,clock_timestamp()+case p_message->>'automatic' when 'confirmation' then interval '12 hours' else interval '2 hours' end),
    case when p_problem is null then 'queued' else 'failed' end,p_problem,case when p_problem is not null then clock_timestamp() end
  from public.bookings b where b.tenant_id=(p_message->>'tenantId')::uuid and b.id=(p_message->>'bookingId')::uuid
    and b.state='confirmed' and b.slot_start=(p_message->>'start')::timestamptz
  on conflict do nothing;
  return found;
end $$;

-- What the owner has just switched off must not leave any more, and what is
-- worded differently is written again by the new rules within a minute. What the
-- planner would not write again, however young the message is, keeps its words,
-- or nobody would get it. So does what was tried, because an email can only be
-- repeated unchanged. Both end with their rule.
create function lumin.automatic_rules_changed() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  -- The limits of lumin.due_automatic_messages, ten minutes earlier.
  delete from lumin.outbound_messages m where m.tenant_id=new.tenant_id and m.automatic is not null and m.state='queued' and m.attempts=0
    and case m.automatic when 'confirmation' then exists(select from public.booking_state_history h
        where h.booking_id=m.booking_id and h.to_state='confirmed' and h.at>statement_timestamp()-interval '5 hours 50 minutes')
      else m.booking_start>statement_timestamp()+(select make_interval(mins=>greatest((r->>'offsetMinutes')::integer-110,10))
        from jsonb_array_elements(old.config->'reminders') r where 'reminder:'||(r->>'id')=m.automatic limit 1) end;
  update lumin.outbound_messages m set state=case when m.maybe_sent then 'unconfirmed' else 'cancelled' end,
      problem=case when m.maybe_sent then 'UNKNOWN_OUTCOME' else 'CANCELLED' end,finished_at=clock_timestamp(),address=null
    where m.tenant_id=new.tenant_id and m.automatic is not null and m.state='queued'
      and not exists(select from lumin.automatic_rules(new.tenant_id) r where r.automatic=m.automatic and r.channel=m.channel);
  return null;
end $$;
create trigger outbound_messages_follow_the_rules after update on public.tenant_notification_planner_configs
  for each row when (new.config is distinct from old.config) execute function lumin.automatic_rules_changed();

-- What the assistant looked up and what was written to customers is kept for 90
-- days. Questions and answers stay readable as long as the conversation is used
-- within a year, and what was decided stays on record, without the words and
-- addresses of messages.
create function lumin.erase_old_assistant_data(p_limit integer) returns integer
language plpgsql security definer set search_path=pg_catalog as $$
declare n integer; total integer:=0;
begin
  -- Answer by answer, also in a conversation that is used every day. Reasoning
  -- that came later was about what is gone now, so it is not sent again either.
  with old as (select tenant_id,id,conversation_id from lumin.assistant_turns where not forgotten and finished_at<clock_timestamp()-interval '90 days'
      order by finished_at limit p_limit for update skip locked),
    gone as (delete from lumin.assistant_messages m using old where m.tenant_id=old.tenant_id and m.conversation_id=old.conversation_id and m.turn_id=old.id),
    done as (update lumin.assistant_turns t set forgotten=true from old where t.tenant_id=old.tenant_id and t.id=old.id)
  update lumin.assistant_conversations c set unreasoned_through=c.message_count from (select distinct tenant_id,conversation_id from old) o
    where c.tenant_id=o.tenant_id and c.id=o.conversation_id;
  get diagnostics n=row_count; total:=total+n;
  delete from lumin.assistant_conversations where (tenant_id,id) in (select tenant_id,id from lumin.assistant_conversations
    where updated_at<clock_timestamp()-interval '12 months' order by updated_at limit p_limit for update skip locked);
  get diagnostics n=row_count; total:=total+n;
  update lumin.outbound_messages set erased_at=clock_timestamp(),recipient_name=null,reply_to=null,subject=null,body=null,address_hash=repeat('0',64)
    where id in (select id from lumin.outbound_messages where erased_at is null and finished_at<clock_timestamp()-interval '90 days'
      order by finished_at limit p_limit for update skip locked);
  get diagnostics n=row_count; total:=total+n;
  update lumin.assistant_proposals set status='expired' where status='waiting' and expires_at<clock_timestamp()-interval '90 days';
  update lumin.assistant_proposals set view=lumin.card_without_messages(view),steps=lumin.steps_without_messages(steps)
    where id in (select id from lumin.assistant_proposals where view->'message'<>'null'::jsonb and status<>'waiting'
      and created_at<clock_timestamp()-interval '90 days' order by created_at limit p_limit for update skip locked);
  get diagnostics n=row_count; total:=total+n;
  return total;
end $$;

do $lock$
declare f regprocedure;
begin
  alter table lumin.outbound_messages enable row level security;
  alter table lumin.outbound_messages force row level security;
  alter table lumin.message_suppressions enable row level security;
  alter table lumin.message_suppressions force row level security;
  revoke all on lumin.outbound_messages,lumin.message_suppressions from public,anon,authenticated,service_role,lumin_assistant;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='lumin'::regnamespace and p.proname in (
    'guard_outbound_message','is_suppressed','suppressed_addresses','outbound_count','next_outbound_message','settle_outbound_message',
    'automatic_rules','due_automatic_messages','queue_automatic_message','automatic_rules_changed','erase_old_assistant_data') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role,lumin_assistant',f);
  end loop;
end $lock$;
create policy same_business on lumin.outbound_messages to lumin_assistant
  using(tenant_id=lumin.assistant_tenant()) with check(tenant_id=lumin.assistant_tenant());
-- Queueing an approved message, reading the record, and cancelling what has not left yet.
grant select,insert,update(state,problem,finished_at,address) on lumin.outbound_messages to lumin_assistant;
grant execute on function lumin.suppressed_addresses(text,text[]) to lumin_assistant;
-- The worker serves all businesses and has no access to the table itself.
grant execute on function lumin.next_outbound_message(text,uuid,integer,integer,integer,integer),
  lumin.settle_outbound_message(uuid,uuid,text,text,text,text,integer),lumin.due_automatic_messages(integer),
  lumin.queue_automatic_message(jsonb,text),lumin.erase_old_assistant_data(integer) to service_role;
commit;
