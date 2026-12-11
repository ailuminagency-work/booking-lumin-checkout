import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { open, readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFrontendServer } from './serve-frontend.mjs';

// Run from a clean synthetic fixture. Usage:
// node scripts/verify-housekeeping-integrated-browser.mjs build <tenant-id>
// node scripts/verify-housekeeping-integrated-browser.mjs verify <fixture.json> <playwright-module> [--booking-form-only|--cancel-booking|--reconcile-payment]
// The fixture file contains loopback apiOrigin and identityOrigin, tenantId, serviceId, installationId,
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
    // The Portal's shared publisher requires its configured legacy staging link.
    // V9 uses the exact fixture-approved origin and the browser blocks all hosted traffic.
    VITE_CHECKOUT_ORIGIN: 'https://booking-lumin-checkout-staging-staging.up.railway.app',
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

const viewportWidths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920];

async function checkViewport(page, surface, control, results, checkTab = true, nextControl) {
  const original = page.viewportSize();
  await control.waitFor();
  // Chromium tabs through the native month, day and year segments before leaving a date input.
  const tabLimit=await control.evaluate(element=>element instanceof HTMLInputElement&&element.type==='date')?4:1;
  try {
    for (const width of viewportWidths) {
      await page.setViewportSize({width, height: 900});
      await control.focus();
      const initialFocus = await control.evaluate(element => element === document.activeElement);
      let tabPresses=0;
      let tabMoved=!checkTab;
      while (!tabMoved&&tabPresses<tabLimit) {
        await page.keyboard.press('Tab');
        tabPresses++;
        tabMoved=!(await control.evaluate(element=>element===document.activeElement));
      }
      if (nextControl) tabMoved=tabMoved&&await nextControl.evaluate(element=>element===document.activeElement);
      const dimensions = await page.evaluate(() => {
        const element = document.activeElement;
        const bounds = element?.getBoundingClientRect();
        return {
          scrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          focusTag: element?.tagName,
          focusFits: !!bounds && bounds.width > 0 && bounds.height > 0 &&
            bounds.left >= -1 && bounds.right <= window.innerWidth + 1 &&
            bounds.top < window.innerHeight && bounds.bottom > 0,
        };
      });
      const focusedControl = initialFocus && tabMoved && dimensions.focusTag !== 'BODY' && dimensions.focusFits;
      const withinViewport = dimensions.scrollWidth <= dimensions.viewportWidth + 1;
      results.push({
        surface, width, scrollWidth: dimensions.scrollWidth, overflow: !withinViewport,
        focus: checkTab ? 'focus and Tab' : 'focus', focusedControl, tabPresses,
        pass: withinViewport && focusedControl,
      });
    }
  } finally {
    await page.setViewportSize(original);
  }
}

async function captureEditor(portal, editor) {
  const folder = process.env.HOUSEKEEPING_BOOKING_FORM_EVIDENCE_DIR;
  if (!folder) return;
  const destination = relative(root, resolve(folder));
  assert.ok(isAbsolute(folder) && (isAbsolute(destination) || destination.startsWith('..' + sep)),
    'Capture screenshots outside the source worktree');
  const original = portal.viewportSize();
  try {
    for (const width of [1280, 390]) {
      await portal.setViewportSize({ width, height: 940 });
      await editor.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await portal.mouse.move(1, 1);
      const image = await portal.screenshot({ animations: 'disabled' });
      const file = await open(resolve(folder, 'booking-form-' + git('rev-parse', '--short=8', 'HEAD') + '-' + width + '.png'), 'wx');
      try { await file.writeFile(image); } finally { await file.close(); }
    }
  } finally {
    await portal.setViewportSize(original);
  }
}

async function publishFromPortal(portal, fixture, changes, setStep, viewports, editorOnly) {
  const formName = 'Browser-published Housekeeping';
  const accent = '#2563eb';
  const editor = portal.getByRole('region', { name: 'Conditional journey draft', exact: true });
  const button = name => editor.getByRole('button', { name, exact: true });
  setStep('open the owner Booking Form');
  await portal.getByRole('link', { name: 'Booking Form', exact: true }).click();
  assert.equal(new URL(portal.url()).pathname, '/embed');
  setStep('verify the owner editor and mapped business');
  await button('Check customer questions editor').click();
  setStep('configure a new customer questions draft');
  const workspace = editor.getByRole('navigation', { name: 'Customer questions workspace', exact: true });
  async function goTo(area) {
    if (!editorOnly) return;
    const destination = workspace.getByRole('button', { name: area, exact: true });
    await destination.click();
    assert.equal(await destination.getAttribute('aria-current'), 'location');
    assert.equal(await destination.getAttribute('aria-controls'), await portal.evaluate(() => document.activeElement?.id));
    assert.equal(await workspace.locator('[aria-current="location"]').count(),1);
    const activeColor=await destination.evaluate(element=>getComputedStyle(element).backgroundColor);
    const inactive=workspace.getByRole('button',{name:area==='Build'?'Design':'Build',exact:true});
    await inactive.hover();
    assert.notEqual(await inactive.evaluate(element=>getComputedStyle(element).backgroundColor),activeColor);
  }
  await goTo('Build');
  const service = editor.getByRole('combobox', { name: /^Customer questions service/ });
  await service.selectOption({ label: fixture.serviceName });
  const serviceId = await service.inputValue();
  assert.match(serviceId, uuid);
  if (fixture.serviceId) assert.equal(serviceId, fixture.serviceId);
  await editor.getByLabel('Customer questions form name', { exact: true }).fill(formName);
  if (editorOnly) {
    const steps = editor.getByRole('navigation', { name: 'Customer journey steps', exact: true });
    await steps.getByRole('button', { name: 'schedule', exact: true }).click();
    const label = editor.getByLabel('schedule question step label', { exact: true });
    assert.equal(await label.evaluate(input => document.activeElement===input), true);
    await label.fill('Pick your appointment');
    assert.equal(await steps.getByRole('button', { name: 'Pick your appointment', exact: true }).getAttribute('aria-current'), 'step');
  }
  await button('Add customer text field').click();
  await editor.getByLabel('Field 1 label', { exact: true }).fill('Original entry instructions');
  await editor.getByLabel('Field 1 required', { exact: true }).check();
  setStep('save the owner customer questions draft');
  await button('Save customer questions draft').click();
  await editor.getByText(/Saved conditional journey revision 1/).waitFor();
  const first = changes.draftWrites[0];
  assert.equal(first?.revision, 1);
  assert.equal(first.tenantId, fixture.tenantId);
  assert.match(first.flowId, uuid);

  await editor.getByLabel('Field 1 label', { exact: true }).fill(fixture.question.label);
  await goTo('Design');
  await editor.getByRole('combobox', { name: /^Customer questions accent/ }).selectOption(accent);
  if (editorOnly) await editor.getByRole('combobox', { name: /^Customer questions layout/ }).selectOption('compact');
  assert.equal(await button('Review customer questions publication').isDisabled(), true);
  setStep('save the owner customer questions draft');
  await button('Save customer questions draft').click();
  await editor.getByText(/Saved conditional journey revision 2/).waitFor();
  assert.deepEqual(changes.draftWrites, [first, {...first, revision: 2}]);

  await portal.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(new URL(portal.url()).pathname, '/embed');
  await activateOwner(portal, fixture.tenantId);
  setStep('verify the owner editor and mapped business');
  await button('Check customer questions editor').click();
  setStep('reopen the persisted customer questions draft');
  await button('Reload customer questions draft').click();
  await editor.getByText(/Loaded conditional journey revision 2/).waitFor();
  assert.equal(await editor.getByLabel('Customer questions form name', { exact: true }).inputValue(), formName);
  assert.equal(await editor.getByLabel('Field 1 label', { exact: true }).inputValue(), fixture.question.label);
  assert.equal(await editor.getByRole('combobox', { name: /^Customer questions accent/ }).inputValue(), accent);
  assert.equal(await editor.getByLabel('Field 1 required', { exact: true }).isChecked(), true);
  assert.equal(changes.draftRead?.revision, 2);
  assert.equal(changes.draftRead?.flowId, first.flowId);
  assert.equal(changes.draftRead?.serviceId, serviceId);
  if (editorOnly) {
    assert.equal(await editor.getByLabel('schedule question step label', { exact: true }).inputValue(), 'Pick your appointment');
    assert.equal(await editor.getByRole('combobox', { name: /^Customer questions layout/ }).inputValue(), 'compact');
  }
  await captureEditor(portal, editor);

  setStep('verify responsive draft previews');
  await goTo('Preview');
  const preview = editor.getByRole('region', { name: 'Read-only customer questions preview', exact: true });
  for (const size of ['Tablet', 'Desktop', 'Mobile']) {
    const toggle = preview.getByRole('button', { name: size + ' customer questions preview', exact: true });
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    const frame = preview.getByLabel(size + ' customer questions preview frame', { exact: true });
    await frame.getByRole('heading', { name: formName, exact: true }).waitFor();
    await frame.getByText(fixture.question.label + ' (Required)', { exact: true }).waitFor();
    if (size === 'Mobile') assert.ok((await frame.boundingBox()).width <= 375);
  }

  setStep('verify the loaded Booking Form viewport and keyboard focus');
  await checkViewport(portal, 'Portal Booking Form', button('Check customer questions editor'), viewports);
  assert.equal(changes.draftWrites.length, 2);
  assert.equal(changes.publicationWrites.length, 0);
  await goTo('Publish');
  await editor.getByLabel('Approved customer questions Checkout origins', { exact: true }).fill(origins.checkout);
  setStep('review and confirm publication');
  await button('Review customer questions publication').click();
  const review = editor.getByRole('region', { name: 'Review customer questions publication', exact: true });
  await review.getByRole('heading', { name: 'Publish saved revision 2', exact: true }).waitFor();
  assert.equal(changes.publicationWrites.length, 0);
  if (editorOnly) {
    await button('Cancel customer questions publication').click();
    assert.equal(await review.count(), 0);
    assert.equal(changes.publicationWrites.length, 0);
    await button('Review customer questions publication').click();
  }
  await button('Confirm customer questions publication').click();
  await editor.getByText(/Published immutable customer questions revision 2/).waitFor();
  if (editorOnly) await editor.getByText(/Open Install to read the verified staging booking link/).waitFor();
  assert.equal(changes.publicationWrites.length, 1);
  const publication = changes.publicationWrites[0];
  assert.equal(publication.tenantId, fixture.tenantId);
  assert.equal(publication.flowId, first.flowId);
  assert.equal(publication.draftRevision, 2);
  assert.equal(publication.renderSchemaVersion, 9);
  assert.equal(publication.replayed, false);
  assert.match(publication.versionId, uuid);
  assert.match(publication.installationId, uuid);
  assert.notEqual(publication.installationId, fixture.installationId);
  setStep('read the published version and its Checkout link');
  await goTo('Install');
  await button('Read current customer questions publication').click();
  const receipt = editor.getByRole('region', { name: 'Immutable customer questions publication', exact: true });
  await receipt.getByText('Version ' + publication.versionId, { exact: true }).waitFor();
  await receipt.getByText('Installation ' + publication.installationId, { exact: true }).waitFor();
  assert.equal(changes.publicationRead?.installationId, publication.installationId);
  assert.equal(changes.publicationRead?.render.form.name, formName);
  assert.equal(changes.publicationRead?.render.form.presentation.accentColor, accent);
  assert.equal(changes.publicationRead?.render.form.customerFields[0].label, fixture.question.label);
  const link = receipt.getByRole('link', { name: 'Open published booking form (staging) - ' + origins.checkout, exact: true });
  const checkoutPath = '/checkout/journey-fields/flow/' + publication.installationId;
  assert.equal(await link.getAttribute('href'), origins.checkout + checkoutPath);
  return {link, checkoutPath, publication, formName, accent};
}

async function respondToCancellationDialog(portal, accept) {
  const pendingDialog = portal.waitForEvent('dialog').then(async dialog => {
    const valid = dialog.type() === 'confirm' && /Cancel this booking/.test(dialog.message()) &&
      /Any completed payment stays in place/.test(dialog.message());
    if (valid && accept) await dialog.accept();
    else await dialog.dismiss();
    assert.ok(valid, 'Only the expected booking cancellation confirmation may be accepted.');
  });
  await Promise.all([pendingDialog, portal.getByRole('button', {name: 'Cancel booking', exact: true}).click()]);
}

async function verify(fixture, playwrightEntry, flag) {
  const api = loopbackOrigin(fixture.apiOrigin);
  const identity = loopbackOrigin(fixture.identityOrigin);
  const { tenantId, serviceName, date, question } = fixture;
  assert.match(tenantId, uuid);
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(serviceName && question?.label && question?.value);
  assert.ok(playwrightEntry, 'Supply an installed Playwright module; no provider or real browser profile is needed.');

  const sessionPath = '/api/public/paid-journey-customer-field-flow-sessions';
  const paths = {
    availability: sessionPath + '/availability', hold: sessionPath + '/hold', pay: sessionPath + '/mock-payment',
    cancellation: '/api/bookings/cancel',
  };
  const editorOnly = flag === '--booking-form-only';
  const exerciseCancellation = flag === '--cancel-booking';
  const exercisePaymentStatus = flag === '--reconcile-payment';
  const changes = { draftWrites: [], publicationWrites: [] };
  const ports = [];
  let browser;
  let context;
  let portal;
  let receipt;
  let acceptedHold;
  let acceptedCancellation;
  let recoveredStatus;
  let originalSessionToken;
  let scheduledCounts;
  const blocked = [];
  const pageErrors = [];
  const routeErrors = [];
  const pendingRoutes = new Set();
  let closing = false;
  const observed = [];
  const overviewTotals = {};
  const builds = {};
  const proof = {
    source: git('rev-parse', 'HEAD'),
    mode: 'built Checkout and Portal, loopback API and disposable database, synthetic owner auth',
    journey: 'V9 Housekeeping', builds, verified: [], viewports: [],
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
    async function proxyRoute(route) {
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
        const status=response.status();
        let code;
        if (status>=400) {
          const body=await response.json().catch(()=>null);
          if (typeof body?.code==='string'&&/^[A-Z_]{1,48}$/.test(body.code)) code=body.code;
        }
        observed.push({ origin: url.origin, method, path: url.pathname, status, ...(code?{code}:{}) });
      }
      if (url.origin === origins.identity && method === 'GET' && response.ok()) {
        if (url.pathname === '/rest/v1/bookings' && !url.searchParams.has('id')) {
          overviewTotals.bookings = (await response.json()).length;
        }
        if (url.pathname === '/rest/v1/services') {
          overviewTotals.activeServices = (await response.json()).filter(service => service.active === true).length;
        }
      }
      if (url.origin === origins.api && response.ok() && url.pathname.startsWith('/api/paid-journey-customer-field-flows/')) {
        if (method === 'POST' && url.pathname.endsWith('/draft')) changes.draftWrites.push((await response.json()).data);
        if (method === 'GET' && url.pathname.endsWith('/draft')) changes.draftRead = (await response.json()).data;
        if (method === 'POST' && url.pathname.endsWith('/publish')) changes.publicationWrites.push((await response.json()).data);
        if (method === 'GET' && url.pathname.endsWith('/publication')) changes.publicationRead = (await response.json()).data;
      }
      if (url.origin === origins.api && method === 'GET' && response.ok() && url.pathname === paths.preview) {
        changes.publicRender = (await response.json()).data;
      }
      if (url.origin === origins.api && method === 'POST' && response.ok()) {
        if (url.pathname === paths.issue) originalSessionToken = (await response.json()).data.sessionToken;
        if (url.pathname === paths.hold) acceptedHold = (await response.json()).data;
        if (url.pathname === paths.pay) {
          receipt = (await response.json()).data;
          if (exercisePaymentStatus && receipt.state === 'confirmed') return route.abort('failed');
        }
        if (url.pathname === paths.cancellation) acceptedCancellation = (await response.json()).data;
      }
      if (url.origin === origins.api && method === 'GET' && response.ok() && url.pathname === paths.status) {
        recoveredStatus = (await response.json()).data;
      }
      if (url.origin === origins.api && method === 'GET' && response.ok() && url.pathname === '/api/bookings/dashboard-counts') {
        scheduledCounts = (await response.json()).data;
      }
      return route.fulfill({ response });
    }
    await context.route('**/*', route => {
      const work=proxyRoute(route).catch(async error=>{
        if (closing) return;
        routeErrors.push(error.name);
        await route.abort().catch(()=>{});
      });
      pendingRoutes.add(work);
      return work.finally(()=>pendingRoutes.delete(work));
    });
    context.on('page', page => {
      page.setDefaultTimeout(15000);
      page.on('pageerror', error => pageErrors.push(error.message));
    });

    proof.step = 'initial Portal sign-in';
    portal = await context.newPage();
    await portal.goto(origins.portal + '/bookings', { waitUntil: 'domcontentloaded' });
    await activateOwner(portal, tenantId);
    await portal.getByRole('heading', { name: 'Bookings', exact: true }).waitFor();
    record('synthetic password sign-in opens the seeded owner business');

    proof.step = 'create, verify and publish the owner V9 draft';
    const authored = await publishFromPortal(portal, fixture, changes, step => { proof.step = step; }, proof.viewports, editorOnly);
    const installPath = '/api/public/paid-journey-customer-field-installations/' + authored.publication.installationId;
    paths.preview = installPath + '/render';
    paths.issue = installPath + '/sessions';
    paths.status = installPath + '/payment-recovery';
    proof.ownerPublication = {
      flowId: authored.publication.flowId,
      versionId: authored.publication.versionId,
      installationId: authored.publication.installationId,
      draftRevision: authored.publication.draftRevision,
      previews: ['Tablet', 'Desktop', 'Mobile'],
    };
    record('owner creates and edits a draft, verifies revision 2 after reload, previews it, and explicitly publishes one version');

    proof.step = 'open the owner-published V9 Checkout and complete the booking';
    const [checkout] = await Promise.all([portal.waitForEvent('popup'), authored.link.click()]);
    await checkout.setViewportSize({ width: 390, height: 844 });
    await checkout.getByRole('heading', { name: authored.formName, exact: true }).waitFor();
    assert.equal(checkout.url(), origins.checkout + authored.checkoutPath);
    assert.equal(changes.publicRender?.versionId, authored.publication.versionId);
    assert.equal(changes.publicRender?.form.presentation.accentColor, authored.accent);
    assert.equal(changes.publicRender?.form.customerFields[0].label, question.label);
    await checkout.getByText(new RegExp(serviceName.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))).first().waitFor();
    assert.ok(count(origins.api, 'GET', paths.preview) >= 1);
    assert.equal(count(origins.api, 'POST', paths.issue), 0);
    if (editorOnly) {
      proof.step = 'return from the published staging form to the saved owner draft';
      assert.equal(changes.publicRender?.form.presentation.layout, 'compact');
      assert.equal(changes.publicRender?.form.journey.stages.find(step=>step.id==='schedule')?.label, 'Pick your appointment');
      await checkout.close();
      const workspace = portal.getByRole('navigation', { name: 'Customer questions workspace', exact: true });
      await workspace.getByRole('button', { name: 'Build', exact: true }).click();
      const draftStatus=portal.getByRole('status', { name: 'Customer questions draft save status', exact: true });
      assert.match(await draftStatus.textContent(), /Saved draft revision 2/);
      assert.deepEqual(blocked, []);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(routeErrors, []);
      assert.ok(proof.viewports.every(viewport => viewport.pass));
      assert.equal(changes.draftWrites.length, 2);
      assert.equal(changes.publicationWrites.length, 1);
      record('every editor section and actual step focus works, the saved design survives reload, and the public Checkout version matches');
      record('dismissed publication review sent no write; confirmed publication opened in a separate page and returned to the saved draft');
      proof.result = 'pass';
      return proof;
    }
    const forward = checkout.getByRole('button', { name: 'Next preview step', exact: true });
    const visitStep = async target => {
      for (let step=0;step<16&&!(await target.isVisible())&&await forward.isEnabled();step++) await forward.click();
      await target.waitFor();
    };
    const dateInput = checkout.getByLabel('Date to check (UTC)', { exact: true });
    const customerName = checkout.getByLabel('Customer name', { exact: true });
    const holdButton = checkout.getByRole('button', { name: 'Request draft reservation', exact: true });
    await visitStep(dateInput);
    assert.equal(await customerName.count(),0,'Schedule may choose an available time without collecting contact');
    assert.equal(await holdButton.count(),0,'Schedule must not submit a hold before later questions');
    await dateInput.fill(date);
    await checkout.getByRole('button', { name: 'Check available times', exact: true }).click();
    const slot = checkout.getByRole('radio').first();
    await slot.check();
    proof.step = 'verify Checkout scheduling controls across viewports';
    await checkViewport(checkout, 'Checkout schedule', dateInput, proof.viewports,true,
      checkout.getByRole('button',{name:'Check available times again',exact:true}));
    assert.equal(count(origins.api,'POST',paths.hold),0);
    const questionLabel = checkout.getByLabel(new RegExp('^' + question.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await visitStep(questionLabel);
    await questionLabel.fill(question.value);
    assert.equal(count(origins.api,'POST',paths.hold),0);
    await visitStep(customerName);
    await checkout.getByText(/^Selected time \(UTC\):/).waitFor();
    proof.step = 'verify Checkout review and customer controls across viewports';
    await checkViewport(checkout, 'Checkout review and customer details', customerName, proof.viewports);
    record('customer selects server availability, answers the later question and reaches contact review in published order without Back');
    await customerName.fill(customer.name);
    await checkout.getByLabel('Customer email', { exact: true }).fill(customer.email);
    await holdButton.click();
    await checkout.getByText('Draft - not confirmed', { exact: true }).waitFor();
    assert.equal(acceptedHold?.confirmed, false);
    assert.match(acceptedHold?.bookingId, uuid);
    await checkout.getByText(acceptedHold.expiresAt, { exact: true }).waitFor();
    assert.equal(count(origins.api, 'POST', paths.pay), 0);
    const testPayment = checkout.getByRole('button', { name: 'Simulate test payment', exact: true });
    await testPayment.waitFor();
    proof.step = 'verify Checkout payment controls across viewports';
    await checkViewport(checkout, 'Checkout test payment', testPayment, proof.viewports);
    await testPayment.click();
    if (exercisePaymentStatus) {
      proof.step = 'recover a dropped successful test payment response without a second charge request';
      const checkStatus = checkout.getByRole('button', { name: 'Check payment status', exact: true });
      await checkStatus.waitFor();
      assert.equal(count(origins.api, 'POST', paths.pay), 1);
      assert.equal(count(origins.api, 'POST', paths.status), 1);
      assert.equal(count(origins.api, 'GET', paths.status), 0);
      if (await testPayment.count()) assert.equal(await testPayment.isEnabled(), false);
      assert.equal(typeof originalSessionToken, 'string');
      const originalStored = await checkout.evaluate(token => Object.values(sessionStorage).some(value => value.includes(token)), originalSessionToken);
      assert.equal(originalStored, false);
      await checkout.reload({waitUntil:'domcontentloaded'});
      await checkStatus.waitFor();
      assert.equal(count(origins.api, 'POST', paths.issue), 1);
      assert.equal(count(origins.api, 'POST', paths.hold), 1);
      assert.equal(count(origins.api, 'POST', paths.pay), 1);
      assert.equal(count(origins.api, 'GET', paths.status), 0);
      const independentTab = await context.newPage();
      try {
        await independentTab.goto(checkout.url(),{waitUntil:'domcontentloaded'});
        await independentTab.getByRole('heading',{name:authored.formName,exact:true}).waitFor();
        assert.equal(await independentTab.getByRole('button',{name:'Check payment status',exact:true}).count(),0);
      } finally {
        await independentTab.close();
      }
      await checkStatus.click();
      await checkout.getByText('TEST confirmation verified. No real money moved.', { exact: true }).waitFor();
      assert.deepEqual(recoveredStatus, {
        schemaVersion: 2, status: 'confirmed', installationId: receipt.installationId,
        versionId: receipt.versionId, serviceId: receipt.serviceId, reference: receipt.reference,
        amount: receipt.amount, currency: receipt.currency, simulated: true,
      });
      assert.equal(count(origins.api, 'GET', paths.status), 1);
      proof.paymentStatusRead = { droppedConfirmedResponse: true, recoveredAfterReload: true, explicitStatusReads: 1,
        paymentWrites: 1, originalSessionInStorage: false, independentTabHasRecovery: false };
    }
    await checkout.getByText('Confirmed TEST / SIMULATED', { exact: true }).waitFor();
    const confirmationLabel=changes.publicRender.form.journey.stages.find(step=>step.enabled&&step.kind==='confirmation')?.label;
    assert.ok(confirmationLabel);
    await visitStep(checkout.getByRole('heading',{name:confirmationLabel,level:2,exact:true}));
    await checkout.getByText('The server confirmed this TEST booking with a SIMULATED payment. No real money moved.',{exact:true}).waitFor();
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
    proof.step = 'verify Checkout confirmation across viewports';
    if (exercisePaymentStatus) {
      await checkViewport(checkout, 'Checkout confirmation recovered after reload',
        checkout.locator('[aria-label="TEST payment result"]'), proof.viewports, false);
    } else {
      await checkViewport(checkout, 'Checkout confirmation',
        checkout.getByRole('button',{name:'Previous preview step',exact:true}),proof.viewports,false);
    }
    assert.equal(count(origins.api, 'POST', paths.issue), 1);
    assert.equal(count(origins.api, 'GET', paths.availability), 1);
    assert.equal(count(origins.api, 'POST', paths.hold), 1);
    assert.equal(count(origins.api, 'POST', paths.pay), 1);
    record('V9 public render serves availability, one draft hold and one simulated payment with a verified confirmation');

    proof.step = 'read and reopen the saved record in the Portal';
    await portal.getByRole('link', { name: 'Bookings', exact: true }).click();
    await portal.getByRole('button', { name: 'Refresh', exact: true }).click();
    const referenceLink = portal.getByRole('link', { name: receipt.reference, exact: true });
    await referenceLink.click();
    assert.equal(new URL(portal.url()).pathname, '/bookings/' + receipt.bookingId);
    const readRecord = async (expectedState = 'confirmed') => {
      await portal.getByRole('heading', { name: 'Booking ' + receipt.reference, exact: true }).waitFor();
      await portal.getByText('Status: ' + expectedState, { exact: true }).waitFor();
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
    const downloadReceipt = async () => {
      const action = portal.getByRole('button',{name:'Download test receipt',exact:true});
      const [download] = await Promise.all([portal.waitForEvent('download'),action.click()]);
      assert.equal(download.suggestedFilename(),'booking-test-receipt-'+receipt.bookingId+'.txt');
      const path = await download.path();
      assert.ok(path);
      const contents = await readFile(path);
      assert.match(contents.toString('utf8'),/^BOOKING TEST RECEIPT\nSTAGING \/ SIMULATED PAYMENT\n/);
      assert.ok(contents.toString('utf8').includes('Recorded simulated payment: '+paidAmount));
      return {filename:download.suggestedFilename(),bytes:contents.length,sha256:fingerprint(contents)};
    };
    const answersBeforeReload = await readRecord();
    const receiptBeforeReload = await downloadReceipt();

    await portal.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(new URL(portal.url()).pathname, '/bookings/' + receipt.bookingId);
    await activateOwner(portal, tenantId);
    const answersAfterReload = await readRecord();
    const receiptAfterReload = await downloadReceipt();
    assert.deepEqual(receiptAfterReload,receiptBeforeReload);
    proof.testReceiptDownload = {...receiptAfterReload,verifiedAfterOwnerSignIn:true};
    proof.step = 'verify the persisted booking detail across viewports';
    await checkViewport(portal, 'Portal booking detail',
      portal.getByRole('button', { name: 'Refresh booking', exact: true }), proof.viewports);
    assert.equal(count(origins.identity, 'POST', '/auth/v1/token'), 3);
    assert.equal(count(origins.api, 'GET', '/api/booking-form-answers'), 2);
    record('Portal refresh and a reload with normal sign-in show the same confirmed booking, customer, service, schedule and test payment');

    if (exerciseCancellation) {
      proof.step = 'dismiss and then explicitly confirm the normal owner cancellation dialog';
      const button = portal.getByRole('button', {name: 'Cancel booking', exact: true});
      await button.waitFor();
      await respondToCancellationDialog(portal, false);
      assert.equal(count(origins.api, 'POST', paths.cancellation), 0);
      await portal.getByText('Status: confirmed', {exact: true}).waitFor();
      await respondToCancellationDialog(portal, true);

      proof.step = 'verify owner cancellation, unchanged payment, and persisted activity';
      await readRecord('cancelled');
      assert.equal(acceptedCancellation?.bookingId, receipt.bookingId);
      assert.equal(acceptedCancellation.tenantId, tenantId);
      assert.equal(acceptedCancellation.state, 'cancelled');
      assert.equal(acceptedCancellation.paymentState, 'succeeded');
      assert.equal(acceptedCancellation.refundIssued, false);
      assert.equal(acceptedCancellation.replayed, false);
      const transition = portal.getByText(/Status changed from Confirmed to Cancelled/);
      await transition.waitFor();
      assert.equal(await transition.count(), 1);
      assert.equal(await button.count(), 0);
      await portal.getByRole('button', {name: 'Refresh booking', exact: true}).click();
      await readRecord('cancelled');
      assert.equal(await transition.count(), 1);
      await portal.reload({waitUntil: 'domcontentloaded'});
      await activateOwner(portal, tenantId);
      await readRecord('cancelled');
      assert.equal(await transition.count(), 1);
      assert.equal(await button.count(), 0);
      assert.equal(count(origins.api, 'POST', paths.cancellation), 1);
      assert.equal(count(origins.api, 'POST', paths.pay), 1);
      proof.ownerCancellation = {
        bookingId: receipt.bookingId,
        paymentId: receipt.paymentId,
        cancelledAt: acceptedCancellation.cancelledAt,
        paymentState: acceptedCancellation.paymentState,
        refundIssued: acceptedCancellation.refundIssued,
        confirmedToCancelledActivity: await transition.count(),
        declinedWithoutWrite: true,
        verifiedAfterRefreshAndSignIn: true,
      };
      record('owner dismisses without a write, then cancels once through the normal dialog; state and activity persist with original payment and no refund');
    }

    proof.step = 'reconcile Portal dashboard and follow View bookings';
    const dashboard = portal.getByRole('link', { name: 'Home', exact: true });
    await dashboard.click();
    await portal.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    await portal.getByRole('button', { name: 'Refresh dashboard', exact: true }).click();
    const counts = [
      ['Bookings loaded', 'bookings'],
      ['Active services loaded', 'activeServices'],
    ];
    for (const [label, key] of counts) {
      assert.ok(Number.isInteger(overviewTotals[key]) && overviewTotals[key] > 0);
      const card = portal.getByRole('heading', { name: label, exact: true }).locator('..');
      await card.getByText(String(overviewTotals[key]), { exact: true }).waitFor();
    }
    const scheduled = portal.getByRole('table', {name:/^By scheduled start in /});
    await scheduled.waitFor();
    assert.equal(scheduledCounts?.tenantId, tenantId);
    assert.match(await scheduled.locator('caption').textContent(),new RegExp(scheduledCounts.localDate));
    for (const [period, label] of [['today','Day'],['week','Week'],['month','Month']]) {
      const {confirmed,completed,cancelled}=scheduledCounts[period];
      await scheduled.getByRole('row',{name:label+' '+confirmed+' '+completed+' '+cancelled,exact:true}).waitFor();
    }
    await portal.getByRole('link', { name: 'View bookings', exact: true }).click();
    await referenceLink.waitFor();
    record('Dashboard counts match the PostgreSQL-backed loaded rows and View bookings opens the list with the confirmed reference');
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(routeErrors, []);
    // The fixture omits these optional owner services. Failed bookings, payment,
    // publication, or owner readback cannot be hidden by the exact typed read results below.
    const disabledPaths=['/api/bookings/reschedule','/api/bookings/test-invoice'];
    const disabledReads=observed.filter(call=>call.origin===origins.api&&call.method==='GET'&&
      disabledPaths.includes(call.path)&&call.status===422&&call.code==='UNSUPPORTED_CONFIG');
    proof.optionalDiscovery=disabledPaths.map(path=>{
      assert.equal(count(origins.api,'POST',path),0);
      return {path,disabledFixtureReads:disabledReads.filter(call=>call.path===path).length,writeAttempts:0};
    });
    const unsuccessful=observed.filter(call=>(call.status<200||call.status>=300)&&!disabledReads.includes(call));
    assert.deepEqual(unsuccessful,[],'Acceptance requests returned unexpected HTTP status: '+JSON.stringify(unsuccessful));
    assert.deepEqual(blocked, []);
    const answersPassed = answersBeforeReload === 'visible' && answersAfterReload === 'visible';
    if (answersPassed) record('the saved published V9 answer appears before and after reload');
    assert.equal(proof.viewports.length, 6 * viewportWidths.length);
    const viewportsPassed = proof.viewports.every(check => check.pass);
    return {
      ...proof, result: answersPassed && viewportsPassed ? 'pass' : 'fail',
      functionalResult: answersPassed ? 'pass' : 'fail',
      viewportResult: viewportsPassed ? 'pass' : 'fail',
      ownerSavedAnswer: { beforeReload: answersBeforeReload, afterReload: answersAfterReload },
      reference: receipt.reference, slotStart: format(acceptedHold.slot.start),
      dashboardLoaded: overviewTotals,
      dashboardScheduled: scheduledCounts,
      appRequests: observed,
    };
  } catch (error) {
    const headings = await portal?.getByRole('heading').allTextContents().catch(() => []);
    const alerts = await portal?.getByRole('alert').allTextContents().catch(() => []);
    throw new Error(proof.step + ': ' + String(error.message).split('\n').slice(0, 4).join(' ') +
      '. Visible Portal diagnostics: ' + JSON.stringify({ headings, alerts, pageErrors, routeErrors }) +
      '. Last fixture responses: ' + JSON.stringify(observed.slice(-6)));
  } finally {
    closing = true;
    await context?.close();
    await Promise.allSettled(pendingRoutes);
    await browser?.close();
    await Promise.all(ports.map(port => new Promise(resolve => port.server.close(resolve))));
  }
}

const [action, input, playwrightEntry, flag] = process.argv.slice(2);
if (action === 'build') build(input);
else if (action === 'verify') {
  assert.ok(!flag || ['--booking-form-only','--cancel-booking','--reconcile-payment'].includes(flag), 'Unknown browser acceptance option.');
  const proof = await verify(JSON.parse(await readFile(input, 'utf8')), playwrightEntry, flag);
  console.log(JSON.stringify(proof, null, 2));
  if (proof.result !== 'pass') process.exitCode = 1;
}
else throw new Error('Use build <tenant-id> or verify <fixture.json> <playwright-module>.');
