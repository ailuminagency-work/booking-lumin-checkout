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
import {ownerBrowser,button,heading} from './wave8-browser-host.mts';

export async function chooseDesign({env,report,site,apiOrigin,checkoutOrigin,listen,pool,website,host,
  websiteLocal,checkoutLocal,apiLocal,browser,request,proof,selfCheck}){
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
  let code='';
  const sites=new Map([[site.origin,websiteLocal+'/'+syntheticSites.indexOf(site.origin)]]);
  await ownerBrowser({browser,request,apiOrigin,authOrigin:detailingFixtureIdentityOrigin,ownerOrigin,proof,report,
    login,sites,checkoutOrigin,checkoutLocal,guestLocal:apiLocal,persist:async()=>{}},site,async({page,context})=>{
    await page.goto(ownerOrigin+'/embed?service='+site.service.id);
    await heading(page,'Booking Journey Composer');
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
    await look.getByRole('button',{name:/Month/}).click();
    if(selfCheck){
      const buffer=await look.getByRole('button',{name:/Month/}).screenshot();
      await look.getByLabel('Add photos',{exact:true}).setInputFiles({name:'calendar.png',mimeType:'image/png',buffer});
      await look.getByLabel('Photo 1 description').fill('Local trial image');
    }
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
        note.textContent='Local trial · Pick a calendar and add photos here. Select Apply design, then scroll down to Download test booking HTML. Your test booking will open automatically. Closing the trial clears your data.';
        el.querySelector('summary').after(note);
      });
      await look.scrollIntoViewIfNeeded();
      console.log('Choose photos and calendar, apply the design and select Download test booking HTML to open your local trial.');
    }
    const downloaded=page.waitForEvent('download',{timeout:selfCheck?12000:0,
      predicate:file=>file.suggestedFilename()==='lumin-test-booking.html'});
    if(selfCheck)await start.click();
    const file=await downloaded;
    code=await readFile(await file.path(),'utf8');
    assert.equal(code,await test.inputValue());
    assert.ok(code.includes('const {mountBooking}')&&code.includes(site.siteId)&&code.includes(checkoutOrigin+'/journey-embed.js'));
    if(selfCheck)assert.ok(code.includes('Local trial image'));
    await file.delete();
  });
  assert.ok(code);
  return code;
}
