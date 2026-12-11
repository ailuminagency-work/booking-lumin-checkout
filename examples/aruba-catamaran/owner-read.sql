-- Apply after domain.sql on the verified staging connection:
-- SET aruba_catamaran.target = 'booking-lumin-staging';
begin;
set local search_path = pg_catalog;

do $guard$
declare
  reader oid := to_regprocedure('public.aruba_catamaran_pilot_owner()');
begin
  if current_setting('aruba_catamaran.target', true) is distinct from 'booking-lumin-staging'
     or not exists (select 1 from public.confirmable_payment_providers where provider = 'staging_mock') then
    raise exception 'STAGING_TARGET_REQUIRED';
  end if;
  if obj_description(to_regnamespace('aruba_life_charter_staging'), 'pg_namespace')
       is distinct from 'Aruba Life staging charter pilot v1'
     or obj_description(to_regprocedure('public.aruba_catamaran_pilot(text,jsonb,text)'), 'pg_proc')
       is distinct from 'Aruba Life staging charter pilot v1'
     or (reader is not null and obj_description(reader, 'pg_proc') is distinct from 'Aruba Life staging owner receipt reader v1')
     or not exists (
       select 1 from public.tenants t where t.id = '68aae252-b39c-46b7-93af-9827b496ca01'
         and (t.name,t.slug,t.timezone,t.currency,t.status) =
           ('Aruba Life Catamaran Staging','aruba-life-catamaran-staging','America/Aruba','USD','active')
     ) then raise exception 'PILOT_INSTALL_CONFLICT'; end if;
end;
$guard$;

-- The staging adapter authenticates the test owner before using its service role.
create or replace function public.aruba_catamaran_pilot_owner()
returns jsonb language sql stable security definer set search_path = pg_catalog set timezone = 'UTC' as $reader$
  select jsonb_build_object('bookings', coalesce(
    jsonb_agg(last_confirmations.receipt order by last_confirmations.paid_at desc, last_confirmations.booking_id desc),
    '[]'::jsonb
  ))
  from (
    select p.created_at as paid_at, b.id as booking_id, jsonb_build_object(
      'reference', b.reference, 'vessel', f.vessel, 'start', b.slot_start, 'end', b.slot_end, 'guests', c.guests,
      'guest', jsonb_build_object('name', c.guest_name, 'email', c.guest_email),
      'totalCents', p.amount, 'currency', p.currency, 'state', b.state, 'paymentState', p.state, 'allocation', rr.status
    ) as receipt
    from aruba_life_charter_staging.charters c
    join public.bookings b on (b.tenant_id,b.id) = (c.tenant_id,c.booking_id) and b.state = 'confirmed'
    join aruba_life_charter_staging.fixtures() f on f.vessel = c.vessel
      and f.service_id::text = b.selection->>'serviceId' and f.capacity = c.capacity
    join public.resource_reservations rr on (rr.tenant_id,rr.booking_id,rr.id,rr.resource_id) =
        (c.tenant_id,b.id,c.reservation_id,f.resource_id)
      and (rr.slot_start,rr.slot_end,rr.status,rr.quantity,rr.is_exclusive) =
          (b.slot_start,b.slot_end,'consumed',1,true)
    join public.payments p on (p.tenant_id,p.booking_id,p.id) = (c.tenant_id,b.id,b.payment_id)
      and p.provider = 'staging_mock' and p.state = 'succeeded' and p.source_scope_id is null and p.attempt_id is null
      and p.provider_intent_id = 'aruba_catamaran_staging:' || b.id::text and p.amount = f.price and p.currency = 'USD'
      and b.pricing->'total' = jsonb_build_object('amount',p.amount,'currency',p.currency)
      and b.pricing->'deposit' = jsonb_build_object('amount',0,'currency',p.currency)
    join public.customers guest on (guest.tenant_id,guest.id,guest.email) = (c.tenant_id,b.customer_id,c.guest_email)
    where c.tenant_id = '68aae252-b39c-46b7-93af-9827b496ca01' and c.guest_name is not null
    order by p.created_at desc, b.id desc
    limit 50
  ) last_confirmations
$reader$;
comment on function public.aruba_catamaran_pilot_owner() is 'Aruba Life staging owner receipt reader v1';
revoke all on function public.aruba_catamaran_pilot_owner() from public, anon, authenticated, service_role;
grant execute on function public.aruba_catamaran_pilot_owner() to service_role;
notify pgrst, 'reload schema';
commit;
