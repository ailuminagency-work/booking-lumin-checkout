-- A payment attempt is exclusive to a processor for the entire life of the
-- allocation. Do not register a provider, issue credentials or move funds here.
begin;
do $prior$
begin
  if lumin.payment_readiness_contract() is not true then
    raise exception 'Unrecognized predecessor payment readiness contract';
  end if;
end $prior$;
-- A decline webhook may be retryable. Only an independently observed,
-- terminal cancellation can release a Stripe-backed checkout.
alter table public.journey_stripe_attempts drop constraint journey_stripe_attempts_state_check;
alter table public.journey_stripe_attempts add constraint journey_stripe_attempts_state_check
  check (state in ('created','requires_payment','processing','verified','failed','reconciliation_required','canceled'));
create table public.journey_paypal_attempts (
  id uuid primary key,
  tenant_id uuid not null,
  booking_id uuid not null unique,
  quote_id uuid not null unique,
  hold_id uuid not null,
  account_id text not null check (account_id ~ '^[A-Z0-9]{13}$'),
  amount bigint not null check (amount between 1 and 99999999),
  currency text not null check (currency = 'USD'),
  order_id text unique check (order_id ~ '^[A-Z0-9]{17}$'),
  capture_id text unique check (capture_id ~ '^[A-Z0-9]{17}$'),
  state text not null check (state in ('created','approval','capturing','verified','reconciliation_required','failed')),
  livemode boolean not null default false check (not livemode),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  foreign key (tenant_id,booking_id) references public.bookings(tenant_id,id),
  check (state='reconciliation_required' or (state='verified') = (capture_id is not null)),
  check (state in ('failed','reconciliation_required') or (state='created') = (order_id is null))
);
alter table public.journey_paypal_attempts enable row level security;
alter table public.journey_paypal_attempts force row level security;
revoke all on public.journey_paypal_attempts from public,anon,authenticated,service_role;
grant select,insert,update(state,order_id,capture_id,updated_at) on public.journey_paypal_attempts to service_role;

-- A shared unique key (including under repeatable read) prevents a simulator
-- and a processor from independently winning. AFTER INSERT avoids claiming an
-- idempotent ON CONFLICT DO NOTHING. Conflicting historical rows abort upgrade.
lock table public.website_test_attempts,public.journey_stripe_attempts in share row exclusive mode;
create table lumin.journey_payment_claims (
  booking_id uuid primary key,
  quote_id uuid not null unique,
  tenant_id uuid not null,
  provider text not null check(provider in ('staging_mock','stripe_connect','paypal_sandbox')),
  attempt_id uuid not null,
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id)
);
alter table lumin.journey_payment_claims enable row level security;
alter table lumin.journey_payment_claims force row level security;
revoke all on lumin.journey_payment_claims from public,anon,authenticated,service_role;
insert into lumin.journey_payment_claims(booking_id,quote_id,tenant_id,provider,attempt_id)
  select booking_id,quote_id,tenant_id,'staging_mock',id from public.website_test_attempts
  union all
  select booking_id,quote_id,tenant_id,'stripe_connect',id from public.journey_stripe_attempts;

create function lumin.claim_journey_payment() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  insert into lumin.journey_payment_claims(booking_id,quote_id,tenant_id,provider,attempt_id)
    values(new.booking_id,new.quote_id,new.tenant_id,tg_argv[0],new.id);
  return new;
end $$;
revoke all on function lumin.claim_journey_payment() from public,anon,authenticated,service_role;
create trigger journey_payment_claim after insert on public.website_test_attempts
  for each row execute function lumin.claim_journey_payment('staging_mock');
create trigger journey_payment_claim after insert on public.journey_stripe_attempts
  for each row execute function lumin.claim_journey_payment('stripe_connect');
create trigger journey_payment_claim after insert on public.journey_paypal_attempts
  for each row execute function lumin.claim_journey_payment('paypal_sandbox');

-- Never use an account from another provider, or an owner-configured account
-- without a verified connection. Hold this identity stable through the write.
create function lumin.require_journey_merchant(t uuid,processor text,account text) returns void
language plpgsql set search_path=pg_catalog as $$
begin
  perform 1 from public.payment_connections c
    join public.confirmable_payment_providers p on p.provider=c.provider
    where c.provider=processor and c.tenant_id=t and c.account_id=account
      and c.status='connected' and c.onboarding_complete and c.charges_enabled
      and (processor='paypal_sandbox' or c.payouts_enabled) and c.blocked_reason is null
      and c.last_observed_at between clock_timestamp()-interval '15 minutes' and clock_timestamp()
    for share of c,p;
  if not found then raise exception 'JOURNEY_MERCHANT_UNAVAILABLE' using errcode='42501'; end if;
end $$;
revoke all on function lumin.require_journey_merchant(uuid,text,text) from public,anon,authenticated,service_role;

create function lumin.guard_journey_processor() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare
  processor text:=tg_argv[0];
  w public.website_booking_sessions;
begin
  if tg_op='UPDATE' then
    if (new.id,new.tenant_id,new.booking_id,new.quote_id,new.hold_id,new.account_id,new.amount,new.currency,new.created_at)
        is distinct from
       (old.id,old.tenant_id,old.booking_id,old.quote_id,old.hold_id,old.account_id,old.amount,old.currency,old.created_at)
      or (old.state='verified' and new.state<>'verified')
    then raise exception 'JOURNEY_ATTEMPT_IMMUTABLE' using errcode='22023'; end if;
    if processor='stripe_connect' then
      if old.intent_id is not null and new.intent_id is distinct from old.intent_id
        or old.state in ('canceled','reconciliation_required') and old.state<>new.state
        or new.state in ('verified','canceled') and (old.intent_id is null or new.intent_id is null)
      then raise exception 'JOURNEY_INTENT_IMMUTABLE' using errcode='22023'; end if;
    else
      if (old.order_id is not null and new.order_id is distinct from old.order_id)
        or (old.capture_id is not null and new.capture_id is distinct from old.capture_id)
        or not (new.state=old.state and old.state<>'capturing'
          or old.state='created' and new.state in ('approval','failed')
          or old.state='approval' and new.state in ('capturing','failed')
          or old.state='capturing' and new.state in ('verified','reconciliation_required','failed')
          or old.state='reconciliation_required' and old.order_id is not null and old.capture_id is null and new.state in ('verified','failed'))
      then raise exception 'JOURNEY_ORDER_CONFLICT' using errcode='22023'; end if;
    end if;
    -- A verified capture can arrive after expiry. Persist its observation
    -- for reconciliation but never consume an expired hold. A new capture
    -- must still pass the same review and allocation checks as creation.
    if new.state<>'capturing' then return new; end if;
  elsif new.state<>'created' or (to_jsonb(new)->>'intent_id') is not null then
    raise exception 'JOURNEY_ATTEMPT_INVALID' using errcode='22023';
  end if;

  select * into w from public.website_booking_sessions where quote_id=new.quote_id
    and tenant_id=new.tenant_id and booking_id=new.booking_id for update;
  if not found or w.record->>'phase' is distinct from 'REVIEW'
    or w.record#>>'{hold,id}' is distinct from new.hold_id::text
    or w.record#>>'{allocation,holdId}' is distinct from new.hold_id::text
    or w.record#>>'{quote,due}' is distinct from new.amount::text
    or w.record#>>'{quote,currency}' is distinct from new.currency
    or w.expires_at<=clock_timestamp()
    or ((w.record#>>'{quote,expiresAt}')::timestamptz>clock_timestamp()) is not true
    or ((w.record#>>'{hold,expiresAt}')::timestamptz>clock_timestamp()) is not true
    or not exists(select from public.bookings b where b.tenant_id=w.tenant_id and b.id=w.booking_id
       and b.idempotency_key='website:'||new.quote_id and b.state='draft' and b.payment_id is null)
    or not (
      exists(select from public.capacity_holds h where h.tenant_id=new.tenant_id and h.booking_id=new.booking_id
        and h.id=new.hold_id and h.status='active' and h.expires_at>clock_timestamp())
      or exists(select from public.resource_reservations r where r.tenant_id=new.tenant_id and r.booking_id=new.booking_id
        and r.id=new.hold_id and r.status='held' and r.expires_at>clock_timestamp()))
    or (w.record#>>'{allocation,reservationId}' is not null and not exists(
      select from public.resource_reservations r where r.tenant_id=new.tenant_id and r.booking_id=new.booking_id
        and r.id::text=w.record#>>'{allocation,reservationId}' and r.status='held' and r.expires_at>clock_timestamp()))
  then raise exception 'JOURNEY_QUOTE_INVALID' using errcode='22023'; end if;
  perform lumin.require_journey_merchant(new.tenant_id,processor,new.account_id);
  return new;
end $$;
revoke all on function lumin.guard_journey_processor() from public,anon,authenticated,service_role;
create trigger journey_processor_guard before insert or update on public.journey_stripe_attempts
  for each row execute function lumin.guard_journey_processor('stripe_connect');
create trigger journey_processor_guard before insert or update on public.journey_paypal_attempts
  for each row execute function lumin.guard_journey_processor('paypal_sandbox');

-- Extend the existing evidence branches exactly once. The remainder of the
-- allocation proof (publication, price, customer, occupancy, clock and
-- consumption) and the single payment writer remain shared across processors.
do $migration$
declare
  writer text:=pg_get_functiondef('lumin.consume_website_allocation(public.bookings,public.payments)'::regprocedure);
  guard text:=pg_get_functiondef('lumin.assert_website_allocation(public.bookings)'::regprocedure);
  expiry text:=pg_get_functiondef('lumin.expire_website_booking(uuid,uuid,boolean)'::regprocedure);
  decl text:='  stripe public.journey_stripe_attempts;';
  branch text:='  elsif p.provider=''stripe_connect'' then';
  bound text:='    evidence_quote:=stripe.quote_id;';
  replay text:='      or exists(select from public.journey_stripe_attempts s join public.payments p';
  pending text:='    or exists(select from public.website_test_attempts where booking_id=bid and state<>''FAILED'')';
begin
  if cardinality(string_to_array(writer,decl))<>2 or cardinality(string_to_array(writer,branch))<>2
    or cardinality(string_to_array(writer,bound))<>2 or cardinality(string_to_array(guard,replay))<>2
    or cardinality(string_to_array(expiry,pending))<>2
  then raise exception 'Unrecognized website settlement authority'; end if;
  writer:=replace(writer,decl,decl||chr(10)||'  paypal public.journey_paypal_attempts;');
  writer:=replace(writer,bound,$stripe$
    perform lumin.require_journey_merchant(b.tenant_id,p.provider,stripe.account_id);
    if not exists(select from public.website_booking_sessions w0 where w0.tenant_id=b.tenant_id
      and w0.booking_id=b.id and w0.quote_id=stripe.quote_id and w0.record#>>'{hold,id}'=stripe.hold_id::text
      and w0.record#>>'{allocation,holdId}'=stripe.hold_id::text and w0.record->>'phase'='REVIEW')
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
$stripe$||bound);
  execute replace(writer,branch,$paypal$
  elsif p.provider='paypal_sandbox' then
    select * into paypal from public.journey_paypal_attempts
      where booking_id=b.id and tenant_id=b.tenant_id and capture_id=p.provider_intent_id for update;
    if not found or paypal.livemode or paypal.state<>'verified' or paypal.capture_id is null or paypal.order_id is null
      or b.idempotency_key is distinct from 'website:'||paypal.quote_id or p.amount<>paypal.amount or p.currency<>paypal.currency
      or not exists(select from public.website_booking_sessions w0 where w0.tenant_id=b.tenant_id
        and w0.booking_id=b.id and w0.quote_id=paypal.quote_id and w0.record#>>'{hold,id}'=paypal.hold_id::text
        and w0.record#>>'{allocation,holdId}'=paypal.hold_id::text and w0.record->>'phase'='REVIEW')
      or not exists(select from lumin.journey_payment_claims j where j.booking_id=b.id
        and j.tenant_id=b.tenant_id and j.quote_id=paypal.quote_id and j.provider=p.provider and j.attempt_id=paypal.id)
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
    perform lumin.require_journey_merchant(b.tenant_id,p.provider,paypal.account_id);
    evidence_quote:=paypal.quote_id; evidence_amount:=paypal.amount; evidence_currency:=paypal.currency;
$paypal$||branch);
  execute replace(guard,replay,$replay$
      or exists(select from public.journey_paypal_attempts a join public.payments p
       on p.id=x.payment_id and p.booking_id=a.booking_id and p.tenant_id=a.tenant_id
       where a.booking_id=b.id and a.tenant_id=x.tenant_id and a.quote_id=x.quote_id
         and a.hold_id=coalesce(x.hold_id,x.reservation_id) and a.state='verified'
         and not a.livemode and a.order_id is not null and a.capture_id is not null
         and p.provider='paypal_sandbox' and p.provider_intent_id=a.capture_id and p.amount=a.amount and p.currency=a.currency)
$replay$||replay);
  execute replace(expiry,pending,pending||$pending$
    or exists(select from public.journey_stripe_attempts where booking_id=bid and state<>'canceled')
    or exists(select from public.journey_paypal_attempts where booking_id=bid and state<>'failed')
$pending$);
end $migration$;

-- No caller-supplied amounts, contact details or authorization assertions.
-- A lost confirmation reply must read back the same booking and payment.
create function public.confirm_journey_paypal_attempt(p_quote uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  a public.journey_paypal_attempts;
  w public.website_booking_sessions;
  b public.bookings;
  p public.payments;
  cid uuid;
  guest jsonb;
  addr text;
  receipt jsonb;
begin
  perform lumin.group_prefix(false);
  lock table public.service_resources,public.refunds in share mode;
  select * into w from public.website_booking_sessions where quote_id=p_quote for update;
  if not found or w.expires_at<=clock_timestamp() then raise exception 'CONFLICT' using errcode='40001'; end if;
  select * into a from public.journey_paypal_attempts
    where quote_id=p_quote and tenant_id=w.tenant_id and booking_id=w.booking_id for update;
  if not found or a.livemode or a.state<>'verified' or a.capture_id is null or a.order_id is null
    or w.record#>>'{hold,id}' is distinct from a.hold_id::text
  then raise exception 'PAYPAL_ATTEMPT_UNVERIFIED' using errcode='22023'; end if;
  select * into b from public.bookings where id=a.booking_id and tenant_id=a.tenant_id
    and idempotency_key='website:'||p_quote for update;
  if not found or b.state not in ('draft','confirmed') then raise exception 'CONFLICT' using errcode='40001'; end if;
  if b.state='draft' then
    guest:=w.record->'customer';
    addr:=w.record#>>'{answers,mobile_address}';
    if b.payment_id is not null or b.customer_id is not null or w.record->>'phase' is distinct from 'REVIEW'
      or coalesce(guest->>'name','')='' or coalesce(guest->>'email','')=''
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
    insert into public.customers(tenant_id,name,email,phone)
      values(a.tenant_id,guest->>'name',guest->>'email',guest->>'phone') on conflict(tenant_id,email) do nothing;
    select id into strict cid from public.customers where tenant_id=a.tenant_id and email=guest->>'email' for share;
    update public.bookings set customer_id=cid,address=case when nullif(addr,'') is not null then jsonb_build_object('line1',addr) end
      where tenant_id=a.tenant_id and id=b.id;
    insert into public.payments(tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
      values(a.tenant_id,b.id,'paypal_sandbox',a.capture_id,'succeeded',a.amount,a.currency) returning * into p;
  else
    select * into p from public.payments where tenant_id=a.tenant_id and booking_id=b.id and id=b.payment_id
      and provider='paypal_sandbox' and provider_intent_id=a.capture_id and state='succeeded'
      and amount=a.amount and currency=a.currency for update;
    if not found or w.record->>'phase' is distinct from 'CONFIRMED'
      or w.record->>'paymentId' is distinct from p.id::text
    then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  receipt:=public.confirm_succeeded_payment(p.id);
  if receipt->>'bookingId' is distinct from b.id::text or receipt->>'paymentId' is distinct from p.id::text
    or receipt->>'state' is distinct from 'confirmed' or (receipt->>'replayed')::boolean is distinct from (b.state='confirmed')
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if b.state='draft' then
    update public.website_booking_sessions set record=record||jsonb_build_object(
      'phase','CONFIRMED','paymentId',p.id,'reference',b.reference)
      where booking_id=b.id and tenant_id=b.tenant_id and quote_id=a.quote_id;
    if not found then raise exception 'CONFLICT' using errcode='40001'; end if;
  end if;
  return receipt||jsonb_build_object('provider','paypal_sandbox','simulated',false,'livemode',false,
    'orderId',a.order_id,'captureId',a.capture_id,'quoteId',a.quote_id);
end $$;
revoke all on function public.confirm_journey_paypal_attempt(uuid) from public,anon,authenticated;
grant execute on function public.confirm_journey_paypal_attempt(uuid) to service_role;

-- Keep the exact body and role checks from 0170/0176. Replace only the
-- three reviewed witnesses and extend the same catalog check to the new
-- functions. A mismatch aborts the migration before any schema is visible.
do $advance$
declare
  witness text:=pg_get_functiondef('lumin.payment_readiness_contract()'::regprocedure);
  anchor text:='  ) expected(signature,body_hash,definer,callable,result_type)';
  path_case text:='when expected.signature in (''lumin.enforce_service_capacity_confirmation()''';
begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc
        where oid='lumin.payment_readiness_contract()'::regprocedure) is distinct from '047cb2e88c432a7819b3e0d9e0ec5b06'
    or cardinality(string_to_array(witness,anchor))<>2 or cardinality(string_to_array(witness,path_case))<>2
    or cardinality(string_to_array(witness,'d563ce186ee254daccbf6081b61f8f14'))<>2
    or cardinality(string_to_array(witness,'6d7a4f43e3506499a3548e0f7e67a814'))<>2
    or cardinality(string_to_array(witness,'5de42675d1ea001dead4ebd837dc3de2'))<>2
  then raise exception 'Unrecognized payment readiness contract'; end if;
  witness:=replace(witness,'d563ce186ee254daccbf6081b61f8f14','1abeb435d3126a612a3e63ed6b61f8ce');
  witness:=replace(witness,'6d7a4f43e3506499a3548e0f7e67a814','bd7fa6702258ecddf230048dbbb6d0f6');
  witness:=replace(witness,'5de42675d1ea001dead4ebd837dc3de2','aa89500b849b5ca49c39c1a5956b8fd0');
  witness:=replace(witness,anchor,$new$
   ,('lumin.claim_journey_payment()','9be7cc735061c415d587e946048f6178',true,false,'trigger')
   ,('lumin.guard_journey_processor()','515efe3b57e26c02a2e93b29c4e81ada',true,false,'trigger')
   ,('lumin.require_journey_merchant(uuid,text,text)','9ae6e094a801fdf046b4454102854520',false,false,'void')
   ,('public.confirm_journey_paypal_attempt(uuid)','d8bd43f21ce6de476e0ab690d28ecd6b',true,true,'jsonb')
$new$||anchor);
  execute replace(witness,path_case,$path$when expected.signature in ('lumin.claim_journey_payment()',
    'lumin.guard_journey_processor()','lumin.require_journey_merchant(uuid,text,text)',
    'public.confirm_journey_paypal_attempt(uuid)') then array['search_path=pg_catalog']::text[]
   $path$||path_case);
end $advance$;
do $check$
begin
  if lumin.payment_readiness_contract() is not true then
    raise exception 'MIGRATION_ATTESTATION_PAYMENT_CONTRACT_MISMATCH';
  end if;
end $check$;
commit;
