import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFrontendServer } from './serve-frontend.mjs';
import portalFunction, { config as portalRoute } from '../apps/portal/netlify/functions/portal-session.mjs';

async function withBuild(t, app, options) {
  const directory = await mkdtemp(join(tmpdir(), 'lumin-static-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'index.html'), '<!doctype html><title>Booking Lumin</title>');
  await writeFile(join(directory, 'assets', 'index-a1234567.js'), 'export const built = true;');
  await writeFile(join(directory, 'staging-install-check.js'), 'console.log("fixture");');
  await writeFile(join(directory, '.env'), 'FIXTURE_SHOULD_NOT_BE_SERVED=true');
  await writeFile(join(directory, 'journey-embed.js'), 'export const preview = true;');
  const server = await createFrontendServer(app, directory, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  return path => new URL(path, `http://127.0.0.1:${server.address().port}`);
}

test('Only the standalone Checkout module supports approved website origins',async t=>{
  const origin='https://example.test';
  const options={embedOrigins:[origin,'http://local.test','https://*.other.test']};
  const checkout=await withBuild(t,'checkout',options);
  const portal=await withBuild(t,'portal',options);
  const read=async (url,site=origin)=>{
    const response=await fetch(url,{headers:{origin:site}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('access-control-allow-credentials'),null);
    return response.headers;
  };
  const headers=await read(checkout('/journey-embed.js?retry=1'));
  assert.equal(headers.get('vary'),'Origin');
  assert.equal(headers.get('access-control-allow-origin'),origin);
  for(const url of [portal('/journey-embed.js'),checkout('/'),checkout('/assets/index-a1234567.js')])
    assert.equal((await read(url)).get('access-control-allow-origin'),null);
  for(const site of ['https://other.test','https://preview.example.test','http://local.test','https://*.other.test'])
    assert.equal((await read(checkout('/journey-embed.js'),site)).get('access-control-allow-origin'),null);
});

test('Session wrapping keys are portal-only, same-origin, non-cacheable and short-lived',async t=>{
  const portal=await withBuild(t,'portal');
  const checkout=await withBuild(t,'checkout');
  const post=(url,action,extra={})=>fetch(url('/_portal/session'),{
    method:'POST',headers:{'sec-fetch-site':'same-origin',origin:url('/').origin,'x-portal-session':action,...extra},
  });
  assert.equal((await post(checkout,'begin')).status,405);
  assert.equal((await post(portal,'begin',{origin:'https://foreign.example.test'})).status,403);
  assert.equal((await post(portal,'begin',{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await post(portal,'resume')).status,204);
  const start=await post(portal,'begin');
  assert.equal(start.status,200);
  const cookie=start.headers.get('set-cookie');
  assert.match(cookie,/^__Host-lumin-resume=[a-f0-9]{64}; Max-Age=1800; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  assert.equal(start.headers.get('cache-control'),'no-store');
  const resumed=await post(portal,'resume',{cookie:cookie.split(';')[0]});
  assert.equal(await resumed.text(),await start.text());
  assert.match((await post(portal,'end')).headers.get('set-cookie'),/Max-Age=0/);
});

test('Netlify Portal shares the wrapping cookie lifecycle only on the staging origin', async () => {
  assert.equal(portalRoute.path, '/_portal/session');
  const origin = 'https://booking-lumin-portal-staging.netlify.app';
  const endpoint = origin + portalRoute.path;
  const post = (action, extra = {}, url = endpoint) => portalFunction(new Request(url, {
    method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin', 'x-portal-session': action, ...extra },
  }));
  const start = await post('begin');
  assert.equal(start.status, 200);
  assert.equal(start.headers.get('cache-control'), 'no-store');
  assert.equal(start.headers.get('cross-origin-resource-policy'), 'same-origin');
  const key = await start.text();
  assert.match(key, /^[a-f0-9]{64}$/);
  const cookie = '__Host-lumin-resume=' + key;
  assert.equal(start.headers.get('set-cookie'), cookie + '; Max-Age=1800; Path=/; Secure; HttpOnly; SameSite=Strict');
  const resumed = await post('resume', { cookie: 'other=fixture; ' + cookie });
  assert.equal(resumed.status, 200);
  assert.equal(await resumed.text(), key);
  assert.equal(resumed.headers.get('set-cookie'), null);
  assert.equal((await post('resume')).status, 204);
  assert.equal((await post('resume', { cookie: cookie + '0' })).status, 204);
  const end = await post('end', { cookie });
  assert.equal(end.status, 204);
  assert.match(end.headers.get('set-cookie'), /^__Host-lumin-resume=; Max-Age=0;/);
  assert.equal((await portalFunction(new Request(endpoint))).status, 405);
  const preview = 'https://preview.example.test';
  for (const response of [
    await post('begin', { origin: preview }, preview + portalRoute.path),
    await post('resume', { cookie, origin: preview }),
    await post('resume', { cookie, 'sec-fetch-site': 'cross-site' }),
    await post('resume', { cookie }, endpoint + '?extra=1'),
    await post('unknown', { cookie }),
  ]) {
    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('Service draft handoff is same-origin and cannot resume an owner session', async () => {
  const origin = 'https://booking-lumin-portal-staging.netlify.app';
  const id = 'a'.repeat(32);
  const post = (action, extra = {}) => portalFunction(new Request(origin + portalRoute.path, {
    method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin', 'x-portal-session': action, 'x-portal-draft':id, ...extra },
  }));
  assert.equal((await post('draft-begin', {origin:'https://other.example.test'})).status, 403);
  assert.equal((await post('draft-begin', {'x-portal-draft':''})).status, 403);
  assert.equal((await post('draft-consume', {'x-portal-draft':'invalid'})).status, 403);
  const start = await post('draft-begin');
  const key = await start.text();
  assert.match(key, /^[a-f0-9]{64}$/);
  const cookie = '__Host-lumin-service-draft-' + id + '=' + key;
  assert.equal(start.headers.get('set-cookie'), cookie + '; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict');
  assert.equal(start.headers.get('cache-control'), 'no-store');
  assert.equal((await post('resume', {cookie})).status, 204);
  assert.equal((await post('draft-consume', {cookie:'__Host-lumin-resume=' + key})).status, 204);
  assert.equal((await post('draft-consume', {cookie,'sec-fetch-site':'cross-site'})).status, 403);
  const take = await post('draft-consume', {cookie});
  assert.equal(await take.text(), key);
  assert.ok(take.headers.get('set-cookie').startsWith('__Host-lumin-service-draft-' + id + '=; Max-Age=0;'));
});

test('Concurrent service drafts consume only their own short-lived cookie and refuse a fifth slot',async t=>{
  const portal=await withBuild(t,'portal');
  const slots=new Map();
  const post=(action,id)=>fetch(portal('/_portal/session'),{method:'POST',headers:{
    origin:portal('/').origin,'sec-fetch-site':'same-origin','x-portal-session':action,
    'x-portal-draft':id,cookie:Array.from(slots.values()).join('; '),
  }});
  for(const char of ['a','b','c','d']){
    const id=char.repeat(32);
    const result=await post('draft-begin',id);
    assert.equal(result.status,200);
    slots.set(id,result.headers.get('set-cookie').split(';')[0]);
    assert.equal(slots.get(id),'__Host-lumin-service-draft-'+id+'='+await result.text());
  }
  assert.equal((await post('draft-begin','e'.repeat(32))).status,429);
  assert.equal((await post('draft-consume','e'.repeat(32))).status,204);
  for(const [id,slot] of slots){
    const result=await post('draft-consume',id);
    assert.equal(await result.text(),slot.split('=')[1]);
    assert.ok(result.headers.get('set-cookie').startsWith('__Host-lumin-service-draft-'+id+'=; Max-Age=0;'));
    slots.delete(id);
    assert.equal((await post('draft-consume',id)).status,204);
  }
  assert.equal((await post('draft-begin','e'.repeat(32))).status,200);
});

test('Portal serves direct navigation and OAuth callback with private, frame-protected HTML', async t => {
  const url = await withBuild(t, 'portal');
  for (const path of ['/', '/bookings/example-id', '/settings?code=fixture&state=fixture']) {
    const response = await fetch(url(path), { headers: { Accept: 'text/html,application/xhtml+xml' } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Booking Lumin/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'");
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('Checkout supports direct booking links and cross-origin framing of the app shell', async t => {
  const url = await withBuild(t, 'checkout');
  for (const path of ['/book/example-id', '/checkout/flow/example-id']) {
    const response = await fetch(url(path), { method: 'HEAD', headers: { Accept: 'text/html' } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('x-frame-options'), null);
    assert.equal(response.headers.get('content-security-policy'), null);
  }
});

test('Assets retain MIME and cache policy while unavailable files return 404', async t => {
  const url = await withBuild(t, 'command-center');
  const asset = await fetch(url('/assets/index-a1234567.js'));
  assert.equal(await asset.text(), 'export const built = true;');
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const fixture = await fetch(url('/staging-install-check.js'));
  assert.equal(await fixture.text(), 'console.log("fixture");');
  assert.equal(fixture.headers.get('cache-control'), 'no-store');
  for (const path of ['/assets/missing.js', '/.env', '/api/health', '/src/main']) {
    const missing = await fetch(url(path), { headers: { Accept: 'text/html' } });
    assert.equal(missing.status, 404);
  }
  const post = await fetch(url('/'), { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});
