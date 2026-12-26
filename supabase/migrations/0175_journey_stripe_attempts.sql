-- Durable Stripe test-mode attempts. Separate from website_test_attempts.
-- A mock confirmation is not a Stripe observation. Client tokens and secrets are not stored.
begin;
create table public.journey_stripe_attempts (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id),
  booking_id uuid not null,
  quote_id uuid not null unique,
  hold_id uuid not null,
  account_id text not null check (account_id ~ '^acct_[A-Za-z0-9]{8,64}$'),
  amount bigint not null check (amount between 50 and 99999999),
  currency text not null check (currency = 'USD'),
  intent_id text unique check (intent_id is null or intent_id ~ '^pi_[A-Za-z0-9]{8,128}$'),
  state text not null check (state in ('created','requires_payment','processing','verified','failed','reconciliation_required')),
  livemode boolean not null default false check (livemode = false),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  foreign key (tenant_id, booking_id) references public.bookings(tenant_id, id)
);
create index journey_stripe_attempts_intent on public.journey_stripe_attempts(intent_id);
alter table public.journey_stripe_attempts enable row level security;
alter table public.journey_stripe_attempts force row level security;
revoke all on public.journey_stripe_attempts from public, anon, authenticated, service_role;
grant select, insert, update on public.journey_stripe_attempts to service_role;

-- Confirm only after a verified test-mode observation. Never writes staging_mock.
create function public.confirm_journey_stripe_attempt(p_quote uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  attempt public.journey_stripe_attempts;
  booking public.bookings;
  hold public.capacity_holds;
  payment public.payments;
  confirmed jsonb;
begin
  select * into attempt from public.journey_stripe_attempts where quote_id = p_quote for update;
  if not found or attempt.livemode or attempt.state <> 'verified' or attempt.intent_id is null then
    raise exception 'STRIPE_ATTEMPT_UNVERIFIED' using errcode = '22023';
  end if;
  select * into booking from public.bookings where id = attempt.booking_id and tenant_id = attempt.tenant_id for update;
  if not found or booking.state not in ('draft','confirmed') then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  if booking.state = 'draft' and booking.customer_id is null then
    insert into public.customers(tenant_id, name, email, phone)
    select attempt.tenant_id, w.record#>>'{customer,name}', w.record#>>'{customer,email}', w.record#>>'{customer,phone}'
      from public.website_booking_sessions w
     where w.booking_id = booking.id and w.quote_id = attempt.quote_id
       and coalesce(w.record#>>'{customer,name}','') <> '' and coalesce(w.record#>>'{customer,email}','') <> ''
    on conflict (tenant_id, email) do nothing;
    update public.bookings b set customer_id = c.id
      from public.customers c, public.website_booking_sessions w
     where b.id = booking.id and w.booking_id = b.id and c.tenant_id = b.tenant_id
       and c.email = w.record#>>'{customer,email}';
    select * into booking from public.bookings where id = attempt.booking_id;
  end if;
  select * into hold from public.capacity_holds where booking_id = booking.id for update;
  if booking.state = 'draft' and found and (hold.id <> attempt.hold_id or hold.status <> 'active' or hold.expires_at <= clock_timestamp()) then
    raise exception 'HOLD_EXPIRED' using errcode = '22023';
  end if;
  if booking.state = 'draft' and not found and not exists (
    select from public.resource_reservations where booking_id = booking.id and id = attempt.hold_id and status = 'held' and expires_at > clock_timestamp()
  ) then
    raise exception 'HOLD_EXPIRED' using errcode = '22023';
  end if;
  select * into payment from public.payments where booking_id = booking.id;
  if not found then
    insert into public.payments(tenant_id, booking_id, provider, provider_intent_id, state, amount, currency)
    values (attempt.tenant_id, booking.id, 'stripe_connect', attempt.intent_id, 'succeeded', attempt.amount, attempt.currency)
    returning * into payment;
  elsif payment.provider <> 'stripe_connect' or payment.provider_intent_id <> attempt.intent_id
     or payment.amount <> attempt.amount or payment.currency <> attempt.currency or payment.state <> 'succeeded' then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  confirmed := public.confirm_succeeded_payment(payment.id);
  if confirmed->>'bookingId' is distinct from booking.id::text or confirmed->>'state' is distinct from 'confirmed' then
    raise exception 'CONFLICT' using errcode = '40001';
  end if;
  update public.website_booking_sessions
     set record = record || jsonb_build_object(
       'phase', 'CONFIRMED',
       'paymentId', payment.id,
       'reference', (select reference from public.bookings where id = booking.id)
     )
   where booking_id = booking.id and quote_id = attempt.quote_id;
  return confirmed || jsonb_build_object(
    'provider', 'stripe_connect',
    'simulated', false,
    'livemode', false,
    'intentId', attempt.intent_id,
    'quoteId', attempt.quote_id
  );
end $$;
revoke all on function public.confirm_journey_stripe_attempt(uuid) from public, anon, authenticated;
grant execute on function public.confirm_journey_stripe_attempt(uuid) to service_role;
-- Website confirmation stays on the existing writer. A verified Stripe attempt
-- is accepted beside the mock ledger and never writes staging_mock.
create or replace function lumin.consume_website_allocation(b public.bookings,p public.payments) returns timestamptz
language plpgsql set search_path=pg_catalog as $$
declare
  sid uuid:=lumin.booking_service_id(b.selection);
  a public.website_test_attempts;
  stripe public.journey_stripe_attempts;
  evidence_quote uuid;
  evidence_amount bigint;
  evidence_currency text;
  w public.website_booking_sessions;
  s public.services;
  r public.resources;
  h public.capacity_holds;
  rr public.resource_reservations;
  c public.owner_calendar_scopes;
  unit_id uuid;
  pooled boolean;
  needs_capacity boolean;
  requirement integer;
  occupied_from timestamptz;
  occupied_to timestamptz;
  deadline timestamptz;
  claim jsonb;
  due numeric;
begin
  if p.provider='staging_mock' then
    select * into a from public.website_test_attempts where id=p.id and booking_id=b.id and tenant_id=b.tenant_id for update;
    if not found or a.state<>'SUCCEEDED' or a.intent_id<>'staging_mock:'||b.id or b.idempotency_key<>'website:'||a.quote_id
      or p.provider_intent_id<>a.intent_id or p.amount<>a.amount or p.currency<>a.currency
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
    evidence_quote:=a.quote_id; evidence_amount:=a.amount; evidence_currency:=a.currency;
  elsif p.provider='stripe_connect' then
    select * into stripe from public.journey_stripe_attempts
      where booking_id=b.id and tenant_id=b.tenant_id and intent_id=p.provider_intent_id for update;
    if not found or stripe.livemode or stripe.state<>'verified' or stripe.intent_id is null
      or b.idempotency_key<>'website:'||stripe.quote_id or p.amount<>stripe.amount or p.currency<>stripe.currency
      or exists(select from public.website_test_attempts where booking_id=b.id)
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
    evidence_quote:=stripe.quote_id; evidence_amount:=stripe.amount; evidence_currency:=stripe.currency;
  else
    raise exception 'CONFIRMATION_MISMATCH' using errcode='22023';
  end if;
  if p.attempt_id is not null or p.source_scope_id is not null or b.customer_id is null or b.state<>'draft'
    or b.payment_id is not null or exists(select from public.payments where booking_id=b.id and id<>p.id)
    or exists(select from public.refunds where booking_id=b.id or payment_id=p.id)
    or exists(select from public.payment_reviews where booking_id=b.id or payment_id=p.id)
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
  select * into w from public.website_booking_sessions
    where booking_id=b.id and tenant_id=b.tenant_id and quote_id=evidence_quote and expires_at>clock_timestamp() for update;
  if not found or not exists(
    select from public.website_installations i join public.flows f on f.tenant_id=i.tenant_id and f.id=i.flow_id
    join public.owner_journey_versions v on v.tenant_id=i.tenant_id and v.flow_id=i.flow_id and v.version_id=i.version_id
    join public.tenants t on t.id=i.tenant_id
    where i.id=w.site_id and i.tenant_id=w.tenant_id and i.active and i.version_id=w.version_id and i.service_id=sid
      and f.published_version_id=i.version_id and v.contract->>'paymentMode'='staging_mock'
      and v.binding_hash=lumin.journey_binding(lumin.inventory_state(t.id),lumin.calendar_schedules(t.id),t.timezone,sid))
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;

  select * into s from public.services where id=sid and tenant_id=b.tenant_id for share;
  if not found or s.inventory->>'active' is distinct from 'true' or s.inventory->>'mode'='RESERVATION_GROUP'
    or (s.inventory->>'mode'='DATE_RANGE_RESOURCE') is distinct from (s.archetype='rental')
  then raise exception 'CONFIRMATION_UNSUPPORTED' using errcode='0A000'; end if;
  needs_capacity:=s.archetype<>'rental';
  if jsonb_typeof(b.pricing#>'{total,amount}') is distinct from 'number'
    or jsonb_typeof(b.pricing#>'{deposit,amount}') is distinct from 'number'
    or (b.pricing#>>'{total,amount}') !~ '^[0-9]+$' or (b.pricing#>>'{deposit,amount}') !~ '^[0-9]+$'
    or b.pricing#>>'{total,currency}' is distinct from evidence_currency
    or b.pricing#>>'{deposit,currency}' is distinct from evidence_currency
    or (needs_capacity and b.pricing#>>'{deposit,amount}'<>'0')
  then raise exception 'CONFIRMATION_PAYMENT_INVALID' using errcode='22023'; end if;
  due:=(b.pricing#>>'{total,amount}')::numeric+(b.pricing#>>'{deposit,amount}')::numeric;
  if due is distinct from p.amount::numeric then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;

  claim:=w.record->'allocation';
  if claim->>'bookingId' is distinct from b.id::text or claim->>'serviceId' is distinct from sid::text
    or w.record->'pricing' is distinct from b.pricing or w.record->'selection' is distinct from b.selection
    or w.record#>>'{quote,due}' is distinct from evidence_amount::text
    or w.record#>>'{quote,currency}' is distinct from evidence_currency
    or (w.record#>>'{quote,option,start}')::timestamptz is distinct from b.slot_start
    or (w.record#>>'{quote,option,end}')::timestamptz is distinct from b.slot_end
    or w.record#>>'{quote,option,resourceId}' is distinct from claim->>'resourceId'
    or w.record#>>'{quote,expiresAt}' is null
    or not exists(select from public.customers where tenant_id=b.tenant_id and id=b.customer_id
      and email=w.record#>>'{customer,email}')
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended('lumin:service-capacity:'||b.tenant_id||':'||sid,0));
  select * into c from public.owner_calendar_scopes
    where tenant_id=b.tenant_id and scope='service' and target_id=sid for share;
  if not found then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  unit_id:=(claim->>'resourceId')::uuid;
  pooled:=s.inventory->>'categoryId' is not null;
  requirement:=case when s.inventory->>'mode'='SCHEDULED_CAPACITY' then (b.selection#>>'{answers,guests,quantity}')::integer else 1 end;
  if requirement is null or requirement<1 or (needs_capacity and requirement>c.capacity)
    or (not needs_capacity and unit_id is null)
    or (pooled and not exists(select from public.inventory_categories where tenant_id=b.tenant_id
        and id::text=s.inventory->>'categoryId' and active))
    or (select count(*) from public.service_resources where service_id=sid)<>(case when unit_id is not null and not pooled then 1 else 0 end)
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  if unit_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('lumin:resource-capacity:'||b.tenant_id||':'||unit_id,0));
    select * into r from public.resources where tenant_id=b.tenant_id and id=unit_id and active and capacity>=requirement for share;
    if not found or r.inventory is null
      or (s.inventory->>'locationId' is not null and s.inventory->>'locationId' is distinct from r.inventory->>'locationId')
      or (pooled and s.inventory->>'categoryId' is distinct from r.inventory->>'categoryId')
      or (not pooled and not exists(select from public.service_resources where tenant_id=b.tenant_id
        and service_id=sid and resource_id=unit_id and quantity_required=1))
    then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  end if;
  occupied_from:=b.slot_start-make_interval(mins=>c.prep_minutes+c.travel_minutes);
  occupied_to:=b.slot_end+make_interval(mins=>c.cleanup_minutes+c.travel_minutes+
    greatest((s.inventory->>'turnaroundMinutes')::integer,(r.inventory->>'turnaroundMinutes')::integer,0));
  if (claim->>'occupiedStart')::timestamptz is distinct from occupied_from
    or (claim->>'occupiedEnd')::timestamptz is distinct from occupied_to
    or exists(select from public.owner_calendar_blocks where tenant_id=b.tenant_id
      and starts_at<occupied_to and ends_at>occupied_from
      and (scope='business' or scope='service' and target_id=sid or scope='resource' and target_id=unit_id))
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  select * into h from public.capacity_holds where booking_id=b.id for update;
  if needs_capacity is distinct from found
    or (needs_capacity and (h.tenant_id<>b.tenant_id or h.service_id<>sid or h.group_id is not null
      or h.status<>'active' or h.slot_start<>b.slot_start or h.slot_end<>b.slot_end))
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  select * into rr from public.resource_reservations where booking_id=b.id for update;
  if (unit_id is not null) is distinct from found
    or exists(select from public.resource_reservations where booking_id=b.id and id<>rr.id)
    or (unit_id is not null and (rr.resource_id<>unit_id or rr.tenant_id<>b.tenant_id or rr.group_id is not null
      or rr.slot_start<>occupied_from or rr.slot_end<>occupied_to or rr.quantity<>requirement or rr.status<>'held'))
    or claim->>'holdId' is distinct from coalesce(h.id,rr.id)::text
    or claim->>'reservationId' is distinct from rr.id::text
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  deadline:=least(h.expires_at,rr.expires_at);
  if deadline is null or not isfinite(deadline) or deadline<=clock_timestamp()
    or date_trunc('milliseconds',deadline) is distinct from (claim->>'expiresAt')::timestamptz
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  if needs_capacity and not lumin.consume_hold(b.id) then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  if unit_id is not null and lumin.consume_resource_holds(b.id)<>1 then
    raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001';
  end if;
  deadline:=least(deadline,(w.record#>>'{quote,expiresAt}')::timestamptz,w.expires_at);
  if deadline<=clock_timestamp() then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
  insert into lumin.website_allocations(booking_id,tenant_id,payment_id,customer_id,customer_snapshot,answers_snapshot,
      service_id,site_id,version_id,quote_id,
      hold_id,reservation_id,resource_id,units,starts_at,ends_at,occupied_start,occupied_end)
    values(b.id,b.tenant_id,p.id,b.customer_id,w.record->'customer',w.record->'answers',
      sid,w.site_id,w.version_id,evidence_quote,h.id,rr.id,unit_id,requirement,
      b.slot_start,b.slot_end,occupied_from,occupied_to);
  return deadline;
end $$;
revoke all on function lumin.consume_website_allocation(public.bookings,public.payments) from public,anon,authenticated,service_role;
-- Confirmation still asserts the consumed allocation. Mock evidence stays
-- required for staging_mock. A verified test-mode Stripe payment is accepted
-- only when no mock attempt exists for that booking.
create or replace function lumin.assert_website_allocation(b public.bookings) returns void
language plpgsql set search_path=pg_catalog as $$
declare x lumin.website_allocations;
begin
  select * into x from lumin.website_allocations where booking_id=b.id;
  if not found or (x.tenant_id,x.payment_id,x.customer_id,x.service_id,x.starts_at,x.ends_at,'website:'||x.quote_id)
    is distinct from (b.tenant_id,b.payment_id,b.customer_id,lumin.booking_service_id(b.selection),b.slot_start,b.slot_end,b.idempotency_key)
    or not (
      exists(select from public.website_test_attempts a join public.payments p
       on p.id=a.id and p.booking_id=a.booking_id and p.tenant_id=a.tenant_id
       where a.id=x.payment_id and a.booking_id=b.id and a.tenant_id=x.tenant_id and a.quote_id=x.quote_id
         and p.provider='staging_mock' and p.provider_intent_id=a.intent_id and p.amount=a.amount and p.currency=a.currency)
      or exists(select from public.journey_stripe_attempts s join public.payments p
       on p.id=x.payment_id and p.booking_id=s.booking_id and p.tenant_id=s.tenant_id
       where s.booking_id=b.id and s.tenant_id=x.tenant_id and s.quote_id=x.quote_id
         and s.state='verified' and s.livemode=false and s.intent_id is not null
         and p.provider='stripe_connect' and p.provider_intent_id=s.intent_id and p.amount=s.amount and p.currency=s.currency
         and not exists(select from public.website_test_attempts where booking_id=b.id))
    )
    or (x.hold_id is not null and not exists(select from public.capacity_holds h
      where h.id=x.hold_id and h.tenant_id=x.tenant_id and h.booking_id=b.id and h.service_id=x.service_id
        and h.slot_start=x.starts_at and h.slot_end=x.ends_at and h.status='consumed'))
    or (x.reservation_id is not null and not exists(select from public.resource_reservations rr
      where rr.id=x.reservation_id and rr.tenant_id=x.tenant_id and rr.booking_id=b.id and rr.resource_id=x.resource_id
        and rr.slot_start=x.occupied_start and rr.slot_end=x.occupied_end and rr.status='consumed' and rr.quantity=x.units))
    or exists(select from public.capacity_holds h where h.booking_id=b.id and h.id is distinct from x.hold_id)
    or exists(select from public.resource_reservations rr where rr.booking_id=b.id and rr.id is distinct from x.reservation_id)
  then raise exception 'CONFIRMATION_HOLD_INVALID' using errcode='40001'; end if;
end $$;
revoke all on function lumin.assert_website_allocation(public.bookings) from public,anon,authenticated,service_role;
commit;
