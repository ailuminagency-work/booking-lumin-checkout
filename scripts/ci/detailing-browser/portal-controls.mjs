// Run at the repository root after building Portal in demo mode. Install
// this directory's locked Playwright dependency or pass its directory first.
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {mkdtemp} from 'node:fs/promises';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.argv[2]?path.resolve(process.argv[2]):'playwright-core');
const {createFrontendServer} = await import(pathToFileURL(path.resolve('scripts/serve-frontend.mjs')));
const server=await createFrontendServer('portal',path.resolve('apps/portal/dist'));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const baseURL='http://127.0.0.1:'+server.address().port;
const directory=await mkdtemp(path.join(tmpdir(),'portal-controls-'));
console.log('Audit output',directory);
const out=name=>path.join(directory,name);
let browser;
const results=[],failed=[];
try{
  browser=await chromium.launch({headless:true,channel:'chrome'});
  const context=await browser.newContext({baseURL,viewport:{width:1280,height:920},reducedMotion:'reduce'});
  await context.route('**/*',route=>route.request().url().startsWith(baseURL+'/')?route.continue():route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>{failed.push(String(error));console.error('pageerror',error.message)});
  const go=async href=>{
    await page.goto(href,{waitUntil:'domcontentloaded'});
    await page.locator('#main-content h1').first().waitFor({state:'visible'});
    await page.evaluate(()=>document.fonts.ready);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  const button=name=>page.getByRole('button',{name,exact:true});
  const label=text=>page.getByLabel(text,{exact:true});
  await page.goto('/');
  await label('Business owner name').fill('Test Owner');
  await label('Email').fill('portal-owner@example.test');
  await button('Continue').click();
  await page.locator('select:visible').first().selectOption('car-detailing');
  await page.locator('button[type=submit]:visible').first().click();
  await page.locator('#main-content h1').first().waitFor();
  const routes=await page.locator('#portal-nav a[href]').evaluateAll(items=>[...new Set(items.map(x=>x.getAttribute('href')))]);
  console.log(routes);
  assert.equal(routes.length,19);
  await go('/leads');
  await button('Add lead').focus();
  await page.keyboard.press('Enter');
  await label('Contact name').fill('Demo Visit');
  await label('Contact email').fill('visit@example.test');
  await page.getByRole('combobox',{name:'Requested service'}).selectOption({index:1});
  await button('Save lead').click();
  await button('Mark contacted').click();
  await page.reload();
  await page.getByText(/visit@example.test .*Contacted/).waitFor();
  await button('Close lead').click();
  await button('Reopen lead').click();
  await button('Mark contacted').waitFor();
  await go('/policies');
  await page.getByRole('textbox',{name:'Working notes'}).fill('Practice only');
  await button('Save notes').click();
  await page.reload();
  assert.equal(await page.getByRole('textbox',{name:'Working notes'}).inputValue(),'Practice only');
  await go('/documents');
  if(await page.getByText('Download summary').count()){
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('Download summary').click()]);
    assert.match(download.suggestedFilename(),/^summary-.*\.txt$/);
    await page.getByText('Open booking',{exact:true}).click();
    await page.getByRole('dialog').first().waitFor();
    await page.reload();
    await page.getByRole('dialog').first().waitFor();
    console.log('summary download and booking reload passed');
  }else throw Error('The scoped detailing demo has no booking to export');
  await go('/settings');
  await button('Edit owner contact').click();
  await label('Business owner name').fill('Revised owner');
  await label('Owner email').fill('revised-owner@example.test');
  await button('Save owner contact').click();
  await page.getByText('Owner contact saved in this browser.').waitFor();
  await page.reload();
  await page.getByText('revised-owner@example.test',{exact:true}).waitFor();
  await go('/leads');
  await page.getByRole('link',{name:'Demo Visit'}).waitFor();
  console.log('owner contact save, reload and lead retention passed');
  await go('/services/resources');
  await button('Add resource').click();
  await label('Resource name').fill('West Bay');
  await page.getByRole('combobox',{name:'Capacity model'}).selectOption('pooled');
  await page.getByRole('spinbutton',{name:'Capacity'}).fill('4');
  await page.getByRole('checkbox',{name:/Premium Detail/}).check();
  await button('Save resource').click();
  await page.getByText('West Bay',{exact:true}).first().waitFor();
  await page.reload();
  await label('Find resources').fill('West Bay');
  await button('Edit resource').click();
  assert.equal(await page.getByRole('spinbutton',{name:'Capacity'}).inputValue(),'4');
  assert(await page.getByRole('checkbox',{name:/Premium Detail/}).isChecked());
  await page.getByRole('checkbox',{name:'Active',exact:true}).uncheck();
  await button('Save resource').click();
  await page.getByText('West Bay',{exact:true}).first().waitFor();
  await page.reload();
  await label('Find resources').fill('West Bay');
  await button('Edit resource').click();
  assert(!(await page.getByRole('checkbox',{name:'Active',exact:true}).isChecked()));
  console.log('resource creation, assignment, capacity, deactivation and reload passed');
  await go('/media');
  const png=await page.screenshot({clip:{x:0,y:0,width:80,height:80}});
  const file=name=>({name,mimeType:'image/png',buffer:png});
  await page.locator('input[type=file]').first().setInputFiles(file('practice.png'));
  await label('Alt text').fill('Example cover');
  await button('Add asset').click();
  await page.getByText('Image saved in this browser.').waitFor();
  await page.reload();
  const asset=name=>page.locator('article').filter({hasText:name});
  await asset('practice.png').getByRole('button',{name:'Manage'}).click();
  await asset('practice.png').locator('select').selectOption({index:1});
  await button('Use as cover').click();
  await page.getByText(/Cover saved for Premium Detail Package/).waitFor();
  await page.reload();
  await page.getByLabel('View metadata for practice.png').click();
  await asset('practice.png').getByRole('link',{name:'Premium Detail Package'}).waitFor();
  await asset('practice.png').getByRole('button',{name:'Manage'}).click();
  await asset('practice.png').locator('input[type=file]').setInputFiles(file('updated.png'));
  await button('Replace image').click();
  await asset('updated.png').first().waitFor();
  await page.reload();
  await asset('updated.png').getByRole('button',{name:'Manage'}).click();
  await button('Delete').click();
  await button('Confirm delete').click();
  await page.getByText('Asset removed from this browser.').waitFor();
  await page.reload();
  await page.locator('article').first().waitFor();
  assert.equal(await asset('updated.png').count(),0);
  console.log('asset upload, service cover, replace, deletion and reload passed');
  const links=new Map();
  for(const href of [...routes,'/policies']){
    try{
      await go(href);
      const main=page.locator('#main-content');
      const h1=await main.locator('h1').first().innerText();
      // Keep full same-origin destinations separately from the abbreviated inventory.
      const hrefs=await main.locator('a[href]').evaluateAll(items=>items.map(a=>a.href));
      for(const url of hrefs)if(url.startsWith(baseURL+'/'))links.set(url,href);
      const controls=await main.locator('button,a[href],input,select,textarea,summary').evaluateAll(items=>items.map(e=>[(e.getAttribute('aria-label')||e.innerText||e.labels?.[0]?.innerText||e.placeholder||e.tagName).trim().slice(0,80),e.getAttribute('href')?.slice(0,80)]));
      const row={href,h1,controls,widths:[]};
      results.push(row);
      for(const width of [1280,1920,768,390,320]){
        await page.setViewportSize({width,height:900});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const state=await page.evaluate(()=>{
          const overflow=document.documentElement.scrollWidth-innerWidth;
          const bad=[...document.querySelectorAll('main button,main a,main input,main select,main textarea')].filter(e=>{
            const r=e.getBoundingClientRect();
            if(!r.width||r.right<=innerWidth+2&&r.left>=-2)return false;
            for(let p=e.parentElement;p;p=p.parentElement)if(['auto','scroll'].includes(getComputedStyle(p).overflowX))return false;
            return true;
          }).map(e=>(e.innerText||e.outerHTML).slice(0,60));
          return {overflow,bad};
        });
        row.widths.push({width,...state});
        if(state.overflow>1||state.bad.length)failed.push([href,width,state]);
        if(width===390||width===1280)await page.screenshot({path:path.join(directory,(href.slice(1).replaceAll('/','-')||'home')+'-'+width+'.png')});
      }
      console.log(href,JSON.stringify(h1),controls.length);
    }catch(error){failed.push([href,error.message.slice(0,150)]);}
  }
  const navigation=[];
  await page.setViewportSize({width:1280,height:900});
  for(const [href,source] of links){
    const url=new URL(href);
    const result={source,link:href.slice(baseURL.length)};
    try {
      await page.goto(href,{waitUntil:'domcontentloaded'});
      await page.locator('h1,h2,[role=alert]').first().waitFor({timeout:10000});
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      result.final=page.url().slice(baseURL.length);
      result.title=await page.locator('h1,h2,[role=alert]').first().innerText();
      if(url.hash)result.target=await page.evaluate(hash=>Boolean(document.getElementById(hash.slice(1))),url.hash);
      result.alerts=await page.locator('[role=alert]').allInnerTexts();
      if(result.link!==result.final||!result.title||result.target===false||/not found|something went wrong|unavailable|could not display/i.test(result.title)||result.alerts.length)throw Error('Check destination');
    } catch(error) {result.error=error.message.slice(0,100);failed.push(result)}
    navigation.push(result);
  }
  console.log('Navigation',navigation.length,'issues',navigation.filter(x=>x.error).length);
  await writeFile(out('links.json'),JSON.stringify(navigation,null,2));
  console.log('Failures',JSON.stringify(failed));
  if(failed.length)process.exitCode=1;
}catch(error){
  console.error(error.message, error.stack?.slice(0,480));
  const page=browser?.contexts()?.[0]?.pages()?.[0];
  if(page)console.log((await page.locator('body').innerText()).slice(0,650));
  process.exitCode=1;
}finally{
  await writeFile(out('audit.json'),JSON.stringify({results,failed},null,2));
  await browser?.close();server.close();
}
