import assert from 'node:assert/strict';
import {wallMinute} from '../apps/portal/src/connected/calendar-time';
import {formatMoney} from '@lumin/contracts';
import {alertContrast,body,button,dialog,field,heading,keyboard,link,nav,ownerBrowser,shown} from './wave8-browser-host.mts';
import {contacts} from './wave8-contacts.mts';
import {checkDetail,checkReceipt,projections,record} from './wave8-reconciliation.mts';
import {rentalStory} from './wave8-rental.mts';

const saved='Saved and verified.';
const mobile={width:390,height:815};

async function detailing(test,harness){
  const {page,inspect,faults,save,posts}=test;
  const {pool,rows:{detail,move,cancel,day},check}=harness;
  faults.read=true;
  await keyboard(page,link(page,'View bookings'));
  await button(page,'Retry').waitFor();
  await alertContrast(page.locator('.owner-operations'));
  assert.equal(await page.getByTestId('operations-list').count(),0);
  faults.read=false;
  await button(page,'Retry').click();
  const list=page.getByTestId('operations-list');
  await shown(list,'3 of 3 bookings');
  const reads=test.reads.length;
  await Promise.all([
    page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/owner-operations'),
    button(page,'Refresh').click(),
  ]);
  await shown(list,'3 of 3 bookings');
  assert.equal(test.reads.length,reads+1);
  await inspect('bookings');
  await field(list,'Search bookings').fill('does not match');
  await shown(list,'No bookings match these filters.');
  await button(list,'Clear filters').click();
  await field(list,'Scheduled date').fill(day[3]);
  await field(list,'Offering').selectOption(move.site.service.id);
  await field(list,'Booking state').selectOption('confirmed');
  await shown(list,'1 of 3 bookings');
  await link(list,move.reference).waitFor();
  await button(list,'Clear filters').click();
  await field(list,'Sort by').selectOption('latest');
  assert.deepEqual(await list.getByRole('link').allTextContents(),[cancel.reference,move.reference,detail.reference]);
  await field(list,'Search bookings').fill(detail.contact.email);
  await keyboard(page,link(list,detail.reference));
  await checkDetail(page,detail,'Confirmed · Upcoming');
  await checkReceipt(page,detail);
  check('Downloaded the simulated payment receipt and verified no email or SMS send receipt or history.');
  assert.match(await body(page).innerText(),/Paint Protection/);
  await inspect('detailing-booking');
  await keyboard(page,button(page,'Add note'));
  await field(dialog(page),'Internal note').waitFor();
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({state:'hidden'});
  assert.ok(await button(page,'Add note').evaluate(el=>document.activeElement===el));
  assert.equal(posts.length,0);
  check('Sign-in, dashboard, dependency failure, retry, search, filters, sort, keyboard and Escape focus restoration');

  await keyboard(page,button(page,'Mark arrived'));
  assert.equal((await save('Confirm arrival','arrive',true)).phase,'ARRIVED');
  await page.setViewportSize(mobile);
  await button(page,'Start job').click();
  faults.drop=true;
  assert.equal((await save('Confirm start','start')).phase,'IN_SERVICE');
  assert.equal(faults.dropped,1);
  await page.reload();
  await checkDetail(page,detail,'Confirmed · In service');
  await record(pool,detail,'confirmed','IN_SERVICE',['arrive','start']);
  await button(page,'Add note').click();
  const note='Checked the requested paint finish.';
  await field(page,'Internal note').fill(note);
  await save('Save note','note');
  await button(page,'Complete').click();
  await save('Confirm completion','complete');
  await page.reload();
  await checkDetail(page,detail,'Completed · Completed');
  await shown(body(page),note);
  assert.equal(await button(page,'Complete').count(),0);
  assert.equal(await button(page,'Cancel booking').count(),0);
  await record(pool,detail,'completed','COMPLETED',['arrive','start','note','complete']);
  await projections(page,detail,'Completed');
  check('A · Arrival, start with acknowledged write lost, readback without second write, mobile notes and completion, calendar, paid snapshot and customer history');
}

async function reschedule(test,harness){
  const {rows:{day,move},check,pool,ownerOrigin,calendar}=harness;
  const {page,inspect,posts,save,previews}=test;
  const path=ownerOrigin+'/bookings/'+move.id;
  await page.goto(path);
  await heading(page,move.reference);
  // Duplicate the active tab as in Wave 5. An unrelated new tab correctly
  // starts a new session and cannot impersonate this owner's stale edit.
  const [other]=await Promise.all([page.waitForEvent('popup'),page.evaluate(()=>{window.open(location.href,'_blank');})]);
  await heading(other,move.reference);
  await button(other,'Cancel booking').click();
  await field(other,'Reason').fill('Stale tab');
  const {actor,tenant}=move.site.owner;
  const options=async start=>(await calendar.check(actor,tenant,{serviceId:move.site.service.id,periods:1,
    quantity:1,resourceId:move.resourceId,start})).options;
  const old=move.start;
  assert.equal((await options(old)).length,0);
  await button(page,'Reschedule').click();
  await field(page,'New date').fill(day[5]);
  await button(page,'Check availability').click();
  const radio=dialog(page).getByRole('radio').first();
  await radio.waitFor();
  const preview=previews.at(-1).data;
  assert.equal(preview.issue,null);
  assert.equal(preview.due,0);
  assert.ok(await button(page,'Confirm reschedule').isDisabled());
  await radio.check();
  await inspect('reschedule');
  const result=await save('Confirm reschedule','reschedule');
  const [chosen]=preview.options;
  assert.deepEqual([result.start,result.end,result.resourceId],[chosen.start,chosen.end,chosen.resourceId]);
  move.start=chosen.start;move.end=chosen.end;
  assert.equal((await options(old)).length,1);
  assert.equal((await options(move.start)).length,0);
  const before=posts.length;
  await button(other,'Confirm cancellation').click();
  await button(other,'Reload current records').waitFor();
  assert.equal(posts.length,before+1);
  assert.equal(posts.at(-1).status,409);
  assert.equal(await other.getByText(saved).count(),0);
  await button(other,'Reload current records').click();
  await checkDetail(other,move,'Confirmed · Upcoming');
  await other.close();
  await page.reload();
  await checkDetail(page,move,'Confirmed · Upcoming');
  const sql=await record(pool,move,'confirmed','UPCOMING',['reschedule']);
  assert.deepEqual([sql.occupied_start,sql.occupied_end],[sql.slot_start,sql.slot_end]);
  check('Reschedule preview, slot transfer, stale second-tab cancellation 409, recovery and payment preservation');
}

async function cancellation(test,harness){
  const {page,inspect,save,reads,identity}=test;
  const {rows:{cancel,move},pool,check,calendar,revoke}=harness;
  const {actor,tenant}=cancel.site.owner;
  const options=async()=>(await calendar.check(actor,tenant,{serviceId:cancel.site.service.id,start:cancel.start,
    quantity:1,resourceId:cancel.resourceId,periods:1})).options;
  await nav(page,'Bookings').click();
  await link(page,cancel.reference).click();
  await checkDetail(page,cancel,'Confirmed · Upcoming');
  assert.equal((await options()).length,0);
  await button(page,'Cancel booking').click();
  await field(page,'Reason').fill('Schedule change');
  await inspect('cancellation');
  await save('Confirm cancellation','cancel');
  // The earlier list shares records with the operations workspace. Navigating
  // immediately after cancellation must not leave its pre-cancel snapshot.
  await nav(page,'Earlier bookings').click();
  const earlier=page.getByRole('row').filter({hasText:cancel.reference});
  await shown(earlier,'Cancelled');
  await link(earlier,cancel.reference).click();
  await heading(page,cancel.reference);
  await page.reload();
  await checkDetail(page,cancel,'Cancelled · Cancelled');
  await shown(body(page),'Schedule change');
  assert.equal(await button(page,'Cancel booking').count(),0);
  assert.equal(await button(page,'Reschedule').count(),0);
  assert.equal(reads.at(-1).bookings.find(row=>row.id===cancel.id).paymentState,'succeeded');
  await record(pool,cancel,'cancelled','CANCELLED',['cancel']);
  assert.equal((await options()).length,1);
  await projections(page,cancel,'Cancelled');
  check('E · Future cancellation releases resource and capacity, preserves succeeded payment, updates earlier list, activity, calendar and customer');
  await nav(page,'Bookings').click();
  await link(page,move.reference).click();
  await button(page,'Add note').click();
  await field(page,'Internal note').fill('Must not persist');
  revoke(identity);
  await button(page,'Save note').click();
  await button(page,'Sign in').waitFor();
  assert.equal(await page.getByText(saved).count(),0);
  await record(pool,move,'confirmed','UPCOMING',['reschedule']);
  check('Expired owner session during a mutation returns to sign-in without a write or false success');
}

async function tours({page,save,inspect},{rows,check,pool}){
  await link(page,'View bookings').click();
  await shown(page,'2 of 2 bookings');
  await page.setViewportSize(mobile);
  for(const item of [rows.charter,rows.shared]){
    await field(page,'Offering').selectOption(item.site.service.id);
    await shown(page,'1 of 2 bookings');
    await link(page,item.reference).click();
    await checkDetail(page,item,'Confirmed · Upcoming');
    assert.equal(await button(page,'Record pickup').count(),0);
    assert.equal(await button(page,'Start job').count(),0);
    await button(page,'Check in').click();
    const checked=await save('Confirm check-in','checkIn');
    assert.equal(checked.phase,'CHECKED_IN');
    if(item===rows.charter)await inspect('charter-checked-in');
    await button(page,'Complete').click();
    await save('Confirm completion','complete');
    await page.reload();
    await checkDetail(page,item,'Completed · Completed');
    const text=await body(page).innerText();
    assert.ok(text.includes(item===rows.charter?'Sea Glass':'Sunset cruiser'));
    const guestCount=body(page).locator('dt').filter({hasText:/^Quantity$/}).locator('xpath=following-sibling::dd[1]');
    assert.equal(await guestCount.innerText(),String(item.answers.guests));
    if(item===rows.charter)assert.ok(text.includes('Party captain'));
    await record(pool,item,'completed','COMPLETED',['checkIn','complete']);
    await nav(page,'Bookings').click();
    await shown(page,'2 of 2 bookings');
  }
  check('D · Private charter and shared tour, guest data, mobile check-in, completion, reload, history and settled payment');
}

async function paymentReconciliation(test,harness){
  const {page,inspect,faults,reads,posts}=test;
  const {pool,rows:{rental},ownerOrigin,check}=harness;
  const {rows:[record]}=await pool.query(`select p.amount,p.currency,p.state,b.pricing from public.payments p
    join public.bookings b on b.tenant_id=p.tenant_id and b.id=p.booking_id where p.id=$1 and p.tenant_id=$2`,[rental.paymentId,rental.tenantId]);
  assert.equal(record.state,'succeeded');
  assert.ok(record.pricing.deposit.amount>0);
  const amount=Number(record.amount);
  assert.ok(Number.isSafeInteger(amount));
  assert.equal(amount,record.pricing.total.amount+record.pricing.deposit.amount);
  const writes=posts.length;
  await page.setViewportSize({width:1280,height:960});
  await page.goto(ownerOrigin+'/payments');
  await shown(page,'2 of 2 payment records');
  assert.equal(reads.at(-1).tenantId,rental.tenantId);
  await inspect('payment-register');
  await link(page,'Filter to succeeded records').click();
  await field(page,'Search payments').fill(rental.paymentId);
  await shown(page,'1 of 2 payment records');
  const open=page.getByRole('link',{name:'Open payment information for '+rental.reference,exact:true});
  await keyboard(page,open);
  await page.getByRole('heading',{name:'Payment details',level:2,exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/payments/'+rental.paymentId);
  await page.getByText(/Matches recorded booking total plus deposit.*does not establish settlement/).waitFor();
  const pairs=page.getByRole('region',{name:'Reconciliation'});
  await shown(pairs,formatMoney(record.pricing.deposit,'en-US','code'));
  await shown(pairs,formatMoney(record.pricing.total,'en-US','code'));
  const payment=page.getByRole('region',{name:'Payment record'});
  await shown(payment,formatMoney({amount,currency:record.currency},'en-US','code'));
  await shown(payment,'Simulated provider');
  await inspect('payment-detail');
  await page.getByText('Show observation detail',{exact:true}).click();
  await shown(page,'Provider event timestamps');
  await link(page,'← Back to payments').click();
  await shown(page,'1 of 2 payment records');
  assert.equal(await field(page,'Search payments').inputValue(),rental.paymentId);
  faults.read=true;
  await button(page,'Refresh records').click();
  await page.getByText(/Payment records could not be verified/).waitFor();
  await shown(page,'Unknown provider outcomes cannot be assessed until payment records are available.');
  assert.equal(await page.getByText('No unknown provider outcome is recorded in this snapshot.',{exact:true}).count(),0);
  assert.equal(await page.getByRole('table').count(),0);
  await inspect('payment-unavailable');
  faults.read=false;
  await button(page,'Refresh records').click();
  await shown(page,'1 of 2 payment records');
  await shown(page,'No unknown provider outcome is recorded in this snapshot.');
  assert.equal(posts.length,writes);
  const {rows:[after]}=await pool.query('select amount,currency,state from public.payments where id=$1',[rental.paymentId]);
  assert.deepEqual(after,{amount:record.amount,currency:record.currency,state:record.state});
  check('Payment register, filtered navigation, exact persisted total + deposit, simulated-provider distinction, unavailable read, recovery, no mutation');
}

// The database enforces a single business membership per account. Do not bypass
// that invariant; verify two independently authorized owners and deny cross-tenant reads.
async function workspaceIdentity(harness){
  const {pool,request,rows:{sites:{detail,fleet}},check,ownerOrigin}=harness;
  const names=new Map((await pool.query('select id,name from public.tenants where id=any($1::uuid[])',[[detail.owner.tenant,fleet.owner.tenant]])).rows.map(({id,name})=>[id,name]));
  assert.equal(names.size,2);assert.notEqual(names.get(detail.owner.tenant),names.get(fleet.owner.tenant));
  for(const [site,other] of [[detail,fleet],[fleet,detail]]){
    await ownerBrowser(harness,site,async({page,identity,inspect,trace,posts})=>{
      const header=page.locator('.portal-account-label strong'),picker=field(page,'Business');
      await page.waitForFunction(name=>document.querySelector('.portal-account-label strong')?.textContent===name,names.get(identity.tenant));
      assert.equal(await picker.inputValue(),identity.tenant);
      assert.equal(await picker.locator('option:checked').innerText(),names.get(identity.tenant)+' — Owner');
      assert.equal(await picker.locator('option').count(),1);
      assert.equal(await picker.locator('option[value="'+other.owner.tenant+'"]').count(),0);
      assert.notEqual(await header.innerText(),names.get(other.owner.tenant));
      await inspect('verified-workspace-'+site.key);
      const transport=await request.newContext();
      try{
        const denied=await transport.get(identity.apiLocal+'/api/profile?tenantId='+other.owner.tenant,{headers:{Origin:ownerOrigin,Authorization:'Bearer '+identity.token}});
        assert.ok([403,404].includes(denied.status()));
        assert.ok(!(await denied.text()).includes(names.get(other.owner.tenant)));
      }finally{await transport.dispose();}
      assert.ok(trace.some(([method,path,code])=>method==='GET'&&path==='/api/profile'&&code===200));
      assert.equal(posts.length,0);
      await button(page,'Sign out').click();await button(page,'Sign in').waitFor();
      assert.equal(await header.count(),0);
    });
  }
  check('Two independently authorized owner accounts, exact profile names, cross-tenant reads denied, sign-out clears identity, no writes');
}

// Prove the actual Journey editor -> website preview -> server-granted test
// booking embed handoff. The existing lead conversion story later uses this
// exact emitted code to complete and reconcile a staging test reservation.
async function journeyInstallation(test,harness,site,allowlisted){
  const {page,context,inspect,posts,guestReplies}=test;
  const {ownerOrigin,checkoutOrigin,installSnippet,check}=harness;
  const baseline=posts.length;
  await page.goto(ownerOrigin+'/booking-journey?service='+site.service.id);
  await heading(page,'Booking Journey Composer');
  if(allowlisted){
    const schedule=page.locator('.jc-availability');
    await schedule.locator('summary').click();
    const time=schedule.locator('input[name=start]');
    const zone=(await schedule.locator('summary span').textContent()).trim();
    const booked=wallMinute(harness.rows.move.start,zone);
    const countChecks=()=>test.trace.filter(([method,path,status])=>
      method==='POST'&&path==='/api/owner-calendar/check'&&status===200).length;
    const previous=countChecks();
    await time.fill(booked);
    await button(schedule,'Check this time').click();
    await schedule.getByText('Not available',{exact:true}).waitFor({timeout:8000});
    await time.fill(harness.rows.day[5]+booked.slice(10));
    assert.equal(await schedule.locator('[role=status] strong').count(),0);
    await button(schedule,'Check this time').click();
    await schedule.getByText('Available',{exact:true}).waitFor({timeout:8000});
    assert.equal(countChecks(),previous+2);
    await schedule.locator('summary').click();
    check('Journey checked an occupied and a free start against the owner API and cleared the old result on date change.');
    const payments=page.locator('.journey-merchant');
    await payments.locator('summary').click();
    await button(payments,'Check payment connections').click();
    await payments.getByText('Saved connections loaded.').waitFor({timeout:8000});
    assert.equal(posts.length,baseline,'Merchant status must be read-only');
    await payments.locator('summary').click();
    check('Read the authenticated merchant snapshot without a payment or connection change.');
  }
  await button(page,'Website & installation').click();
  const root=page.getByRole('region',{name:'Website adaptation',exact:true});
  const preview=root.getByRole('textbox',{name:'Installation code',exact:true});
  const testEntry=root.getByRole('textbox',{name:'Test booking installation code',exact:true});
  await preview.waitFor();
  assert.equal(await testEntry.count(),0,'No test booking snippet before verified website load');
  if(allowlisted){
    const look=root.locator('.journey-look').first();
    await look.locator('summary').click();
    await look.getByRole('button',{name:/Month/}).click();
    assert.equal(await preview.count(),0,'Never export the earlier design while edits are pending');
    assert.ok(await button(root,'Back to journey').isDisabled());
    assert.ok(await button(root,'Refresh status').isDisabled());
    const upload=look.getByLabel('Add photos',{exact:true});
    const image=async fill=>Buffer.from(await page.evaluate(color=>{
      const canvas=document.createElement('canvas');
      canvas.width=270;canvas.height=168;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle=color;ctx.fillRect(0,0,270,168);
      ctx.fillStyle='#ffdd80';ctx.beginPath();ctx.arc(90,63,35,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#124456';ctx.fillRect(0,108,270,60);
      return canvas.toDataURL('image/png').split(',')[1];
    },fill),'base64');
    await upload.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('bad')});
    await look.getByRole('alert').waitFor();
    assert.equal(await look.locator('figure img').count(),0);
    const first=await image('#2f9399'),second=await image('#d78448');
    await upload.setInputFiles([{name:'sea.png',mimeType:'image/png',buffer:first},
      {name:'sunset.png',mimeType:'image/png',buffer:second}]);
    await look.getByLabel('Photo 1 description').fill('First photo');
    await look.getByLabel('Photo 2 description').fill('Sunset </script><script>window.invalidCode=true</script>');
    await look.getByRole('button',{name:/Show photo 2/}).click();
    await button(look,'Make photo 2 the cover').click();
    await look.locator('figure img[alt^="Sunset"]').waitFor();
    await button(look,'Apply design').click();
    await look.getByText(/Design saved on this device/).waitFor();
    const transfer=page.waitForEvent('download',{timeout:8000});
    await button(look,'Download design JSON').click();
    const exported=await transfer;
    assert.equal(exported.suggestedFilename(),'booking-lumin-design.json');
    const stream=await exported.createReadStream(),parts=[];
    for await(const chunk of stream)parts.push(chunk);
    const buffer=Buffer.concat(parts);
    assert.ok(buffer.length>100&&buffer.length<1300000);
    await button(look,'Reset design').click();
    await button(look,'Apply design').click();
    await look.getByText(/Design saved on this device/).waitFor();
    await look.getByLabel('Import design JSON',{exact:true}).setInputFiles({
      name:'booking-lumin-design.json',mimeType:'application/json',buffer});
    await look.getByText(/Design imported for review/).waitFor({timeout:8000});
    assert.equal(await preview.count(),0);
    await button(look,'Apply design').click();
    await look.getByText(/Design saved on this device/).waitFor();
    check('Browser downloaded the applied design, reset it and restored the file through the reviewed import.');
    await page.reload();
    await heading(page,'Booking Journey Composer');
    const reopened=new URL(page.url()).searchParams;
    assert.equal(reopened.get('view'),'website');
    assert.equal(reopened.get('service'),site.service.id);
    await preview.waitFor();
    await root.locator('.journey-look summary').first().click();
    await root.getByRole('button',{name:/Month/}).and(root.locator('[aria-pressed=true]')).waitFor();
    await root.locator('.journey-look summary').first().click();
    check('Two photo files validated, reordered and reloaded per offering with the month calendar. Corrupt image rejected.');
  }
  const code=await preview.inputValue();
  if(allowlisted){
    assert.match(code,/data:image\/(webp|jpeg);base64,/);
    assert.ok(!code.includes('</script><script>window.invalidCode'));
    const [file]=await Promise.all([page.waitForEvent('download'),button(root,'Download preview HTML').click()]);
    assert.equal(await (await import('node:fs/promises')).readFile(await file.path(),'utf8'),code);
  }else assert.ok(!code.includes('data:image/'),'Another business inherited this photo');
  assert.match(code,/const \{mount\}/);
  assert.ok(code.includes(site.siteId)&&code.includes(checkoutOrigin+'/journey-embed.js'));
  assert.doesNotMatch(code,/mountBooking|authorization|access_token|service_role/i);
  // Read only the isolated Chromium fixture clipboard. A failed copy
  // must leave manual selection available without reporting success.
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:ownerOrigin});
  await button(root,'Copy preview code').click();
  await root.getByText('Preview code copied.',{exact:true}).waitFor();
  // Windows converts LF to CRLF on the clipboard. Permit that one platform
  // conversion only. Verify every other character, including trailing space.
  const verifyClipboard=async(expected:string)=>{
    const clipboard=await page.evaluate(()=>navigator.clipboard.readText());
    const windowsText=process.platform==='win32'?expected.replace(/\r?\n/g,'\r\n'):expected;
    assert.ok(clipboard===expected||clipboard===windowsText,'Clipboard differs from the reviewed embed code');
  };
  await verifyClipboard(code);
  assert.equal(installSnippet(site,code),site.origin+'/');
  const guest=await context.newPage();
  try{
    await guest.goto(site.origin+'/');
    await guest.getByTestId('journey-surface').waitFor();
    assert.equal(await guest.getByTestId('customer-runtime').count(),0);
    if(allowlisted){
      const cover=guest.locator('.journey-photos figure img');
      await cover.waitFor();
      assert.match(await cover.getAttribute('alt'),/^Sunset/);
      assert.equal(await cover.evaluate(async img=>{await img.decode();return img.naturalWidth}),270);
      await guest.getByRole('button',{name:/Show photo 2/}).click();
      assert.equal(await cover.getAttribute('alt'),'First photo');
      assert.equal(await guest.evaluate(()=>window.invalidCode),undefined);
      await guest.locator('.journey-calendar').waitFor();
      check('Downloaded preview equals installed code. Photo navigation, escaped text and calendar verified on separate website.');
    }
  }finally{await guest.close();}
  await button(root,'Refresh status').click();
  await root.getByText('Preview health · HEALTHY',{exact:true}).waitFor();
  if(allowlisted){
    await testEntry.waitFor();
    const booking=await testEntry.inputValue();
    assert.match(booking,/const \{mountBooking\}/);
    assert.ok(booking.includes(site.siteId)&&booking.includes(checkoutOrigin+'/journey-embed.js'));
    assert.doesNotMatch(booking,/authorization|access_token|service_role|password/i);
    assert.equal(await testEntry.isEditable(),false);
    await page.bringToFront();
    await button(root,'Copy test booking code').click();
    await root.getByText('Test booking code copied.',{exact:true}).waitFor();
    await verifyClipboard(booking);
    await inspect('journey-authorized-test-installation');
    assert.equal(installSnippet(site,booking),site.origin+'/');
    check('Journey installer emits the actual test booking module only after the exact authorized site loads its preview');
  }else{
    assert.equal(await testEntry.count(),0,'A healthy but unlisted site is preview-only');
    await root.getByText(/Test booking code is unavailable/).waitFor();
    await page.bringToFront();
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
    await button(root,'Copy preview code').click();
    await root.getByText(/Clipboard access is unavailable/).waitFor();
    assert.equal(await preview.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),code);
    assert.equal(await root.getByText('Preview code copied.',{exact:true}).count(),0);
    check('Healthy unlisted installation stays preview-only. Clipboard unavailable leaves the exact code selected');
  }
  assert.equal(posts.length,baseline);assert.equal(guestReplies.length,0);
  // The next operation opens an independent owner context. Returning to
  // Dashboard here starts background reads just as this context is closed.
}

export async function exerciseOperations(harness){
  harness.check=message=>{harness.proof.checks.push(message);console.log('PASS',message);};
  const {detail,fleet,island}=harness.rows.sites;
  const failures=[];
  // A website setup and the subsequent daily operations are distinct owner
  // sessions. Use separate local API listeners (same real database/host) so
  // the compressed acceptance script cannot exhaust a single 120/minute
  // address budget. Do not change the API's rate limit or guest enforcement.
  for(const [site,story] of [
    [detail,test=>journeyInstallation(test,harness,detail,true)],
    [fleet,test=>journeyInstallation(test,harness,fleet,false)],
    [detail,async test=>{
      await detailing(test,harness);
      await contacts(test,harness);
      await reschedule(test,harness);
      await cancellation(test,harness);
    }],
    [fleet,async test=>{await rentalStory(test,harness);await paymentReconciliation(test,harness);}],
    [island,test=>tours(test,harness)],
  ]){
    try{await ownerBrowser(harness,site,story);}
    catch(error){console.error('FAILED',site.key,error);failures.push(error);}
  }
  if(failures.length)throw Error(failures.length+' owner operations stories failed');
  await workspaceIdentity(harness);
}
