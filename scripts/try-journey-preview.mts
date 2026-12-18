// Exercise the actual development entry. Resolve all browser traffic to
// loopback, disallow API traffic, and transfer only bytes the UI has exported.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createServer} from 'vite';

export const previewTitle='Choose your sunset experience';

export async function exportPreviewFiles(browser){
  assert.ok(!Object.keys(process.env).some(k=>k.startsWith('VITE_')),'Use a shell without VITE overrides.');
  const server=await createServer({root:resolve('apps/portal'),envFile:false,logLevel:'error',
    server:{host:'127.0.0.1',port:0,hmr:false,open:false,allowedHosts:['127.0.0.1']}});
  const page=await browser.newPage({viewport:{width:1320,height:900},serviceWorkers:'block'});
  try{
    await server.listen();
    const local='http://127.0.0.1:'+server.httpServer.address().port;
    const preview='https://isolated-test.imported.base44-preview.app';
    const blocked=[];
    page.setDefaultTimeout(18000);
    page.on('pageerror',()=>blocked.push('Page error'));
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(![local,preview].includes(url.origin)||req.method()!=='GET'||url.pathname.startsWith('/api/')){
        blocked.push('Unexpected preview call');return route.abort();
      }
      if(url.origin===local)return route.continue();
      try{
        const response=await route.fetch({url:local+url.pathname+url.search,maxRedirects:0});
        await route.fulfill({response});
      }catch{await route.abort().catch(()=>{});}
    });
    await page.goto(local+'/booking-journey');
    await page.getByRole('heading',{name:'Portal unavailable'}).waitFor();
    await page.goto(preview+'/');
    await page.getByRole('link',{name:'Open Booking Journey'}).click();
    await page.getByLabel('Example offering').selectOption({label:'Example shared tour'});
    const label=page.getByRole('region',{name:'Step inspector'}).getByLabel('Label',{exact:true});
    await label.fill(previewTitle);
    async function download(name){
      const pending=page.waitForEvent('download');
      await page.getByRole('button',{name,exact:true}).click();
      const file=await pending;
      const payload={name:file.suggestedFilename(),mimeType:'application/json',buffer:await readFile(await file.path())};
      await file.delete();
      return payload;
    }
    const steps=await download('Download steps JSON');
    const changes=JSON.parse(steps.buffer.toString());
    assert.equal(changes.mode,'SCHEDULED_CAPACITY');
    assert.equal(changes.steps[0].label,previewTitle);
    assert.equal('serviceId' in changes,false);
    const look=page.locator('.journey-look');
    const month=look.getByRole('button',{name:/Month/});
    await month.click();
    const buffer=await month.screenshot();
    await look.getByLabel('Add photos',{exact:true}).setInputFiles({name:'calendar.png',mimeType:'image/png',buffer});
    await look.getByLabel('Photo 1 description').fill('Local trial image');
    await look.getByRole('button',{name:'Apply design',exact:true}).click();
    const design=await download('Download design JSON');
    await page.setViewportSize({width:390,height:865});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Preview exceeds phone width');
    assert.equal(await page.getByRole('button',{name:/Pay with test provider|Publish/}).count(),0);
    assert.deepEqual(blocked,[]);
    console.log('Verified preview-host isolation and downloaded shared-tour edits and photo design from the browser.');
    return {steps,design};
  }finally{await page.close();await server.close();}
}
