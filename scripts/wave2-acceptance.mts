// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave2-acceptance.mts /path/to/playwright-core/index.mjs
// Local browser and database only. Seed the businesses with Wave 1, then exercise the built Portal.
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
import {createProviderSettingsApi,createTestProviderSimulator} from '../apps/api/src/provider-settings';
import {testProviderSettings} from '../apps/api/src/provider-settings.integration';
import {createNotificationPlannerConfigApi} from '../apps/api/src/notification-planner-config';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {exerciseSettings} from './wave2-browser.mts';
import {processorFixture} from './processor-fixture.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave2.example.test';
const checkoutOrigin='https://checkout.wave2.example.test';
const report=await mkdtemp(join(tmpdir(),'lumin-settings-proof-'));
console.log('Evidence',report);
const dist=join(report,'portal');
assert.ok(!(await readdir('apps/portal')).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Refusing local .env overrides');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave2_fixture',
  VITE_OWNER_SETUP_STAGING:'true',VITE_OPERATING_SETTINGS_STAGING:'true',VITE_PROCESSOR_DIAGNOSTICS:'true'});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],
  {cwd:resolve('apps/portal'),env,stdio:'inherit',windowsHide:true});
const digest=createHash('sha256');
for(const file of (await readdir(dist,{recursive:true})).sort()){
  if(!(await lstat(join(dist,file))).isFile())continue;
  digest.update(file.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,file))).digest());
}
const proof:any={status:'INCOMPLETE',scope:'Built Portal, synthetic login with authenticated membership reads, loopback API, test providers and disposable PostgreSQL',portalSha256:digest.digest('hex'),checks:[],layouts:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.ok((await readdir('supabase/migrations')).includes('0163_provider_settings.sql'));
  assert.ok(['0163_provider_settings.sql','0164_owner_inventory.sql','0165_owner_calendar.sql','0166_owner_journey.sql','0167_website_adaptation.sql','0185_service_child_tenant_integrity.sql'].includes(postgres.head));
  await testProviderSettings(pool);
  proof.providerIntegrationPassed=true;
  // The isolated provider suite leaves two synthetic businesses. Count browser effects independently.
  const tables=['tenants','tenant_members','business_profiles','owner_setup_documents','services','bookings','payments','flow_versions','refunds'];
  const count=async table=>(await pool.query('select count(*)::int n from public.'+table)).rows[0].n;
  const baseline=new Map();
  for(const table of tables)baseline.set(table,await count(table));
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,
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
    const ownerOrigin=await listen(await createFrontendServer('portal',dist));
    const tokens=new Map<string,string>();
    const business=createBusinessApi(pool);
    const setup=createOwnerSetupApi(pool);
    const simulator=createTestProviderSimulator();
    const {paymentProcessors}=await processorFixture(pool);
    const api=createFlowHttpServer({repository:createFlowRepository(pool),paymentProcessors,authenticateOwner:async token=>tokens.get(token)??null,
      ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:setup,ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),notificationAuthoring:true,notificationPlannerConfig:createNotificationPlannerConfigApi(pool),
      operatingSettings:createOperatingSettingsApi(pool),providerSettings:createProviderSettingsApi(pool,simulator)});
    const apiLocal=await listen(api);
    const user=async(slug:string,existing?:string)=>{
      const actor=randomUUID(), email=slug+'@example.test', token=randomUUID();
      await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,email]);
      let tenant=existing;
      if(!tenant){
        const document={source:'website' as const,step:'review' as const,websiteUrl:'https://'+slug+'.example.test/',
          businessType:'TOURS_EXPERIENCES' as const,name:'Island Tours '+slug,slug,timezone:'America/Aruba',currency:'USD',
          facts:[{key:'location' as const,value:'Palm Beach',status:'confirmed' as const}],
          answers:{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'}};
        const saved=await setup.write(actor,{action:'save',revision:0,document});
        const created=await setup.write(actor,{action:'create',revision:saved.revision,document});
        tenant=created.profile?.tenantId;
        assert.ok(tenant);
      }else await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,actor]);
      tokens.set(token,actor);
      const identity={actor,email,password:randomUUID(),token,tenant,ownerOrigin};
      const identityLocal=await listen(createDetailingFixtureIdentity(pool,identity));
      return {...identity,identityLocal};
    };
    const owner=await user('first-owner'),staff=await user('first-staff',owner.tenant),foreign=await user('second-owner');
    const session={owner,staff,foreign,pool,apiLocal,apiOrigin,ownerOrigin,authOrigin:detailingFixtureIdentityOrigin,browser,simulator,proof,report};
    await exerciseSettings({...session,revokeOwner:()=>tokens.delete(owner.token)});
    for(const table of tables){
      const expected=table==='tenant_members'?3:['tenants','business_profiles','owner_setup_documents'].includes(table)?2:0;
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
console.log('PASS Wave 2',proof.checks.length,'checks',proof.layouts.length*5,'layout observations',join(report,'result.json'));
