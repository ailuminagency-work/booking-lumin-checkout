// npm run journey:try -- [/path/to/playwright-core/index.mjs] [--designer] [--self-check]
// Local only. The website, embed and API are separate loopback listeners.
// Closing this browser destroys this run's database, including all reservations.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createWebsiteApi} from '../apps/api/src/website-adaptation';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createMigrationAttestationReader,MIGRATION_ATTESTATION_HEAD} from '../apps/api/src/migration-attestation';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {createFrontendServer} from './serve-frontend.mjs';
import {createWebsiteHost} from './wave6-host.mts';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {openCustomer} from './wave7-browser-host.mts';
import {reconcile} from './wave7-reconciliation.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Run this with npm run journey:try.');
const args=process.argv.slice(2);
const selfCheck=args.includes('--self-check');
const designer=args.includes('--designer');
const paths=args.filter(a=>a!=='--self-check'&&a!=='--designer');
if(args.includes('--help')){
  console.log('npm run journey:try -- [path/to/playwright-core/index.mjs] [--designer] [--self-check]');
  console.log('Requires local workspace dependencies, PostgreSQL tools on PATH and Playwright Chromium. Run as an ordinary OS user.');
  process.exit(0);
}
assert.ok(paths.length<=1&&!paths[0]?.startsWith('-'),'See npm run journey:try -- --help');
assert.ok(process.getuid?.()!==0,'PostgreSQL must run as an ordinary OS user.');
assert.ok(!Object.keys(process.env).some(k=>/^(DATABASE_URL|PG[A-Z_]+)$/i.test(k)),'Use a clean shell without database overrides.');
const driver=paths[0]?pathToFileURL(resolve(paths[0])).href:'playwright-core';
const {chromium,request}=await import(driver).catch(error=>{
  throw new Error('Playwright is required. Supply the installed index.mjs with npm run journey:try -- /path/to/playwright-core/index.mjs',{cause:error});
});
const apiOrigin='https://api.journey.example.test';
// The portal requires its allowlisted alias. Playwright intercepts it locally with DNS disabled.
const checkoutOrigin=designer?'https://booking-lumin-checkout-staging-staging.up.railway.app':'https://checkout.journey.example.test';
const cwd=resolve('apps/checkout');
assert.ok(!(await readdir(cwd)).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Use a clean checkout without .env overrides.');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  /^(path|home|temp|tmp|tmpdir|lang|systemroot|windir|userprofile|comspec|localappdata|appdata|playwright_browsers_path|display|xauthority|wayland_display|xdg_runtime_dir)$/i.test(k)));

async function check(test,pool,site,date,day){
  const {page,runtime,data}=test;
  const field=name=>runtime.getByLabel(name,{exact:true});
  const click=name=>runtime.getByRole('button',{name,exact:true}).click();
  const calendar=runtime.locator('.journey-calendar[data-view=month]');
  const choice=calendar.getByRole('button',{name:day,exact:true});
  if(!await choice.count())await click('Next month');
  await choice.click();
  await field('Party size').fill('6');
  await field('Snorkeling').check();
  await click('Find sailings');
  // A 3 PM sailing also displays “5:00 PM” as its end time. Match the
  // actual Aruba departure and independently verify the displayed interval.
  const choices=runtime.getByTestId('booking-option');
  await choices.first().waitFor();
  const offered=data('availability','CONFIGURE').options;
  assert.equal(await choices.count(),offered.length);
  const index=offered.findIndex(o=>Date.parse(o.start)===Date.parse(date+'T17:00:00-04:00'));
  assert.ok(index>=0,'Expected a 5 PM Aruba departure');
  const sailing=choices.nth(index);
  assert.match(await sailing.innerText(),/5:00\s*PM/);
  await sailing.click();
  await runtime.getByRole('button',{name:'Reserve your places',exact:true}).waitFor();
  assert.deepEqual(data('quote','QUOTED').quote.option,offered[index]);
  await click('Reserve your places');
  await field('Full name').waitFor();
  await page.reload();
  const contact={name:'Test Traveler',email:'traveler@example.test',phone:'+12025550106'};
  await field('Full name').fill(contact.name);
  await field('Email address').fill(contact.email);
  await field('Phone number').fill(contact.phone);
  await field(site.question).fill('Test Traveler');
  await click('Check your passenger details');
  await field('Approved test card').check();
  const review=data('customer','REVIEW');
  assert.equal(review.quote.due,50500);
  // Two real tabs submit different mutation IDs for the same reservation.
  await test.payInBothTabs(review);
  const ref=runtime.getByTestId('booking-reference');
  await ref.waitFor();
  const receipt=data('pay','CONFIRMED');
  assert.equal(await ref.innerText(),receipt.reference);
  await test.checkDuplicate(receipt);
  await page.reload();
  await ref.waitFor();
  assert.equal(await ref.innerText(),receipt.reference);
  const restored=data('status','CONFIRMED');
  assert.equal(restored.paymentId,receipt.paymentId);
  const story={id:'shared',site,total:50500,quantity:6,guests:6,bufferMinutes:0,addonId:'snorkel',contact};
  const record=await reconcile(pool,story,restored);
  test.verify();
  // Count the entire fresh tenant, including any orphan rows a duplicate
  // submission might otherwise hide from the booking-scoped reconciliation.
  const {rows:[counts]}=await pool.query(`
    select (select count(*)::int from public.bookings where tenant_id=$1) bookings,
           (select count(*)::int from public.payments where tenant_id=$1) payments,
           (select count(*)::int from public.website_test_attempts where tenant_id=$1) attempts,
           (select count(*)::int from public.customers where tenant_id=$1) customers,
           (select count(*)::int from lumin.website_allocations where tenant_id=$1) allocations,
           (select count(*)::int from public.durable_outbox where tenant_id=$1 and event_type='booking.confirmed') confirmations`,
    [site.owner.tenant]);
  assert.deepEqual(counts,{bookings:1,payments:1,attempts:1,customers:1,allocations:1,confirmations:1});
  console.log('Verified date, quote, hold, guest details and reload. Concurrent test payments returned the same receipt.',
    {reference:record.reference,paymentId:record.paymentId,...counts});
  return {id:record.bookingId,reference:record.reference,paymentId:record.paymentId,quote:restored.quote,contact,site,
    start:record.start};
}

const report=await mkdtemp(join(tmpdir(),'lumin-tour-'));
const dist=join(report,'checkout');
try{
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],{
    cwd,stdio:'inherit',windowsHide:true,env:{...env,VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',
      VITE_BASE_PATH:'/',VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
      VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true',VITE_CUSTOMER_RUNTIME_STAGING:'true'}});
  const proof={moduleSha256:createHash('sha256').update(await readFile(join(dist,'journey-embed.js'))).digest('hex')};
  await withWaveOneDatabase(async(pool,postgres)=>{
    const attested=await createMigrationAttestationReader(pool)();
    assert.equal(postgres.head,'0185_service_child_tenant_integrity.sql');
    assert.equal(attested.migrationHead,MIGRATION_ATTESTATION_HEAD);
    const {shared:site}=await prepareRuntimeFixtures(pool,checkoutOrigin,{customLabels:true});
    const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+4)::text as date");
    const day=new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'));
    const servers=[];
    async function listen(server){
      servers.push(server);
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      return 'http://127.0.0.1:'+server.address().port;
    }
    const browser=await chromium.launch({headless:selfCheck,chromiumSandbox:true,env,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
    try{
      const checkoutLocal=await listen(await createFrontendServer('checkout',dist,{embedOrigins:[site.origin]}));
      const booking=createRuntimeApi(pool,checkoutOrigin,{siteIds:[site.siteId]});
      const website=createWebsiteApi(pool,checkoutOrigin,{testBookingSiteIds:[site.siteId]});
      const apiLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
        customerOrigins:[checkoutOrigin],booking,website}));
      const host=createWebsiteHost();
      const websiteLocal=await listen(host.server);
      const banner='<aside style="padding:1rem;margin:0 0 1rem;background:#fff;border-radius:1rem;line-height:1.55">'+
        '<b>Local test only</b> · Use fictional details and the built-in test card. '+
        (designer?'After confirmation, open Bookings in the owner window to check your reference and calendar. Close both windows to discard the trial.':
          'Close this window to discard the trial.')+
        '<br>Try '+day+' at 5 PM Aruba time. Choose 6 guests to see the group host question.</aside>';
      async function runGuest(snippet,owner){
        const url=host.install(site,banner+snippet,'/'+site.key);
        // The manual ID avoids the acceptance suite's deliberate failures and retries.
        const test=await openCustomer({browser,websiteLocal,checkoutLocal,apiLocal,apiOrigin,checkoutOrigin,proof,report},site,'manual');
        const {page,runtime}=test;
        if(owner)assert.notEqual(page.context(),owner.page.context(),'Guest must not share the owner session');
        await page.setViewportSize({width:1080,height:840});
        await page.goto(url);
        await runtime.getByLabel('Departure date',{exact:true}).first().waitFor();
        if(designer&&selfCheck){
          const cover=page.locator('img[alt="Local trial image"]').first();
          await cover.waitFor();
          assert.ok(await cover.evaluate(async image=>{await image.decode();return image.naturalWidth>0;}));
          console.log('The editor export rendered the uploaded image on the separate booking site.');
        }
        if(selfCheck){
          const item=await check(test,pool,site,date,day);
          if(owner)await owner.verifyBooking(item);
        }else{
          console.log('Use fictional details and the built-in test cards.',owner?
            'Use Bookings in the owner window to view the confirmed reservation. Close both windows to discard this session.':
            'Close the guest window to discard this session.');
          const windows=owner?[page,owner.page]:[page];
          await Promise.all(windows.map(tab=>tab.isClosed()?undefined:tab.waitForEvent('close',{timeout:0})));
        }
      }
      if(designer){
        const {withDesigner}=await import('./try-journey-design.mts');
        await withDesigner({env,report,site,date,apiOrigin,checkoutOrigin,listen,pool,website,host,websiteLocal,checkoutLocal,
          apiLocal,browser,request,proof,selfCheck},runGuest);
      }else{
        await runGuest('<lumin-journey-booking site-id="'+site.siteId+'" calendar-design="month"></lumin-journey-booking>'+
          '<script type="module" src="'+checkoutOrigin+'/journey-embed.js"></script>');
      }
    }finally{
      await browser.close();
      for(const server of servers){server.closeAllConnections();server.close();}
    }
  });
  console.log('Temporary booking database removed.');
}finally{
  await rm(report,{recursive:true,force:true});
}
