import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFrontendServer } from './serve-frontend.mjs';

// Run from a clean synthetic fixture. Usage:
// node scripts/verify-housekeeping-integrated-browser.mjs build <tenant-id>
// node scripts/verify-housekeeping-integrated-browser.mjs verify <fixture.json> <playwright-module>
// The fixture file contains loopback apiOrigin and identityOrigin, tenantId, installationId,
// serviceName, date (YYYY-MM-DD), and a published question { label, value }. Owner login uses
// the disposable fixture password grant. This runner never connects to a hosted service.

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const origins = {
  checkout: 'https://ordered-checkout-reference.example.test',
  portal: 'https://ordered-portal-reference.example.test',
  api: 'https://ordered-api-reference.example.test',
  identity: 'https://ordered-identity-reference.example.test',
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const buildDirectory = app => resolve(root, 'apps', app, 'dist');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const candidate = (app, tenantId) => ({
  appTree: git('rev-parse', 'HEAD:apps/' + app),
  runtimeTree: git('rev-parse', 'HEAD:packages/runtime-client'),
  tenantId,
});
const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');
const stampPath = app => resolve(buildDirectory(app), 'browser-fixture-build.json');
const owner = {
  email: 'housekeeping-owner@example.test',
  password: 'booking-lumin-local-fixture',
};
const customer = { name: 'Synthetic Housekeeping Customer', email: 'housekeeping-customer@example.test' };
const format = date => new Date(date).toISOString();

function build(tenantId) {
  assert.match(tenantId ?? '', uuid, 'Supply the disposable fixture tenant ID.');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('VITE_')));
  Object.assign(env, {
    VITE_RUNTIME_ENV: 'staging',
    VITE_RUNTIME_MODE: 'supabase',
    VITE_API_ORIGIN: origins.api,
    VITE_FLOW_API_URL: origins.api,
    VITE_SUPABASE_URL: origins.identity,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_syntheticreference',
    VITE_TENANT_ID: tenantId,
    VITE_BASE_PATH: '/',
  });
  const vite = resolve(root, 'node_modules/vite/bin/vite.js');
  for (const app of ['checkout', 'portal']) {
    execFileSync(process.execPath, [vite, 'build'], { cwd: resolve(root, 'apps', app), env, stdio: 'inherit' });
    const htmlSha256 = fingerprint(readFileSync(resolve(buildDirectory(app), 'index.html')));
    writeFileSync(stampPath(app), JSON.stringify({ ...candidate(app, tenantId), htmlSha256 }) + '\n');
  }
}

function loopbackOrigin(input) {
  const url = new URL(input);
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port &&
    !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
  'Use only explicit numeric loopback fixture origins.');
  return url.origin;
}

async function serveFrontend(app) {
  const server = await createFrontendServer(app, buildDirectory(app));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function activateOwner(portal, tenantId) {
  await portal.getByRole('heading', { name: 'Sign in to your business' }).waitFor();
  await portal.getByLabel('Email', { exact: true }).fill(owner.email);
  await portal.getByLabel('Password', { exact: true }).fill(owner.password);
  await portal.getByRole('button', { name: 'Sign in', exact: true }).click();
  await portal.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  const business = portal.getByRole('combobox', { name: 'Business', exact: true });
  assert.equal(await business.inputValue(), tenantId);
  assert.match(await business.locator('option:checked').textContent(), /BUSINESS_OWNER/);
}

async function verify(fixture, playwrightEntry) {
  const api = loopbackOrigin(fixture.apiOrigin);
  const identity = loopbackOrigin(fixture.identityOrigin);
  const { tenantId, installationId, serviceName, date, question } = fixture;
  assert.match(tenantId, uuid);
  assert.match(installationId, uuid);
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(serviceName && question?.label && question?.value);
  assert.ok(playwrightEntry, 'Supply an installed Playwright module; no provider or real browser profile is needed.');

  const installPath = '/api/public/paid-journey-customer-field-installations/' + installationId;
  const sessionPath = '/api/public/paid-journey-customer-field-flow-sessions';
  const paths = {
    preview: installPath + '/render', issue: installPath + '/sessions', availability: sessionPath + '/availability',
    hold: sessionPath + '/hold', pay: sessionPath + '/mock-payment',
  };
  const ports = [];
  let browser;
  let context;
  let receipt;
  let acceptedHold;
  const blocked = [];
  const pageErrors = [];
  const observed = [];
  const overviewTotals = {};
  const builds = {};
  const proof = {
    source: git('rev-parse', 'HEAD'),
    mode: 'built Checkout and Portal, loopback API and disposable database, synthetic owner auth',
    journey: 'V9 Housekeeping', builds, verified: [],
  };
  const count = (origin, method, path) => observed.filter(call => call.origin === origin && call.method === method && call.path === path).length;
  const record = label => proof.verified.push(label);

  try {
    proof.step = 'validate the synthetic build identity';
    for (const app of ['checkout', 'portal']) {
      const htmlSha256 = fingerprint(await readFile(resolve(buildDirectory(app), 'index.html')));
      builds[app] = { ...candidate(app, tenantId), htmlSha256 };
      assert.deepEqual(JSON.parse(await readFile(stampPath(app), 'utf8')), builds[app], 'Rebuild this exact source and fixture tenant before verification.');
      const built = await serveFrontend(app);
      ports.push({ app, ...built });
    }
    const targets = new Map(ports.map(port => [origins[port.app], port.origin]));
    targets.set(origins.api, api);
    targets.set(origins.identity, identity);
    const { chromium } = await import(pathToFileURL(resolve(playwrightEntry)).href);
    browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
    proof.browser = browser.version();
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block' });
    // Preserve browser HTTPS origins and forward to the loopback services. These routes do
    // not replace availability, booking, payment, or owner results with mock responses.
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const target = targets.get(url.origin);
      if (!target) {
        blocked.push(url.origin);
        return route.abort();
      }
      const method = request.method();
      const response = await route.fetch({
        url: target + url.pathname + url.search, method, maxRedirects: 0, maxRetries: 0, timeout: 15000,
      });
      if (url.origin === origins.api || url.origin === origins.identity) {
        observed.push({ origin: url.origin, method, path: url.pathname, status: response.status() });
      }
      if (url.origin === origins.identity && method === 'GET' && response.ok()) {
        if (url.pathname === '/rest/v1/bookings' && !url.searchParams.has('id')) {
          overviewTotals.bookings = (await response.json()).length;
        }
        if (url.pathname === '/rest/v1/services') {
          overviewTotals.activeServices = (await response.json()).filter(service => service.active === true).length;
        }
      }
      if (url.origin === origins.api && method === 'POST' && response.ok()) {
        if (url.pathname === paths.hold) acceptedHold = (await response.json()).data;
        if (url.pathname === paths.pay) receipt = (await response.json()).data;
      }
      return route.fulfill({ response });
    });
    context.on('page', page => {
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => pageErrors.push(error.message));
    });

    proof.step = 'initial Portal sign-in';
    const portal = await context.newPage();
    await portal.goto(origins.portal + '/bookings', { waitUntil: 'domcontentloaded' });
    await activateOwner(portal, tenantId);
    await portal.getByRole('heading', { name: 'Bookings', exact: true }).waitFor();
    record('synthetic password sign-in opens the seeded owner business');

    proof.step = 'load and complete published V9 Checkout';
    const checkout = await context.newPage();
    await checkout.setViewportSize({ width: 390, height: 844 });
    await checkout.goto(origins.checkout + '/checkout/journey-fields/flow/' + installationId, { waitUntil: 'domcontentloaded' });
    await checkout.getByText(new RegExp(serviceName.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))).first().waitFor();
    assert.ok(count(origins.api, 'GET', paths.preview) >= 1);
    assert.equal(count(origins.api, 'POST', paths.issue), 0);
    const forward = checkout.getByRole('button', { name: 'Next preview step', exact: true });
    const backward = checkout.getByRole('button', { name: 'Previous preview step', exact: true });
    const visitStep = async target => {
      while (!(await target.isVisible()) && await backward.isEnabled()) await backward.click();
      while (!(await target.isVisible()) && await forward.isEnabled()) await forward.click();
      await target.waitFor();
    };
    const questionLabel = checkout.getByLabel(new RegExp('^' + question.label.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')));
    await visitStep(questionLabel);
    await questionLabel.fill(question.value);
    const dateInput = checkout.getByLabel('Date to check (UTC)', { exact: true });
    await visitStep(dateInput);
    await dateInput.fill(date);
    await checkout.getByRole('button', { name: 'Check available times', exact: true }).click();
    const slot = checkout.getByRole('radio').first();
    await slot.check();
    await checkout.getByLabel('Customer name', { exact: true }).fill(customer.name);
    await checkout.getByLabel('Customer email', { exact: true }).fill(customer.email);
    await checkout.getByRole('button', { name: 'Request draft reservation', exact: true }).click();
    await checkout.getByText('Draft - not confirmed', { exact: true }).waitFor();
    assert.equal(acceptedHold?.confirmed, false);
    assert.match(acceptedHold?.bookingId, uuid);
    await checkout.getByText(acceptedHold.expiresAt, { exact: true }).waitFor();
    assert.equal(count(origins.api, 'POST', paths.pay), 0);
    const testPayment = checkout.getByRole('button', { name: 'Simulate test payment', exact: true });
    await visitStep(testPayment);
    await testPayment.click();
    await checkout.getByText('Confirmed TEST / SIMULATED', { exact: true }).waitFor();
    assert.match(receipt?.bookingId, uuid);
    assert.match(receipt.paymentId, uuid);
    assert.equal(receipt.bookingId, acceptedHold.bookingId);
    assert.equal(receipt.reference, acceptedHold.reference);
    assert.equal(receipt.state, 'confirmed');
    assert.equal(receipt.provider, 'staging_mock');
    assert.equal(receipt.realPayment, false);
    assert.equal(receipt.productionMoney, false);
    assert.equal(receipt.currency, 'USD');
    assert.ok(Number.isSafeInteger(receipt.amount) && receipt.amount > 0);
    const paidAmount = new Intl.NumberFormat('en-US', { style: 'currency', currency: receipt.currency }).format(receipt.amount / 100);
    await checkout.getByText(paidAmount + ' USD', { exact: true }).waitFor();
    await checkout.getByText(receipt.reference, { exact: true }).last().waitFor();
    assert.equal(await checkout.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.equal(count(origins.api, 'POST', paths.issue), 1);
    assert.equal(count(origins.api, 'GET', paths.availability), 1);
    assert.equal(count(origins.api, 'POST', paths.hold), 1);
    assert.equal(count(origins.api, 'POST', paths.pay), 1);
    record('V9 public render serves availability, one draft hold and one simulated payment with a verified confirmation');

    proof.step = 'read and reopen the saved record in the Portal';
    await portal.getByRole('button', { name: 'Refresh', exact: true }).click();
    const referenceLink = portal.getByRole('link', { name: receipt.reference, exact: true });
    await referenceLink.click();
    assert.equal(new URL(portal.url()).pathname, '/bookings/' + receipt.bookingId);
    const readRecord = async () => {
      await portal.getByRole('heading', { name: 'Booking ' + receipt.reference, exact: true }).waitFor();
      await portal.getByText('Status: confirmed', { exact: true }).waitFor();
      await portal.getByText(customer.name, { exact: true }).waitFor();
      await portal.getByRole('link', { name: 'Email saved customer', exact: true }).waitFor();
      await portal.getByText(serviceName, { exact: true }).waitFor();
      await portal.getByText('STAGING TEST — simulated payment', { exact: true }).waitFor();
      const paidRecord = portal.getByText('Payment record amount', { exact: true }).locator('xpath=following-sibling::dd[1]');
      await paidRecord.waitFor();
      assert.equal((await paidRecord.textContent()).trim(), paidAmount);
      const shownStart = new Date(acceptedHold.slot.start).toLocaleString('en-US', { timeZone: 'UTC' });
      await portal.getByText(shownStart, { exact: true }).waitFor();
      const answers = portal.getByRole('region', { name: 'Saved customer form answers', exact: true });
      const refreshAnswers = answers.getByRole('button', { name: 'Refresh saved form answers', exact: true });
      await refreshAnswers.and(answers.locator('button:enabled')).waitFor();
      if (await answers.getByText(question.label, { exact: true }).isVisible() &&
          await answers.getByText(question.value, { exact: true }).isVisible()) return 'visible';
      if (await answers.getByText(/does not provide saved informational answers/).isVisible()) return 'unsupported';
      if (await answers.getByText(/No separate customer form answers were recorded/).isVisible()) return 'not-recorded';
      return 'unverified';
    };
    const answersBeforeReload = await readRecord();

    await portal.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(new URL(portal.url()).pathname, '/bookings/' + receipt.bookingId);
    await activateOwner(portal, tenantId);
    const answersAfterReload = await readRecord();
    assert.equal(count(origins.identity, 'POST', '/auth/v1/token'), 2);
    assert.equal(count(origins.api, 'GET', '/api/booking-form-answers'), 2);
    record('Portal refresh and a reload with normal sign-in show the same confirmed booking, customer, service, schedule and test payment');

    proof.step = 'reconcile Portal dashboard and follow View bookings';
    const dashboard = portal.getByRole('link', { name: 'Dashboard', exact: true });
    await dashboard.click();
    await portal.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    await portal.getByRole('button', { name: 'Refresh', exact: true }).click();
    const counts = [
      ['Bookings loaded', 'bookings'],
      ['Active services loaded', 'activeServices'],
    ];
    for (const [label, key] of counts) {
      assert.ok(Number.isInteger(overviewTotals[key]) && overviewTotals[key] > 0);
      const card = portal.locator('section').filter({ has: portal.getByRole('heading', { name: label, exact: true }) });
      await card.getByText(String(overviewTotals[key]), { exact: true }).waitFor();
    }
    await portal.getByRole('link', { name: 'View bookings', exact: true }).click();
    await referenceLink.waitFor();
    record('Dashboard counts match the PostgreSQL-backed loaded rows and View bookings opens the list with the confirmed reference');
    assert.deepEqual(pageErrors, []);
    assert.ok(observed.every(call => call.status >= 200 && call.status < 300), 'Every recorded acceptance request must succeed.');
    assert.deepEqual(blocked, []);
    const answersPassed = answersBeforeReload === 'visible' && answersAfterReload === 'visible';
    if (answersPassed) record('the saved published V9 answer appears before and after reload');
    return {
      ...proof, result: answersPassed ? 'pass' : 'fail',
      ownerSavedAnswer: { beforeReload: answersBeforeReload, afterReload: answersAfterReload },
      reference: receipt.reference, slotStart: format(acceptedHold.slot.start),
      dashboardLoaded: overviewTotals,
      appRequests: observed,
    };
  } catch (error) {
    throw new Error(proof.step + ': ' + String(error.message).split('\n')[0] +
      '. Last fixture responses: ' + JSON.stringify(observed.slice(-6)));
  } finally {
    await context?.close();
    await browser?.close();
    await Promise.all(ports.map(port => new Promise(resolve => port.server.close(resolve))));
  }
}

const [action, input, playwrightEntry] = process.argv.slice(2);
if (action === 'build') build(input);
else if (action === 'verify') {
  const proof = await verify(JSON.parse(await readFile(input, 'utf8')), playwrightEntry);
  console.log(JSON.stringify(proof, null, 2));
  if (proof.result !== 'pass') process.exitCode = 1;
}
else throw new Error('Use build <tenant-id> or verify <fixture.json> <playwright-module>.');
