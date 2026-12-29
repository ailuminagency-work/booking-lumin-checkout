// Trial only. Exercise the compiled owner portal with a disposable business.
// The staging checkout name matches the portal's existing allowlist. Both
// browser contexts intercept it and serve only the locally built module.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository,createTenantProfileReader} from '../apps/api/src/repository';
import {createBusinessApi} from '../apps/api/src/business';
import {createOwnerBookingPeriodCountsReader} from '../apps/api/src/owner-booking-period-counts';
import {createOwnerSetupApi} from '../apps/api/src/owner-setup';
import {createOperatingSettingsApi} from '../apps/api/src/operating-settings';
import {createOwnerInventoryApi} from '../apps/api/src/owner-inventory';
import {createOwnerCalendarApi} from '../apps/api/src/owner-calendar';
import {createOwnerJourneyApi} from '../apps/api/src/owner-journey';
import {createOwnerPaymentConnectionsReader} from '../apps/api/src/owner-payment-connections';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createOwnerBookingDetailReader} from '../apps/api/src/owner-bookings';
import {createDetailingFixtureIdentity,detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';
import {createFrontendServer} from './serve-frontend.mjs';
import {syntheticSites} from './wave6-host.mts';
import {CalendarProof,formatMoney} from '@lumin/contracts';
import {checkDetail,localMinute} from './wave8-reconciliation.mts';
import {ownerBrowser,button,heading,link,shown,body} from './wave8-browser-host.mts';

async function checkAvailability(page,site,date,quantity,free){
  const panel=page.locator('.jc-availability');
  const time=date+'T17:00';
  if(!await panel.evaluate(el=>el.open))await panel.locator('summary').click();
  const start=panel.locator('input[name=start]');
  if(await start.getAttribute('type')==='time'){
    const datePicker=panel.getByRole('group',{name:'Booking date calendar'});
    const label=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'full'}).format(new Date(date+'T00:00:00Z'));
    await datePicker.waitFor();
    const day=datePicker.getByRole('button',{name:label,exact:true});
    if(!await day.count())await datePicker.locator('.calendar-next').click();
    await day.click();
    assert.equal(await panel.locator('input[type=date]').inputValue(),date);
    await start.fill('17:00');
  }else await start.fill(time);
  await panel.locator('input[name=quantity]').fill(String(quantity));
  const [reply]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/owner-calendar/check'),
    button(panel,'Check this time').click(),
  ]);
  assert.equal(reply.status(),200);
  const proof=CalendarProof.parse((await reply.json()).data);
  assert.equal(proof.tenantId,site.owner.tenant);
  assert.equal(proof.serviceId,site.service.id);
  assert.equal(localMinute(proof.start),time);
  assert.equal(proof.quantity,quantity);
  const available=quantity<=free;
  assert.deepEqual(proof.options.map(o=>[o.resourceId,o.remaining]),available?[[site.service.resourceId,free]]:[]);
  const status=panel.getByRole('status');
  await shown(status,available?'Available':'Not available');
  if(available)await shown(status,'Sunset cruiser · '+free+' seats free before booking');
  console.log('Verified the Journey availability control at',time,'Aruba time for',quantity,'guests.',
    available?free+' seats available.':'Insufficient seats.');
}

async function checkDraft(page,site,files,title){
  const label=page.getByRole('region',{name:'Step inspector'}).getByLabel('Label',{exact:true});
  assert.equal(await label.inputValue(),site.initial.draft.steps[0].label);
  await page.getByText('Import or export journey JSON',{exact:true}).click();
  await page.getByLabel('Import journey JSON',{exact:true}).setInputFiles(files.steps);
  await shown(page,'Imported journey validated. Review it, then Save draft to store your changes.');
  assert.equal(await label.inputValue(),title);
  assert.equal((await site.read()).revision,site.initial.revision);
  await button(page,'Test Journey').click();
  await shown(page,'Validation passed.');
  await button(page,'Save draft').click();
  await shown(page,'Draft saved and verified.');
  await page.reload();
  assert.equal(await label.inputValue(),title);
  const saved=await site.read();
  assert.equal(saved.draft.steps[0].label,title);
  assert.equal(saved.revision,site.initial.revision+1);
  assert.equal(saved.activeVersionId,site.initial.activeVersionId);
  assert.deepEqual(saved.versions,site.initial.versions);
  console.log('Verified a Journey label edit, server validation and saved draft after reload. The published journey stayed unchanged.');
}

async function verifyBooking(page,item,date){
  await page.bringToFront();
  const sections=page.getByRole('navigation',{name:'Portal sections'});
  await link(sections,'Bookings').click();
  const list=page.getByTestId('operations-list');
  await shown(list,'1 of 1 bookings');
  assert.equal(new URL(page.url()).pathname,'/bookings');
  assert.deepEqual(await list.getByRole('link').allTextContents(),[item.reference]);
  await link(list,item.reference).click();
  await checkDetail(page,item,'Confirmed · Upcoming');
  await link(body(page),'View on calendar').click();
  const event=page.locator('button.calendar-event').filter({hasText:'Confirmed'}).filter({hasText:item.site.service.name});
  await event.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('date'),localMinute(item.start).slice(0,10));
  await page.reload();
  await event.click();
  const popup=page.getByRole('dialog');
  await shown(popup,item.id);
  await shown(popup,'Confirmed');
  await link(popup,'Open booking').click();
  await heading(page,item.reference);
  await link(sections,'Payments').click();
  await shown(page,'1 of 1 payment records');
  await link(page,'Open payment information for '+item.reference).click();
  await heading(page,'Payment details');
  const payment=page.getByRole('region',{name:'Payment record'});
  await shown(payment,formatMoney({amount:item.quote.due,currency:'USD'},'en-US','code'));
  await shown(payment,'Simulated provider');
  assert.equal(localMinute(item.start),date+'T17:00');
  await page.goto(new URL('/booking-journey?service='+item.site.service.id,page.url()).href,{waitUntil:'domcontentloaded'});
  await checkAvailability(page,item.site,date,6,item.site.service.capacity-6);
  await checkAvailability(page,item.site,date,item.site.service.capacity-5,item.site.service.capacity-6);
  console.log('Owner portal verified the guest reference, contact, payment, and calendar event after reload.',item.reference);
}

export async function withDesigner({env,report,site,date,apiOrigin,checkoutOrigin,listen,pool,website,host,
  websiteLocal,checkoutLocal,apiLocal,browser,request,proof,selfCheck},runGuest){
  const cwd=resolve('apps/portal'),dist=join(report,'portal');
  assert.ok(!(await readdir(cwd)).some(f=>/^\.env(?:\.local|\.production(?:\.local)?)?$/.test(f)),'Use a clean portal without .env overrides.');
  execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build','--outDir',dist,'--logLevel','error'],{
    cwd,stdio:'inherit',windowsHide:true,env:{...env,VITE_RUNTIME_ENV:'staging',VITE_RUNTIME_MODE:'supabase',
      VITE_BASE_PATH:'/',VITE_API_ORIGIN:apiOrigin,VITE_FLOW_API_URL:apiOrigin,VITE_CHECKOUT_ORIGIN:checkoutOrigin,
      VITE_SUPABASE_URL:detailingFixtureIdentityOrigin,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_wave8_fixture',
      VITE_OWNER_SETUP_STAGING:'true',VITE_OPERATING_SETTINGS_STAGING:'true',VITE_OWNER_INVENTORY_STAGING:'true',
      VITE_OWNER_CALENDAR_STAGING:'true',VITE_OWNER_JOURNEY_STAGING:'true',VITE_WEBSITE_ADAPTATION_STAGING:'true',
      VITE_OWNER_OPERATIONS_STAGING:'true'}});
  const ownerOrigin=await listen(await createFrontendServer('portal',dist));
  const business=createBusinessApi(pool);
  async function login({actor,tenant}){
    const {rows:[{email}]}=await pool.query('select email from auth.users where id=$1',[actor]);
    const identity={actor,email,password:randomUUID(),token:randomUUID(),tenant,ownerOrigin};
    const identityLocal=await listen(createDetailingFixtureIdentity(pool,identity));
    const apiLocal=await listen(createFlowHttpServer({
      repository:createFlowRepository(pool),authenticateOwner:async token=>token===identity.token?actor:null,
      ownerOrigins:[ownerOrigin],customerOrigins:[checkoutOrigin],businessOnboarding:true,businessCreate:business.create,
      businessProfile:business.read,ownerSetup:createOwnerSetupApi(pool),ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),
      tenantProfile:createTenantProfileReader(pool),operatingSettings:createOperatingSettingsApi(pool),
      ownerInventory:createOwnerInventoryApi(pool),ownerCalendar:createOwnerCalendarApi(pool),
      ownerJourney:createOwnerJourneyApi(pool,checkoutOrigin),website,ownerPaymentConnections:createOwnerPaymentConnectionsReader(pool),
      ownerBookingDetail:createOwnerBookingDetailReader(pool),ownerOperations:createOwnerOperationsApi(pool),
    }));
    return {...identity,identityLocal,apiLocal};
  }
  const previewModule=selfCheck?await import('./try-journey-preview.mts'):null;
  const files=previewModule?await previewModule.exportPreviewFiles(browser):null;
  const sites=new Map([[site.origin,websiteLocal+'/'+syntheticSites.indexOf(site.origin)]]);
  await ownerBrowser({browser,request,apiOrigin,authOrigin:detailingFixtureIdentityOrigin,ownerOrigin,proof,report,
    login,sites,trialDrafts:true,checkoutOrigin,checkoutLocal,guestLocal:apiLocal,persist:async()=>{}},site,async({page,context})=>{
    await page.goto(ownerOrigin+'/booking-journey?service='+site.service.id);
    await heading(page,'Booking Journey Composer');
    if(selfCheck){
      await checkDraft(page,site,files,previewModule.previewTitle);
      await checkAvailability(page,site,date,6,site.service.capacity);
    }
    await button(page,'Website & installation').click();
    const root=page.getByRole('region',{name:'Website adaptation'});
    const preview=root.getByRole('textbox',{name:'Installation code',exact:true});
    const test=root.getByRole('textbox',{name:'Test booking installation code',exact:true});
    await preview.waitFor();
    const url=host.install(site,await preview.inputValue());
    const guest=await context.newPage();
    try{
      await guest.goto(url);
      await guest.getByTestId('journey-surface').waitFor();
    }finally{await guest.close();}
    await page.bringToFront();
    await button(root,'Refresh status').click();
    await test.waitFor();
    const look=root.locator('.journey-look').first();
    await look.locator('summary').click();
    if(selfCheck){
      await look.getByLabel('Import design JSON',{exact:true}).setInputFiles(files.design);
      await look.getByText(/Design imported for review/).waitFor();
    }else await look.getByRole('button',{name:/Month/}).click();
    await button(look,'Apply design').click();
    await look.getByText(/Design saved on this device/).waitFor();
    const start=button(root,'Download test booking HTML');
    await start.waitFor();
    if(!selfCheck){
      // Guide only. The actual editor, upload path and export controls are unchanged.
      await look.evaluate(el=>{
        const note=document.createElement('p');
        note.setAttribute('role','note');
        note.style.cssText='padding:12px;background:#eef2ff;border-radius:12px;color:#25225c;font-weight:600';
        note.textContent='Local trial · Pick a calendar and add photos here. Select Apply design, then scroll down to Download test booking HTML. Your test booking will open automatically. Return to Bookings in this window after confirmation. Draft edits save separately in this trial. Publishing is disabled. Close both windows to discard the trial.';
        el.querySelector('summary').after(note);
      });
      await look.scrollIntoViewIfNeeded();
      console.log('Choose photos and calendar, apply the design and select Download test booking HTML to open your local trial.');
    }
    const downloaded=page.waitForEvent('download',{timeout:selfCheck?12000:0,
      predicate:file=>file.suggestedFilename()==='lumin-test-booking.html'});
    if(selfCheck)await start.click();
    const file=await downloaded.catch(error=>{
      if(!selfCheck&&page.isClosed())return null;
      throw error;
    });
    if(!file)return;
    const code=await readFile(await file.path(),'utf8');
    assert.equal(code,await test.inputValue());
    assert.ok(code.includes('const {mountBooking}')&&code.includes(site.siteId)&&code.includes(checkoutOrigin+'/journey-embed.js'));
    if(selfCheck)assert.ok(code.includes('Local trial image'));
    await file.delete();
    // Stay in the authenticated owner callback throughout the separate guest session.
    await runGuest(code,{page,verifyBooking:item=>verifyBooking(page,item,date)});
  });
}
