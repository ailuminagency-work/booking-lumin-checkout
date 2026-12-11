import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFile, readdir, realpath} from 'node:fs/promises';
import {isIP} from 'node:net';
import {isAbsolute, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {z} from 'zod';
import {OwnerBookingFormAnswers} from '@lumin/contracts';
import {
  PaidJourneyCustomerFieldPaymentStatus,
  PaidJourneyCustomerFieldRender,
} from '@lumin/workflow';
import {
  housekeeping, housekeepingForm, startHousekeepingFixture,
} from '../../../apps/api/src/housekeeping-persisted-fixture';
import {OwnerBookingDetail} from '../../../apps/api/src/owner-bookings';
import {PaidJourneyCustomerFieldAvailabilityReceipt}
  from '../../../apps/api/src/paid-journey-customer-field-availability';
import {PaidJourneyCustomerFieldDraftReceipt}
  from '../../../apps/api/src/paid-journey-customer-field-draft';
import {PaidJourneyCustomerFieldHoldReceipt}
  from '../../../apps/api/src/paid-journey-customer-field-hold';
import {PaidJourneyCustomerFieldMockPaymentReceipt}
  from '../../../apps/api/src/paid-journey-customer-field-payment';
import {PaidJourneyCustomerFieldPublicationReceipt}
  from '../../../apps/api/src/paid-journey-customer-field-publication';
import {PaidJourneyCustomerFieldSessionResult}
  from '../../../apps/api/src/paid-journey-customer-field-session';
import {verifyScheduleActivityUpgrade} from './schedule-activity.mts';

const env = process.env;
const ci = env.GITHUB_ACTIONS === 'true';
const baseMigration = '0140_business_import_drafts.sql';
const finalMigration = '0159_rental_hold_reference.sql';
const activityMigration = '0160_owner_booking_schedule_activity.sql';
const baselineWitness = '0139_charge_reconciliation_assessment_attestation';
const upgradedWitness = '0151_detailing_payment_authority_attestation';

assert.equal(env.UPGRADE_LOCAL_TEST, '1', 'Disposable upgrade fixture opt-in is required');
assert.equal(env.LOCAL_HARNESS, '1', 'Use the existing local fixture harness');
assert.equal(env.FLOW_TEST_DISPOSABLE, '1', 'Use disposable fixture databases');
assert.ok(process.execArgv.some((arg, index) => process.execArgv[index - 1] === '--import' &&
  resolve(arg) === resolve('apps/api/scripts/deny-external-network.mjs')), 'Use the repository network-denial preload');
assert.equal(env.PGHOST, '127.0.0.1');
assert.equal(env.PGUSER, 'postgres');
assert.match(env.PGPORT ?? '', /^[1-9][0-9]{3,4}$/);
const port = Number(env.PGPORT);
assert.ok(port <= 65535);
assert.ok(['', 'postgres'].includes(env.PGPASSWORD ?? ''), 'Use disposable test authentication only');
for (const name of ['DATABASE_URL', 'PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS']) {
  assert.equal(env[name], undefined, 'Unexpected saved database connection override');
}
const populatedName = env.PGDATABASE ?? '';
const freshName = env.UPGRADE_FRESH_DATABASE ?? '';
assert.match(freshName, /^lumin_housekeeping_upgrade_fresh_[a-z0-9_]{1,29}$/);
let expectedHost = '127.0.0.1';
let expectedDirectory: string | undefined;
if (ci) {
  assert.equal(env.CI, 'true');
  assert.equal(port, 5432);
  assert.match(populatedName, /^lumin_housekeeping_[0-9]+_[0-9]+$/);
  expectedHost = env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST ?? '';
  assert.equal(isIP(expectedHost), 4);
  assert.match(expectedHost, /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)/);
} else {
  assert.equal(env.HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST, undefined);
  assert.match(populatedName, /^lumin_housekeeping_upgrade_local_[a-z0-9_]{1,28}$/);
  assert.ok(env.UPGRADE_DB_DIRECTORY && isAbsolute(env.UPGRADE_DB_DIRECTORY));
  expectedDirectory = await realpath(env.UPGRADE_DB_DIRECTORY);
  assert.match(expectedDirectory.replaceAll('\\', '/'), /\/booking-lumin-schema-upgrade-[a-f0-9]{32}\/data$/);
}

const repository = new URL('../../../', import.meta.url);
const git = (...args: string[]) => execFileSync('git', args, {cwd: fileURLToPath(repository), encoding: 'utf8'}).trim();
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '', 'Use an exact committed source tree');
git('ls-files', '--error-unmatch', 'scripts/ci/staging-schema-upgrade/verify.mts',
  'scripts/ci/staging-schema-upgrade/catalog.sql', 'scripts/ci/staging-schema-upgrade/schedule-activity.mts');
const source = git('rev-parse', 'HEAD');
const tree = git('rev-parse', 'HEAD^{tree}');
const migrationDirectory = new URL('supabase/migrations/', repository);
const names = (await readdir(migrationDirectory)).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
const baseIndex = names.indexOf(baseMigration);
const finalIndex = names.indexOf(finalMigration);
assert.ok(baseIndex > 0 && finalIndex > baseIndex, 'The candidate must contain both exact migration boundaries');
assert.equal(names[finalIndex + 1], activityMigration, 'The 0160 activity migration must immediately follow the 0159 checkpoint');
const baseline = names.slice(0, baseIndex + 1);
const upgrade = names.slice(baseIndex + 1, finalIndex + 1);
assert.equal(upgrade[0], '0141_v9_owner_booking_form_answers.sql');
assert.equal(upgrade.length, 19);
const harness = await readFile(new URL('supabase/tests/local_harness.sql', repository), 'utf8');
const comparison = await readFile(new URL('./catalog.sql', import.meta.url), 'utf8');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function client(database: string) {
  return new pg.Client({host: '127.0.0.1', port, user: 'postgres', database, connectionTimeoutMillis: 5000});
}

async function verifyEmptyDatabase(database: pg.Client, name: string) {
  const {rows: [identity]} = await database.query(`
    select current_database() name, current_user role, inet_server_port() port, host(inet_server_addr()) host,
      current_setting('data_directory') directory,
      (select oid::text from pg_catalog.pg_database where datname=current_database()) oid,
      not exists (
        select 1 from pg_catalog.pg_namespace
        where nspname not in ('public', 'information_schema', 'pg_catalog', 'pg_toast')
          and nspname !~ '^pg_(toast_)?temp_[0-9]+$'
      ) and not exists (
        select 1 from pg_catalog.pg_class where relnamespace='public'::regnamespace
      ) and not exists (
        select 1 from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      ) and not exists (
        select 1 from pg_catalog.pg_type where typnamespace='public'::regnamespace
      ) and not exists (
        select 1 from pg_catalog.pg_extension where extname<>'plpgsql'
      ) as empty
  `);
  assert.equal(identity.name, name);
  assert.equal(identity.role, 'postgres');
  assert.equal(identity.port, port);
  assert.equal(identity.host, expectedHost);
  if (expectedDirectory) assert.equal(await realpath(identity.directory), expectedDirectory);
  assert.equal(identity.empty, true, 'The named disposable database contains existing application objects.');
  return identity.oid as string;
}

async function apply(database: pg.Client, list: string[]) {
  for (const name of list) {
    try {
      await database.query(await readFile(new URL(name, migrationDirectory), 'utf8'));
    } catch (error) {
      throw new Error('Migration rejected: ' + name, {cause: error});
    }
  }
}

async function witness(database: pg.Client, expected: string) {
  const {rows} = await database.query(
    'select migration_head,evidence,lumin.payment_readiness_contract() payment_ready ' +
    'from public.booking_lumin_schema_attestation where id=true',
  );
  assert.deepEqual(rows, [{migration_head: expected, evidence: 'core_schema_contract', payment_ready: true}]);
}

async function recordSnapshot(database: pg.Client) {
  // Compare complete saved rows inside the process. Only counts and fingerprints leave it.
  const tables = [
    'tenants', 'tenant_members', 'business_profiles', 'services', 'scheduling_policies', 'availability_rules',
    'customers', 'bookings', 'payments', 'refunds', 'capacity_holds', 'booking_state_history', 'durable_outbox',
    'flow_versions', 'flow_installations', 'paid_journey_customer_field_sessions', 'paid_journey_customer_field_requests',
  ];
  await database.query('begin isolation level repeatable read read only');
  try {
    const result: Record<string, {count: number; sha256: string}> = {};
    for (const name of tables) {
      const {rows} = await database.query('select to_jsonb(saved) from public.' + name + ' saved order by 1');
      result[name] = {count: rows.length, sha256: digest(rows)};
    }
    await database.query('commit');
    return result;
  } catch (error) {
    await database.query('rollback');
    throw error;
  }
}

async function compareCatalogs(populated: pg.Client, fresh: pg.Client) {
  const upgraded = (await populated.query(comparison)).rows;
  const rebuilt = (await fresh.query(comparison)).rows;
  assert.ok(upgraded.length > 100);
  const sha256 = digest(upgraded);
  assert.equal(sha256, digest(rebuilt), 'Fresh and upgraded catalogs must match');
  return {witness: upgradedWitness, checkedCatalogRecords: upgraded.length, sha256, sameAsFreshReplay: true};
}

const populated = client(populatedName);
const fresh = client(freshName);
let fixture: Awaited<ReturnType<typeof startHousekeepingFixture>> | undefined;
const {tenantId, serviceId, flowId, ownerOrigin, checkoutOrigin, price, question} = housekeeping;
const owner = {origin: ownerOrigin, token: housekeeping.ownerToken};
const customer = {origin: checkoutOrigin};
const flowPath = '/api/paid-journey-customer-field-flows/' + flowId;
const sessionPath = '/api/public/paid-journey-customer-field-flow-sessions';
const ownerPath = (path: string) => path + '?tenantId=' + tenantId;

async function request<T>(
  path: string, schema: z.ZodType<T>, access: {origin: string; token?: string}, body?: unknown,
): Promise<T> {
  assert.ok(fixture);
  const response = await fetch(fixture.apiOrigin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin: access.origin,
      ...(access.token ? {authorization: 'Bearer ' + access.token} : {}),
      ...(body === undefined ? {} : {'content-type': 'application/json'}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const payload: unknown = await response.json();
  const failure = z.object({code: z.string().max(80)}).safeParse(payload);
  assert.equal(response.status, 200, new URL(path, fixture.apiOrigin).pathname +
    (failure.success ? ' returned ' + failure.data.code : ' must succeed'));
  return z.object({ok: z.literal(true), data: schema}).strict().parse(payload).data;
}

try {
  await populated.connect();
  await fresh.connect();
  const populatedOid = await verifyEmptyDatabase(populated, populatedName);
  assert.notEqual(await verifyEmptyDatabase(fresh, freshName), populatedOid);
  await populated.query(harness);
  await apply(populated, baseline);
  await witness(populated, baselineWitness);
  assert.equal((await populated.query(
    "select to_regprocedure('public.read_paid_journey_customer_field_payment_status(text,text)') is null as missing",
  )).rows[0].missing, true);

  fixture = await startHousekeepingFixture();
  const draft = await request(ownerPath(flowPath + '/draft'), PaidJourneyCustomerFieldDraftReceipt, owner,
    {schemaVersion: 2, serviceId, expectedRevision: 0, form: housekeepingForm});
  assert.equal(draft.revision, 1);
  const publication = await request(ownerPath(flowPath + '/publish'), PaidJourneyCustomerFieldPublicationReceipt,
    owner, {schemaVersion: 2, expectedDraftRevision: draft.revision, allowedOrigins: [checkoutOrigin]});
  const installationPath = '/api/public/paid-journey-customer-field-installations/' + publication.installationId;
  const issued = await request(installationPath + '/sessions',
    PaidJourneyCustomerFieldSessionResult.extend({sessionToken: z.string().length(43)}).strict(), customer, {});
  assert.deepEqual(issued.render.service.price, price);
  const session = {...customer, token: issued.sessionToken};
  const day = new Date(Date.now() + 86_400_000);
  day.setUTCHours(0, 0, 0, 0);
  const query = new URLSearchParams({from: day.toISOString(), to: new Date(day.getTime() + 86_400_000).toISOString()});
  const availability = await request(sessionPath + '/availability?' + query,
    PaidJourneyCustomerFieldAvailabilityReceipt, session);
  const slot = availability.slots[0];
  assert.ok(slot && slot.remainingCapacity === 1);
  const held = await request(sessionPath + '/hold', PaidJourneyCustomerFieldHoldReceipt, session, {
    schemaVersion: 2, idempotencyKey: randomUUID(), requestedStart: slot.start,
    customer: {name: 'Synthetic upgrade customer', email: 'housekeeping-upgrade@example.test'},
    answers: {custom_entry: question.value},
  });
  const payment = await request(sessionPath + '/mock-payment', PaidJourneyCustomerFieldMockPaymentReceipt, session, {});
  assert.equal(payment.state, 'confirmed');
  assert.equal(payment.replayed, false);
  assert.equal(payment.bookingId, held.bookingId);
  assert.equal(payment.reference, held.reference);
  assert.deepEqual({amount: payment.amount, currency: payment.currency}, price);

  const bookingPath = (path: string) => ownerPath(path) + '&bookingId=' + held.bookingId;
  const saved = await request(bookingPath('/api/bookings/detail'), OwnerBookingDetail, owner);
  assert.equal(saved.tenantId, tenantId);
  assert.equal(saved.booking.state, 'confirmed');
  assert.equal(held.serviceId, serviceId);
  assert.equal(saved.booking.id, held.bookingId);
  assert.equal(saved.payment?.state, 'succeeded');
  assert.equal(saved.payment?.provider, 'staging_mock');
  assert.deepEqual(saved.booking.total, price);
  const answersBefore = await request(bookingPath('/api/booking-form-answers'), OwnerBookingFormAnswers, owner);
  assert.equal(answersBefore.status, 'not_recorded');
  const before = await recordSnapshot(populated);
  assert.ok(before.booking_state_history.count >= 1, 'Fixture must include durable booking activity');
  assert.deepEqual(Object.fromEntries(Object.entries(before).map(([table, state]) => [table, state.count])), {
    tenants: 2, tenant_members: 3, business_profiles: 2, services: 1, scheduling_policies: 1, availability_rules: 7,
    customers: 1, bookings: 1, payments: 1, refunds: 0, capacity_holds: 1,
    booking_state_history: before.booking_state_history.count,
    durable_outbox: 1, flow_versions: 1, flow_installations: 1,
    paid_journey_customer_field_sessions: 1, paid_journey_customer_field_requests: 1,
  });
  const {rows: holds} = await populated.query('select status from public.capacity_holds where booking_id=$1', [held.bookingId]);
  assert.deepEqual(holds, [{status: 'consumed'}]);
  assert.deepEqual((await populated.query(
    "select p.id, p.amount::text, p.currency, p.state from public.bookings b join public.payments p" +
    " on p.id=b.payment_id and p.booking_id=b.id and p.tenant_id=b.tenant_id where b.id=$1 and b.tenant_id=$2" +
    " and b.state='confirmed' and b.selection->>'serviceId'=$3",
    [held.bookingId, tenantId, serviceId],
  )).rows, [{id: payment.paymentId, amount: String(price.amount), currency: price.currency, state: 'succeeded'}]);

  await apply(populated, upgrade);
  assert.equal((await populated.query('select oid::text from pg_database where datname=current_database()')).rows[0].oid, populatedOid);
  await witness(populated, upgradedWitness);
  assert.deepEqual(await recordSnapshot(populated), before, 'The upgrade must preserve saved business and payment records');
  assert.deepEqual(await request(bookingPath('/api/bookings/detail'), OwnerBookingDetail, owner), saved);
  assert.deepEqual(await request(installationPath + '/render', PaidJourneyCustomerFieldRender, customer), issued.render);
  assert.deepEqual(await request(bookingPath('/api/booking-form-answers'), OwnerBookingFormAnswers, owner), {
    schemaVersion: 1, tenantId, bookingId: held.bookingId, status: 'recorded',
    provenance: {flowId, versionId: publication.versionId, renderSchemaVersion: 9, draftRevision: draft.revision},
    answers: [{fieldId: 'custom_entry', label: question.label, value: question.value}],
  });
  assert.deepEqual(await request(sessionPath + '/payment-status', PaidJourneyCustomerFieldPaymentStatus, session), {
    schemaVersion: 2, status: 'confirmed', installationId: publication.installationId,
    versionId: publication.versionId, serviceId, reference: held.reference,
    amount: price.amount, currency: price.currency, simulated: true,
  });
  assert.deepEqual(await recordSnapshot(populated), before, 'New API reads must not rewrite saved records');

  await fresh.query(harness);
  await apply(fresh, [...baseline, ...upgrade]);
  await witness(fresh, upgradedWitness);
  const schema = await compareCatalogs(populated, fresh);
  const activity = await verifyScheduleActivityUpgrade(fixture.pool, async () => {
    const savedAt0159 = await recordSnapshot(populated);
    await apply(populated, [activityMigration]);
    await apply(fresh, [activityMigration]);
    assert.equal((await populated.query('select oid::text from pg_database where datname=current_database()')).rows[0].oid, populatedOid);
    await witness(populated, upgradedWitness);
    await witness(fresh, upgradedWitness);
    assert.deepEqual(await recordSnapshot(populated), savedAt0159, '0160 must preserve the prior booking and payment rows');
    assert.deepEqual(await request(bookingPath('/api/bookings/detail'), OwnerBookingDetail, owner), saved);
    return {migration: activityMigration, ...await compareCatalogs(populated, fresh)};
  });
  console.log(JSON.stringify({
    source, tree, status: 'PASS',
    migrations: {from: baseMigration, to: finalMigration, baselineCount: baseline.length, upgradeCount: upgrade.length},
    localDatabaseOidPreserved: true, storedRowsUnchanged: true,
    counts: Object.fromEntries(Object.entries(before).map(([table, state]) => [table, state.count])),
    booking: {tenantId, serviceId, bookingId: held.bookingId, paymentId: payment.paymentId,
      state: saved.booking.state, paymentState: saved.payment?.state, price},
    api: {bookingDetail: 'unchanged', publication: 'unchanged', answers: 'not_recorded → recorded',
      simulatedPaymentStatus: 'confirmed', readOnly: true},
    schema,
    activityCheckpoint: activity,
  }, null, 2));
} finally {
  await fixture?.close();
  await Promise.all([populated.end(), fresh.end()]);
}
