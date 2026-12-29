// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave1-acceptance.mts <playwright/index.mjs>
// Needs local PostgreSQL tools on PATH and an installed Chromium. No hosted project, SMTP, real identity or payment provider.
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
import {extractOwnerSetupDiscovery} from '../apps/api/src/website-discovery';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {exerciseOwner} from './wave1-browser.mts';
import {googlePortal,verifyGoogleEntry} from './wave1-google.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave1.example.test';
const checkoutOrigin='https://checkout.wave1.example.test';
const report=await mkdtemp(join(tmpdir(),'lumin-onboarding-proof-'));
console.log('Evidence',report);
const dist=join(report,'portal');
const initial=await readdir(resolve('apps/portal'));
assert.ok(!initial.some(file=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(file)),'Refusing local .env overrides');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave1_fixture',
  VITE_OWNER_SETUP_STAGING:'true',VITE_WEBSITE_DISCOVERY_STAGING:'true',VITE_BUSINESS_IMPORT_STAGING:'true'});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','warn'],
  {cwd:resolve('apps/portal'),env,stdio:'inherit',windowsHide:true});
const digest=createHash('sha256');
for(const file of (await readdir(dist,{recursive:true})).sort()){
  if(!(await lstat(join(dist,file))).isFile())continue;
  digest.update(file.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,file))).digest());
}
const proof:any={status:'INCOMPLETE',scope:'Built Portal, synthetic password identity, loopback HTTP API, local RLS membership reads, synthetic public website HTML and disposable PostgreSQL',portalSha256:digest.digest('hex'),owners:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();

const arubaHtml='<!doctype html><html><head><meta property="og:site_name" content="Aruba Life Sample">'+
  '<meta name="theme-color" content="#0d5252"></head><body><address>Palm Beach</address>'+
  '<h2>Private Catamaran</h2><p>From USD 840 per charter</p><a href="/book">Book now</a>'+
  '<a href="mailto:guest@example.test">Email us</a></body></html>';
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.ok((await readdir('supabase/migrations')).includes('0161_owner_setup.sql'));
  assert.ok(['0161_owner_setup.sql','0163_provider_settings.sql','0164_owner_inventory.sql','0165_owner_calendar.sql','0166_owner_journey.sql','0167_website_adaptation.sql','0185_service_child_tenant_integrity.sql'].includes(postgres.head));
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
  const tokens=new Map<string,string>();
  try{
    const ownerOrigin=await listen(await createFrontendServer('portal',dist));
    const business=createBusinessApi(pool);
    const api=createFlowHttpServer({repository:createFlowRepository(pool),authenticateOwner:async token=>tokens.get(token)??null,
      ownerOrigins:[ownerOrigin,googlePortal],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:createOwnerSetupApi(pool),ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),ownerSetupDiscovery:async websiteUrl=>{
        assert.equal(new URL(websiteUrl).hostname,'island.example.test');
        return extractOwnerSetupDiscovery(websiteUrl,arubaHtml);
      }});
    const apiLocal=await listen(api);
    let firstRequestAt=0;
    for(const [type,width] of [['AUTO_DETAILING',320],['VEHICLE_RENTAL',768],['TOURS_EXPERIENCES',1280],['HOUSEKEEPING',390],['JUNK_REMOVAL',1920],['EQUIPMENT_RENTAL',390],['EVENT_RENTAL',1280]] as const){
      // All owners intentionally share one loopback IP. Respect the real 120/minute
      // HTTP limit even on runners fast enough to finish all stories in one window.
      if(type==='HOUSEKEEPING'||type==='EQUIPMENT_RENTAL'){
        await new Promise(ok=>setTimeout(ok,Math.max(0,firstRequestAt+61000-Date.now())));
        firstRequestAt=Date.now();
      }
      const actor=randomUUID();
      const identity={actor,ownerOrigin,tenant:'00000000-0000-4000-8000-000000000000',email:'owner-'+actor+'@example.test',password:randomUUID(),token:randomUUID()};
      await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,identity.email]);
      tokens.set(identity.token,actor);
      if(type==='AUTO_DETAILING'){
        const identityLocal=await listen(createDetailingFixtureIdentity(pool,{...identity,ownerOrigin:googlePortal}));
        proof.google=await verifyGoogleEntry({browser,apiOrigin,apiLocal,portalLocal:ownerOrigin,identityLocal,identity});
        firstRequestAt=Date.now();
        await persist();
        console.log('Google synthetic redirect, denial, PKCE and callback replay PASS');
      }
      const bridge=createDetailingFixtureIdentity(pool,identity);
      // This fixture normally requires an existing tenant. Resolve that filter fresh on every request.
      // The existing bridge still runs each read with authenticated role and signed-in actor claims.
      const [authenticate]=bridge.listeners('request');
      bridge.removeListener('request',authenticate);
      bridge.on('request',async(req,res)=>{
        try{
          const owned=(await pool.query('select tenant_id from public.tenant_members where user_id=$1',[actor])).rows;
          assert.ok(owned.length<=1,'Duplicate membership');
          identity.tenant=owned[0]?.tenant_id??'00000000-0000-4000-8000-000000000000';
          await authenticate.call(bridge,req,res);
        }catch{res.writeHead(500).end();}
      });
      const destinations=new Map([[ownerOrigin,ownerOrigin],[apiOrigin,apiLocal],[detailingFixtureIdentityOrigin,await listen(bridge)]]);
      const row={type,width,status:'INCOMPLETE',checks:[]};
      proof.owners.push(row);
      try{
        await exerciseOwner({browser,destinations,apiOrigin,apiLocal,identity,type,width,pool,report,row,tokens});
        row.status='PASS';
        console.log(type,'PASS',row.checks.length,'checks');
      }finally{await persist();}
    }
    for(const table of ['tenants','tenant_members','business_profiles','owner_setup_documents','services','bookings','payments','flow_versions']){
      const expected=['tenants','tenant_members','business_profiles','owner_setup_documents'].includes(table)?proof.owners.length:0;
      assert.equal((await pool.query('select count(*)::int n from public.'+table)).rows[0].n,expected,table);
    }
    proof.noUnexpectedDomainWrites=true;
    proof.status='PASS';
    await persist();
  }finally{
    await browser.close();
    for(const server of servers){server.closeAllConnections();server.close();}
  }
});
console.log('PASS Wave 1 built Portal and database acceptance',join(report,'result.json'));
