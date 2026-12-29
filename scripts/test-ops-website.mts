// node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/test-ops-website.mts /path/to/playwright-core/index.mjs
// Only the installed Checkout module and its browser are under test here.
// Setup and publication use the same owner APIs as Waves 1–6.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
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
import {openCustomer} from './wave7-browser-host.mts';
import {installUnit} from './seven-fixtures.mts';
import {exerciseRemainingProfiles} from './seven-browser.mts';
import {reconcile} from './wave7-reconciliation.mts';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';

assert.ok(process.execArgv.some((arg,index,args)=>args[index-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network denial guard');
assert.ok(process.argv[2],'Specify the installed Playwright index.mjs');
const {chromium}=await import(pathToFileURL(resolve(process.argv[2])).href);
const apiOrigin='https://api.wave7.example.test';
// The actual adapter's fixed URL is an intercepted alias. Only the locally
// built, hash-checked module is served to the browser.
const checkoutOrigin='https://booking-lumin-checkout-staging-staging.up.railway.app';
const report=await mkdtemp(join(process.env.OPS_EVIDENCE_DIR??tmpdir(),'ops-website-'));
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
  const sites=await prepareRuntimeFixtures(pool,checkoutOrigin);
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
    const journey=createOwnerJourneyApi(pool,checkoutOrigin),website=createWebsiteApi(pool,checkoutOrigin);
    const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+5)::text as date");
    async function publish(site,change){
      const {owner:{actor,tenant},service:{id:serviceId}}=site;
      const write=(current,action)=>journey.write(actor,tenant,{serviceId,inventoryRevision:current.inventoryRevision,
        calendarRevision:current.calendarRevision,revision:current.revision,idempotencyKey:randomUUID(),...action});
      const opened=await site.read();
      const draft=await write(opened,{action:'save',document:{...opened.draft,...change}});
      const initial=await write(draft,{action:'publish',reviewedTimezone:'America/Aruba'});
      const settings=await website.read(actor,tenant,serviceId);
      const installed=await website.write(actor,tenant,{action:'install',serviceId,revision:settings.revision,
        versionId:initial.activeVersionId,installationId:initial.installationId,idempotencyKey:randomUUID()});
      const {siteId}=installed.installation;
      return {...site,siteId,initial};
    }
    const fare=await publish(sites.shared,{promotion:{enabled:true,serviceId:sites.shared.service.id,currency:'USD',
      kind:'percentage',value:1250,startsOn:date,endsOn:date}});
    const inquiry=await publish(sites.island,{inquiryOnly:true});
    const remaining=[];
    for(const type of ['HOUSEKEEPING','JUNK_REMOVAL','EQUIPMENT_RENTAL','EVENT_RENTAL'])
      remaining.push(await installUnit(pool,checkoutOrigin,type,sites.fleet.profile));
    const installed=[fare,inquiry,...remaining];
    for(const site of installed){
      const snippet='<div id="entry"></div><script type="module">import {mountBooking} from "'+checkoutOrigin+
        '/journey-embed.js";mountBooking(document.getElementById("entry"),"'+site.siteId+'");</script>';
      assert.equal(host.install(site,snippet,'/'+site.key),site.source);
    }
    const booking=createRuntimeApi(pool,checkoutOrigin,{siteIds:installed.map(site=>site.siteId)});
    const apiLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
      customerOrigins:[checkoutOrigin],booking}));
    const fixture={browser,apiOrigin,apiLocal,websiteLocal,checkoutOrigin,checkoutLocal,proof,report};
    await exerciseRemainingProfiles(pool,fixture,remaining,date);
    for(const site of [fare,inquiry]){
      const id=site===fare?'promotion':'inquiry';
      const test=await openCustomer(fixture,site,id);
      const {page,runtime,inspect,messages}=test;
      const field=name=>page.getByLabel(name,{exact:true});
      const click=name=>page.getByRole('button',{name,exact:true}).click();
      try{
        await page.goto(site.source);
        await runtime.waitFor();
        await inspect('configure');
        if(site===fare){
          await field('Guest count').fill('2');
          await field('Snorkeling').check();
          await page.locator('[data-field=date] input').fill(date);
          await click('Check availability');
          await page.getByTestId('booking-option').first().click();
          await page.getByTestId('quote-due').waitFor();
          const {quote}=test.data('quote','QUOTED');
          assert.deepEqual(quote.lines.map(line=>line.amount),[2500,16000,-2000]);
          assert.match(await runtime.innerText(),/Seasonal discount/);
          assert.match(await page.getByTestId('quote-due').innerText(),/USD\s+165\.00/);
          await click('Hold selection');
          const contact={name:'Synthetic Visitor',email:'visitor@example.test',phone:'+12025550101'};
          await field('Full name').fill(contact.name);
          await field('Email address').fill(contact.email);
          await field('Phone number').fill(contact.phone);
          await click('Review booking');
          await page.getByRole('button',{name:'Pay with test provider'}).waitFor();
          await page.reload();
          await page.getByRole('button',{name:'Pay with test provider'}).waitFor();
          assert.deepEqual(test.data('status','REVIEW').quote,quote);
          await inspect('review');
          await click('Pay with test provider');
          const reference=page.getByTestId('booking-reference');
          await reference.waitFor();
          const paid=test.data('pay','CONFIRMED');
          await page.reload();
          assert.equal(await reference.innerText(),paid.reference);
          assert.deepEqual(test.data('status','CONFIRMED').quote,quote);
          proof.receipts.push(await reconcile(pool,{site,id,contact,guests:2,quantity:2,bufferMinutes:0,total:16500,addonId:'snorkel'},paid));
          test.verify();
        }else{
          const counts=async()=>(await pool.query('select (select count(*) from public.bookings) bookings,'+
            '(select count(*) from public.payments) payments,(select count(*) from public.customers) customers,'+
            '(select count(*) from public.resource_reservations) reservations,(select count(*) from public.capacity_holds) holds')).rows;
          const before=await counts();
          for(const [key,value] of Object.entries({name:'Synthetic Family',email:'family@example.test',requestedDate:date,
            guests:'4',budget:'3500',accommodation:'Two rooms',attractions:'Snorkeling',details:'Family holiday'}))
            await runtime.locator('input[name='+key+']').fill(value);
          await click('Request a quote');
          const received=runtime.getByText(/Quote request received/);
          const receipt=(await received.innerText()).match(/INQ-[A-F0-9]{16}/)?.[0];
          assert.ok(receipt);
          await page.reload();
          assert.ok((await received.innerText()).includes(receipt));
          assert.match(await runtime.innerText(),/no confirmed booking, guaranteed price or payment/);
          assert.deepEqual(messages.map(m=>m.action),['status','inquire','status']);
          assert.equal(messages.at(-1).data.inquiryReceipt,receipt);
          const {actor,tenant}=site.owner;
          const {leads}=await createOwnerOperationsApi(pool).read(actor,tenant);
          assert.equal(leads.length,1);
          assert.deepEqual([leads[0].serviceId,leads[0].bookingId,leads[0].customerId],[site.service.id,null,null]);
          for(const piece of [receipt,'Guests 4','USD 3500','Two rooms','Snorkeling'])assert.ok(leads[0].notes.includes(piece));
          assert.deepEqual(await counts(),before);
        }
        await inspect('confirmed');
        await page.setViewportSize({width:5120,height:1440});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=5120));
        await page.screenshot({path:join(report,id+'-5120.png')});
        proof.checks.push({id,actions:messages.map(m=>m.action),wide:'5120x1440'});
        console.log('PASS',id,proof.checks.at(-1));
      }catch(error){await test.incident();throw error;}
      finally{await test.close();}
    }
    proof.status='PASS';
  }finally{
    await persist();
    await browser.close();
    for(const server of servers){server.closeAllConnections();server.close();}
  }
});
console.log('PASS connected customer browser',proof.layouts.length,'layout observations',join(report,'result.json'));
