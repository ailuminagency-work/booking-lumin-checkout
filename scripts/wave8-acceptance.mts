// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-acceptance.mts /path/to/playwright-core/index.mjs
// Local browser and database only. Run from repository root against disposable PG. No external providers.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {lstat,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository,createTenantProfileReader} from '../apps/api/src/repository';
import {createBusinessApi} from '../apps/api/src/business';
import {createOwnerBookingPeriodCountsReader} from '../apps/api/src/owner-booking-period-counts';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createOperatingSettingsApi} from '../apps/api/src/operating-settings';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createOwnerPaymentConnectionsReader} from '../apps/api/src/owner-payment-connections';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createNotificationPlannerConfigApi} from '../apps/api/src/notification-planner-config';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {withWaveOneDatabase} from './wave1-postgres.mjs';

import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createOwnerBookingDetailReader} from '../apps/api/src/owner-bookings';
import {createOwnerBookingPaymentSummaryReader} from '../apps/api/src/owner-booking-payment-summary';
import {createOwnerBookingTestReceiptReader} from '../apps/api/src/owner-booking-test-receipt';
import {createConfirmationReceiptStatusReader} from '../apps/api/src/confirmation-receipt-status';
import {createConfirmationReceiptHistoryReader} from '../apps/api/src/confirmation-receipt-history';
import {createWebsiteHost,syntheticSites} from './wave6-host.mts';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {openPaymentFixture} from './wave7-provider.mts';
import {operationsFixtures,enterService} from './wave8-fixtures.mts';
import {exerciseOperations} from './wave8-browser.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium,request}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave8.example.test';
// Reserved as a browser-only alias under interception. All built app bytes
// are served from loopback. No account, external deployment or DNS required.
const checkoutOrigin='https://booking-lumin-checkout-staging-staging.up.railway.app';
const report=await mkdtemp(join(tmpdir(),'lumin-operations-proof-'));
console.log('Evidence',report);

const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave8_fixture',
  VITE_OWNER_SETUP_STAGING:'true',VITE_OPERATING_SETTINGS_STAGING:'true',VITE_OWNER_INVENTORY_STAGING:'true',
  VITE_OWNER_CALENDAR_STAGING:'true',VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true',
  VITE_OWNER_OPERATIONS_STAGING:'true'});
async function build(app:'portal'|'checkout'){
  const dist=join(report,app),cwd=resolve('apps',app);
  assert.ok(!(await readdir(cwd)).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Refusing local .env overrides');
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],
    {cwd,env:app==='checkout'?{...env,VITE_CUSTOMER_RUNTIME_STAGING:'true'}:env,stdio:'inherit',windowsHide:true});
  const digest=createHash('sha256');
  for(const file of (await readdir(dist,{recursive:true})).sort()){
    if(!(await lstat(join(dist,file))).isFile())continue;
    digest.update(file.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,file))).digest());
  }
  return {dist,sha:digest.digest('hex')};
}
const portal=await build('portal'),checkout=await build('checkout');
const moduleSha256=createHash('sha256').update(await readFile(join(checkout.dist,'journey-embed.js'))).digest('hex');
const proof:any={status:'INCOMPLETE',scope:'Built Portal and Checkout, synthetic sign-in, loopback API, paid Wave 7 test bookings, disposable PostgreSQL',
  portalSha256:portal.sha,checkoutSha256:checkout.sha,moduleSha256,checks:[],layouts:[],transitions:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  const rows=await operationsFixtures(pool,checkoutOrigin);
  // The rental stays in the future until the extension conflict has been checked.
  for(const item of [rows.detail,rows.charter,rows.shared])await enterService(pool,item);
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,
    args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
    ...(process.platform==='linux'&&process.env.CI==='true'?{executablePath:'/usr/bin/google-chrome'}:{})});
  proof.chromium=browser.version();
  const servers=[];
  const listen=async server=>{
    servers.push(server);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return 'http://127.0.0.1:'+server.address().port;
  };
  try{
    const ownerOrigin=await listen(await createFrontendServer('portal',portal.dist));
    const host=createWebsiteHost();
    const checkoutLocal=await listen(await createFrontendServer('checkout',checkout.dist,{embedOrigins:syntheticSites}));
    const site=rows.sites.detail,siteIds=[site.siteId];
    // The owner browser obtains both embed blocks from the actual editor.
    // No handwritten test-booking snippet can bypass the Journey installer.
    const website=createWebsiteApi(pool,checkoutOrigin,{testBookingSiteIds:siteIds});
    const provider=await openPaymentFixture(pool,checkoutOrigin,siteIds,listen);
    const booking=createRuntimeApi(pool,checkoutOrigin,{siteIds,simulate:provider.simulate});
    const guestLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
      customerOrigins:[checkoutOrigin],booking,website}));
    const siteLocal=await listen(host.server);
    const sites=new Map(syntheticSites.map((origin,index)=>[origin,siteLocal+'/'+index]));
    const tokens=new Map<string,string>();
    const business=createBusinessApi(pool),calendar=createOwnerCalendarApi(pool);
    const options={repository:createFlowRepository(pool),authenticateOwner:async token=>tokens.get(token)??null,
      ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:createOwnerSetupApi(pool),ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),notificationAuthoring:true,notificationPlannerConfig:createNotificationPlannerConfigApi(pool),
      operatingSettings:createOperatingSettingsApi(pool),ownerInventory:createOwnerInventoryApi(pool),ownerCalendar:calendar,
      ownerJourney:createOwnerJourneyApi(pool,checkoutOrigin),website,ownerPaymentConnections:createOwnerPaymentConnectionsReader(pool),
      ownerBookingPaymentSummary:createOwnerBookingPaymentSummaryReader(pool),
      ownerBookingTestReceipt:createOwnerBookingTestReceiptReader(pool),
      confirmationReceiptStatus:createConfirmationReceiptStatusReader(pool),
      confirmationReceiptHistory:createConfirmationReceiptHistoryReader(pool),
      ownerBookingDetail:createOwnerBookingDetailReader(pool),ownerOperations:createOwnerOperationsApi(pool)};
    // Different businesses each use their own local server and synthetic
    // identity. All tabs of an owner hit the same listener and the same DB.
    const login=async({actor,tenant})=>{
      const {rows:[{email}]}=await pool.query('select email from auth.users where id=$1',[actor]);
      const token=randomUUID();
      tokens.set(token,actor);
      const identity={actor,email,password:randomUUID(),token,tenant,ownerOrigin};
      const identityLocal=await listen(createDetailingFixtureIdentity(pool,identity));
      const apiLocal=await listen(createFlowHttpServer(options));
      return {...identity,identityLocal,apiLocal};
    };
    await exerciseOperations({browser,request,pool,rows,calendar,sites,ownerOrigin,apiOrigin,authOrigin:detailingFixtureIdentityOrigin,
      checkoutOrigin,checkoutLocal,guestLocal,provider,proof,report,persist,login,installSnippet:(target,snippet)=>host.install(target,snippet),revoke:identity=>tokens.delete(identity.token)});
    const {rows:[counts]}=await pool.query("select (select count(*)::int from public.bookings) bookings,"+
      "(select count(*)::int from public.payments) payments,(select count(*)::int from public.refunds) refunds,"+
      "(select count(*)::int from public.website_test_attempts) attempts,(select count(*)::int from public.customers) customers");
    proof.totals=counts;
    assert.deepEqual(counts,{bookings:8,payments:8,refunds:0,attempts:8,customers:8});
  }finally{
    await persist();
    await browser.close();
    for(const server of servers){server.closeAllConnections();server.close();}
  }
});
proof.status='PASS';
await persist();
console.log('PASS owner operations browser and reconciliation',report);
