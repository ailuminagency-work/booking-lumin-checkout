import assert from 'node:assert/strict';
import {pinned,reconcile} from './wave5-reconciliation.mts';

export function journeyControls(actions,page,owner,service){
  const {ownerOrigin,checkoutOrigin,writes,inspect,keys}=actions;
  const button=(name,root=page)=>actions.button(name,root);
  const link=(name,root=page)=>actions.link(name,root);
  const field=(name,root=page)=>actions.field(name,root);
  const message=name=>page.getByText(name,{exact:true}).first().waitFor();
  const tab=name=>page.getByRole('tab',{name,exact:true});
  const ready=async()=>{
    await page.getByRole('heading',{name:'Booking Journey Composer',exact:true}).waitFor();
    await tab('Journey Builder').waitFor();
    if(await field('Offering').inputValue()!==service.id)await field('Offering').selectOption(service.id);
    await page.waitForURL(url=>url.pathname==='/booking-journey'&&url.searchParams.get('service')===service.id);
    await tab('Journey Builder').waitFor();
    // A first visit can land on the arrangement prompt before authoring.
    const open=button('Open journey map');
    if(await open.isVisible())await open.click();
  };
  const direct=async()=>{
    await page.goto(ownerOrigin+'/booking-journey?service='+service.id);
    await ready();
  };
  const row=step=>page.locator('[data-step="'+step+'"]');
  const custom=page.locator('[data-step^="custom_"]');
  const selectStep=async container=>{
    await tab('Journey Builder').click();
    const mobileSteps=button('Steps');
    if(await mobileSteps.isVisible())await mobileSteps.click();
    const id=await container.getAttribute('data-step');
    await container.getByRole('button').click();
    return page.locator('[data-selected-step="'+id+'"]');
  };
  const label=container=>container.getByRole('textbox',{name:'Label',exact:true});
  const title=label(page.locator('[data-selected-step="service"]'));
  const edit=()=>selectStep(row('service'));
  const add=async kind=>{
    const mobileSteps=button('Steps');
    if(await mobileSteps.isVisible())await mobileSteps.click();
    await button('+ Add step').click();
    await button('Add '+kind).click();
    return selectStep(custom.last());
  };
  const settingsAction=async name=>{
    await tab('Settings').click();
    await button(name).click();
    await edit();
  };
  const read=()=>reconcile(actions,owner,service);
  const save=async()=>{
    const n=writes.length;
    await button('Save draft').click();
    await message('Draft saved and verified.');
    assert.equal(writes.length,n+1);
    assert.equal(writes[n].action,'save');
    const state=await read();
    assert.equal(state.revision,writes[n].revision+1);
    assert.equal(state.lastMutationId,writes[n].idempotencyKey);
    assert.deepEqual(state.draft,writes[n].document);
    return state;
  };
  const validate=async()=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/owner-journey/validate'),
      button('Test Journey').click(),
    ]);
    assert.equal(response.status(),200);
    const result=(await response.json()).data;
    assert.equal(result.tenantId,owner.tenant);
    assert.equal(result.serviceId,service.id);
    if(result.issues.length)return result;
    await message('Validation passed.');
    await tab('Settings').click();
    const summary=page.locator('summary').filter({hasText:'Implementation contract'}).first();
    await summary.waitFor();
    const details=summary.locator('..');
    if(!await details.evaluate(el=>el.hasAttribute('open')))await summary.click();
    assert.deepEqual(JSON.parse(await details.locator('pre').innerText()),result.contract);
    await summary.click();
    await tab('Journey Builder').click();
    return result;
  };
  const publish=async({rollback=null,cancel=false,layout=''}={})=>{
    const before=await read();
    const n=writes.length;
    if(rollback){
      await tab('Version History').click();
      await field('Published version').selectOption(rollback);
    }
    await button(rollback?'Rollback':'Publish').click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
    if(layout)await inspect(layout,page);
    assert.equal(writes.length,n);
    if(cancel){
      await button('Cancel',dialog).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(writes.length,n);
      assert.deepEqual(await read(),before);
      return before;
    }
    await button(rollback?'Confirm rollback':'Confirm publication',dialog).click();
    await message(rollback?'Rollback verified.':'Journey published and verified.');
    assert.equal(writes.length,n+1);
    const state=await read();
    assert.equal(state.revision,before.revision+1);
    assert.equal(state.lastMutationId,writes[n].idempotencyKey);
    assert.equal(writes[n].action,rollback?'rollback':'publish');
    assert.ok(state.activeVersionId&&state.installationId);
    assert.deepEqual(state.draft,before.draft);
    if(before.installationId)assert.equal(state.installationId,before.installationId);
    if(rollback){
      assert.equal(state.activeVersionId,rollback);
      assert.deepEqual(state.versions,before.versions);
    }else{
      assert.equal(state.activeVersionId,state.versions[0].versionId);
      assert.deepEqual(state.versions[0].document,before.draft);
      assert.deepEqual(state.versions.slice(1),before.versions);
    }
    await tab('Version History').click();
    assert.equal(await link('Open installation').getAttribute('href'),checkoutOrigin+'/journey/installation/'+state.installationId);
    return state;
  };
  const open=async state=>{
    const [tab]=await Promise.all([page.waitForEvent('popup'),link('Open installation').click()]);
    const session=await pinned(actions,tab,state);
    return {tab,session};
  };
  return {page,keys,ready,direct,edit,read,save,validate,publish,open,title,button,link,field,row,custom,label,message,add,selectStep,settingsAction};
}

export async function checkLocation(page,expected){
  const view=page.getByTestId('journey-surface');
  const select=view.getByLabel('Service location',{exact:true});
  await select.selectOption('mobile');
  const address=view.getByRole('heading',{name:'Service address',exact:true});
  const question=view.getByRole('heading',{name:expected,exact:true});
  await address.waitFor();
  await question.waitFor();
  await view.getByLabel(expected,{exact:true}).fill('Synthetic parking bay');
  await view.getByLabel('Service address',{exact:true}).fill('1 Test Street');
  await select.selectOption('shop');
  await address.waitFor({state:'hidden'});
  await question.waitFor({state:'hidden'});
  await select.selectOption('mobile');
  assert.equal(await view.getByLabel(expected,{exact:true}).inputValue(),'');
  assert.equal(await view.getByLabel('Service address',{exact:true}).inputValue(),'');
}
