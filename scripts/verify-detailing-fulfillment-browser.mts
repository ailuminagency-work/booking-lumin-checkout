import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID, createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile, writeFile, realpath, readdir, open, lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve, relative, join, isAbsolute, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Pool} from 'pg';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createDetailingFulfillmentCustomerApi} from '../apps/api/src/detailing-fulfillment-http';
import {createDetailingPublicationApi} from '../apps/api/src/detailing-publication';
import {createFrontendServer} from './serve-frontend.mjs';
import {createOwnerBookingDetailReader} from '../apps/api/src/owner-bookings';
import {createBookingFormAnswersReader} from '../apps/api/src/booking-form-answers';
import {createOwnerBookingPaymentSummaryReader} from '../apps/api/src/owner-booking-payment-summary';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin,verifyDetailingOwnerBooking} from './detailing-owner-portal-fixture.mts';

// Build: node --import tsx scripts/verify-detailing-fulfillment-browser.mts build
// Verify with an existing Playwright module, Chrome stable and a NEW report path.
// PowerShell: $env:LOCAL_DETAILING_BROWSER='1'
// POSIX: export LOCAL_DETAILING_BROWSER=1
// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/verify-detailing-fulfillment-browser.mts verify <absolute-playwright-index.mjs> <new-report.json> <fixture-port> <fixture-db> <pgdata>
// Use build-owner and verify-owner with the same arguments to add Portal re-login and persisted booking readback.
// Both verification modes require their own empty fixture database and report.
// Pre-provision the local harness and all repository migrations in an empty fixture database.
// This runner verifies the payment readiness witness and Detailing RPC, not a complete migration replay.
// Use a dedicated booking-lumin-detailing-browser-<32 hex>/pgdata cluster under the host temp directory.
const [mode, playwrightPath, evidencePath, portText, database, expectedDirectory] = process.argv.slice(2);
const git = (...args: string[]) => execFileSync('git', args, {encoding: 'utf8'}).trim();
const building=mode==='build'||mode==='build-owner';
const verifying=mode==='verify'||mode==='verify-owner';
const ownerMode=mode==='build-owner'||mode==='verify-owner';
assert.ok(building||verifying);
if (verifying) {
  assert.ok(evidencePath);
  const destination = relative(resolve('.'),resolve(evidencePath));
  if (destination && !isAbsolute(destination) && destination !== '..' && !destination.startsWith('..'+sep)) {
    const path = destination.split(sep).join('/');
    assert.equal(git('--literal-pathspecs','ls-files','--',path),'','Evidence cannot replace an indexed file');
    assert.equal(git('--literal-pathspecs','ls-tree','-r','--name-only','HEAD','--',path),'','Evidence cannot replace a committed file');
  }
  const report = await open(evidencePath, 'wx');
  try { await report.writeFile(JSON.stringify({status:'INCOMPLETE', stage:'Preflight'})); }
  finally { await report.close(); }
  assert.ok(process.execArgv.some((arg,i,args) => args[i-1] === '--import' && resolve(arg) === resolve('apps/api/scripts/deny-external-network.mjs')),
    'Preload the repository loopback-only guard');
}
async function servedDigest(root: string) {
  const digest = createHash('sha256');
  let count = 0;
  async function walk(folder: string) {
    const entries = (await readdir(folder, {withFileTypes:true})).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const child=join(folder,entry.name);
      const key=relative(root,child).split('\\').join('/');
      if (key==='detailing-v2-synthetic-build.json') continue;
      if (entry.isDirectory()) { await walk(child); continue; }
      assert.ok(entry.isFile(), 'Unexpected link or device in served tree');
      count++;
      digest.update(key).update('\0').update(createHash('sha256').update(await readFile(child)).digest());
    }
  }
  await walk(root);
  assert.ok(count>0);
  return digest.digest('hex');
}
const exclusions: string[] = [];
if (verifying && evidencePath) {
  const rel = relative(resolve('.'),resolve(evidencePath));
  // Only the brand new report we exclusively created above may be untracked.
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep))
    exclusions.push(':(exclude,literal)'+rel.split(sep).join('/'));
}
assert.equal(git('status','--porcelain','--untracked-files=all','--','.',...exclusions), '', 'Use a clean, committed acceptance worktree');
const apps=ownerMode?['checkout','portal']:['checkout'];
for(const app of apps){
  for(const file of ['.env','.env.local','.env.production','.env.production.local']){
    try { await lstat(resolve('apps',app,file)); }
    catch (failure) { if ((failure as NodeJS.ErrnoException).code==='ENOENT') continue; throw failure; }
    throw Error('Build with the synthetic configuration only. Remove local frontend environment overrides from the fixture worktree.');
  }
}
const origin = 'https://detailing-checkout.example.test';
const apiOrigin = 'https://detailing-api.example.test';
const ownerOrigin = 'https://detailing-portal.example.test';
const dist = resolve('apps/checkout/dist');
const ownerDist=resolve('apps/portal/dist');
const identity = async () => ({
  commit: git('rev-parse', 'HEAD'),
  tree: git('rev-parse', 'HEAD^{tree}'),
  servedTreeSha256: await servedDigest(dist),
  frontendTree: git('rev-parse', 'HEAD:apps/checkout'),
  runtimeTree: git('rev-parse', 'HEAD:packages/runtime-client'),
  apiTree: git('rev-parse', 'HEAD:apps/api'),
  ...(ownerMode?{portalTree:git('rev-parse','HEAD:apps/portal'),portalServedTreeSha256:await servedDigest(ownerDist)}:{}),
  buildSha256: createHash('sha256').update(await readFile(resolve(dist, 'index.html'))).digest('hex'),
});
if (building) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('VITE_')));
  Object.assign(env, {VITE_RUNTIME_ENV: 'staging', VITE_RUNTIME_MODE: 'supabase', VITE_BASE_PATH: '/',
    VITE_API_ORIGIN: apiOrigin, VITE_FLOW_API_URL: apiOrigin});
  if(ownerMode)Object.assign(env,{VITE_CHECKOUT_ORIGIN:origin,VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,
    VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_detailing_browser_fixture'});
  for(const app of apps)execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],
    {cwd:resolve('apps',app),env,stdio:'inherit'});
  await writeFile(resolve(dist, 'detailing-v2-synthetic-build.json'), JSON.stringify(await identity()));
  process.exit(0);
}

assert.ok(verifying);
assert.equal(process.env.LOCAL_DETAILING_BROWSER, '1');
assert.ok(playwrightPath && evidencePath);
for (const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGOPTIONS','PGPORT','PGDATABASE','PGUSER','PGPASSWORD']) {
  assert.equal(process.env[key], undefined, 'Remove alternate database configuration');
}
const build = await identity();
assert.deepEqual(JSON.parse(await readFile(resolve(dist, 'detailing-v2-synthetic-build.json'), 'utf8')), build);
assert.match(database ?? '', /^lumin_detailing_browser_[a-z0-9_]{1,26}$/);
assert.match(portText ?? '', /^[1-9][0-9]{3,4}$/);
const port=Number(portText);
assert.ok(port>=1024 && port<=65535 && expectedDirectory);
const canonical = await realpath(expectedDirectory!);
const temp = await realpath(tmpdir());
const rel = relative(temp, canonical).split(/[\\/]/);
assert.ok(rel.length===2 && /^booking-lumin-(?:detailing-browser|owner-link)-[a-f0-9]{32}$/.test(rel[0]) && rel[1]==='pgdata',
  'Use a dedicated, local, disposable PostgreSQL cluster');
const pool = new Pool({host:'127.0.0.1', port, user:'postgres', database, max:5, connectionTimeoutMillis:5000, statement_timeout:30000});
const actor = randomUUID();
const tenant = randomUUID();
const flow = randomUUID();
let installationId: string;
const ownerToken = randomUUID();
const ownerIdentity={actor,tenant,email:'owner-'+actor+'@example.test',password:randomUUID(),token:ownerToken,ownerOrigin};
const name = 'Synthetic Detailing appointments';
const address = {line1: '10 Example Road', city: 'Vancouver', country: 'CA', postalCode: 'V6B 2W9'};
const env = {BOOKING_LUMIN_ENV: 'staging', BOOKING_LUMIN_FAKE_PAYMENTS: '1', BOOKING_LUMIN_DETAILING_PUBLICATION: '1', BOOKING_LUMIN_DETAILING_FULFILLMENT: '1'};
let checkoutPath: string;
const {chromium} = await import(pathToFileURL(playwrightPath).href);
const proof: Record<string, any> = {...build, scope: 'Built Chrome with real loopback HTTP API and disposable PostgreSQL',
  mode, blockedExternal: [], errors: [], scenarios: [], ...(ownerMode?{ownerIdentity:'synthetic',ownerWriteAttempts:[]}:{})};
const servers = [];
let browser;
let stage = 'Verify disposable PostgreSQL and initialize fixture';
try {
  const db = (await pool.query("select current_database() name, current_setting('data_directory') directory, current_setting('server_version') version, host(inet_server_addr()) host, inet_server_port() port, current_user as actor")).rows[0];
  assert.equal(db.name, database);
  assert.equal(await realpath(db.directory), canonical);
  assert.equal(db.host, '127.0.0.1');
  assert.equal(db.port, port);
  assert.equal(db.actor, 'postgres');
  const schema = (await pool.query("select migration_head, evidence, lumin.payment_readiness_contract() as payment_ready, to_regprocedure('public.resolve_detailing_fulfillment_offer(text,text,jsonb,text)') is not null as offer_ready from public.booking_lumin_schema_attestation where id=true")).rows;
  assert.deepEqual(schema,[{migration_head:'0151_detailing_payment_authority_attestation', evidence:'core_schema_contract', payment_ready:true, offer_ready:true}]);
  proof.verifiedSchema = schema[0];
  proof.postgres = db.version;
  if(ownerMode)assert.equal((await pool.query(
    "select to_regprocedure('public.owner_detailing_booking_location(uuid,uuid,uuid)') is not null as available",
  )).rows[0].available,true,'Apply the owner location migration before browser acceptance');
  const seed=await pool.connect();
  try{
    await seed.query('begin');
    const lock=await seed.query("select pg_try_advisory_xact_lock(hashtextextended('booking-lumin:detail-browser-fixture',0)) as acquired");
    assert.equal(lock.rows[0].acquired,true,'Another verification is seeding this disposable database');
    assert.deepEqual((await seed.query('select exists(select 1 from public.tenants) as tenants, exists(select 1 from auth.users) as users')).rows[0],
      {tenants:false,users:false},'Use a freshly migrated fixture with no businesses or users');
    await seed.query('insert into auth.users(id,email) values($1,$2)',[actor,ownerIdentity.email]);
    await seed.query("select public.create_staging_business($1,$2,'Synthetic Detailing',$3,'UTC','USD','AUTO_DETAILING',$4)",
      [actor,tenant,tenant,'detailing-browser-'+tenant]);
    await seed.query('commit');
  }catch(error){
    await seed.query('rollback').catch(()=>{});
    throw error;
  }finally{seed.release();}
  const offer = {
    name, currency: 'USD', durationMinutes: 60, description: 'Controlled Mobile and Shop fixture.',
    packages: [{id: 'basic', label: 'Basic package', amount: 15000}],
    vehicles: [{id: 'suv', label: 'SUV', multiplierBp: 12500}],
    addons: [{id: 'pet-hair', name: 'Pet hair', amount: 3000}],
    locations: [{id: 'driveway', label: 'At your home', amount: 2000}, {id: 'studio', label: 'At our business', amount: 0}],
    idempotencyKey: 'detailing-browser-offer-1',
  };
  const serviceId = (await pool.query("select public.create_auto_detailing_offer($1,$2,$3,$4) #>> '{service,id}' service",
    [actor, tenant, randomUUID(), JSON.stringify(offer)])).rows[0].service;
  await pool.query("select public.create_auto_detailing_offer_scheduling($1,$2,$3,'UTC',$4,0,30,30,$5)", [actor, tenant, serviceId,
    JSON.stringify(Array.from({length: 7}, (_, weekday) => ({weekday, startMinute: 540, endMinute: 1020, capacity: 1}))),
    'detailing-browser-schedule-1']);
  await pool.query("select public.save_detailing_draft($1,$2,$3,$4,0,$5,'#4f46e5','stacked')", [actor, tenant, flow, serviceId, name]);
  const policy = {schemaVersion: 1, locations: [{locationId: 'driveway', mode: 'mobile'}, {locationId: 'studio', mode: 'shop'}]};
  const publisher = createDetailingPublicationApi(pool, [origin]);
  const api = createFlowHttpServer({
    repository: createFlowRepository(pool), authenticateOwner: async token => token === ownerToken ? actor : null,
    ownerOrigins: [ownerOrigin], customerOrigins: [origin],
    detailingPublication: true, detailingPublicationApi: publisher, detailingFulfillmentOwner: publisher,
    detailingFulfillmentCustomer: createDetailingFulfillmentCustomerApi(pool, [origin], env),
    ...(ownerMode?{ownerBookingDetail:createOwnerBookingDetailReader(pool),
      bookingFormAnswers:createBookingFormAnswersReader(pool),ownerBookingPaymentSummary:createOwnerBookingPaymentSummaryReader(pool)}:{}),
  });
  const frontend = await createFrontendServer('checkout', dist);
  servers.push(api, frontend);
  const listen = async server => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  };
  const [apiLocal, webLocal] = await Promise.all([listen(api), listen(frontend)]);
  {
    const route = '/api/detailing-flows/' + flow + '/fulfillment-publication?tenantId=' + tenant;
    const legacyRoute = '/api/detailing-flows/' + flow + '/publish-draft?tenantId=' + tenant;
    const headers = {Origin: ownerOrigin, Authorization: 'Bearer ' + ownerToken, 'Content-Type': 'application/json'};
    const body = JSON.stringify({schemaVersion: 2, expectedDraftRevision: 1, allowedOrigins: [origin], fulfillmentPolicy: policy});
    const response = await fetch(apiLocal + route, {method: 'POST', headers, redirect: 'error',
      body});
    const result = await response.json();
    assert.equal(response.status, 200, result.code);
    assert.equal(result.data.flowId, flow);
    const recovered = await fetch(apiLocal + route, {headers, redirect: 'error'});
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), result);
    const replay = await fetch(apiLocal + route, {method: 'POST', headers, redirect: 'error', body});
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), result);
    const invalidLegacyReplay = await fetch(apiLocal + legacyRoute, {method: 'POST', headers, redirect: 'error',
      body: JSON.stringify({expectedDraftRevision: 1, allowedOrigins: [origin]})});
    assert.equal(invalidLegacyReplay.status, 422);
    assert.deepEqual(await invalidLegacyReplay.json(), {ok: false, code: 'UNSUPPORTED_CONFIG'});
    installationId = result.data.publication.installationId;
    checkoutPath = result.data.publication.hostedPath;
    assert.equal(checkoutPath, '/checkout/detailing/flow/' + installationId);
    proof.ownerPublicationRecovered = true;
    proof.samePolicyPublicationReplayed = true;
    proof.legacyPublicationRefused = true;
  }
  const destinations = new Map([[origin, webLocal], [apiOrigin, apiLocal]]);
  const ownerDestinations=new Map([[apiOrigin,apiLocal]]);
  if(ownerMode){
    const portalServer=await createFrontendServer('portal',ownerDist);
    const identityServer=createDetailingFixtureIdentity(pool,ownerIdentity);
    servers.push(portalServer,identityServer);
    const [portalLocal,identityLocal]=await Promise.all([listen(portalServer),listen(identityServer)]);
    ownerDestinations.set(ownerOrigin,portalLocal);
    ownerDestinations.set(detailingFixtureIdentityOrigin,identityLocal);
  }
  browser = await chromium.launch({channel: 'chrome', headless: true, chromiumSandbox: true});
  proof.chrome = browser.version();

  for (const [mode, width, expectedAmount, locationId, loseResponse] of [
    ['mobile', 390, 25000, 'driveway', true],
    ['shop', 1280, 22500, 'studio', false],
  ] as const) {
    const trace: Array<{operation: string; status: number; method: string}> = [];
    const paymentBodies: string[] = [];
    const customerRoutes: Array<{operation:string;method:string}> = [];
    let readOnlyRecoveryAfterReload = false;
    const confirmations = [];
    const context = await browser.newContext({viewport: {width, height: 920}, locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block'});
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const destination = destinations.get(url.origin);
      if (!destination) {
        proof.blockedExternal.push(url.origin);
        return route.abort();
      }
      if (url.origin === apiOrigin && route.request().method() !== 'OPTIONS') {
        customerRoutes.push({operation:url.pathname.split('/').at(-1)!,method:route.request().method()});
      }
      const response = await route.fetch({url: destination + url.pathname + url.search, maxRedirects: 0, maxRetries: 0, timeout: 12000});
      if (url.origin === apiOrigin) {
        const operation = url.pathname.split('/').at(-1);
        trace.push({operation, status: response.status(), method: route.request().method()});
        if (operation === 'mock-payment' && route.request().method() === 'POST') {
          paymentBodies.push(route.request().postData() ?? '');
          const result = await response.json();
          if (result.ok) confirmations.push(result.data);
          if (loseResponse && paymentBodies.length <= 2) {
            assert.equal(result.ok, true, 'Drop only the already committed response');
            return route.abort();
          }
        }
      }
      return route.fulfill({response});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => proof.errors.push(ownerMode?error.name:error.message));
    const button = name => page.getByRole('button', {name, exact: true});
    const responseFor = operation => page.waitForResponse(res => new URL(res.url()).origin === apiOrigin &&
      new URL(res.url()).pathname.endsWith('/' + operation) && res.request().method() !== 'OPTIONS');
    stage = mode + ' open published V2 path';
    await page.goto(origin + checkoutPath, {waitUntil: 'domcontentloaded'});
    await page.getByRole('heading', {name, exact: true}).waitFor();
    assert.equal(await page.getByText(/property types|load size/i).count(), 0);
    await page.getByLabel('Detail package').selectOption('basic');
    await page.getByLabel('Vehicle type').selectOption('suv');
    await page.getByRole('checkbox', {name: 'Pet hair'}).check();
    await page.getByLabel('Service location').selectOption(locationId);
    stage = mode + ' policy and server quote';
    const requirementResponse = responseFor('location');
    const quoteResponse = responseFor('quote');
    await button('Get server quote').click();
    const requirement = (await (await requirementResponse).json()).data;
    const quote = (await (await quoteResponse).json()).data;
    assert.deepEqual({schemaVersion: requirement.schemaVersion, installationId: requirement.installationId,
      locationId: requirement.locationId, mode: requirement.mode, addressRequired: requirement.addressRequired},
    {schemaVersion: 2, installationId, locationId, mode, addressRequired: mode === 'mobile'});
    assert.deepEqual(quote.pricing.total, {amount: expectedAmount, currency: 'USD'});
    await page.getByRole('region', {name: 'Server quote'}).getByText(mode === 'mobile' ? '$250.00' : '$225.00', {exact: true}).waitFor();
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await page.getByLabel('Availability date (UTC)').fill(date);
    stage = mode + ' availability and customer input';
    const availableResponse = responseFor('availability');
    await button('Check availability').click();
    const available = (await (await availableResponse).json()).data;
    assert.equal(available.locationId, locationId);
    const slot = available.slots[0];
    assert.equal(slot.remainingCapacity, 1);
    await page.getByLabel(/Available time/).selectOption(slot.start);
    await page.getByLabel('Your name').fill('Synthetic ' + mode + ' customer');
    await page.getByLabel('Email', {exact: true}).fill(mode + '@example.test');
    if (mode === 'mobile') {
      assert.equal(await button('Review request').isDisabled(), true);
      await page.getByLabel('Street address').fill(address.line1);
      await page.getByLabel('City', {exact: true}).fill(address.city);
      await page.getByLabel('Postal code').fill(address.postalCode);
      await page.getByLabel('Two-letter country code').fill('ca');
    } else {
      assert.equal(await page.getByLabel('Street address').count(), 0);
    }
    const beforeReview = customerRoutes.length;
    const customerName = 'Synthetic ' + mode + ' customer';
    const nameInput = page.getByLabel('Your name');
    const reviewHeading = page.getByRole('heading', {name: 'Review your request'});
    const submitRequest = button('Send unconfirmed request');
    const reviewButton = button('Review request');
    const previousControl = page.getByLabel(mode === 'mobile' ? 'Two-letter country code' : 'Email', {exact:true});
    const layout = [];
    const keyboardReviewWidths = [];
    stage = mode + ' keyboard review and form fit at nine widths';
    for (const viewportWidth of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({width: viewportWidth, height: 920});
      if (layout.length) {
        await nameInput.fill(customerName + ' review');
        await reviewHeading.waitFor({state:'hidden'});
        await nameInput.fill(customerName);
      }
      assert.equal(await reviewHeading.count(), 0);
      assert.equal(await submitRequest.count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const box = await reviewButton.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewportWidth);
      const clipped=await page.locator('button,input,select,textarea').evaluateAll(elements=>elements.filter(el=>{
        const rect=el.getBoundingClientRect();
        return rect.width>0 && rect.height>0 && (rect.left < -1 || rect.right>innerWidth+1);
      }).map(el=>el.getAttribute('aria-label')||el.tagName));
      assert.deepEqual(clipped,[],'All visible form controls must fit at '+viewportWidth);
      layout.push(viewportWidth);

      await previousControl.focus();
      await page.keyboard.press('Tab');
      assert.equal(await reviewButton.evaluate(element => document.activeElement === element), true);
      await page.keyboard.press('Enter');
      await reviewHeading.waitFor();
      await submitRequest.waitFor();
      assert.deepEqual(customerRoutes.slice(beforeReview), [], 'Review must open without an API operation');
      keyboardReviewWidths.push(viewportWidth);
    }
    assert.equal((await pool.query('select count(*)::int as count from public.bookings where tenant_id=$1',[tenant])).rows[0].count,
      mode==='mobile'?0:1,'Review must not persist a booking');
    stage = mode + ' make request, hold, and verify readiness';
    await button('Send unconfirmed request').click();
    await page.getByRole('heading', {name: 'Request saved, unconfirmed'}).waitFor();
    await button('Reserve requested time').click();
    await page.getByText(/Time temporarily reserved until/).waitFor();
    await button('Check test payment availability').click();
    await button('Complete test payment').waitFor();
    assert.equal(paymentBodies.length, 0);
    stage = mode + ' settle the simulated payment and reconcile authoritative records';
    await button('Complete test payment').click();
    if (loseResponse) {
      await page.getByRole('heading', {name: 'Test payment result unverified'}).waitFor();
      assert.equal(paymentBodies.length, 1);
      assert.equal(await page.getByRole('heading', {name: 'Booking confirmed (test)'}).count(), 0);
      const replayLoss = page.waitForEvent('requestfailed', {predicate: request =>
        new URL(request.url()).origin === apiOrigin && new URL(request.url()).pathname.endsWith('/mock-payment')});
      await button('Retry this same test payment').click();
      await replayLoss;
      await page.getByRole('heading', {name: 'Test payment result unverified'}).waitFor();
      assert.equal(paymentBodies.length, 2);
      assert.equal(await page.getByRole('heading', {name: 'Booking confirmed (test)'}).count(), 0);

      stage = mode + ' reload and read the exact saved test confirmation';
      const beforeReload = customerRoutes.length;
      await page.reload({waitUntil:'domcontentloaded'});
      const checkResult = button('Check test payment result');
      await checkResult.waitFor();
      assert.equal(await button('Complete test payment').count(), 0);
      assert.deepEqual(customerRoutes.slice(beforeReload), [], 'Reload must not open a session, reserve or pay');
      const recovery = responseFor('payment-recovery');
      await checkResult.click();
      const recovered = await recovery;
      assert.equal(recovered.status(), 200);
      const authoritative = confirmations[0];
      const receipt = await recovered.json();
      assert.deepEqual(receipt, {ok:true, data:{
        schemaVersion:2, status:'confirmed', simulated:true, installationId:authoritative.installationId,
        versionId:authoritative.versionId, serviceId:authoritative.serviceId, reference:authoritative.reference,
        slot:authoritative.slot, total:authoritative.total,
      }});
      assert.deepEqual(customerRoutes.slice(beforeReload), [{operation:'payment-recovery',method:'GET'}]);
      readOnlyRecoveryAfterReload = true;
    }
    const confirmationView = page.getByRole('region', {name: 'Verified test confirmation'});
    await confirmationView.getByRole('heading', {name: 'Booking confirmed (test)'}).waitFor();
    const confirmation = confirmations.at(-1);
    assert.equal(await confirmationView.getByText(confirmation.reference, {exact: true}).count(), 1);
    assert.equal(await confirmationView.getByText('No real payment was taken.', {exact: true}).count(), 1);
    assert.equal(await page.getByText(address.line1, {exact: false}).count(), 0);
    assert.equal(paymentBodies.length, loseResponse ? 2 : 1);
    if (loseResponse) {
      assert.equal(paymentBodies[0], paymentBodies[1]);
      assert.equal(confirmations[0].paymentId, confirmation.paymentId);
      assert.equal(confirmations[0].bookingId, confirmation.bookingId);
      assert.equal(confirmation.replayed, true);
    }
    const persisted = (await pool.query("select to_jsonb(b) as booking, to_jsonb(h) as hold, p.amount::int, p.provider, p.state payment_state, " +
      "(select count(*)::int from public.payments p2 where p2.booking_id=b.id) payments, " +
      "(select count(*)::int from public.booking_state_history s where s.booking_id=b.id and s.to_state='confirmed') confirmations, " +
      "(select count(*)::int from public.durable_outbox o where o.booking_id=b.id and o.event_type='booking.confirmed') notifications " +
      "from public.bookings b join public.payments p on p.tenant_id=b.tenant_id and p.booking_id=b.id and p.id=b.payment_id " +
      "join public.capacity_holds h on h.tenant_id=b.tenant_id and h.booking_id=b.id where b.id=$1 and b.tenant_id=$2",
    [confirmation.bookingId, tenant])).rows[0];
    assert.equal(persisted.booking.state, 'confirmed');
    assert.equal(persisted.booking.selection.serviceId, serviceId);
    assert.deepEqual(persisted.booking.selection.answers.location.choiceIds, [locationId]);
    assert.equal(persisted.booking.payment_id, confirmation.paymentId);
    assert.deepEqual(persisted.booking.address, mode === 'mobile' ? address : null);
    for (const record of [persisted.booking, persisted.hold]) {
      assert.equal(new Date(record.slot_start).toISOString(),new Date(slot.start).toISOString());
      assert.equal(new Date(record.slot_end).toISOString(),new Date(slot.end).toISOString());
    }
    assert.equal(persisted.hold.id, confirmation.holdId);
    assert.equal(persisted.hold.status, 'consumed');
    assert.equal(persisted.amount, expectedAmount);
    assert.equal(persisted.provider, 'staging_mock');
    assert.equal(persisted.payment_state, 'succeeded');
    assert.equal(persisted.payments, 1);
    assert.equal(persisted.confirmations, 1);
    assert.equal(persisted.notifications, 1);
    await context.close();
    let ownerPortal;
    if(ownerMode){
      stage=mode+' authenticated owner booking detail and fresh sign-in';
      ownerPortal=await verifyDetailingOwnerBooking(browser,{
        destinations:ownerDestinations,apiOrigin,identity:ownerIdentity,blockedExternal:proof.blockedExternal,
        errors:proof.errors,ownerWriteAttempts:proof.ownerWriteAttempts,
        booking:{id:confirmation.bookingId,reference:confirmation.reference,mode,serviceId,
          customerName:'Synthetic '+mode+' customer',address:mode==='mobile'?address:null,amount:expectedAmount},
      });
    }
    proof.scenarios.push({mode, locationId, amount: persisted.amount, addressVerified: true, slot: slot.start,
      confirmed: true, holdStatus: persisted.hold.status, payments: persisted.payments, confirmationTransitions: persisted.confirmations,
      outboxRecords: persisted.notifications, lostAcknowledgementRecovered: loseResponse, readOnlyRecoveryAfterReload, layout, keyboardReviewWidths, keyboardReviewNonMutating: true, trace,
      ...(ownerPortal?{ownerPortal}:{}),});
  }
  const totals = (await pool.query(`select
    (select count(*)::int from public.bookings where tenant_id=$1) bookings,
    (select count(*)::int from public.capacity_holds where tenant_id=$1) holds,
    (select count(*)::int from public.payments where tenant_id=$1) payments,
    (select count(*)::int from public.booking_state_history h join public.bookings b on b.id=h.booking_id where b.tenant_id=$1 and h.to_state='confirmed') confirmations,
    (select count(*)::int from public.durable_outbox where tenant_id=$1 and event_type='booking.confirmed') notifications`,[tenant])).rows[0];
  assert.deepEqual(totals,{bookings:2, holds:2, payments:2, confirmations:2, notifications:2});
  proof.allTenantRecords=totals;
  if(ownerMode){
    assert.deepEqual(proof.ownerWriteAttempts,[]);
    const owners=(await pool.query('select (select count(*)::int from public.tenants) tenants,(select count(*)::int from auth.users) users')).rows[0];
    assert.deepEqual(owners,{tenants:1,users:1});
    proof.fixtureIdentities=owners;
  }
  assert.deepEqual(proof.errors, []);
  assert.deepEqual(proof.blockedExternal, []);
  proof.status = 'PASS';
} catch (error) {
  proof.status = 'FAIL';
  proof.stage = stage;
  proof.failure = error instanceof Error ? (ownerMode?error.name:error.message) : (ownerMode?'Unknown error':String(error));
  throw error;
} finally {
  await browser?.close();
  await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  await pool.end();
  await writeFile(evidencePath, JSON.stringify(proof, null, 2));
}
