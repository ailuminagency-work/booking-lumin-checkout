-- Disposable PostgreSQL regression, with the normal migration chain applied.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  actor uuid := gen_random_uuid();
  tenant uuid := gen_random_uuid();
  service uuid;
  legacy_flow uuid := gen_random_uuid();
  policy_flow uuid := gen_random_uuid();
  legacy_installation uuid := gen_random_uuid();
  installation uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  origin text := 'https://detailing-checkout.example.test';
  other_origin text := 'https://other-checkout.example.test';
  origins jsonb := jsonb_build_array(origin, other_origin);
  policy jsonb := '{"schemaVersion":1,"locations":[{"locationId":"van-service","mode":"mobile"},{"locationId":"uptown-studio","mode":"shop"}]}';
  operating_hours jsonb;
  mobile jsonb;
  shop jsonb;
  issued jsonb;
  retained jsonb;
  started timestamptz := clock_timestamp() - interval '16 minutes';
begin
  assert not has_table_privilege('service_role', 'public.detailing_fulfillment_sessions', 'SELECT');
  assert not has_function_privilege('authenticated', 'public.issue_detailing_fulfillment_session(uuid,text,text,jsonb)', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.read_detailing_location_address_requirement(text,text,jsonb,text)', 'EXECUTE');
  assert has_function_privilege('service_role', 'public.read_detailing_location_address_requirement(text,text,jsonb,text)', 'EXECUTE');

  insert into auth.users (id,email) values (actor, 'detailing-session-' || actor::text || '@example.test');
  perform public.create_staging_business(actor, tenant, 'Session policy fixture', tenant::text, 'UTC', 'USD',
    'AUTO_DETAILING', 'detail-session-business-0001');
  service := (public.create_auto_detailing_offer(actor, tenant, gen_random_uuid(),
    '{"name":"Detailing","description":"","currency":"USD","durationMinutes":60,"packages":[{"id":"basic","label":"Basic","amount":15000}],"vehicles":[{"id":"suv","label":"SUV","multiplierBp":10000}],"addons":[],"locations":[{"id":"van-service","label":"Vehicle visit","amount":2000},{"id":"uptown-studio","label":"Uptown studio","amount":0}],"idempotencyKey":"detail-session-offer-0001"}'
  ) #>> '{service,id}')::uuid;
  select jsonb_agg(jsonb_build_object('weekday', weekday, 'startMinute', 540, 'endMinute', 1020, 'capacity', 1) order by weekday)
  into operating_hours from generate_series(0, 6) as weekday;
  perform public.create_auto_detailing_offer_scheduling(actor, tenant, service, 'UTC', operating_hours,
    0, 30, 30, 'detail-session-schedule-0001');

  perform public.save_detailing_draft(actor,tenant,legacy_flow,service,0,'Legacy Detailing','#4f46e5','stacked');
  perform public.publish_detailing_draft(actor,tenant,legacy_flow,1,gen_random_uuid(),legacy_installation,origins);
  assert public.owner_detailing_publication(actor,tenant,legacy_flow,origins)->>'installationId' = legacy_installation::text;
  assert public.issue_detailing_flow_session(legacy_installation,repeat('a',64),origin,origins)->'render'->>'renderSchemaVersion' = '7';
  begin
    perform public.issue_detailing_fulfillment_session(legacy_installation,repeat('b',64),origin,origins);
    raise exception 'A legacy publication opened a fulfillment session without a policy';
  exception when feature_not_supported then null;
  end;

  perform public.save_detailing_draft(actor,tenant,policy_flow,service,0,'Detailing policy','#4f46e5','stacked');
  perform public.publish_detailing_draft_with_fulfillment(actor,tenant,policy_flow,1,version_id,installation,origins,policy);
  begin
    perform public.owner_detailing_publication(actor,tenant,policy_flow,origins);
    raise exception 'The legacy owner recovery returned a policy-bearing installation';
  exception when feature_not_supported then null;
  end;

  issued := public.issue_detailing_fulfillment_session(installation,repeat('c',64),origin,origins);
  assert issued->>'schemaVersion' = '2' and issued->>'installationId' = installation::text;
  assert issued->'render'->>'versionId' = version_id::text;
  assert issued - array['schemaVersion','installationId','expiresAt','render'] = '{}'::jsonb;
  assert not exists (select 1 from public.flow_sessions where token_hash = repeat('c',64));

  select to_jsonb(s) into strict retained from public.detailing_fulfillment_sessions s where s.token_hash = repeat('c',64);
  mobile := public.read_detailing_location_address_requirement(repeat('c',64),origin,origins,'van-service');
  shop := public.read_detailing_location_address_requirement(repeat('c',64),origin,origins,'uptown-studio');
  assert mobile = jsonb_build_object('schemaVersion',2,'installationId',installation,'versionId',version_id,
    'serviceId',service,'expiresAt',issued->'expiresAt','locationId','van-service','mode','mobile','addressRequired',true);
  assert shop = mobile || '{"locationId":"uptown-studio","mode":"shop","addressRequired":false}';
  assert (select to_jsonb(s) from public.detailing_fulfillment_sessions s where s.token_hash = repeat('c',64)) = retained;

  begin
    perform public.read_detailing_location_address_requirement(repeat('c',64),other_origin,origins,'van-service');
    raise exception 'A different approved origin read the session';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.read_detailing_location_address_requirement(repeat('c',64),origin,origins,'unknown-location');
    raise exception 'A location outside the publication was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.resolve_detailing_flow_session(repeat('c',64),origin,origins);
    raise exception 'The legacy resolver accepted the dedicated fulfillment session';
  exception when insufficient_privilege then null;
  end;

  insert into public.detailing_fulfillment_sessions
    (token_hash,tenant_id,flow_id,version_id,installation_id,service_id,origin,issued_at,expires_at)
  values (repeat('d',64),tenant,policy_flow,version_id,installation,service,origin,started,started+interval '15 minutes');
  begin
    perform public.read_detailing_location_address_requirement(repeat('d',64),origin,origins,'van-service');
    raise exception 'An expired fulfillment session was read';
  exception when insufficient_privilege then null;
  end;

  perform public.save_detailing_draft(actor,tenant,policy_flow,service,1,'Detailing successor','#4f46e5','stacked');
  perform public.publish_detailing_draft_with_fulfillment(actor,tenant,policy_flow,2,gen_random_uuid(),gen_random_uuid(),origins,policy);
  begin
    perform public.read_detailing_location_address_requirement(repeat('c',64),origin,origins,'van-service');
    raise exception 'An old session remained usable after publication changed';
  exception when insufficient_privilege then null;
  end;
  assert not exists (select 1 from public.bookings where tenant_id = tenant);
  assert not exists (select 1 from public.capacity_holds where tenant_id = tenant);
  assert not exists (select 1 from public.payments where tenant_id = tenant);
end
$$;

select 'DETAILING FULFILLMENT SESSION TESTS PASS';
rollback;
