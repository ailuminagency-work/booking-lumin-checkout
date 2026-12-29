// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave3-acceptance.mts /path/to/playwright-core/index.mjs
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
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {testOwnerInventory} from '../apps/api/src/owner-inventory.integration';
import {createNotificationPlannerConfigApi} from '../apps/api/src/notification-planner-config';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {exerciseInventory} from './wave3-browser.mts';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave3.example.test';
const checkoutOrigin='https://checkout.wave3.example.test';
const report=await mkdtemp(join(tmpdir(),'lumin-inventory-proof-'));
console.log('Evidence',report);
const dist=join(report,'portal');
assert.ok(!(await readdir('apps/portal')).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Refusing local .env overrides');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('VITE_')));
Object.assign(env,{VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',VITE_BASE_PATH:'/',
  VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
  VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave3_fixture',
  VITE_OWNER_SETUP_STAGING:'true',VITE_OPERATING_SETTINGS_STAGING:'true',VITE_OWNER_INVENTORY_STAGING:'true'});
execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],
  {cwd:resolve('apps/portal'),env,stdio:'inherit',windowsHide:true});
const digest=createHash('sha256');
for(const file of (await readdir(dist,{recursive:true})).sort()){
  if(!(await lstat(join(dist,file))).isFile())continue;
  digest.update(file.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await readFile(join(dist,file))).digest());
}
const proof:any={status:'INCOMPLETE',scope:'Built Portal, synthetic login with authenticated membership reads, loopback API, Wave 1 businesses, Wave 2 locations and disposable PostgreSQL',portalSha256:digest.digest('hex'),checks:[],layouts:[]};
const persist=async()=>writeFile(join(report,'result.json'),JSON.stringify(proof,null,2));
await persist();
await withWaveOneDatabase(async(pool,postgres)=>{
  proof.postgres=postgres;
  assert.ok((await readdir('supabase/migrations')).includes('0164_owner_inventory.sql'));
  assert.ok(['0164_owner_inventory.sql','0165_owner_calendar.sql','0166_owner_journey.sql','0167_website_adaptation.sql','0185_service_child_tenant_integrity.sql'].includes(postgres.head));
  await testOwnerInventory(pool);
  proof.inventoryIntegrationPassed=true;
  const tables=['tenants','tenant_members','business_profiles','owner_setup_documents','bookings','payments',
    'resource_reservations','capacity_holds','scheduling_policies','flow_versions','refunds'];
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
    const operatingSettings=createOperatingSettingsApi(pool);
    const ownerInventory=createOwnerInventoryApi(pool);
    const api=createFlowHttpServer({repository:createFlowRepository(pool),authenticateOwner:async token=>tokens.get(token)??null,
      ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:setup,ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),notificationAuthoring:true,notificationPlannerConfig:createNotificationPlannerConfigApi(pool),
      operatingSettings,ownerInventory});
    const apiLocal=await listen(api);
    const profiles={
      AUTO_DETAILING:{serviceMode:'Both',durationMinutes:'150',serviceArea:'Palm Beach',capacityModel:'Bays'},
      VEHICLE_RENTAL:{pricingUnit:'Day',pickupLocation:'Palm Beach',minimumMinutes:'1440',turnaroundMinutes:'90',ageRule:'Yes',minimumAge:'25'},
      TOURS_EXPERIENCES:{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment'},
    };
    const user=async(slug:string,businessType:keyof typeof profiles,existing?:string)=>{
      const actor=randomUUID(),email=slug+'@example.test',token=randomUUID();
      await pool.query('insert into auth.users(id,email) values($1,$2)',[actor,email]);
      let tenant=existing,locationId:string|null=null;
      if(!tenant){
        const document={source:'manual' as const,step:'review' as const,websiteUrl:'',businessType,name:'Island '+slug,
          slug,timezone:'America/Aruba',currency:'USD',answers:profiles[businessType],
          facts:[{key:'location' as const,value:'Palm Beach',status:'confirmed' as const}]};
        const saved=await setup.write(actor,{action:'save',revision:0,document});
        const created=await setup.write(actor,{action:'create',revision:saved.revision,document});
        tenant=created.profile?.tenantId;
        assert.ok(tenant);
        const initial=await operatingSettings.read(actor,tenant);
        const type=businessType==='AUTO_DETAILING'?'shop':businessType==='VEHICLE_RENTAL'?'pickup':'departure';
        const current=await operatingSettings.write(actor,tenant,{revision:initial.revision,idempotencyKey:randomUUID(),action:'location',
          location:{id:null,type,name:'Palm Beach',address:'1 Palm Beach Road',active:true}});
        locationId=current.lastLocationId;
        assert.ok(locationId);
      }else await pool.query("insert into public.tenant_members(tenant_id,user_id,role) values($1,$2,'BUSINESS_STAFF')",[tenant,actor]);
      tokens.set(token,actor);
      const identity={actor,email,password:randomUUID(),token,tenant,ownerOrigin};
      const identityLocal=await listen(createDetailingFixtureIdentity(pool,identity));
      return {...identity,businessType,locationId,identityLocal};
    };
    const detailing=await user('wave-detailing','AUTO_DETAILING'),rental=await user('wave-fleet','VEHICLE_RENTAL');
    const tours=await user('wave-aruba','TOURS_EXPERIENCES'),staff=await user('wave-staff','AUTO_DETAILING',detailing.tenant);
    await exerciseInventory({detailing,rental,tours,staff,pool,apiLocal,apiOrigin,ownerOrigin,
      authOrigin:detailingFixtureIdentityOrigin,browser,proof,report,revoke:identity=>tokens.delete(identity.token)});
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
console.log('PASS Wave 3',proof.checks.length,'checks',proof.layouts.length*5,'layout observations',join(report,'result.json'));
