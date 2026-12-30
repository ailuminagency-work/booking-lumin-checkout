import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/i;
const MIGRATION = /^0\d+_[a-z0-9][a-z0-9_]*$/;
const EDGE_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BEARER_TOKEN = /^[A-Za-z0-9._~-]{16,4096}$/;
const MAX_BODY = 65_536;
const DEFAULT_EDGE_FUNCTIONS = ['stripe-webhook', 'create-payment-intent'];
const MIGRATION_ATTESTATION_EVIDENCE = 'core_schema_contract';

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rootUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`CONFIG: ${label} must be a valid URL`); }
  const local = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !['https:', 'http:'].includes(url.protocol) || (url.protocol === 'http:' && !local.has(url.hostname))) {
    throw new Error(`CONFIG: ${label} must be an HTTPS origin (HTTP only on loopback)`);
  }
  return url;
}

function safeMigration(value, label = 'migration head') {
  if (typeof value !== 'string' || !MIGRATION.test(value)) throw new Error(`CONFIG: invalid ${label}`);
  return value;
}

function edgeFunctions(env) {
  const raw = env.BOOKING_LUMIN_EDGE_FUNCTIONS ?? '';
  const additional = raw.split(',').map(value => value.trim()).filter(Boolean);
  if (additional.some(name => !EDGE_NAME.test(name))) throw new Error('CONFIG: invalid Edge Function list');
  return [...new Set([...DEFAULT_EDGE_FUNCTIONS, ...additional])];
}

export async function activeMigrationHead(rootDir) {
  const dir = resolve(rootDir, 'supabase', 'migrations');
  const names = (await readdir(dir)).filter(name => /^0\d+_.+\.sql$/.test(name)).sort();
  if (!names.length) throw new Error('CONFIG: no active migrations found');
  return safeMigration(names.at(-1).replace(/\.sql$/, ''), 'checked-in migration head');
}

async function attestationMigrationHead(rootDir) {
  const source = await readFile(resolve(rootDir, 'apps', 'api', 'src', 'migration-attestation.ts'), 'utf8');
  const match = source.match(/^export const MIGRATION_ATTESTATION_HEAD='([^']+)' as const;$/m);
  if (!match) throw new Error('CONFIG: checked-in core attestation head unavailable');
  const head = safeMigration(match[1], 'checked-in core attestation head');
  const names = await readdir(resolve(rootDir, 'supabase', 'migrations'));
  if (!names.includes(`${head}.sql`)) throw new Error('CONFIG: checked-in core attestation migration missing');
  return head;
}

async function responseJson(response, label, signal) {
  if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error(`FAIL ${label}: expected HTTP 200 JSON`);
  }
  if (!response.body) throw new Error(`FAIL ${label}: empty response`);
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read().catch(() => { throw new Error(`FAIL ${label}: network or timeout`); });
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BODY) throw new Error(`FAIL ${label}: response too large`);
      chunks.push(part.value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new Error(`FAIL ${label}: invalid JSON`); }
}

async function request(fetchImpl, url, label, timeoutMs, { headers, statusOnly = false }) {
  const controller = new AbortController();
  const failure = new Error(`FAIL ${label}: network or timeout`);
  let timer;
  // Keep the same deadline through the body, even for transports that ignore abort.
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(failure); controller.abort(); }, timeoutMs);
  });
  try {
    const read = async () => {
      let response;
      try {
        response = await fetchImpl(url, { headers, method: 'GET', redirect: 'error', signal: controller.signal });
      } catch { throw failure; }
      try {
        if (controller.signal.aborted) throw failure;
        if (statusOnly) return response.status;
        return await responseJson(response, label, controller.signal);
      } finally {
        if (response.body && !response.body.locked) void response.body.cancel().catch(() => undefined);
      }
    };
    return await Promise.race([read(), deadline]);
  } finally { clearTimeout(timer); }
}

async function migrationAttestation(fetchImpl, api, token, expectedAttestation, timeoutMs, log) {
  let attestation;
  try {
    attestation = await request(fetchImpl, new URL('/api/staging/readiness/migration', api), 'migration attestation', timeoutMs, {
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error('FAIL migration attestation: MIGRATION_ATTESTATION_UNAVAILABLE');
  }
  if (!object(attestation) || attestation.schemaVersion !== 1 || typeof attestation.migrationHead !== 'string' || attestation.evidence !== MIGRATION_ATTESTATION_EVIDENCE) {
    throw new Error('FAIL migration attestation: MIGRATION_ATTESTATION_UNAVAILABLE');
  }
  if (attestation.migrationHead !== expectedAttestation) {
    throw new Error('FAIL migration attestation: MIGRATION_ATTESTATION_DRIFT');
  }
  log('PASS authenticated database migration sentinel + core schema contract (full chain replay remains separate)');
  return Object.freeze({ schemaVersion: 1, migrationHead: attestation.migrationHead, evidence: attestation.evidence });
}

/**
 * Read-only, opt-in hosted staging gate. It never sends a database password or
 * service-role credential and never mutates an API, database, or Edge Function.
 * /version migrationHead is deployment metadata only. The authenticated
 * attestation route must independently prove that the live database ran the
 * checked-in attestation migration; /ready alone only proves connectivity.
 */
export async function runHostedReadiness(env = process.env, {
  fetchImpl = fetch,
  rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  timeoutMs = 10_000,
  log = console.log,
} = {}) {
  if (env.BOOKING_LUMIN_READINESS !== '1') throw new Error('CONFIG: set BOOKING_LUMIN_READINESS=1 for hosted readiness checks');
  const api = rootUrl(env.BOOKING_LUMIN_API_BASE_URL, 'BOOKING_LUMIN_API_BASE_URL');
  const supabase = rootUrl(env.BOOKING_LUMIN_SUPABASE_URL ?? env.SUPABASE_URL, 'BOOKING_LUMIN_SUPABASE_URL');
  const expectedSha = env.BOOKING_LUMIN_EXPECTED_RELEASE_SHA;
  if (expectedSha !== undefined && !SHA.test(expectedSha)) throw new Error('CONFIG: invalid expected release SHA');
  const attestationToken = env.BOOKING_LUMIN_MIGRATION_ATTESTATION_TOKEN;
  if (typeof attestationToken !== 'string' || !BEARER_TOKEN.test(attestationToken)) throw new Error('CONFIG: set BOOKING_LUMIN_MIGRATION_ATTESTATION_TOKEN to an authenticated staging token');
  const expectedMigration = await activeMigrationHead(rootDir);
  const expectedAttestation = await attestationMigrationHead(rootDir);
  if (expectedAttestation > expectedMigration) throw new Error('CONFIG: core attestation is newer than migration head');
  const functions = edgeFunctions(env);
  const version = await request(fetchImpl, new URL('/version', api), 'version', timeoutMs, { headers: { accept: 'application/json' } });
  if (!object(version) || version.schemaVersion !== 1 || version.service !== 'booking-lumin-api' || version.environment !== 'staging' || !SHA.test(version.releaseSha ?? '')) {
    throw new Error('FAIL version: unexpected release metadata');
  }
  if (expectedSha && version.releaseSha.toLowerCase() !== expectedSha.toLowerCase()) throw new Error('FAIL version: RELEASE_MISMATCH');
  if (typeof version.migrationHead !== 'string') throw new Error('FAIL version: MIGRATION_METADATA_UNAVAILABLE');
  if (version.migrationHead !== expectedMigration) throw new Error('FAIL version: MIGRATION_METADATA_DRIFT');
  log('PASS release and migration metadata');

  const attestation = await migrationAttestation(fetchImpl, api, attestationToken, expectedAttestation, timeoutMs, log);

  const edgeResults = [];
  for (const name of functions) {
    const status = await request(fetchImpl, new URL(`/functions/v1/${name}`, supabase), `Edge Function ${name}`, timeoutMs, { headers: { accept: 'application/json' }, statusOnly: true });
    if (status === 404) throw new Error(`FAIL Edge Function ${name}: EDGE_FUNCTION_MISSING`);
    if (status >= 500) throw new Error(`FAIL Edge Function ${name}: provider unavailable`);
    // An unauthenticated GET can hit the authentication gate or the POST-only handler.
    if (![401, 405].includes(status)) throw new Error(`FAIL Edge Function ${name}: EDGE_FUNCTION_UNVERIFIED`);
    edgeResults.push({ name, status });
    log(`PASS Edge Function ${name} returned the expected GET refusal (HTTP ${status})`);
  }
  return Object.freeze({ releaseSha: version.releaseSha, migrationHead: version.migrationHead, migrationAttestation: attestation, edgeFunctions: edgeResults });
}

async function selfTest() {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  // The release head and core attestation sentinel are deliberately distinct.
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const sourceHead = await activeMigrationHead(rootDir);
  const migrationHead = await attestationMigrationHead(rootDir);
  const driftedSourceHead = `${sourceHead}_unexpected`;
  const driftedMigrationHead = `${migrationHead}_unexpected`;
  const evidence = MIGRATION_ATTESTATION_EVIDENCE;
  const env = {
    BOOKING_LUMIN_READINESS: '1',
    BOOKING_LUMIN_API_BASE_URL: 'https://api.example.test',
    BOOKING_LUMIN_SUPABASE_URL: 'https://project.supabase.co',
    BOOKING_LUMIN_EXPECTED_RELEASE_SHA: sha,
    BOOKING_LUMIN_MIGRATION_ATTESTATION_TOKEN: 'staging-token-123456',
  };
  const seen = [];
  const fake = async (url, options) => {
    seen.push({ path: url.pathname, options });
    if (url.pathname === '/version') return Response.json({ schemaVersion: 1, service: 'booking-lumin-api', environment: 'staging', releaseSha: sha, migrationHead: sourceHead }, { headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/api/staging/readiness/migration') return Response.json({ schemaVersion: 1, migrationHead, evidence }, { headers: { 'content-type': 'application/json' } });
    return new Response('', { status: url.pathname.endsWith('stripe-webhook') ? 405 : 401 });
  };
  const logs = [];
  const result = await runHostedReadiness(env, { fetchImpl: fake, log: value => logs.push(value) });
  assert.equal(result.releaseSha, sha);
  assert.equal(result.migrationHead, sourceHead);
  assert.deepEqual(result.migrationAttestation, { schemaVersion: 1, migrationHead, evidence });
  assert.deepEqual(result.edgeFunctions.map(item => item.name), DEFAULT_EDGE_FUNCTIONS);
  assert.equal(seen.length, 4);
  assert.ok(logs.every(value => !String(value).includes('project.supabase.co')));

  await assert.rejects(runHostedReadiness({ ...env, BOOKING_LUMIN_READINESS: undefined }, { fetchImpl: () => { throw new Error('must not fetch'); } }), /CONFIG/);
  const fixture = (versionBody, attestationBody, edgeStatus = 405) => async url => {
    if (url.pathname === '/version') return Response.json(versionBody, { headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/api/staging/readiness/migration') return attestationBody === undefined ? new Response('', { status: 503 }) : Response.json(attestationBody, { headers: { 'content-type': 'application/json' } });
    return new Response('', { status: url.pathname.endsWith('stripe-webhook') ? edgeStatus : 405 });
  };
  const versionBody = { schemaVersion: 1, service: 'booking-lumin-api', environment: 'staging', releaseSha: sha, migrationHead: sourceHead };
  const attestationBody = { schemaVersion: 1, migrationHead, evidence };
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture(versionBody, attestationBody, 404) }), /EDGE_FUNCTION_MISSING/);
  await assert.rejects(runHostedReadiness({ ...env, BOOKING_LUMIN_EDGE_FUNCTIONS: 'create-payment-intent' }, { fetchImpl: fixture(versionBody, attestationBody, 404) }), /EDGE_FUNCTION_MISSING/);
  for (const status of [200, 429, 408, 400]) {
    await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture(versionBody, attestationBody, status) }), /EDGE_FUNCTION_UNVERIFIED/);
  }
  // Headers can arrive immediately even when the body never completes.
  for (const path of ['/version', '/api/staging/readiness/migration']) {
    let cancelled = false, timer;
    const fetchImpl = async url => url.pathname !== path ? fake(url) : new Response(new ReadableStream({
      start(stream) { stream.enqueue(new TextEncoder().encode('{')); },
      cancel() { cancelled = true; },
    }), { headers: { 'content-type': 'application/json' } });
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('stream outlived request deadline')), 1000);
    });
    try {
      const check = runHostedReadiness(env, { fetchImpl, timeoutMs: 25, log: () => {} });
      await assert.rejects(Promise.race([check, guard]), path === '/version' ? /network or timeout/ : /MIGRATION_ATTESTATION_UNAVAILABLE/);
      assert.equal(cancelled, true);
    } finally { clearTimeout(timer); }
  }
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture({ ...versionBody, migrationHead: undefined }, attestationBody) }), /MIGRATION_METADATA_UNAVAILABLE/);
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture({ ...versionBody, migrationHead: driftedSourceHead }, attestationBody) }), /MIGRATION_METADATA_DRIFT/);
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture(versionBody, { ...attestationBody, migrationHead: driftedMigrationHead }) }), /MIGRATION_ATTESTATION_DRIFT/);
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture(versionBody, { ...attestationBody, evidence: 'full_chain' }) }), /MIGRATION_ATTESTATION_UNAVAILABLE/);
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture(versionBody, undefined) }), /MIGRATION_ATTESTATION_UNAVAILABLE/);
  await assert.rejects(runHostedReadiness(env, { fetchImpl: fixture({ ...versionBody, releaseSha: 'fedcba98765432100123456789abcdef01234567' }, attestationBody) }), /RELEASE_MISMATCH/);
  await assert.rejects(runHostedReadiness({ ...env, BOOKING_LUMIN_MIGRATION_ATTESTATION_TOKEN: undefined }, { fetchImpl: () => { throw new Error('must not fetch'); } }), /CONFIG/);
  console.log('PASS hosted-readiness self-test: opt-in, release binding, authenticated migration sentinel/core contract, migration drift, forged evidence, Edge Function refusals, stalled JSON cancellation, no secret logging');
}

const help = `Usage: npm run readiness:phase-a
Requires BOOKING_LUMIN_READINESS=1, BOOKING_LUMIN_API_BASE_URL,
BOOKING_LUMIN_SUPABASE_URL and BOOKING_LUMIN_MIGRATION_ATTESTATION_TOKEN.
It is read-only and fails closed unless public release metadata and the
  authenticated database sentinel/core-schema contract match the checked-in
  attestation head while release metadata matches the latest migration;
  this does not claim full historical-chain proof. It also
  rejects missing required staging Edge Functions. Use --self-test for
offline fixtures.`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') console.log(help);
    else if (args.length === 1 && args[0] === '--self-test') await selfTest();
    else if (args.length) throw new Error('CONFIG: unsupported arguments; use --help or --self-test');
    else await runHostedReadiness();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'hosted readiness failed');
    process.exitCode = 1;
  }
}
