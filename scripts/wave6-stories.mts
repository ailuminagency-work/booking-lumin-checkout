import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SiteVariant} from '@lumin/workflow';
import {websiteControls} from './wave6-controls.mts';
import {operationalSnapshot} from './wave6-fixtures.mts';
import {assertCustomerReadback} from './wave6-reconciliation.mts';
import {failureStories} from './wave6-recovery.mts';
import {exerciseFramer} from './wave6-framer.mts';
import {checkLocation} from './wave5-controls.mts';

const framer=JSON.parse(await readFile(new URL('./fixtures/aruba-life-style.json',import.meta.url),'utf8'));

async function configure(ui,actions){
  const {site,field,button,message,read}=ui;
  const {check,writes}=actions;
  const prior=writes.length;
  assert.equal((await read()).revision,0);
  await field('Website origin').fill(site.origin);
  if(site.key==='detailing'){
    await field('Text color').fill('#ffffff');
    assert.equal(await button('Save style').isDisabled(),true);
    assert.equal(await button('Back to journey').isDisabled(),true);
    await button('Discard style changes').click();
    await field('Website origin').fill(site.origin);
    actions.faults.validation=true;
    await button('Analyze website').click();
    await message('No usable website styles were found.');
    assert.equal(actions.faults.validation,false);
    await button('Analyze website').click();
    await message('Review the proposed style before saving.');
    assert.equal(await field('Heading font').inputValue(),'Georgia');
    assert.equal((await field('Primary color').inputValue()).toLowerCase(),'#172554');
    assert.equal(await field('Card radius').inputValue(),'13');
    await field('Card radius').fill('21');
    check('Detailing · Website proposal reviewed and edited before saving');
  }else if(site.key==='rental'){
    await button('Analyze website').click();
    await message('Review the proposed style before saving.');
    assert.equal(await field('Heading font').inputValue(),'Verdana');
    assert.equal(await field('Card radius').inputValue(),'8');
    assert.equal(await field('Primary color').inputValue(),'#17372d');
    await field('Body font').fill('Arial');
    check('Rental · A separate website proposes its own colors, radius and fonts');
  }else{
    await field('Platform').selectOption('framer');
    const upload=async data=>field('Import Framer style').setInputFiles({
      name:'framer.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data)),
    });
    await upload({...framer,price:1});
    await ui.root.getByRole('alert').first().waitFor();
    assert.equal((await read()).revision,0);
    await upload(framer);
    await message('Review the proposed style before saving.');
    const [file]=await Promise.all([ui.page.waitForEvent('download'),button('Export Framer style').click()]);
    const exported=JSON.parse(await readFile(await file.path(),'utf8'));
    assert.deepEqual(exported,framer);
    assert.equal('origin' in exported,false);
    await field('Heading font').fill('Temporary');
    await upload(exported);
    await message('Review the proposed style before saving.');
    assert.equal(await field('Heading font').inputValue(),framer.headingFont);
    await upload({...exported,origin:site.origin});
    await ui.root.getByRole('alert').first().waitFor();
    await upload(exported);
    await message('Review the proposed style before saving.');
    check('Private charter · Framer style export and reimport preserve all style fields, reject price and origin, and stay unsaved until confirmed');
  }
  assert.equal(writes.length,prior);
  assert.equal((await read()).revision,0);
  const saved=await ui.save();
  if(site.key==='charter')assert.deepEqual(saved.profile,{...framer,origin:site.origin});
  if(site.key==='detailing')assert.equal(saved.profile.radius,21);
  if(site.key==='rental')assert.equal(saved.profile.headingFont,'Verdana');
  await ui.open({reload:true});
  assert.deepEqual(await read(),saved);
  for(const [name,key] of [['Heading font','headingFont'],['Body font','bodyFont'],['Card radius','radius'],
    ['Website origin','origin'],['Platform','platform']]){
    assert.equal(await field(name).inputValue(),String(saved.profile[key]));
  }
  return saved;
}

async function reviewStates(ui,actions){
  const {button,field,root}=ui;
  const {inspect,writes,check}=actions;
  const preview=root.getByTestId('adapted-journey');
  const selector=field('Customer state');
  const count=writes.length;
  assert.deepEqual(new Set(await selector.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))),new Set(SiteVariant.options));
  for(const variant of SiteVariant.options){
    await selector.selectOption(variant);
    assert.equal(await preview.getAttribute('data-state'),variant);
    const feedback=await preview.getByRole('status').first().innerText();
    assert.ok(feedback.length>10);
    if(variant==='PAYMENT_UNKNOWN'||variant==='PAYMENT_PROCESSING')assert.match(feedback,/do not pay again/i);
  }
  await selector.selectOption('READY');
  for(const name of ['Mobile','Tablet','Desktop']){
    const select=button(name);
    await select.click();
    assert.equal(await select.getAttribute('aria-pressed'),'true');
  }
  await checkLocation(root,ui.site.question);
  await inspect('portal-style-preview',ui.page);
  assert.equal(writes.length,count);
  check('Owner · Responsive preview and all '+SiteVariant.options.length+' examples stay separate from operational writes');
}

async function customerInputs(site,shell){
  const field=name=>shell.getByLabel(name,{exact:true});
  if(site.key==='detailing'){
    await checkLocation(shell,site.question);
    await field('Paint Protection').check();
    assert.equal(await field('Paint Protection').isChecked(),true);
  }else if(site.key==='rental'){
    assert.equal(await field('Pickup location').inputValue(),site.owner.locationId);
    assert.equal(await field('Category').inputValue(),site.service.categoryId);
    await field(site.question).fill('Synthetic driver');
    await field('Category').selectOption('');
    await field(site.question).waitFor({state:'hidden'});
    await field('Category').selectOption(site.service.categoryId);
    assert.equal(await field(site.question).inputValue(),'');
    assert.equal(await shell.locator('[data-field=guests]').count(),0);
  }else{
    await field('Guest count').fill('6');
    await field(site.question).fill('Synthetic host');
    await field('Guest count').fill('5');
    await field(site.question).waitFor({state:'hidden'});
    await field('Guest count').fill('42');
    assert.equal(await field(site.question).inputValue(),'');
    assert.equal(await field('Guest count').getAttribute('max'),'42');
    assert.equal(await shell.locator('[data-field=pickup_location]').count(),0);
  }
  await shell.getByRole('combobox',{name:'Example state',exact:true}).selectOption('PAYMENT_UNKNOWN');
  assert.match(await shell.getByRole('status').first().innerText(),/do not pay again/i);
  await shell.getByRole('button',{name:'Return to form'}).click();
  assert.equal(await shell.getAttribute('data-state'),'READY');
  await field('Full name').fill('Test customer');
  await shell.getByRole('button',{name:'Reset preview fields'}).click();
  assert.equal(await field('Full name').inputValue(),'');
}

export async function exerciseProfiles(actions){
  const {sites,pace,siteHost,ownerPage,guestPage,inspect,check,page,pool}=actions;
  for(const site of [sites.detail,sites.fleet,sites.island]){
    const original=await operationalSnapshot(pool,site);
    await pace(45);
    const detail=site===sites.detail;
    const ui=websiteControls(actions,detail?page:await ownerPage(site.owner),site);
    await ui.open({keyboard:detail});
    const saved=await configure(ui,actions);
    if(detail)await reviewStates(ui,actions);
    const state=await ui.install();
    assert.deepEqual(state.profile,saved.profile);
    await ui.health('UNKNOWN');
    const snippet=await ui.snippet(state);
    await inspect('portal-'+site.key+'-installation',ui.page);
    const tab=await guestPage(siteHost.install(site,snippet));
    const shell=await assertCustomerReadback(actions,site,tab,state);
    await customerInputs(site,shell);
    await inspect(site.key+'-website',tab);
    await tab.reload();
    await assertCustomerReadback(actions,site,tab,state);
    if(site===sites.island)await exerciseFramer(actions,site,state);
    await ui.refresh('HEALTHY');
    assert.deepEqual(await operationalSnapshot(pool,site),original);
    check(site.key+' · Portal save, reload, exact install snippet on separate site, CSS isolation, conditional fields and verified health');
    if(detail)await failureStories(actions,ui,await ui.read(),tab,snippet,original);
    await tab.close();
    await ui.page.close();
  }
}
