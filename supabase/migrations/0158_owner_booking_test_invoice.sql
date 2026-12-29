-- Persist a synthetic invoice with the authority already recorded by booking and payment.
begin;

create table lumin.booking_test_invoices (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  id uuid not null default gen_random_uuid() unique,
  issued_at timestamptz not null default clock_timestamp(),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  primary key (tenant_id, booking_id)
);
alter table lumin.booking_test_invoices enable row level security;
alter table lumin.booking_test_invoices force row level security;
revoke all on lumin.booking_test_invoices from public, anon, authenticated, service_role;

create function lumin.reject_booking_test_invoice_update() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'TEST_INVOICE_IMMUTABLE' using errcode = '55000';
end $$;
revoke all on function lumin.reject_booking_test_invoice_update() from public, anon, authenticated, service_role;
create trigger booking_test_invoice_immutable before update on lumin.booking_test_invoices
for each row execute function lumin.reject_booking_test_invoice_update();

create function lumin.booking_test_invoice_amount(value jsonb, currency text) returns numeric
language sql immutable strict set search_path = pg_catalog as $$
  select case when jsonb_typeof(value->'amount') = 'number'
    and jsonb_typeof(value->'currency') = 'string' and value->>'currency' = currency
  then case when (value->'amount')::numeric = trunc((value->'amount')::numeric)
    and abs((value->'amount')::numeric) <= 9007199254740991
    then (value->'amount')::numeric end
  end
$$;

create function lumin.booking_test_invoice_label(value text) returns boolean
language sql immutable strict set search_path = pg_catalog as $$
  select length(value) between 1 and 200
    and length(btrim(value, U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\202F\205F\3000\FEFF')) > 0
    and value collate "C" !~ U&'[[:cntrl:]\007F-\009F]'
    and value = translate(value, U&'\061C\200E\200F\2028\2029\202A\202B\202C\202D\202E\2066\2067\2068\2069', '')
$$;

create function lumin.booking_test_invoice_document(invoice lumin.booking_test_invoices) returns jsonb
language sql stable strict set search_path = pg_catalog as $$
  select invoice.snapshot || jsonb_build_object(
    'schemaVersion', 1, 'kind', 'test-invoice', 'simulated', true,
    'invoiceId', invoice.id, 'tenantId', invoice.tenant_id, 'bookingId', invoice.booking_id,
    'issuedAt', to_char(invoice.issued_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
$$;

revoke all on function lumin.booking_test_invoice_amount(jsonb, text),
  lumin.booking_test_invoice_label(text),
  lumin.booking_test_invoice_document(lumin.booking_test_invoices)
from public, anon, authenticated, service_role;

-- The eligibility read and issuer validate the same stored inputs.
create function lumin.booking_test_invoice_snapshot(booking public.bookings) returns jsonb
language plpgsql set search_path = pg_catalog as $$
declare
  p_tenant constant uuid := booking.tenant_id;
  p_booking constant uuid := booking.id;
  payment public.payments;
  business_name text;
  customer_name text;
  currency text;
  subtotal numeric;
  tax numeric;
  total numeric;
  line jsonb;
  label text;
  quantity numeric;
  unit_amount numeric;
  contribution numeric;
  line_total numeric := 0;
  lines jsonb := '[]'::jsonb;
  safe_limit constant numeric := 9007199254740991;
begin
  if booking.state not in ('confirmed', 'completed') or booking.customer_id is null then return null; end if;
  -- Financial transitions also serialize on this booking. Do not lock the
  -- payment row here, since confirmation and refund can lock it first.
  select * into payment from public.payments
    where id = booking.payment_id and tenant_id = p_tenant and booking_id = p_booking
    and provider = 'staging_mock' and provider_intent_id = 'staging_mock:' || p_booking::text
    and state = 'succeeded';
  if not found or payment.amount <= 0 or payment.amount > safe_limit
    or exists (select 1 from public.payments other where other.booking_id = p_booking and other.id <> payment.id)
    or exists (select 1 from public.refunds refund where refund.booking_id = p_booking or refund.payment_id = payment.id)
  then return null; end if;

  select t.name into business_name from public.tenants t where id = p_tenant;
  select c.name into customer_name from public.customers c
    where c.tenant_id = p_tenant and c.id = booking.customer_id for share;
  if lumin.booking_test_invoice_label(business_name) is not true
    or lumin.booking_test_invoice_label(customer_name) is not true
    or length(booking.reference) > 80 or booking.reference !~ '^[A-Za-z0-9_-]+$'
  then return null; end if;

  currency := payment.currency::text;
  subtotal := lumin.booking_test_invoice_amount(booking.pricing->'subtotal', currency);
  tax := lumin.booking_test_invoice_amount(booking.pricing->'tax', currency);
  total := lumin.booking_test_invoice_amount(booking.pricing->'total', currency);
  if subtotal is null or subtotal < 0 or tax is null or tax < 0 or total is distinct from payment.amount::numeric
    or subtotal + tax <> total
    or lumin.booking_test_invoice_amount(booking.pricing->'deposit', currency) is distinct from 0::numeric
    or jsonb_typeof(booking.pricing->'lines') is distinct from 'array'
  then return null; end if;
  if jsonb_array_length(booking.pricing->'lines') not between 1 and 100 then return null; end if;

  for line in select value from jsonb_array_elements(booking.pricing->'lines') loop
    if jsonb_typeof(line->'label') is distinct from 'string'
      or jsonb_typeof(line->'quantity') is distinct from 'number'
      or lumin.booking_test_invoice_label(line->>'label') is not true then return null; end if;
    label := line->>'label';
    quantity := (line->'quantity')::numeric;
    unit_amount := lumin.booking_test_invoice_amount(line->'amount', currency);
    if unit_amount is null or quantity <> trunc(quantity) or quantity < 1 or quantity > safe_limit
    then return null; end if;
    contribution := unit_amount * quantity;
    line_total := line_total + contribution;
    if abs(contribution) > safe_limit or abs(line_total) > safe_limit then return null; end if;
    lines := lines || jsonb_build_array(jsonb_build_object('label', label, 'quantity', quantity, 'unitMinor', unit_amount));
  end loop;
  if line_total <> subtotal then return null; end if;

  return jsonb_build_object(
    'bookingReference', booking.reference, 'businessName', business_name, 'customerName', customer_name,
    'currency', currency, 'lines', lines, 'subtotalMinor', subtotal, 'taxMinor', tax,
    'totalMinor', total, 'paidMinor', payment.amount
  );
end $$;
revoke all on function lumin.booking_test_invoice_snapshot(public.bookings) from public, anon, authenticated, service_role;

create function public.read_owner_booking_test_invoice(p_actor uuid, p_tenant uuid, p_booking uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare invoice lumin.booking_test_invoices;
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor, p_tenant, true);
  select * into invoice from lumin.booking_test_invoices where tenant_id = p_tenant and booking_id = p_booking;
  if not found then return null; end if;
  return lumin.booking_test_invoice_document(invoice);
end $$;

-- Owner readback returns an existing invoice or a verified issuance status.
create function public.inspect_owner_booking_test_invoice(p_actor uuid, p_tenant uuid, p_booking uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  booking public.bookings;
  invoice lumin.booking_test_invoices;
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor, p_tenant, true);
  select * into booking from public.bookings where tenant_id = p_tenant and id = p_booking for share;
  if found then
    select * into invoice from lumin.booking_test_invoices where tenant_id = p_tenant and booking_id = p_booking;
    if found then
      return jsonb_build_object('status', 'issued', 'invoice', lumin.booking_test_invoice_document(invoice));
    end if;
    if lumin.booking_test_invoice_snapshot(booking) is not null then
      return jsonb_build_object('status','eligible','tenantId',p_tenant,'bookingId',p_booking);
    end if;
  end if;
  return jsonb_build_object('status','unavailable','tenantId',p_tenant,'bookingId',p_booking);
end $$;

revoke all on function public.inspect_owner_booking_test_invoice(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.inspect_owner_booking_test_invoice(uuid,uuid,uuid) to service_role;

create function public.issue_owner_booking_test_invoice(p_actor uuid, p_tenant uuid, p_booking uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  booking public.bookings;
  invoice lumin.booking_test_invoices;
  document jsonb;
begin
  if p_actor is null or p_tenant is null or p_booking is null then
    raise exception 'INVALID_REQUEST' using errcode = '22023';
  end if;
  perform lumin.flow_actor(p_actor, p_tenant, true);
  -- Serialize for this booking before consulting the unique issued snapshot.
  -- A repeated request returns the historical invoice even if inputs have changed.
  select * into booking from public.bookings where tenant_id = p_tenant and id = p_booking for update;
  if not found then return null; end if;
  select * into invoice from lumin.booking_test_invoices where tenant_id = p_tenant and booking_id = p_booking;
  if found then return lumin.booking_test_invoice_document(invoice); end if;

  document := lumin.booking_test_invoice_snapshot(booking);
  if document is null then return null; end if;

  insert into lumin.booking_test_invoices(tenant_id, booking_id, snapshot)
  values (p_tenant, p_booking, document)
  returning * into invoice;
  return lumin.booking_test_invoice_document(invoice);
end $$;

revoke all on function public.read_owner_booking_test_invoice(uuid, uuid, uuid),
  public.issue_owner_booking_test_invoice(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_owner_booking_test_invoice(uuid, uuid, uuid),
  public.issue_owner_booking_test_invoice(uuid, uuid, uuid) to service_role;

commit;
