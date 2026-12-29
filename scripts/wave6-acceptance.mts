// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave6-acceptance.mts /path/to/playwright-core/index.mjs
// Local browser and database only. Publish via Wave 5, then exercise the built Portal and embed.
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
import {createWebsiteFixtures} from './wave6-fixtures.mts';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {extractStyleProposal} from '../apps/api/src/website-style';
import {testWebsiteAdaptation} from '../apps/api/src/website-adaptation.integration';
import {syntheticSites,createWebsiteHost} from './wave6-host.mts';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {testOwnerJourney} from '../apps/api/src/owner-journey.integration';
import {createNotificationPlannerConfigApi} from '../apps/api/src/notification-planner-config';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {exerciseWebsites} from './wave6-browser.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave6.example.test';
// Reserved as a browser-only alias under interception. All built app bytes
// are served from loopback. No account, external deployment or DNS required.
const checkoutOrigin='https://booking-lumin-checkout-staging-staging.up.railway.app';
const report=await mkdtemp(join(tmpdir(),'lumin-website-proof-'));
console.log('Evidence',report);

const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave6_fixture',
  VITE_OWNER_SETUP_STAGING:'true',VITE_OPERATING_SETTINGS_STAGING:'true',VITE_OWNER_INVENTORY_STAGING:'true',
  VITE_OWNER_CALENDAR_STAGING:'true',VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true'});
async function build(app:'portal'|'checkout'){
  const dist=join(report,app),cwd=resolve('apps',app);
  assert.ok(!(await readdir(cwd)).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Refusing local .env overrides');
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],
    {cwd,env,stdio:'inherit',windowsHide:true});
  const digest=createHash('sha256');
  for(const file of (await readdir(dist,{recursive:true})).sort()){
    if(!(await lstat(join(dist,file))).isFile())continue;
    digest.update(file.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,file))).digest());
  }
  return {dist,sha:digest.digest('hex')};
}
const portal=await build('portal'),checkout=await build('checkout');
const proof:any={status:'INCOMPLETE',scope:'Built Portal and Checkout, intercepted local-only origins, synthetic login, real HTTP, Waves 1–5 configuration and disposable PostgreSQL',
  portalSha256:portal.sha,checkoutSha256:checkout.sha,checks:[],layouts:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  await testOwnerJourney(pool);
  proof.ownerJourneyIntegrationPassed=true;
  await testWebsiteAdaptation(pool);
  proof.websiteIntegrationPassed=true;
  const tables=['tenants','tenant_members','business_profiles','owner_setup_documents','bookings','payments','capacity_holds','resource_reservations','refunds'];
  const count=async table=>(await pool.query('select count(*)::int n from public.'+table)).rows[0].n;
  const baseline=new Map();
  for(const table of tables)baseline.set(table,await count(table));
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
    const checkoutLocal=await listen(await createFrontendServer('checkout',checkout.dist,{embedOrigins:syntheticSites}));
    const tokens=new Map<string,string>();
    const siteHost=createWebsiteHost();
    siteHost.install({key:'detailing',origin:syntheticSites[0]},'<article class="card">Premium Detail</article>');
    siteHost.install({key:'rental',origin:syntheticSites[1]},
      '<style>:root{--font-heading:Verdana;--radius:8px;--primary:#17372d}</style><article>Fleet</article>');
    const websiteLocal=await listen(siteHost.server);
    const website=createWebsiteApi(pool,checkoutOrigin);
    const ownerCalendar=createOwnerCalendarApi(pool);
    const ownerJourney=createOwnerJourneyApi(pool,checkoutOrigin);
    const business=createBusinessApi(pool);
    const setup=createOwnerSetupApi(pool);
    const operatingSettings=createOperatingSettingsApi(pool);
    const ownerInventory=createOwnerInventoryApi(pool);
    const api=createFlowHttpServer({repository:createFlowRepository(pool),authenticateOwner:async token=>tokens.get(token)??null,
      ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:setup,ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),notificationAuthoring:true,notificationPlannerConfig:createNotificationPlannerConfigApi(pool),
      operatingSettings,ownerInventory,ownerCalendar,ownerJourney,website,
      websiteDiscoveryStyle:async url=>{
        const index=syntheticSites.indexOf(new URL(url).origin);
        assert.ok(index===0||index===1);
        const document=await fetch(websiteLocal+'/'+index+'/',{redirect:'error'});
        assert.equal(document.status,200);
        return extractStyleProposal(await document.text());
      }});
    const apiLocal=await listen(api);
    const user=async(slug:string,existing?:string,businessType='AUTO_DETAILING')=>{
      const actor=randomUUID(),email=slug+'@example.test',token=randomUUID();
      await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,email]);
      let tenant=existing,locationId:string|null=null;
      if(!tenant){
        const document={source:'manual' as const,step:'review' as const,websiteUrl:'',businessType,
          name:'Island '+slug,slug,timezone:'America/Aruba',currency:'USD',
          answers:businessType==='VEHICLE_RENTAL'?
            {pricingUnit:'Day',pickupLocation:'Palm Beach',minimumMinutes:'1440',turnaroundMinutes:'90',ageRule:'No'}:
            businessType==='TOURS_EXPERIENCES'?{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'}:
            {serviceMode:'Both',serviceArea:'Palm Beach',durationMinutes:'90',capacityModel:'Bays'},facts:[]};
        const saved=await setup.write(actor,{action:'save',revision:0,document});
        const created=await setup.write(actor,{action:'create',revision:saved.revision,document});
        tenant=created.profile?.tenantId;
        assert.ok(tenant);
        const initial=await operatingSettings.read(actor,tenant);
        const current=await operatingSettings.write(actor,tenant,{revision:initial.revision,idempotencyKey:randomUUID(),action:'location',
          location:{id:null,type:businessType==='AUTO_DETAILING'?'shop':businessType==='VEHICLE_RENTAL'?'pickup':'departure',name:'Palm Beach',address:'1 Palm Beach Road',active:true}});
        locationId=current.lastLocationId;
        assert.ok(locationId);
        await operatingSettings.write(actor,tenant,{revision:current.revision,idempotencyKey:randomUUID(),action:'defaults',
          defaults:{leadTimeMinutes:30,horizonDays:14,slotIntervalMinutes:30}});
      }else await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,actor]);
      tokens.set(token,actor);
      const identity={actor,email,password:randomUUID(),token,tenant,ownerOrigin};
      const identityLocal=await listen(createDetailingFixtureIdentity(pool,identity));
      return {...identity,locationId,identityLocal};
    };
    const auto=await user('website-auto'),rental=await user('website-rental',undefined,'VEHICLE_RENTAL');
    const tour=await user('website-tour',undefined,'TOURS_EXPERIENCES'),staff=await user('website-staff',auto.tenant);
    const sites=await createWebsiteFixtures(pool,ownerInventory,ownerCalendar,ownerJourney,{auto,rental,tour});
    await exerciseWebsites({auto,rental,tour,staff,pool,sites,siteHost,websiteLocal,apiLocal,apiOrigin,ownerOrigin,checkoutLocal,checkoutOrigin,
      authOrigin:detailingFixtureIdentityOrigin,browser,proof,report,revoke:actor=>tokens.delete(actor.token)});
    for(const table of tables){
      const expected=table==='tenant_members'?4:['tenants','business_profiles','owner_setup_documents'].includes(table)?3:0;
      assert.equal((await count(table))-baseline.get(table),expected,table);
    }
    proof.noUnexpectedDomainWrites=true;
    proof.status='PASS';
  }finally{
    await persist();
    await browser.close();
    for(const server of servers){server.closeAllConnections();server.close();}
  }
});
console.log('PASS Wave 6',proof.checks.length,'checks',proof.layouts.length*5,'layout observations',join(report,'result.json'));
