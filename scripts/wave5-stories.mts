import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {checkLocation,journeyControls} from './wave5-controls.mts';
import {pinned} from './wave5-reconciliation.mts';

const mobile='Where should we park?';
const first='Choose your detail',second='Build your detailing visit';
const headings=async(page,labels)=>{
  const visible=await page.getByTestId('journey-surface').locator('h3').allTextContents();
  for(const label of labels)assert.ok(visible.includes(label),'Missing customer step '+label);
};
const failed=async page=>{
  await page.getByRole('alert').first().waitFor();
  assert.equal(await page.getByText(/^(?:Draft saved|Journey published) and verified\.$/).count(),0);
};
const kinds=contract=>contract.steps.map(s=>s.kind);
const terminal=['quote','hold','name','email','phone','question','review','payment','confirmation'];

export async function detailingJourney(actions){
  const {auto,rental,staff,catalog,page,api,session,keys,check,inspect,guestPage,pace,signOutIn,
    faults,trace,writes,revoke}=actions;
  const service=catalog.detail;
  const ui=journeyControls(actions,page,auto,service);
  const {button,field,link,title,edit,read,validate,publish,save,custom,label,row}=ui;
  // The composer's own tabs, located as wave5-controls does. (`tab` below is the second browser tab.)
  const composerTab=name=>page.getByRole('tab',{name,exact:true});
  await keys(link('Booking Journey'));
  await ui.ready();
  assert.ok(actions.assetRequests.some(path=>/OwnerJourneyPage-/.test(path)));
  assert.ok(!actions.assetRequests.some(path=>/OwnerInventoryPage-/.test(path)));
  check('Cold authenticated dashboard defers editor assets; Journey loads composer on demand only');
  const [refreshed]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/owner-journey'),
    button('Refresh').click(),
  ]);
  assert.equal(refreshed.status(),200);
  await ui.ready();
  assert.equal((await read()).revision,0);
  await inspect('auto-overview');
  // Verify the actual download, strict same-offering upload, server validation,
  // protected operation rejection and direct authoring before any saved mutation.
  await page.getByText('Import or export journey JSON',{exact:true}).click();
  await inspect('auto-file-controls');
  const imported=field('Import journey JSON');
  const downloadPromise=page.waitForEvent('download');
  await button('Export journey JSON').click();
  const archive=await downloadPromise;
  const original=JSON.parse(await readFile(await archive.path(),'utf8'));
  assert.equal(original.serviceId,service.id);
  assert.deepEqual(original.steps.map(s=>s.kind),['service','package','vehicle','addons','location','mobile_address','availability','quote','hold','name','email','phone','review','payment','confirmation']);
  const upload=async doc=>imported.setInputFiles({name:'journey.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
  await upload({...original,serviceId:rental.tenant});
  await page.getByText(/This journey belongs to a different offering/).waitFor();
  await upload({...original,steps:original.steps.filter(s=>s.kind!=='payment')});
  await page.getByText(/Import rejected by journey validation/).waitFor();
  assert.equal((await read()).draft,null);
  const template={format:'booking-lumin/steps-v1',mode:service.mode,
    steps:[{...original.steps[0],label:'Custom label from preview'}]};
  await upload({...template,mode:'SCHEDULED_CAPACITY'});
  await page.getByText(/Choose an offering that matches/).waitFor();
  const [verified]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/owner-journey/validate'),
    upload(template),
  ]);
  assert.equal(verified.status(),200);
  assert.equal(verified.request().postDataJSON().serviceId,service.id);
  await ui.message('Imported journey validated. Review it, then Save draft to store your changes.');
  assert.equal(await title.inputValue(),'Custom label from preview');
  assert.equal((await read()).draft,null);
  await ui.settingsAction('Discard changes');
  assert.equal(await title.inputValue(),service.name);
  if(!await imported.isVisible())await page.getByText('Import or export journey JSON',{exact:true}).click();
  check('Preview template uses the real offering ID, rejects a different mode, and requires server validation without a write');
  const replacement={...original,steps:original.steps.map(s=>s.kind==='service'?{...s,label:'Imported booking journey'}:s)};
  await upload(replacement);
  await ui.message('Imported journey validated. Review it, then Save draft to store your changes.');
  assert.equal(await title.inputValue(),'Imported booking journey');
  assert.equal(await imported.isDisabled(),true);
  await ui.settingsAction('Discard changes');
  assert.equal(await title.inputValue(),service.name);
  await button('Add question').click();
  const directQuestion=page.locator('[data-selected-step^="custom_"]');
  await label(directQuestion).fill('Direct question from builder');
  assert.equal(await custom.count(),1);
  await ui.settingsAction('Discard changes');
  assert.equal(await custom.count(),0);
  assert.equal(writes.length,0);
  check('A · Real JSON download, wrong-offering and protected-step rejection, server-validated import, direct authoring, and discard without a write');
  const canvas=page.getByRole('region',{name:'Journey canvas'});
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:950});
    const canvasPane=button('Canvas');
    if(await canvasPane.isVisible())await canvasPane.click();
    await canvas.waitFor();
    await button('Zoom in',canvas).click();
    await canvas.getByText('125%',{exact:true}).waitFor();
    await button('Reset zoom',canvas).click();
    assert.equal(await button('Reset zoom',canvas).isDisabled(),true);
    await canvas.getByText('Minimap',{exact:true}).click();
    const jump=canvas.getByRole('button',{name:/^Jump to step /}).last();
    const target=(await jump.getAttribute('aria-label')).split(': ').slice(1).join(': ');
    await jump.click();
    const focused=canvas.getByRole('region',{name:'Scrollable booking flow'}).locator('button[aria-current=true]');
    assert.ok((await focused.innerText()).includes(target));
    assert.equal(await focused.evaluate(el=>el===document.activeElement),true);
    assert.ok(await canvas.getByRole('region',{name:'Scrollable booking flow'}).evaluate(el=>el.scrollTop>0));
    if(await button('Inspector').isVisible())await button('Inspector').click();
    assert.equal(await field('Label',page.getByRole('region',{name:'Step inspector'})).inputValue(),target);
  }
  await page.setViewportSize({width:1280,height:950});
  assert.equal(writes.length,0);
  check('A · Desktop and mobile canvas zoom, minimap scroll, focus and inspector selection do not mutate the draft');
  // The map was previously left on step one if a different step was
  // selected while the canvas was hidden. Check the actual node bounds.
  const revealed=async()=>{
    await page.waitForFunction(()=>{
      const scroller=document.querySelector('.jc-canvas'),node=scroller?.querySelector('[aria-current=true]');
      if(!node||!scroller)return false;
      const outer=scroller.getBoundingClientRect(),inner=node.getBoundingClientRect();
      return inner.height>0&&inner.top>=outer.top-1&&inner.bottom<=outer.bottom+1;
    });
  };
  await page.setViewportSize({width:390,height:810});
  for(const key of ['service','confirmation','service','payment']){
    const selected=await ui.selectStep(row(key));
    const name=await label(selected).inputValue();
    await button('Canvas').click();
    await revealed();
    assert.equal(await page.locator('.jc-node[aria-current=true] strong').innerText(),name);
  }
  await button('Zoom in',canvas).click();await revealed();
  await button('Reset zoom',canvas).click();await revealed();
  await ui.selectStep(row('confirmation'));
  await page.setViewportSize({width:1440,height:920});await revealed();
  assert.equal(await page.locator('.jc-node[aria-current=true] strong').innerText(),'Confirmation');
  await page.setViewportSize({width:1280,height:950});
  await edit();
  const inspector=page.getByRole('region',{name:'Step inspector'});
  const details=async name=>inspector.locator('summary').filter({hasText:name}).click();
  await details('Pricing effects');await details('Resources');
  assert.match(await inspector.innerText(),/Package price · USD\s*150\.00/);
  assert.match(await inspector.innerText(),/North bay/);
  assert.match(await inspector.innerText(),/Palm Beach/);
  await ui.selectStep(row('vehicle'));
  assert.match(await inspector.innerText(),/SUV · 1\.25×/);
  await ui.selectStep(row('addons'));
  assert.match(await inspector.innerText(),/Paint Protection · USD\s*40\.00/);
  await inspect('linked-inspector');
  await details('Pricing effects');await details('Resources');
  assert.equal(writes.length,0);
  check('A · Hidden canvas reveals the selected node on return, zoom and resize. Inspector displays actual offering price, vehicle rate, add-on and bay');
  await edit();
  for(const core of ['availability','quote','hold','payment','confirmation']){
    assert.equal(await button('Remove',await ui.selectStep(row(core))).count(),0);
    assert.equal(await button('Move up',await ui.selectStep(row(core))).count(),0);
  }
  await edit();
  await title.fill('Discard this label');
  assert.equal(await field('Offering').isDisabled(),true);
  // The single "Back to overview" gate is gone. While the draft is dirty, check each control it used to protect.
  assert.equal(await button('Refresh').isDisabled(),true);
  // Nothing is published yet, so Rollback is not rendered in this state; its dirty guard is checked below, once two
  // versions exist. Wave 5 builds without VITE_WEBSITE_ADAPTATION_STAGING, so "Website & installation" is never
  // rendered in this suite. Its dirty guard is covered by OwnerJourneyPage.test.tsx ("keeps Rollback, Refresh and
  // Website & installation unusable while the draft has unsaved changes"). If this build ever includes it, check
  // that guard here as well.
  assert.equal(await button('Website & installation').count(),0,'Website & installation is not part of the Wave 5 build');
  await composerTab('Version History').click();
  await page.getByText('No published versions yet.',{exact:true}).waitFor();
  assert.equal(await button('Rollback').count(),0);
  await composerTab('Journey Builder').click();
  await title.waitFor();
  assert.equal(await title.inputValue(),'Discard this label');
  await link('Services').click();
  await page.waitForURL(url=>url.pathname==='/services');
  // History can update before React commits the route. Verify a real
  // departure from the editor before testing restoration on Back.
  await page.getByRole('heading',{level:1,name:'Services',exact:true}).waitFor();
  await title.waitFor({state:'detached'});
  await page.goBack();
  await ui.message('Unsaved changes restored in this tab.');
  assert.equal(await title.inputValue(),'Discard this label');
  assert.equal((await read()).revision,0);
  check('A · Unsaved edits survive in-app navigation without an implicit save');
  await ui.settingsAction('Discard changes');
  assert.equal(await title.inputValue(),service.name);
  await title.fill(first);
  await field('Required',await ui.selectStep(row('phone'))).check();
  const added=await ui.add('question');
  const question=custom.first();
  assert.equal(await label(added).getAttribute('aria-invalid'),'true');
  if(await button('Save draft').isEnabled())await button('Save draft').click();
  assert.equal(writes.length,0);
  await label(await ui.selectStep(question)).fill(mobile);
  await field('Required',await ui.selectStep(question)).check();
  await field('Show when',await ui.selectStep(question)).selectOption('mobile');
  // Narrow conditional branches at 150% used to wrap a single long question
  // across more than three screens, hiding the icon and adjacent controls.
  const fullQuestion='Where should we meet you? '.repeat(8).slice(0,200).trimEnd().padEnd(200,'?');
  await label(await ui.selectStep(question)).fill(fullQuestion);
  await page.setViewportSize({width:320,height:850});
  await button('Canvas').click();
  await button('Zoom in',canvas).click();
  await button('Zoom in',canvas).click();
  await canvas.getByText('150%',{exact:true}).waitFor();
  await revealed();
  const currentNode=page.locator('.jc-node[aria-current=true]');
  assert.equal(await currentNode.locator('strong').textContent(),fullQuestion);
  assert.equal(await canvas.getByRole('button',{name:fullQuestion}).count(),1);
  assert.ok(await currentNode.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&
    document.documentElement.scrollWidth<=window.innerWidth+1));
  await button('Reset zoom',canvas).click();
  await currentNode.click();
  assert.equal(await label(inspector).inputValue(),fullQuestion);
  await label(inspector).fill(mobile);
  assert.equal(await label(inspector).inputValue(),mobile);
  await page.setViewportSize({width:1280,height:950});
  assert.equal(writes.length,0);
  check('A · Maximum-length conditional question fits the 320px map at 150% zoom with its full accessible name and editable inspector text');
  await label(await ui.add('note')).fill('Bring your keys');
  await button('Move up',await ui.selectStep(custom.last())).click();
  assert.equal(await label(await ui.selectStep(custom.first())).inputValue(),'Bring your keys');
  await button('Move down',await ui.selectStep(custom.first())).click();
  assert.equal(await label(await ui.selectStep(custom.first())).inputValue(),mobile);
  await button('Remove',await ui.selectStep(custom.last())).click();
  assert.equal(await custom.count(),1);
  await edit();
  faults.validation=true;
  await button('Test Journey').click();
  await failed(page);
  assert.equal(await title.inputValue(),first);
  assert.equal(await button('Test Journey').isEnabled(),true);
  assert.equal(writes.length,0);
  await validate();
  check('A · Interrupted validation keeps edits and can be retried without a save');
  await ui.selectStep(row('vehicle'));
  await details('Validation rules');
  const checks=inspector.locator('.jc-rule-details');
  assert.match(await checks.innerText(),/Sedan · SUV/);
  assert.match(await checks.innerText(),/Review selection/);
  assert.match(await checks.innerText(),/invalid choice/);
  await details('Validation rules');
  await edit();
  await inspect('auto-editor');
  const initial=await save();
  assert.equal(initial.revision,1);
  assert.equal(initial.versions.length,0);
  assert.equal(initial.draft.steps.find(s=>s.kind==='phone').required,true);
  assert.deepEqual(initial.draft.steps.find(s=>s.kind==='question').condition,{field:'location',op:'eq',value:'mobile'});
  assert.deepEqual(await api(auto,service,writes[0]),initial);
  await page.reload();
  await ui.ready();
  await edit();
  assert.equal(await title.inputValue(),first);
  assert.equal(await label(await ui.selectStep(question)).inputValue(),mobile);
  assert.equal(await field('Show when',await ui.selectStep(question)).inputValue(),'mobile');
  assert.ok(await field('Required',await ui.selectStep(question)).isChecked());
  await ui.settingsAction('Use profile defaults');
  assert.equal(await title.inputValue(),service.name);
  assert.equal(await custom.count(),0);
  await ui.settingsAction('Discard changes');
  assert.equal(await title.inputValue(),first);
  assert.equal(await label(await ui.selectStep(question)).inputValue(),mobile);
  assert.equal(writes.length,1);
  const validated=await validate();
  assert.deepEqual(kinds(validated.contract),['service','package','vehicle','addons','location','mobile_address','availability',...terminal]);
  await button('Preview').click();
  await page.getByTestId('journey-surface').waitFor();
  for(const mode of ['Mobile','Tablet','Desktop']){
    await button(mode).click();
    await checkLocation(page,mobile);
    await headings(page,[first,'Add-ons','Review your quote','Reserve your selection','Confirmation']);
  }
  await inspect('auto-preview');
  await button('Close preview').click();
  check('A · Protected core order, custom add/move/remove, required phone, idempotent save, reload, validated contract and responsive preview');
  await publish({cancel:true,layout:'publish-dialog'});
  const versionOne=await publish();
  assert.deepEqual(versionOne.versions[0].contract,validated.contract);
  await button('View published version').click();
  await checkLocation(page,mobile);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  const older=await ui.open(versionOne);
  await checkLocation(older.tab,mobile);
  await older.tab.getByLabel('Paint Protection',{exact:true}).check();
  await inspect('auto-installation',older.tab);
  check('A · Explicit publication, install link, mobile-only fields and answer clearing on the same built Checkout');
  await pace(45);
  // Same owner, independent tab, same starting revision. Keep the first tab
  // dirty and require the server to reject its obsolete save.
  await edit();
  await title.fill('Stale tab');
  // Duplicate the signed-in tab through the browser. Starting an unrelated
  // new login intentionally clears the first tab via the auth broadcast.
  const [other]=await Promise.all([page.waitForEvent('popup'),page.evaluate(()=>{window.open(location.href,'_blank');})]);
  const tab=journeyControls(actions,other,auto,service);
  await tab.ready();
  await tab.edit();
  await tab.title.fill(second);
  const secondDraft=await tab.save();
  await button('Save draft').click();
  await button('Reload journey').waitFor();
  await failed(page);
  assert.ok(trace.some(([method,path,status])=>method==='POST'&&path==='/api/owner-journey'&&status===409));
  assert.deepEqual(await read(),secondDraft);
  await button('Reload journey').click();
  await ui.ready();
  await edit();
  assert.equal(await title.inputValue(),second);
  await other.close();
  check('D · Competing owner tabs cannot overwrite a newer draft');
  await title.fill('Unsent edit');
  faults.block=true;
  await button('Save draft').click();
  await failed(page);
  assert.equal(faults.blockCount,1);
  assert.deepEqual(await read(),secondDraft);
  await page.reload();
  await ui.ready();
  await edit();
  await title.fill('Incorrect response');
  faults.wrongScope=true;
  await button('Save draft').click();
  await failed(page);
  assert.equal(faults.scopeCount,1);
  assert.equal((await read()).revision,secondDraft.revision+1);
  faults.read=true;
  await page.reload();
  await button('Retry').first().waitFor();
  assert.equal(await button('Save draft').count(),0);
  faults.read=false;
  await button('Retry').first().click();
  await ui.ready();
  await edit();
  assert.equal(await title.inputValue(),'Incorrect response');
  await title.fill(second);
  faults.drop=true;
  const recovered=await save();
  assert.equal(faults.dropCount,1);
  assert.equal(recovered.revision,secondDraft.revision+2);
  assert.equal(recovered.activeVersionId,versionOne.activeVersionId);
  check('D · Blocked POST, mismatched readback, failed GET and lost acknowledgement recover safely');
  await validate();
  faults.drop=true;
  const versionTwo=await publish();
  assert.equal(faults.dropCount,2);
  assert.notEqual(versionOne.activeVersionId,versionTwo.activeVersionId);
  assert.deepEqual(await api(auto,service,writes.at(-1)),versionTwo);
  const current=await ui.open(versionTwo);
  await headings(current.tab,[second]);
  await older.tab.reload();
  await pinned(actions,older.tab,versionOne,older.session);
  await headings(older.tab,[first]);
  await publish({rollback:versionOne.activeVersionId,cancel:true});
  const rollback=await publish({rollback:versionOne.activeVersionId,layout:'rollback-dialog'});
  assert.deepEqual(rollback.draft,versionTwo.draft);
  await current.tab.reload();
  await pinned(actions,current.tab,versionTwo,current.session);
  await headings(current.tab,[second]);
  const fresh=await guestPage(current.tab.url());
  await pinned(actions,fresh,rollback);
  await headings(fresh,[first]);
  faults.customer=true;
  await current.tab.reload();
  await current.tab.getByRole('alert').waitFor();
  assert.equal(faults.customer,false);
  assert.equal(await current.tab.getByTestId('journey-surface').count(),0);
  await actions.button('Retry',current.tab).click();
  await pinned(actions,current.tab,versionTwo,current.session);
  const revoked=await actions.pool.query(
    'update public.owner_journey_sessions set revoked=true where tenant_id=$1 and version_id=$2 and token_hash=$3',
    [auto.tenant,versionTwo.activeVersionId,createHash('sha256').update(current.session.token).digest('hex')]);
  assert.equal(revoked.rowCount,1);
  await current.tab.reload();
  await current.tab.getByRole('alert').waitFor();
  assert.equal(await current.tab.getByTestId('journey-surface').count(),0);
  await actions.button('Start with the latest version',current.tab).click();
  await pinned(actions,current.tab,rollback);
  await headings(current.tab,[first]);
  check('D · Lost customer response resumes the pinned session and revocation requires explicit restart');
  await signOutIn(page,auto);
  const unready=journeyControls(actions,page,auto,catalog.incomplete);
  await unready.direct();
  const invalid=await unready.validate();
  assert.ok(invalid.issues.length);
  assert.equal(invalid.contract,null);
  await page.getByRole('alert').first().waitFor();
  assert.equal(await button('Publish').isDisabled(),true);
  assert.equal((await unready.read()).revision,0);
  check('E · Missing service schedule blocks validation and publication');
  await ui.direct();
  assert.deepEqual(await read(),rollback);
  await edit();
  assert.equal(await title.inputValue(),second);
  check('D · Immutable versions, publication replay, rollback, fresh sign-in, pinned old and new sessions with unchanged expiry');
  await pace(42);
  const request={...writes[0],revision:rollback.revision,idempotencyKey:randomUUID()};
  for(const identity of [null,staff,rental]){
    const expected=identity?403:401;
    await api(auto,service,undefined,identity,expected);
    await api(auto,service,request,identity,expected);
  }
  await api(auto,service,request,auto,403,'https://other.example.test');
  await api(auto,catalog.vehicle,undefined,auto,404);
  for(const change of [{price:1},{tenantId:rental.tenant},{role:'BUSINESS_OWNER'}]){
    await api(auto,service,{...request,...change},auto,400);
  }
  for(const kind of ['availability','quote','hold','payment','confirmation']){
    const document=structuredClone(request.document);
    document.steps=document.steps.filter(s=>s.kind!==kind);
    await api(auto,service,{...request,document},auto,400);
  }
  await api(auto,service,{...request,inventoryRevision:request.inventoryRevision-1},auto,409);
  await api(auto,service,{...request,calendarRevision:request.calendarRevision-1},auto,409);
  await session({installationId:rollback.installationId,token:null},403,'https://other.example.test');
  await session({installationId:rollback.installationId,token:'0'.repeat(64)},403);
  await session({installationId:randomUUID(),token:older.session.token},403);
  await session({installationId:rollback.installationId,token:null,price:1},400);
  await session({installationId:rollback.installationId,token:null,versionId:versionTwo.activeVersionId},400);
  assert.deepEqual(await read(),rollback);
  check('E · Anonymous, other owner, staff, foreign origin and forged callbacks denied. Protected steps, inventory and schedule guards enforced');
  await title.fill('Revoked owner');
  // Two versions are published and the first is current again. With the other version selected, the unsaved
  // edit is the only thing holding Rollback back; Refresh is held the same way.
  assert.equal(await button('Refresh').isDisabled(),true);
  await composerTab('Version History').click();
  await field('Published version').selectOption(versionTwo.activeVersionId);
  assert.equal(await button('Rollback').isDisabled(),true);
  await composerTab('Journey Builder').click();
  await title.waitFor();
  assert.equal(await title.inputValue(),'Revoked owner');
  assert.equal(revoke(auto),true);
  await button('Save draft').click();
  await button('Sign in').waitFor();
  assert.ok(trace.some(([method,path,status])=>method==='POST'&&path==='/api/owner-journey'&&status===401));
  assert.equal(await title.count(),0);
  check('E · Expired authentication clears the current editor');
}

export async function profileJourneys(actions){
  const {ownerPage,rental,tour,catalog,check,inspect,pace,session}=actions;
  let firstSession;
  for(const [owner,service,expected,condition,title] of [
    [rental,catalog.vehicle,['service','pickup_location','pickup_date','return_date','category','availability','resource','addons','driver'],'category','Driver preference'],
    [tour,catalog.shared,['service','date','time','guests','availability','addons'],'guests','Group coordinator'],
    [tour,catalog.charter,['service','date','time','availability','guests','addons'],'guests','Private charter host'],
  ]){
    await pace(32);
    const page=await ownerPage(owner);
    const ui=journeyControls(actions,page,owner,service);
    await ui.direct();
    await page.setViewportSize({width:owner===rental?390:768,height:900});
    await ui.edit();
    const step=await ui.add('question');
    await ui.label(step).fill(title);
    await ui.field('Required',step).check();
    await ui.field('Show when',step).selectOption(condition);
    if(condition==='guests')await ui.field('More than',step).fill('5');
    const draft=await ui.save();
    const doc=draft.draft;
    if(owner===rental){
      assert.equal(await ui.button('Remove',await ui.selectStep(ui.row('availability'))).count(),0);
      const document={...doc,steps:doc.steps.filter(step=>step.kind!=='availability')};
      assert.equal(document.steps.length,doc.steps.length-1);
      await actions.api(owner,service,{serviceId:service.id,revision:draft.revision,inventoryRevision:draft.inventoryRevision,
        calendarRevision:draft.calendarRevision,action:'save',idempotencyKey:randomUUID(),document},owner,400);
      assert.deepEqual(await ui.read(),draft);
      check('B · Rental availability is fixed and removing it is rejected without changing the saved draft');
    }
    const {contract}=await ui.validate();
    assert.deepEqual(kinds(contract),[...expected,...terminal]);
    assert.deepEqual(doc.steps.find(s=>s.kind==='question').condition,condition==='category'
      ?{field:'category',op:'eq',value:catalog.category.id}:{field:'guests',op:'gt',value:5});
    await page.reload();
    await ui.ready();
    assert.deepEqual(await ui.read(),draft);
    const version=await ui.publish();
    const opened=await ui.open(version);
    const {tab}=opened;
    assert.deepEqual(opened.session.contract,contract);
    const view=tab.getByTestId('journey-surface');
    const question=view.getByLabel(title,{exact:true});
    if(owner===rental){
      firstSession=opened.session;
      assert.equal(await ui.field('Pickup location',view).inputValue(),owner.locationId);
      assert.equal(await ui.field('Category',view).inputValue(),catalog.category.id);
      await question.waitFor();
      await question.fill('Synthetic preference');
      await ui.field('Category',view).selectOption('');
      await question.waitFor({state:'hidden'});
      await ui.field('Category',view).selectOption(catalog.category.id);
      assert.equal(await question.inputValue(),'');
      await headings(tab,['Pickup date','Return date','Choose an available unit','Driver or renter name']);
      assert.equal(await view.locator('[data-field=resource] option').count(),0);
      assert.equal(await view.locator('[data-field=location],[data-field=guests]').count(),0);
      await inspect('rental-installation',tab);
      check('B · Rental pickup, dates, eligibility, category-based conditional question and downstream resource requirement');
    }else{
      assert.ok(firstSession);
      await session({installationId:version.installationId,token:firstSession.token},403);
      const count=ui.field('Guest count',view);
      assert.equal(await count.getAttribute('max'),String(service.capacity));
      assert.equal(contract.guestLimit,service.capacity);
      await count.fill('5');
      assert.equal(await question.count(),0);
      await count.fill('6');
      await question.fill('Synthetic coordinator');
      await count.fill('1');
      await question.waitFor({state:'hidden'});
      await count.fill('6');
      assert.equal(await question.inputValue(),'');
      await count.fill(String(service.capacity+1));
      assert.equal(await count.evaluate(el=>el.checkValidity()),false);
      await count.fill(String(service.capacity));
      assert.equal(await count.evaluate(el=>el.checkValidity()),true);
      assert.equal(await view.locator('[data-field=vehicle],[data-field=pickup_location]').count(),0);
      await inspect(service===catalog.shared?'shared-departure':'private-charter',tab);
      check('C · '+service.name+' publication, guest condition, limit, order and foreign installation token denial');
    }
    await tab.reload();
    await pinned(actions,tab,version,opened.session);
  }
}
