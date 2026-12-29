import type {Pool} from 'pg';
import {ownerCapabilities, productionOrigin, productionProject} from '@lumin/contracts/src/production-owner.mjs';
import {capabilityEnabled} from './capability-flags';
import {assistantConfiguration} from './assistant-configuration';

type Env = Readonly<Record<string, string | undefined>>;

// Require the direct Supabase host or its project-scoped session pooler.
// Query parameters in a pg URI can override the parsed host and TLS options.
function matchesDatabase(ref: string, connection: string | undefined) {
  if (!connection || /[\s\\#]/.test(connection)) return false;
  try {
    const db = new URL(connection);
    return /^postgres(?:ql)?:$/.test(db.protocol) && db.pathname === '/postgres' &&
      (!db.port || db.port === '5432') && db.search === '?sslmode=verify-full' &&
      ((db.hostname === 'db.' + ref + '.supabase.co' && db.username === 'postgres') ||
       (/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(db.hostname) && db.username === 'postgres.' + ref));
  } catch { return false; }
}

export function productionOwner(env: Env, owners: readonly string[], customers: readonly string[]) {
  const assistant = env.BOOKING_LUMIN_ASSISTANT?.trim() === '1';
  const productionAssistant = env.BOOKING_LUMIN_PRODUCTION_ASSISTANT?.trim() === '1';
  // The outbound worker can run without the assistant or owner routes.
  // A missing profile or misspelled environment must not enable real dispatch.
  if (env.BOOKING_LUMIN_ENV !== 'staging' && env.BOOKING_LUMIN_MESSAGING?.trim() === '1')
    throw new Error('Invalid production owner configuration');
  if (!capabilityEnabled(env, 'BOOKING_LUMIN_PRODUCTION_OWNER')) {
    if (productionAssistant || (env.BOOKING_LUMIN_ENV !== 'staging' && assistant))
      throw new Error('Invalid production owner configuration');
    return;
  }
  const ref = productionProject(env.BOOKING_LUMIN_PRODUCTION_PROJECT_REF, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  const owner = productionOrigin(env.BOOKING_LUMIN_OWNER_ORIGIN);
  const on = (name: string) => capabilityEnabled(env, 'BOOKING_LUMIN_' + name);
  if (env.BOOKING_LUMIN_ENV !== 'production' || owners.length !== 1 || owners[0] !== owner ||
      !customers.length || customers.some(origin => productionOrigin(origin) === owner) ||
      !matchesDatabase(ref, env.DATABASE_URL) || env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      !on('OWNER_BOOKING_OPS') || env.BOOKING_LUMIN_TEST_BOOKING_SITES?.trim() ||
      ['FAKE_PAYMENTS','TEST_CONNECTIONS','OWNER_TEST_INVOICES','OWNER_JOURNEY',
       'WEBSITE_ADAPTATION','CONFIRMATION_DELIVERY','CUSTOMER_RUNTIME',
       'BUSINESS_ONBOARDING','BUSINESS_IMPORT','CATALOG_AUTHORING',
       'SCHEDULING_AUTHORING','PAID_PUBLICATION','DETAILING_PUBLICATION']
        .some(name => env['BOOKING_LUMIN_' + name]?.trim() === '1')) {
    throw new Error('Invalid production owner configuration');
  }
  const features = ownerCapabilities(on);
  // A release may expose owner records and approvals without authorizing a
  // provider. Unit quotas are not monetary limits. No paid or simulated model.
  if (assistant || productionAssistant) {
    try {
      if (!on('ASSISTANT') || !on('PRODUCTION_ASSISTANT') || !features.settings ||
          !features.inventory || assistantConfiguration(env)?.model !== null) throw new Error();
    } catch { throw new Error('Invalid production owner configuration'); }
  }
  // Use the existing transactional Media bytes. An external location needs its own recovery review.
  if (features.media && env.MEDIA_STORAGE_DIR) throw new Error('Production Media storage is not verified');
  return Object.freeze({...features, ...(assistant ? {assistant:true} : {})});
}

// Check the actual database before opening a socket, not just the release's declared head.
export async function checkOwnerSchema(pool: Pool, attest: () => Promise<unknown>, assistant = false) {
  try {
    await attest();
    const {rows} = await pool.query(
      "select not exists (select 1 from public.journey_stripe_attempts) " +
      "and not exists (select 1 from public.journey_paypal_attempts) " +
      "and not exists (select 1 from public.website_test_attempts) " +
      "and count(*) = 3 and bool_and(relrowsecurity and relforcerowsecurity " +
      "and not has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE') " +
      "and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE') " +
      "and not has_any_column_privilege('anon', oid, 'SELECT,INSERT,UPDATE') " +
      "and not has_any_column_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE')) as ready " +
      "from pg_catalog.pg_class where oid in ('public.media_service_covers'::regclass, " +
      "'public.media_assets'::regclass, 'public.media_object_bytes'::regclass)");
    if (rows[0]?.ready !== true) throw new Error();
    if (assistant) {
      // 0179 attests the migration. Recheck current role and privileges after a restore.
      const result = await pool.query(`
        select pg_has_role('lumin_assistant','SET')
          and (select not (rolbypassrls or rolsuper or rolcanlogin or rolinherit)
               from pg_catalog.pg_roles where rolname='lumin_assistant')
          and has_schema_privilege('lumin_assistant','lumin','USAGE')
          and has_function_privilege('lumin_assistant','lumin.assistant_scope(uuid,uuid)','EXECUTE')
          and count(*)=9 and bool_and(relrowsecurity and relforcerowsecurity
            and has_table_privilege('lumin_assistant',oid,'SELECT')
            and not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
            and not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
            and not has_any_column_privilege('anon',oid,'SELECT,INSERT,UPDATE')
            and not has_any_column_privilege('authenticated',oid,'SELECT,INSERT,UPDATE')) as ready
        from pg_catalog.pg_class where relnamespace='lumin'::regnamespace and relname in (
          'assistant_profiles','assistant_notes','assistant_conversations','assistant_turns',
          'assistant_messages','assistant_proposals','assistant_usage','assistant_platform_usage','outbound_messages')`);
      if (result.rows[0]?.ready !== true) throw new Error();
    }
  } catch { throw new Error('Production owner schema not verified'); }
}
