import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {seedOccupancy} from './wave4-fixtures.mts';

const local=(date,time)=>date+'T'+time;
const utc=(date,time)=>new Date(local(date,time)+':00-04:00').toISOString();
const saved='Saved and verified.';
const instant=value=>new Date(value).toISOString();

export async function calendarStory(actions){
  const {page,button,link,field,select,fill,text,keys,inspect,check,api,pool,tenant,writes,proofs,
    owner,staff,foreign,catalog,faults,trace,relogin,started}=actions;
  const {monday,tuesday,primary,detailing,consult}=catalog;
  const sql=async(query,params=[])=> (await pool.query(query,[tenant,...params])).rows;
  const scope=async id=>select('Schedule for',id);
  const ready=async()=>field('Schedule for').waitFor();
  const clock=async(label,expected)=>assert.equal(await field(label).inputValue(),String(expected),label);
  const save=async(name='Save schedule')=>{
    const n=writes.length;
    await Promise.all([
      page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/owner-calendar'),
      button(name).click(),
    ]);
    await text(saved);
    assert.equal(writes.length,n+1,'One '+name+' intent');
    const current=await api();
    assert.equal(writes[n].revision+1,current.revision);
    assert.equal(writes[n].idempotencyKey,current.lastMutationId);
    return current;
  };
  const checkSlot=async(date,time,available)=>{
    await select('Check offering',detailing.id);
    await fill('Start time',local(date,time));
    const n=proofs.length;
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/owner-calendar/check'),
      button('Check availability').click(),
    ]);
    assert.equal(response.status(),200);
    await page.getByRole('heading',{name:available?'Available':'Not available',exact:true}).waitFor();
    assert.equal(proofs.length,n+1);
    const {input,result}=proofs[n];
    assert.equal(instant(input.start),utc(date,time));
    assert.equal(result.tenantId,tenant);
    assert.equal(result.serviceId,detailing.id);
    assert.equal(instant(result.start),utc(date,time));
    assert.equal(Date.parse(result.end)-Date.parse(result.start),90*60000);
    assert.deepEqual(result.options.map(o=>o.resourceId),available?[primary.id]:[]);
    if(available){
      assert.equal(result.options[0].remaining,1);
      assert.equal(Date.parse(result.start)-Date.parse(result.options[0].occupiedStart),10*60000);
      assert.equal(Date.parse(result.options[0].occupiedEnd)-Date.parse(result.end),15*60000);
    }
  };
  const noSuccess=async()=>{
    await page.getByRole('alert').first().waitFor();
    assert.equal(await page.getByText(saved,{exact:true}).count(),0);
  };
  await link('Settings').click();
  await keys(link('Service availability'));
  await ready();
  assert.match(new URL(page.url()).pathname,/^\/(?:calendar|settings)\/availability$/);
  assert.match(await page.locator('main').innerText(),/America\/Aruba/);
  assert.equal((await api()).revision,0);
  await inspect('business-hours');
  await field('Monday').check();
  await field('Monday full day').check();
  assert.ok(await field('Schedule for').isDisabled());
  assert.ok(await button('Add block').isDisabled());
  await clock('Monday start','00:00');
  await clock('Monday end','00:00');
  await field('Monday full day').uncheck();
  await fill('Monday start','18:00');
  await fill('Monday end','08:00');
  if(await button('Save schedule').isEnabled())await button('Save schedule').click();
  assert.equal(writes.length,0);
  await button('Cancel edits').click();
  assert.equal(await field('Monday').isChecked(),false);
  await field('Monday').check();
  await fill('Monday start','08:00');
  await fill('Monday end','19:00');
  await button('Add special date').click();
  await fill('Special date 1',tuesday);
  await fill('Special start 1','10:00');
  await fill('Special end 1','14:00');
  await button('Add special date').click();
  await button('Remove special date 2').click();
  await inspect('special-date');
  const business=await save();
  const expected={windows:[{weekday:1,startMinute:480,endMinute:1140}],special:[{date:tuesday,startMinute:600,endMinute:840}]};
  assert.deepEqual(business.schedules,[{...expected,scope:'business',targetId:null,policy:null}]);
  assert.deepEqual(await sql("select windows,special from public.owner_calendar_scopes where tenant_id=$1 and scope='business'"),[expected]);
  const replay=await api(writes[0]);
  assert.equal(replay.revision,1);
  assert.deepEqual(replay.schedules,business.schedules);
  await page.reload();
  await ready();
  await clock('Monday start','08:00');
  await clock('Special date 1',tuesday);
  check('Keyboard access via Settings, invalid hours, Cancel, special hours, SQL persistence and duplicate request');

  // Leave an editor open while another authenticated request commits a change.
  await fill('Monday start','07:00');
  const concurrent=structuredClone(writes[0]);
  concurrent.revision=business.revision;
  concurrent.idempotencyKey=randomUUID();
  concurrent.schedule.windows[0].endMinute=1170;
  await api(concurrent);
  await button('Save schedule').click();
  await button('Reload schedule').waitFor();
  await noSuccess();
  assert.ok(trace.some(([method,path,status])=>method==='POST'&&path==='/api/owner-calendar'&&status===409));
  // The disabled editor still shows the rejected edit until the reload finishes.
  const [reload]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/owner-calendar'),
    button('Reload schedule').click(),
  ]);
  assert.equal(reload.status(),200);
  await field('Schedule for').and(page.locator('select:enabled')).waitFor();
  await clock('Monday start','08:00');
  await clock('Monday end','19:30');
  check('Stale edit rejected and recovery reads the concurrent revision');

  await fill('Monday end','19:00');
  faults.block=true;
  await button('Save schedule').click();
  await noSuccess();
  assert.equal(faults.blockCount,1);
  assert.equal((await api()).revision,2);
  await page.reload();
  await ready();
  await clock('Monday end','19:30');
  await fill('Monday end','19:15');
  faults.wrongScope=true;
  await button('Save schedule').click();
  await noSuccess();
  assert.equal(faults.scopeCount,1);
  assert.equal((await api()).revision,3);
  await page.reload();
  await ready();
  await clock('Monday end','19:15');
  await fill('Monday end','19:00');
  faults.drop=true;
  const reconciled=await save();
  assert.equal(faults.dropCount,1);
  assert.equal(reconciled.revision,4);
  assert.deepEqual(reconciled.schedules,business.schedules);
  faults.read=true;
  await page.goto(owner.ownerOrigin+'/settings/availability');
  await button('Retry').waitFor();
  assert.equal(await button('Save schedule').count(),0);
  faults.read=false;
  await button('Retry').click();
  await ready();
  await clock('Monday end','19:00');
  check('Failed request, mismatched readback, lost acknowledgment and offline deep link recover without duplicate writes');

  await scope(detailing.id);
  await clock('Lead time (minutes)',30);
  await clock('Booking horizon (days)',14);
  await clock('Slot interval (minutes)',30);
  await fill('Capacity',1);
  await fill('Setup (minutes)',5);
  await fill('Cleanup (minutes)',10);
  await fill('Travel (minutes)',5);
  await inspect('offering-policy');
  const state=await save();
  const policy={leadTimeMinutes:30,horizonDays:14,slotIntervalMinutes:30,capacity:1,prepMinutes:5,cleanupMinutes:10,travelMinutes:5};
  assert.deepEqual(state.schedules.find(s=>s.targetId===detailing.id),{scope:'service',targetId:detailing.id,windows:[],special:[],policy});
  assert.deepEqual(await sql('select capacity,prep_minutes,cleanup_minutes,travel_minutes from public.owner_calendar_scopes where tenant_id=$1 and target_id=$2',[detailing.id]),
    [{capacity:1,prep_minutes:5,cleanup_minutes:10,travel_minutes:5}]);
  assert.deepEqual(await sql('select lead_time_minutes,horizon_days,slot_interval_minutes from public.scheduling_policies where tenant_id=$1 and service_id=$2',[detailing.id]),
    [{lead_time_minutes:30,horizon_days:14,slot_interval_minutes:30}]);
  await scope(consult.id);
  await fill('Capacity',1);
  await save();
  await checkSlot(monday,'11:00',true);
  await checkSlot(monday,'08:00',false);
  await checkSlot(tuesday,'11:00',true);
  check('Wave 2 defaults and Wave 3 binding persist. Availability covers full setup, travel and cleanup in Aruba time');
  await scope(primary.id);
  await field('Monday').check();
  await fill('Monday start','08:30');
  await fill('Monday end','18:00');
  await button('Add special date').click();
  await fill('Special date 1',tuesday);
  await fill('Special start 1','10:00');
  await fill('Special end 1','14:00');
  const resource=await save();
  assert.deepEqual(resource.schedules.find(s=>s.targetId===primary.id),
    {scope:'resource',targetId:primary.id,windows:[{weekday:1,startMinute:510,endMinute:1080}],special:expected.special,policy:null});
  await checkSlot(monday,'08:30',false);
  await checkSlot(monday,'09:00',true);
  faults.probe=true;
  await button('Check availability').click();
  await page.getByRole('heading',{name:'Could not verify',exact:true}).waitFor();
  assert.equal(faults.probe,false);
  assert.equal(await page.getByRole('heading',{name:/^(?:Available|Not available)$/}).count(),0);
  await checkSlot(tuesday,'11:00',true);
  check('Bay hours narrow the business window, and a failed check gives no false result before recovery');
  await fill('Starts',local(tuesday,'15:00'));
  await fill('Ends',local(tuesday,'13:00'));
  await fill('Reason','Invalid closure');
  assert.ok(await button('Save schedule').isDisabled());
  await button('Add block').click();
  await noSuccess();
  await button('Cancel block').click();
  await clock('Starts','');
  await clock('Reason','');
  assert.ok(await field('Schedule for').isEnabled());
  assert.deepEqual((await api()).blocks,[]);
  check('Invalid closure rejected. Dirty hours and block edits cannot overwrite each other');
  const block=async(target,kind,date,start,end,label)=>{
    await select('Block for',target);
    await select('Block type',kind);
    await fill('Starts',local(date,start));
    await fill('Ends',local(date,end));
    await fill('Reason',label);
    const current=await save('Add block');
    const row=current.blocks.find(b=>b.label===label);
    assert.equal(row.kind,kind);
    assert.equal(instant(row.start),utc(date,start));
    assert.equal(instant(row.end),utc(date,end));
    assert.equal(row.targetId,target==='business'?null:target);
    return row;
  };
  const closure=await block('business','closure',tuesday,'10:00','14:00','Staff meeting');
  await checkSlot(tuesday,'11:00',false);
  const article=page.getByRole('article').filter({hasText:closure.label});
  await button('Remove block',article).click();
  await article.waitFor({state:'detached'});
  assert.deepEqual((await api()).blocks,[]);
  await checkSlot(tuesday,'11:00',true);
  const maintenance=await block(primary.id,'maintenance',monday,'15:00','17:00','Bay cleaning');
  await checkSlot(monday,'15:30',false);
  await checkSlot(monday,'13:30',false);
  await checkSlot(monday,'13:00',true);
  await inspect('resource-block');
  const dbBlocks=await sql('select id,target_id,starts_at,ends_at from public.owner_calendar_blocks where tenant_id=$1');
  assert.deepEqual(dbBlocks,[{id:maintenance.id,target_id:primary.id,starts_at:new Date(utc(monday,'15:00')),ends_at:new Date(utc(monday,'17:00'))}]);
  check('Closure and removal, maintenance denial including cleanup overlap, and direct database reconciliation');
  const before=await api();
  const denied={...writes.at(-1),revision:before.revision,idempotencyKey:randomUUID()};
  for(const user of [null,staff,foreign]){
    const expected=user?403:401;
    await api(undefined,user,expected);
    await api(denied,user,expected);
  }
  assert.equal((await api()).revision,before.revision);
  check('Anonymous, staff and foreign tenants denied calendar reads and edits');
  // Pace the second section through the same HTTP limiter as the Portal.
  await new Promise<void>(ok=>setTimeout(ok,Math.max(0,started+65000-Date.now())));
  const occupancy=await seedOccupancy(pool,owner,catalog);
  await checkSlot(monday,'11:00',false);
  await checkSlot(monday,'13:00',true);
  await calendarViews({...actions,checkSlot,maintenance,occupancy});
}

async function calendarViews(actions){
  const {page,button,link,field,select,fill,inspect,check,api,owner,catalog,maintenance,occupancy,relogin,keys}=actions;
  const {monday,tuesday,primary,secondary,detailing,consult}=catalog;
  const state=await api();
  const event=(kind,label)=>page.getByRole('button',{name:new RegExp('^'+kind+'\\s+(?:·\\s+)?'+label+'\\b','i')});
  const target=(data,kind)=>state.events.find(e=>e.kind===kind&&e.bookingId===data.bookingId&&!e.resourceId);
  for(const [kind,data] of Object.entries(occupancy)){
    const stored=target(data,kind);
    assert.equal(stored.serviceId,data.serviceId);
    assert.equal(instant(stored.start),data.start);
    assert.equal(instant(stored.end),data.end);
  }
  const bayUse=state.events.find(e=>e.resourceId===primary.id&&e.bookingId===occupancy.held.bookingId);
  assert.equal(instant(bayUse.start),utc(monday,'10:50'));
  assert.equal(instant(bayUse.end),utc(monday,'12:45'));
  check('Confirmed, held and cancelled bookings reconcile with payment, capacity and resource occupancy');
  await link('Calendar',page.getByRole('navigation',{name:'Portal sections'})).click();
  await field('Calendar date').waitFor();
  await fill('Calendar date',monday);
  const confirmed=event('Confirmed',consult.name);
  const held=event('Held',detailing.name);
  const cancelled=event('Cancelled',detailing.name);
  const cleaning=event('Maintenance',maintenance.label);
  const occupancyRow=event('Held',primary.name);
  const accessibleTime=async row=>(await row.getAttribute('aria-label'))??await row.innerText();
  const all=async()=>{
    for(const row of [confirmed,held,cancelled,cleaning,occupancyRow])await row.waitFor();
    assert.equal(await page.locator('button[data-calendar-event-id]').count(),5);
    assert.match(await accessibleTime(confirmed),/9:00 AM.*10:00 AM/);
    assert.match(await accessibleTime(held),/11:00 AM.*12:30 PM/);
    assert.match(await accessibleTime(occupancyRow),/10:50 AM.*12:45 PM/);
    assert.match(await accessibleTime(cancelled),/1:00 PM.*2:30 PM/);
    assert.match(await accessibleTime(cleaning),/3:00 PM.*5:00 PM/);
  };
  await all();
  await inspect('day-view');
  await keys(confirmed);
  const dialog=page.getByRole('complementary',{name:'Selected reservation'});
  await dialog.waitFor();
  assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
  assert.ok((await dialog.innerText()).includes('Booking ID'));
  assert.ok((await dialog.innerText()).includes(occupancy.confirmed.bookingId));
  await inspect('event-detail');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  await confirmed.waitFor();
  assert.equal(await confirmed.evaluate(el=>el===document.activeElement),true);
  await page.setViewportSize({width:390,height:790});
  await cancelled.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/no longer occupies capacity/i);
  assert.ok((await dialog.innerText()).includes(occupancy.cancelled.bookingId));
  await button('Close',dialog).click();
  await dialog.waitFor({state:'detached'});
  await page.waitForFunction(el=>el===document.activeElement,await cancelled.elementHandle(),{timeout:2000});
  await occupancyRow.click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/North bay/);
  assert.ok((await dialog.innerText()).includes(occupancy.held.bookingId));
  await button('Close',dialog).click();
  await page.setViewportSize({width:1280,height:950});
  check('Day view and keyboard inspector expose the right booking ID, timezone and occupied interval and restore focus');
  await button('Week').click();
  await page.getByRole('heading',{name:/^Week of /}).waitFor();
  await all();
  await inspect('week-view');
  assert.equal(await page.getByRole('group',{name:'Schedule grid'}).getByRole('heading',{level:3}).count(),7);
  await occupancyRow.click();
  await dialog.waitFor();
  await select('Resource filter',primary.id);
  await page.reload();
  await occupancyRow.waitFor();
  await cleaning.waitFor();
  assert.equal(await field('Resource filter').inputValue(),primary.id);
  assert.equal(await confirmed.count(),0);
  await occupancyRow.click();
  await dialog.waitFor();
  await select('Resource filter',secondary.id);
  await dialog.waitFor({state:'detached'});
  await page.getByText('No recorded events for this period. Empty time still requires an availability check.',{exact:true}).waitFor();
  assert.equal(await page.locator('button[data-calendar-event-id]').count(),0);
  await page.goBack();
  await occupancyRow.waitFor();
  await page.goForward();
  await occupancyRow.waitFor({state:'detached'});
  await select('Resource filter','');
  await all();
  await button('Day').click();
  await page.locator('button[aria-pressed=true]').filter({hasText:'Day'}).waitFor();
  await button('Next').click();
  await page.getByText('No recorded events for this period. Empty time still requires an availability check.',{exact:true}).waitFor();
  assert.equal(await field('Calendar date').inputValue(),tuesday);
  await button('Previous').click();
  await all();
  await button('Today').click();
  await page.getByText('No recorded events for this period. Empty time still requires an availability check.',{exact:true}).waitFor();
  assert.notEqual(await field('Calendar date').inputValue(),monday);
  await page.goto(owner.ownerOrigin+'/calendar?date='+monday);
  await all();
  await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/api/owner-calendar'&&r.request().method()==='GET'),
    button('Refresh calendar').click(),
  ]);
  await all();
  await cleaning.click();
  await link('Availability settings',dialog).click();
  await field('Schedule for').waitFor();
  await page.getByRole('article').filter({hasText:maintenance.label}).waitFor();
  check('Day and week navigation, resource filters, direct date, refresh, empty days and block details');
  await page.goto(owner.ownerOrigin+'/calendar?date=2026-99-99');
  await link('Return to today').click();
  await field('Calendar date').waitFor();
  await relogin();
  await link('Bookings',page.getByRole('navigation',{name:'Portal sections'})).click();
  await link('Calendar',page.getByRole('navigation',{name:'Portal sections'})).click();
  await fill('Calendar date',monday);
  await all();
  check('Invalid date recovery and new sign-in through Bookings restore the saved calendar');
  // Follow the real booking operation. No UI movement or direct state edit.
  const checkConsult=async available=>{
    await select('Check offering',consult.id);
    await fill('Start time',local(monday,'09:00'));
    await button('Check availability').click();
    await page.getByRole('heading',{name:available?'Available':'Not available',exact:true}).waitFor();
  };
  await checkConsult(false);
  await confirmed.click();
  await link('Open booking',dialog).click();
  await page.getByRole('heading',{name:'Booking '+occupancy.confirmed.reference,exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/bookings/'+occupancy.confirmed.bookingId);
  page.once('dialog',prompt=>prompt.accept());
  const [cancel]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/bookings/cancel'),
    button('Cancel booking').click(),
  ]);
  assert.equal(cancel.status(),200);
  const receipt=(await cancel.json()).data;
  assert.equal(receipt.bookingId,occupancy.confirmed.bookingId);
  assert.equal(receipt.refundIssued,false);
  assert.equal(receipt.paymentState,'succeeded');
  await page.getByText('Status: cancelled',{exact:true}).waitFor();
  await page.goBack();
  await page.reload();
  await event('Cancelled',consult.name).waitFor();
  assert.equal(await confirmed.count(),0);
  await checkConsult(true);
  const row=await actions.pool.query('select b.state,p.state as payment from public.bookings b join public.payments p '+
    'on p.id=b.payment_id and p.tenant_id=b.tenant_id where b.tenant_id=$1 and b.id=$2',[owner.tenant,occupancy.confirmed.bookingId]);
  assert.deepEqual(row.rows,[{state:'cancelled',payment:'succeeded'}]);
  check('Open booking, supported cancellation, refreshed event, released slot and unchanged successful payment');
}
