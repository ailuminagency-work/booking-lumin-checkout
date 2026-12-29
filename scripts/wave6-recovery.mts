import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {operationalSnapshot} from './wave6-fixtures.mts';
import {assertCustomerReadback} from './wave6-reconciliation.mts';

async function blocked(tab){
  await tab.getByRole('alert').first().waitFor();
  assert.equal(await tab.getByTestId('adapted-journey').count(),0);
  assert.equal(await tab.getByTestId('journey-surface').count(),0);
  assert.match(await tab.getByRole('alert').first().innerText(),/could not verify/i);
}

export async function failureStories(actions,ui,state,tab,snippet,original){
  const {sites,api,session,siteHost,guestPage,check,trace,pace,faults,staff,rental,pool,writes,signOutIn}=actions;
  const {page,site,open,field,read,button,message,refresh}=ui;
  const {owner,service}=site;
  const recover=async()=>{
    await button('Reload website').click();
    const toggle=actions.button('Website & installation',page);
    await toggle.or(field('Card radius')).first().waitFor();
    if(await toggle.isVisible())await toggle.click();
    await page.waitForFunction(()=>[...document.querySelectorAll('input[type="number"]')].some(
      el=>el.value==='27'&&el.closest('label')?.textContent?.includes('Card radius')&&!el.matches(':disabled')));
  };
  const slot=state.installation.siteId;
  const save=radius=>({serviceId:service.id,action:'save',revision:state.revision,
    idempotencyKey:randomUUID(),profile:{...state.profile,radius}});
  await pace(44);
  for(const identity of [null,staff,rental]){
    const status=identity?403:401;
    await api(owner,service,undefined,identity,status);
    await api(owner,service,save(27),identity,status);
  }
  const unsupported=save(27);
  await api(owner,service,{...unsupported,profile:{...unsupported.profile,price:10}},owner,400);
  await session({siteId:slot,price:1},400,site.origin);
  await session({siteId:slot},403,sites.fleet.origin);
  const foreign=await guestPage(siteHost.install(sites.fleet,snippet,'/unmatched'));
  await blocked(foreign);
  await foreign.close();
  assert.deepEqual(await read(),state);
  check('Owner-only writes, style-only fields and exact origin required on installed websites');

  // Commit a second writer with the same starting revision while the first
  // editor is left open. Its unsaved radius must not overwrite the winner.
  await field('Card radius').fill('28');
  const update=save(27);
  const newer=await api(owner,service,update);
  assert.equal(newer.health,'UNKNOWN');
  assert.deepEqual(await api(owner,service,update),newer);
  await button('Save style').click();
  await message('This configuration changed.');
  assert.ok(trace.some(([method,path,status])=>method==='POST'&&path==='/api/website-adaptation'&&status===409));
  assert.deepEqual(await read(),newer);
  await recover();
  check('Stale save rejected, acknowledged writer replayed once and authoritative revision restored');

  faults.read=true;
  await button('Refresh status').click();
  await message('Website settings are unavailable.');
  faults.read=false;
  assert.ok(await button('Save style').isDisabled());
  assert.equal(await field('Installation code').count(),0);
  await recover();
  faults.wrongScope=true;
  await button('Refresh status').click();
  await message('Website settings are unavailable.');
  assert.equal(faults.scopeCount,1);
  assert.equal(await field('Installation code').count(),0);
  await recover();
  assert.deepEqual(await read(),newer);
  check('Failed read and mismatched business reply lock the editor and suppress installation code until recovery');

  await field('Card radius').fill('23');
  faults.block=true;
  await button('Save style').click();
  await message('Save could not be verified.');
  assert.equal(faults.blockCount,1);
  assert.deepEqual(await read(),newer);
  await recover();
  siteHost.install(site,'<style>:root{--radius:24px}</style>'+snippet);
  await button('Analyze website').click();
  await message('Review the proposed style before saving.');
  assert.equal(await field('Card radius').inputValue(),'24');
  assert.deepEqual(await read(),newer);
  faults.drop=true;
  const styled=await ui.save();
  assert.equal(faults.dropCount,1);
  assert.equal(styled.installation.siteId,slot);
  assert.equal(styled.profile.radius,24);
  assert.equal(styled.health,'UNKNOWN');
  assert.equal(await ui.snippet(styled),snippet);
  assert.deepEqual(await api(owner,service,writes.at(-1)),styled);

  faults.customer=true;
  await tab.reload();
  await blocked(tab);
  assert.equal(faults.customer,false);
  await refresh('UNKNOWN');
  await tab.getByRole('button',{name:'Retry'}).click();
  await assertCustomerReadback(actions,site,tab,styled);
  await refresh('HEALTHY');
  assert.deepEqual(await operationalSnapshot(pool,site),original);
  check('A new website token requires review. Blocked and lost writes reconcile. Same URL reloads the new style after outage without changing journey, catalog or hours');

  await pace(38);
  await signOutIn(page,owner);
  await open();
  assert.equal(await field('Card radius').inputValue(),'24');
  await ui.health('HEALTHY');
  const editor=await actions.ownerPage(owner);
  await editor.goto(actions.ownerOrigin+'/booking-journey?service='+site.service.id);
  const title=editor.locator('[data-selected-step="service"]').getByRole('textbox',{name:'Label',exact:true});
  const titleText='Plan your detailing visit';
  const prior=await site.read();
  assert.equal(await title.inputValue(),site.service.name);
  await title.fill(titleText);
  await actions.button('Save draft',editor).click();
  await editor.getByText('Draft saved and verified.',{exact:true}).waitFor();
  const draft=await site.read();
  assert.equal(draft.draft.steps[0].label,titleText);
  assert.equal(prior.activeVersionId,draft.activeVersionId);
  await tab.reload();
  await tab.getByTestId('journey-surface').waitFor();
  assert.equal(await tab.getByRole('heading',{name:titleText}).count(),0);
  await editor.reload();
  assert.equal(await title.inputValue(),titleText);
  check('New title saved through the inspector, survived reload and stayed private to the draft');
  await actions.button('Publish',editor).click();
  const dialog=editor.getByRole('dialog');
  await dialog.getByText('Check your website installation.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Confirm publication'}).click();
  await editor.getByText('Journey published and verified.',{exact:true}).waitFor();
  const next=await site.read();
  assert.notEqual(next.activeVersionId,prior.activeVersionId);
  assert.equal(next.versions.find(v=>v.versionId===next.activeVersionId).contract.steps[0].label,titleText);
  await editor.close();
  check('Real editor Publish dialog committed a new version with the saved title');
  await refresh('UPDATE_REQUIRED');
  await tab.reload();
  await blocked(tab);
  await session({siteId:slot},409,site.origin);
  await open({reload:true});
  await ui.health('UPDATE_REQUIRED');
  await ui.root.getByText(/This website needs a new installation/).waitFor();
  const reinstalled=await ui.install();
  assert.equal(await ui.root.getByText(/This website needs a new installation/).count(),0);
  assert.notEqual(reinstalled.installation.siteId,slot);
  assert.equal(reinstalled.installation.versionId,next.activeVersionId);
  await session({siteId:slot},403,site.origin);
  await tab.reload();
  await blocked(tab);
  const replacement=await ui.snippet(reinstalled);
  siteHost.install(site,replacement);
  await tab.reload();
  const shell=await assertCustomerReadback(actions,site,tab,reinstalled);
  await shell.getByRole('heading',{name:'Plan your detailing visit'}).waitFor();
  await refresh('HEALTHY');
  check('Guest saw the owner-edited title only on the reinstalled, verified website');
  const orphan=await pool.query('select count(*)::int n from public.owner_journey_sessions where tenant_id=$1 and not revoked',[owner.tenant]);
  assert.equal(orphan.rows[0].n,0);
  check('Fresh sign-in preserves style. Version drift blocks the old installation and requires an explicit reinstallation');
  await field('Card radius').fill('31');
  assert.equal(actions.revoke(owner),true);
  await button('Save style').click();
  await actions.button('Sign in',page).waitFor();
  assert.equal(await ui.root.count(),0);
  assert.ok(trace.some(([method,path,status])=>method==='POST'&&path==='/api/website-adaptation'&&status===401));
  const persisted=await pool.query('select revision,profile from public.website_adaptations where tenant_id=$1 and service_id=$2',
    [owner.tenant,service.id]);
  assert.deepEqual(persisted.rows,[{revision:reinstalled.revision,profile:reinstalled.profile}]);
  check('Expired sign-in clears the editor and leaves the saved website unchanged');
}
