// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave7-acceptance.mts /path/to/playwright-core/index.mjs
// Only the installed Checkout module and its browser are under test here.
// Setup and publication use the same owner APIs as Waves 1–6.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createMigrationAttestationReader,MIGRATION_ATTESTATION_HEAD} from '../apps/api/src/migration-attestation';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {createFrontendServer} from './serve-frontend.mjs';
import {createWebsiteHost,syntheticSites} from './wave6-host.mts';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {exerciseCustomers} from './wave7-browser.mts';
import {exerciseWallet} from './wave7-wallet-browser.mts';
import {exerciseCard} from './wave7-card-browser.mts';
import {openPaymentFixture} from './wave7-provider.mts';
import {bundleFramer} from './wave6-framer.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave7.example.test';
// The actual adapter's fixed URL is an intercepted alias. Only the locally
// built, hash-checked module is served to the browser.
const checkoutOrigin='https://booking-lumin-checkout-staging-staging.up.railway.app';
const report=await mkdtemp(join(tmpdir(),'lumin-customer-runtime-'));
console.log('Evidence',report);
const cwd=resolve('apps/checkout'),dist=join(report,'checkout');
assert.ok(!(await readdir(cwd)).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Refusing local .env overrides');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true',VITE_CUSTOMER_RUNTIME_STAGING:'true'});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],
  {cwd,env,stdio:'inherit',windowsHide:true});
const moduleHash=createHash('sha256').update(await readFile(join(dist,'journey-embed.js'))).digest('hex');
const proof:any={status:'INCOMPLETE',scope:'Built staging Checkout on intercepted synthetic websites, loopback HTTP, test provider, disposable PostgreSQL',
  moduleSha256:moduleHash,layouts:[],checks:[],receipts:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
  proof.readiness=await createMigrationAttestationReader(pool)();
  // Presentation preferences are newer than the core payment authority witness.
  assert.equal(proof.readiness.migrationHead,MIGRATION_ATTESTATION_HEAD);
  const sites=await prepareRuntimeFixtures(pool,checkoutOrigin,{customLabels:true});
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
    const checkoutLocal=await listen(await createFrontendServer('checkout',dist,{embedOrigins:syntheticSites}));
    const host=createWebsiteHost(),websiteLocal=await listen(host.server);
    const siteIds=Object.values(sites).map(s=>s.siteId);
    assert.equal(new Set(siteIds).size,4);
    const provider=await openPaymentFixture(pool,checkoutOrigin,siteIds,listen);
    const booking=createRuntimeApi(pool,checkoutOrigin,{siteIds,simulate:provider.simulate});
    const apiLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
      customerOrigins:[checkoutOrigin],booking}));
    const {rows:[days]}=await pool.query("select (d+2)::text detail,(d+3)::text shop,(d+4)::text depart,(d+7)::text arrive "+
      "from (select (now() at time zone 'America/Aruba')::date d) t");
    const component=await bundleFramer(true);
    proof.framerComponentHostSha256=createHash('sha256').update(component).digest('hex');
    for(const site of Object.values(sites)){
      if(site===sites.island||site===sites.shared){
        host.asset(site,'/component.js',component);
        const adapter='<div id="component" data-site-id="'+site.siteId+'" data-target="preview"></div>'+
          '<script type="module" src="/component.js"></script>';
        assert.equal(host.install(site,adapter,'/'+site.key),site.source);
        continue;
      }
      const snippet='<div id="entry"></div><script type="module">import {mountBooking} from "'+checkoutOrigin+
        '/journey-embed.js";mountBooking(document.getElementById("entry"),"'+site.siteId+'");</script>';
      assert.equal(host.install(site,snippet,'/'+site.key),site.source);
    }
    await exerciseCustomers({pool,sites,days,browser,websiteLocal,apiOrigin,apiLocal,checkoutOrigin,checkoutLocal,proof,report,persist,provider});
    await exerciseWallet({pool,sites,browser,websiteLocal,apiOrigin,checkoutOrigin,checkoutLocal,proof,persist,listen});
    await exerciseCard({pool,sites,browser,websiteLocal,apiOrigin,checkoutOrigin,checkoutLocal,proof,persist,listen});
    proof.status='PASS';
  }finally{
    await persist();
    await browser.close();
    for(const server of servers){server.closeAllConnections();server.close();}
  }
});
console.log('PASS Wave 7',proof.checks.length,'checks',proof.layouts.length,'layout observations',join(report,'result.json'));
