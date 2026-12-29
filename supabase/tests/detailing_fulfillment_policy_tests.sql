-- Apply the local harness and migrations first, then run against a disposable DB.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  actor uuid := gen_random_uuid();
  tenant uuid := gen_random_uuid();
  service uuid;
  old_flow uuid := gen_random_uuid();
  new_flow uuid := gen_random_uuid();
  new_version uuid := gen_random_uuid();
  new_installation uuid := gen_random_uuid();
  origins jsonb := '["https://detail-fulfillment.example.test"]';
  origin text := 'https://detail-fulfillment.example.test';
  policy jsonb := '{"schemaVersion":1,"locations":[{"locationId":"van-service","mode":"mobile"},{"locationId":"at-studio","mode":"shop"}]}';
  canonical_policy jsonb := '{"schemaVersion":1,"locations":[{"locationId":"at-studio","mode":"shop"},{"locationId":"van-service","mode":"mobile"}]}';
  legacy_installation uuid;
  bound jsonb;
  legacy_session jsonb;
  operating_hours jsonb;
begin
  assert not has_table_privilege('service_role', 'public.detailing_fulfillment_policies', 'SELECT');
  assert not has_table_privilege('authenticated', 'public.detailing_fulfillment_policies', 'UPDATE');
  assert not has_function_privilege('authenticated',
    'public.publish_detailing_draft_with_fulfillment(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,jsonb)', 'EXECUTE');
  assert has_function_privilege('service_role',
    'public.publish_detailing_draft_with_fulfillment(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,jsonb)', 'EXECUTE');

  insert into auth.users (id, email) values (actor, 'detail-policy-' || actor::text || '@example.test');
  perform public.create_staging_business(actor, tenant, 'Detailing policy fixture', tenant::text, 'UTC', 'USD',
    'AUTO_DETAILING', 'detail-policy-business-0001');
  service := (public.create_auto_detailing_offer(actor, tenant, gen_random_uuid(),
    '{"name":"Detailing fulfillment test","description":"","currency":"USD","durationMinutes":60,"packages":[{"id":"basic","label":"Basic","amount":15000}],"vehicles":[{"id":"suv","label":"SUV","multiplierBp":10000}],"addons":[],"locations":[{"id":"van-service","label":"Van appointment","amount":2000},{"id":"at-studio","label":"Studio appointment","amount":0}],"idempotencyKey":"detail-policy-offer-0001"}'
  ) #>> '{service,id}')::uuid;
  select jsonb_agg(jsonb_build_object('weekday', weekday, 'startMinute', 540, 'endMinute', 1020, 'capacity', 1) order by weekday)
  into operating_hours from generate_series(0, 6) as weekday;
  perform public.create_auto_detailing_offer_scheduling(actor, tenant, service, 'UTC', operating_hours,
    0, 30, 30, 'detail-policy-schedule-0001');

  perform public.save_detailing_draft(actor, tenant, old_flow, service, 0, 'Legacy Detailing', '#4f46e5', 'stacked');
  perform public.save_detailing_draft(actor, tenant, new_flow, service, 0, 'Explicit location Detailing', '#4f46e5', 'stacked');
  legacy_installation := (public.publish_detailing_draft(actor, tenant, old_flow, 1, gen_random_uuid(), gen_random_uuid(), origins)
    ->>'installationId')::uuid;
  legacy_session := public.issue_detailing_flow_session(legacy_installation, repeat('b', 64), origin, origins);
  assert legacy_session ?& array['expiresAt','render'] and not (legacy_session ? 'fulfillmentPolicy'),
    'The v1 session payload stays compatible';
  assert legacy_session#>>'{render,renderSchemaVersion}' = '7';
  begin
    perform public.publish_detailing_draft_with_fulfillment(actor, tenant, old_flow, 1, new_version, new_installation, origins, policy);
    raise exception 'A v1 publication gained a policy on replay';
  exception when serialization_failure then null;
  end;
  assert not exists (select 1 from public.detailing_fulfillment_policies where flow_id = old_flow);

  begin
    perform public.publish_detailing_draft_with_fulfillment(actor, tenant, new_flow, 1, new_version, new_installation, origins,
      '{"schemaVersion":1,"locations":[{"locationId":"van-service","mode":"mobile"},{"locationId":"unknown-place","mode":"shop"}]}');
    raise exception 'An invalid location policy was accepted';
  exception when invalid_parameter_value then null;
  end;
  assert not exists (select 1 from public.flow_versions where flow_id = new_flow);
  assert not exists (select 1 from public.flow_installations where id = new_installation);
  begin
    perform public.publish_detailing_draft_with_fulfillment(actor, tenant, new_flow, 1, new_version, new_installation, origins,
      '{"schemaVersion":1,"locations":[null]}');
    raise exception 'A non-object location policy entry was accepted';
  exception when invalid_parameter_value then null;
  end;

  bound := public.publish_detailing_draft_with_fulfillment(actor, tenant, new_flow, 1, new_version, new_installation, origins, policy);
  assert bound#>>'{publication,versionId}' = new_version::text;
  assert bound#>>'{publication,replayed}' = 'false' and bound->'fulfillmentPolicy' = canonical_policy;
  assert exists (
    select 1 from public.detailing_fulfillment_policies p
    where p.tenant_id = tenant and p.flow_id = new_flow and p.version_id = new_version and p.policy = canonical_policy
  );
  bound := public.publish_detailing_draft_with_fulfillment(actor, tenant, new_flow, 1, gen_random_uuid(), gen_random_uuid(), origins, canonical_policy);
  assert bound#>>'{publication,versionId}' = new_version::text and bound#>>'{publication,replayed}' = 'true';
  begin
    perform public.publish_detailing_draft_with_fulfillment(actor, tenant, new_flow, 1, gen_random_uuid(), gen_random_uuid(), origins,
      '{"schemaVersion":1,"locations":[{"locationId":"van-service","mode":"shop"},{"locationId":"at-studio","mode":"mobile"}]}');
    raise exception 'A changed policy was accepted on replay';
  exception when serialization_failure then null;
  end;
  assert (select count(*) from public.detailing_fulfillment_policies where tenant_id = tenant) = 1;

  begin
    perform public.issue_detailing_flow_session(new_installation, repeat('c', 64), origin, origins);
    raise exception 'The legacy issuer accepted a policy-bearing publication';
  exception when feature_not_supported then null;
  end;
  assert not exists (select 1 from public.flow_sessions where token_hash = repeat('c', 64));
end
$$;

select 'DETAILING FULFILLMENT POLICY TESTS PASS';
rollback;
