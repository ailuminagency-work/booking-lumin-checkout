import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:net';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const API_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const unavailableDatabase = 'postgres://postgres:a26-host-runtime-secret@127.0.0.1:1/lumin_host_runtime_a26';
const secretSentinel = 'a26-host-runtime-secret';
type HostChild = ChildProcessByStdio<null, Readable, Readable>;
const children: HostChild[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
    if (child.exitCode === null && child.signalCode === null) await once(child, 'close').catch(() => undefined);
  }
});

async function freeLoopbackPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolveProbe, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => resolveProbe());
  });
  const address = probe.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolveClose, reject) => probe.close(error => error ? reject(error) : resolveClose()));
  return port;
}

async function startHostRuntime(extra: Record<string, string> = {}): Promise<{ child: HostChild; base: string; output: () => string }> {
  const port = await freeLoopbackPort();
  const lines: string[] = [];
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: API_ROOT,
    env: {
      PATH: process.env.PATH ?? '',
      SystemRoot: process.env.SystemRoot ?? '',
      ComSpec: process.env.ComSpec ?? '',
      TEMP: process.env.TEMP ?? '',
      TMP: process.env.TMP ?? '',
      BOOKING_LUMIN_ENV: 'staging',
      DATABASE_URL: unavailableDatabase,
      SUPABASE_URL: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co',
      SUPABASE_ANON_KEY: 'sb_publishable_a26_synthetic_host_runtime_key',
      OWNER_ORIGINS: 'https://portal.example.test',
      CUSTOMER_ORIGINS: 'https://booking.example.test',
      PORT: String(port),
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => lines.push(String(chunk)));
  child.stderr.on('data', chunk => lines.push(String(chunk)));
  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`host runtime did not start: ${lines.join('')}`)), 10000);
    const onData = (chunk: string) => {
      if (chunk.includes('listening on')) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolveReady();
      }
    };
    child.stdout.on('data', onData);
    child.once('error', error => {
      clearTimeout(timer);
      rejectReady(error);
    });
    child.once('exit', (code, signal) => {
      if (code !== null || signal !== null) {
        clearTimeout(timer);
        rejectReady(new Error(`host runtime exited before listening (${code ?? 'null'}/${signal ?? 'null'}): ${lines.join('')}`));
      }
    });
  });
  return { child, base: `http://127.0.0.1:${port}`, output: () => lines.join('') };
}

describe('production host runtime', () => {
  it('serves health, fails readiness closed, and shuts down without exposing secrets', async () => {
    const runtime = await startHostRuntime();
    const health = await fetch(`${runtime.base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');

    const readiness = await fetch(`${runtime.base}/ready`);
    expect(readiness.status).toBe(503);
    expect(await readiness.json()).toEqual({ status: 'unready' });
    expect(readiness.headers.get('cache-control')).toBe('no-store');
    expect(readiness.headers.get('x-content-type-options')).toBe('nosniff');

    runtime.child.kill('SIGINT');
    const [code, signal] = await once(runtime.child, 'close') as [number | null, NodeJS.Signals | null];
    if (process.platform === 'win32') {
      // Windows terminates child processes for SIGINT before Node can run its handler.
      expect(code).toBeNull();
      expect(signal).toBe('SIGINT');
    } else {
      expect(code).toBe(0);
      expect(signal).toBeNull();
    }
    expect(runtime.output()).toContain('(STAGING; real Supabase-JWT auth)');
    expect(runtime.output()).not.toContain(secretSentinel);
  }, 20000);

  it('verifies the staging migration bearer once before attempting the database read', async () => {
    const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const user = '11111111-1111-4111-8111-111111111111';
    const claims = segment({
      iss: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1', aud: 'authenticated',
      sub: user, is_anonymous: false, session_id: '22222222-2222-4222-8222-222222222222',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const token = [segment({ alg: 'HS256' }), claims, Buffer.from('fixture').toString('base64url')].join('.');
    const runtime = await startHostRuntime({
      NODE_OPTIONS: '--import=./test/fixtures/staging-auth.mjs',
      TEST_AUTH_USER: user, TEST_AUTH_TOKEN: token,
    });
    const check = (credential: string) => fetch(`${runtime.base}/api/staging/readiness/migration`, {
      headers: { Authorization: `Bearer ${credential}` },
    });
    expect((await check(`Bearer ${token}`)).status).toBe(401);
    expect((await check(token + 'AA')).status).toBe(401);
    // The real verifier accepted the synthetic user. Only the unavailable fixture DB should fail.
    const result = await check(token);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: 'unready', reason: 'migration_attestation_unavailable' });
    expect(runtime.output()).not.toContain(token);
  }, 20000);

  const assistantStatus = async (base: string) =>
    (await fetch(`${base}/api/assistant?tenantId=b0000000-0000-4000-8000-000000000001`, { headers: { Origin: 'https://portal.example.test' } })).status;

  it('refuses production messaging without an owner profile before listening', async () => {
    await expect(startHostRuntime({
      BOOKING_LUMIN_ENV:'production',BOOKING_LUMIN_MESSAGING:'1',
      RESEND_API_KEY:secretSentinel,BOOKING_LUMIN_EMAIL_FROM:'test@example.test',
    })).rejects.toThrow(/exited before listening .*failed to start: Invalid production owner configuration/);
  },20000);

  it('keeps running without the assistant when its settings are wrong, and says which one', async () => {
    const runtime = await startHostRuntime({ BOOKING_LUMIN_ASSISTANT: '1', ANTHROPIC_API_KEY: secretSentinel, BOOKING_LUMIN_MESSAGING: '1', RESEND_API_KEY: secretSentinel });
    expect((await fetch(`${runtime.base}/health`)).status).toBe(200);
    expect(runtime.output()).toContain('BOOKING_LUMIN_ASSISTANT_MODEL is missing.');
    expect(runtime.output()).toContain('BOOKING_LUMIN_EMAIL_FROM');
    expect(runtime.output()).not.toContain(secretSentinel);
  }, 20000);

  it('serves the assistant to signed-in owners only and stops in time although the database is gone', async () => {
    const runtime = await startHostRuntime({ BOOKING_LUMIN_ASSISTANT: '1', BOOKING_LUMIN_ASSISTANT_SIMULATED: '1', BOOKING_LUMIN_MESSAGING: '1', BOOKING_LUMIN_MESSAGING_SIMULATED: '1' });
    expect(await assistantStatus(runtime.base)).toBe(401);
    const began = Date.now();
    runtime.child.kill('SIGTERM');
    const [code] = await once(runtime.child, 'close') as [number | null];
    if (process.platform !== 'win32') expect(code).toBe(0);
    expect(Date.now() - began).toBeLessThan(9000);
    expect(runtime.output()).not.toContain('not_configured');
    expect(runtime.output()).not.toContain(secretSentinel);
  }, 30000);
});
