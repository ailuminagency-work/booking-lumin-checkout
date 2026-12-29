-- The legacy exact-slot rental branch cannot represent a pooled vehicle with
-- turnaround. The legacy capacity-only branch cannot consume both a capacity
-- hold and a physical unit. Add a narrowly scoped allocation proof to the
-- existing payment writer. It keeps its allowlist, payment locks, transition
-- checks, deadline, outbox and rollback semantics for every model.
begin;

-- Durable, immutable link between the consumed claims and the one payment.
-- A website session can expire. Confirmed history must not depend on it.
create table lumin.website_allocations (
  booking_id uuid primary key,
  tenant_id uuid not null,
  payment_id uuid not null unique,
  customer_id uuid not null,
  customer_snapshot jsonb not null check(jsonb_typeof(customer_snapshot)='object'
    and customer_snapshot ?& array['name','email']),
  answers_snapshot jsonb not null check(jsonb_typeof(answers_snapshot)='object'),
  service_id uuid not null,
  site_id uuid not null,
  version_id uuid not null,
  quote_id uuid not null unique,
  hold_id uuid, reservation_id uuid, resource_id uuid,
  units integer not null check(units>0),
  starts_at timestamptz not null,ends_at timestamptz not null,
  occupied_start timestamptz not null,occupied_end timestamptz not null,
  check(occupied_start<=starts_at and starts_at<ends_at and ends_at<=occupied_end),
  check(num_nonnulls(hold_id,reservation_id)>0 and (resource_id is null)=(reservation_id is null)),
  foreign key(tenant_id,booking_id) references public.bookings(tenant_id,id) on delete cascade,
  foreign key(tenant_id,site_id,version_id) references public.website_installations(tenant_id,id,version_id)
);
revoke all on lumin.website_allocations from public,anon,authenticated,service_role;

-- Email deduplicates a customer relationship, not a guest's booking-specific
-- contact information. Keep custom answers in the private receipt. This
-- projection supplies only the fields used in the owner booking readers.
create function lumin.owner_website_contacts(actor uuid,t uuid,ids uuid[])
returns table(booking_id uuid,customer_id uuid,name text,email text,phone text,address text)
language plpgsql security definer set search_path=pg_catalog as $$
declare is_owner boolean;
begin
  perform lumin.flow_actor(actor,t,false);
  select m.role='BUSINESS_OWNER' into is_owner from public.tenant_members m
    where m.tenant_id=t and m.user_id=actor;
  return query
    select x.booking_id,x.customer_id,x.customer_snapshot->>'name',x.customer_snapshot->>'email',
      x.customer_snapshot->>'phone',case when is_owner then x.answers_snapshot->>'mobile_address' end
    from lumin.website_allocations x
    join public.bookings b on b.tenant_id=x.tenant_id and b.id=x.booking_id
      and b.customer_id=x.customer_id and b.payment_id=x.payment_id
    where x.tenant_id=t and x.booking_id=any(ids);
end $$;
revoke all on function lumin.owner_website_contacts(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function lumin.owner_website_contacts(uuid,uuid,uuid[]) to service_role;

-- A notification must never use a prior traveller's phone for a repeat
-- email. Only the server worker receives this narrow projection.
create function lumin.website_confirmation_contact(t uuid,booking uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object('id',x.customer_id,'tenantId',x.tenant_id,'name',x.customer_snapshot->>'name',
    'email',x.customer_snapshot->>'email','phone',case
    when x.customer_snapshot->>'phone' ~ '^\+[1-9][0-9 ()-]+$'
    then regexp_replace(x.customer_snapshot->>'phone','[ ()-]','','g') end)
  from lumin.website_allocations x join public.bookings b on b.id=x.booking_id and b.tenant_id=x.tenant_id
    and b.customer_id=x.customer_id and b.payment_id=x.payment_id and b.state='confirmed'
  where x.tenant_id=t and x.booking_id=booking
$$;
revoke all on function lumin.website_confirmation_contact(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function lumin.website_confirmation_contact(uuid,uuid) to service_role;

-- Called from the existing 0095 trigger. A draft cannot enter confirmed by
-- setting a website-shaped key. Require both the exact original consumed
-- allocations and the private receipt written by the payment transaction.
create function lumin.assert_website_allocation(b public.bookings) returns void
language plpgsql set search_path=pg_catalog as $$
declare x lumin.website_allocations;
begin
  select * into x from lumin.website_allocations where booking_id=b.id;
  if not found or (x.tenant_id,x.payment_id,x.customer_id,x.service_id,x.starts_at,x.ends_at,'website:'||x.quote_id)
    is distinct from (b.tenant_id,b.payment_id,b.customer_id,lumin.booking_service_id(b.selection),b.slot_start,b.slot_end,b.idempotency_key)
    or not exists(select from public.website_test_attempts a join public.payments p
       on p.id=a.id and p.booking_id=a.booking_id and p.tenant_id=a.tenant_id
       where a.id=x.payment_id and a.booking_id=b.id and a.tenant_id=x.tenant_id and a.quote_id=x.quote_id
         and p.provider='staging_mock' and p.provider_intent_id=a.intent_id and p.amount=a.amount and p.currency=a.currency)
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

create function lumin.consume_website_allocation(b public.bookings,p public.payments) returns timestamptz
language plpgsql set search_path=pg_catalog as $$
declare
  sid uuid:=lumin.booking_service_id(b.selection);
  a public.website_test_attempts;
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
  select * into a from public.website_test_attempts where id=p.id and booking_id=b.id and tenant_id=b.tenant_id for update;
  if not found or a.state<>'SUCCEEDED' or a.intent_id<>'staging_mock:'||b.id or b.idempotency_key<>'website:'||a.quote_id
    or p.provider<>'staging_mock' or p.provider_intent_id<>a.intent_id or p.amount<>a.amount or p.currency<>a.currency
    or p.attempt_id is not null or p.source_scope_id is not null or b.customer_id is null or b.state<>'draft'
    or b.payment_id is not null or exists(select from public.payments where booking_id=b.id and id<>p.id)
    or exists(select from public.refunds where booking_id=b.id or payment_id=p.id)
    or exists(select from public.payment_reviews where booking_id=b.id or payment_id=p.id)
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
  select * into w from public.website_booking_sessions
    where booking_id=b.id and tenant_id=b.tenant_id and quote_id=a.quote_id and expires_at>clock_timestamp() for update;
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
    or b.pricing#>>'{total,currency}' is distinct from a.currency
    or b.pricing#>>'{deposit,currency}' is distinct from a.currency
    or (needs_capacity and b.pricing#>>'{deposit,amount}'<>'0')
  then raise exception 'CONFIRMATION_PAYMENT_INVALID' using errcode='22023'; end if;
  due:=(b.pricing#>>'{total,amount}')::numeric+(b.pricing#>>'{deposit,amount}')::numeric;
  if due is distinct from p.amount::numeric then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;

  claim:=w.record->'allocation';
  if claim->>'bookingId' is distinct from b.id::text or claim->>'serviceId' is distinct from sid::text
    or w.record->'pricing' is distinct from b.pricing or w.record->'selection' is distinct from b.selection
    or w.record#>>'{quote,due}' is distinct from a.amount::text
    or w.record#>>'{quote,currency}' is distinct from a.currency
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
      sid,w.site_id,w.version_id,a.quote_id,h.id,rr.id,unit_id,requirement,
      b.slot_start,b.slot_end,occupied_from,occupied_to);
  return deadline;
end $$;
revoke all on function lumin.consume_website_allocation(public.bookings,public.payments) from public,anon,authenticated,service_role;

-- Extend two existing bodies in place. Never silently install on an unknown
-- schema or fork the final payment writer. Validate each insertion point once.
do $migration$
declare
  writer text:=pg_get_functiondef('payment_internal.confirm_scoped_payment(uuid)'::regprocedure);
  guard text:=pg_get_functiondef('lumin.enforce_service_capacity_confirmation()'::regprocedure);
  opening text:='  -- A rental charge is explicitly defined here';
  closing text:='  if b.state = ''draft'' then';
  rental_guard text:='  if v_archetype = ''rental'' then';
begin
  if cardinality(string_to_array(writer,opening))<>2 or cardinality(string_to_array(writer,closing))<>2
    or cardinality(string_to_array(guard,rental_guard))<>2
    or strpos(writer,opening)>=strpos(writer,closing)
  then raise exception 'Unrecognized booking confirmation authority'; end if;
  writer:=replace(writer,opening,$branch$
  if exists(select from public.website_booking_sessions where booking_id=b.id)
      or exists(select from lumin.website_allocations where booking_id=b.id) then
    if b.state='confirmed' then
      if b.payment_id is distinct from p.id then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
      perform lumin.assert_website_allocation(b);
      return jsonb_build_object('bookingId',b.id,'paymentId',p.id,'state','confirmed','replayed',true);
    end if;
    confirmation_deadline:=lumin.consume_website_allocation(b,p);
  else
$branch$||opening);
  execute replace(writer,closing,'  end if;'||chr(10)||closing);
  execute replace(guard,rental_guard,$branch$
  if exists(select from public.website_booking_sessions where booking_id=new.id)
      or exists(select from lumin.website_allocations where booking_id=new.id) then
    if tg_op='UPDATE' and (new.selection,new.pricing) is distinct from (old.selection,old.pricing)
    then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
    perform lumin.assert_website_allocation(new);
    return new;
  end if;
$branch$||rental_guard);
end $migration$;

-- Staging simulator only. The independently stored provider receipt drives
-- the ledger. An unknown, expired or mismatched attempt cannot be charged
-- again or silently promoted to success.
create function lumin.commit_website_booking(t uuid,claim jsonb,guest jsonb,expected jsonb) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare
  b public.bookings;
  a public.website_test_attempts;
  w public.website_booking_sessions;
  cid uuid;
  receipt jsonb;
begin
  perform lumin.group_prefix(false);
  lock table public.service_resources,public.refunds in share mode;
  select * into a from public.website_test_attempts where tenant_id=t and booking_id=(claim->>'bookingId')::uuid for update;
  if not found or a.state<>'SUCCEEDED' or a.id::text is distinct from expected->>'id'
    or a.intent_id is distinct from expected->>'intentId' or a.amount::text is distinct from expected->>'amount'
    or a.currency is distinct from expected->>'currency'
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
  select * into w from public.website_booking_sessions where tenant_id=t and booking_id=a.booking_id and quote_id=a.quote_id for update;
  if not found or w.record->'allocation' is distinct from claim
    or w.record#>>'{customer,email}' is distinct from guest->>'email'
    or w.record#>>'{customer,name}' is distinct from guest->>'name'
    or w.record#>>'{customer,phone}' is distinct from guest->>'phone'
    or w.record#>>'{answers,mobile_address}' is distinct from guest->>'address'
  then raise exception 'CONFIRMATION_MISMATCH' using errcode='22023'; end if;
  select * into b from public.bookings where id=a.booking_id and tenant_id=t and idempotency_key='website:'||a.quote_id for update;
  if not found or b.state not in ('draft','confirmed') then raise exception 'CONFLICT' using errcode='40001'; end if;
  if b.state='draft' then
    insert into public.customers(tenant_id,name,email,phone)
      values(t,guest->>'name',guest->>'email',guest->>'phone') on conflict(tenant_id,email) do nothing;
    select id into strict cid from public.customers where tenant_id=t and email=guest->>'email' for share;
    update public.bookings set customer_id=cid,
      address=case when nullif(guest->>'address','') is not null then jsonb_build_object('line1',guest->>'address') end
      where tenant_id=t and id=b.id;
    insert into public.payments(id,tenant_id,booking_id,provider,provider_intent_id,state,amount,currency)
      values(a.id,t,b.id,'staging_mock',a.intent_id,'succeeded',a.amount,a.currency);
  end if;
  receipt:=public.confirm_succeeded_payment(a.id);
  if receipt->>'bookingId' is distinct from b.id::text or receipt->>'paymentId' is distinct from a.id::text
    or receipt->>'state' is distinct from 'confirmed' or (receipt->>'replayed')::boolean is distinct from (b.state='confirmed')
  then raise exception 'CONFLICT' using errcode='40001'; end if;
end $$;
revoke all on function lumin.commit_website_booking(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function lumin.commit_website_booking(uuid,jsonb,jsonb,jsonb) to service_role;

create function lumin.expire_website_booking(t uuid,bid uuid,release_now boolean) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare b public.bookings; deadline timestamptz; terminal text;
begin
  select * into b from public.bookings where id=bid and tenant_id=t and idempotency_key like 'website:%' for update;
  if not found or b.state not in ('draft','failed') or b.payment_id is not null
    or exists(select from public.payments where booking_id=bid)
    or exists(select from public.website_test_attempts where booking_id=bid and state<>'FAILED')
  then raise exception 'CONFLICT' using errcode='40001'; end if;
  if b.state='failed' then return; end if;
  perform 1 from public.capacity_holds where booking_id=bid for update;
  perform 1 from public.resource_reservations where booking_id=bid for update;
  deadline:=least((select min(expires_at) from public.capacity_holds where booking_id=bid),
                  (select min(expires_at) from public.resource_reservations where booking_id=bid));
  if deadline is null or (release_now is not true and deadline>clock_timestamp()) then
    raise exception 'CONFLICT' using errcode='40001';
  end if;
  terminal:=case when deadline<=clock_timestamp() then 'expired' else 'released' end;
  update public.capacity_holds set status=terminal
    where booking_id=bid and tenant_id=t and status='active';
  update public.resource_reservations set status=terminal
    where booking_id=bid and tenant_id=t and status='held';
  update public.bookings set state='failed' where id=bid and tenant_id=t;
end $$;
revoke all on function lumin.expire_website_booking(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function lumin.expire_website_booking(uuid,uuid,boolean) to service_role;
commit;
