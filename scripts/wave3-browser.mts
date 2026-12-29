import assert from 'node:assert/strict';
import {join} from 'node:path';
import {catalog} from './wave3-catalog.mts';
import {detailingStory,rentalStory,toursStory} from './wave3-stories.mts';

const endpoint='/api/owner-inventory';
const widths=[320,390,768,1280,1920];

export async function exerciseInventory(fixture){
  const {browser,pool,detailing,rental,tours,staff,ownerOrigin,apiOrigin,apiLocal,authOrigin,proof,report}=fixture;
  const check=message=>{proof.checks.push(message);console.log('PASS',message);};
  const privateValues=[detailing,rental,tours,staff].flatMap(identity=>[identity.token,identity.password]);
  const safe=value=>assert.ok(!privateValues.some(secret=>value.includes(secret))&&
    !/(?:\b(?:sk|rk)_(?:live|test)_|Bearer\s|"(?:access_token|refresh_token|secret|secretKey|privateKey|password)"\s*:)/i.test(value),
    'Sensitive data outside authentication boundary');
  let earliest=0;
  for(const [owner,story] of [[detailing,detailingStory],[rental,rentalStory],[tours,toursStory]]){
    // The scenarios use a real shared HTTP limiter. Give each business its own minute.
    await new Promise<void>(ok=>setTimeout(ok,Math.max(0,earliest-Date.now())));
    earliest=Date.now()+65000;
    const tenant=owner.tenant,errors=[],trace=[],writes=[],assetRequests=[];
    const faults={read:false,drop:false,block:false,wrongScope:false,dropCount:0,blockCount:0,scopeCount:0};
    const api=async(body?,identity=owner,expected=200,target=tenant)=>{
      const response=await fetch(apiLocal+endpoint+'?tenantId='+target,{method:body?'POST':'GET',
        headers:{Origin:ownerOrigin,'Content-Type':'application/json',...(identity?{Authorization:'Bearer '+identity.token}:{})},
        body:body?JSON.stringify(body):undefined,redirect:'error'});
      assert.equal(response.status,expected,'Inventory '+(body?.action??'read'));
      const raw=await response.text();
      safe(raw);
      const json=JSON.parse(raw);
      if(expected!==200){assert.equal(json.ok,false);assert.ok(!json.data);return;}
      assert.equal(json.ok,true);
      assert.equal(json.data.tenantId,target);
      return json.data;
    };
    const context=await browser.newContext({viewport:{width:1280,height:950},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
    context.setDefaultTimeout(9000);
    context.on('page',page=>page.on('pageerror',e=>errors.push(e.name)));
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method(),path=url.pathname;
      const login=path==='/auth/v1/token'&&url.origin===authOrigin;
      const session=path==='/_portal/session'&&url.origin===ownerOrigin;
      const inventory=url.origin===apiOrigin&&path===endpoint;
      const local=url.origin===apiOrigin?apiLocal:url.origin===authOrigin?owner.identityLocal:url.origin===ownerOrigin?ownerOrigin:null;
      if(!local||(!['GET','OPTIONS'].includes(method)&&!(method==='POST'&&(inventory||session||login)))){
        errors.push('Unexpected destination or mutation');return route.abort();
      }
      if(url.origin===ownerOrigin){
        if(path.startsWith('/assets/')&&path.endsWith('.js'))assetRequests.push(path);
        return route.continue();
      }
      if(inventory&&method==='GET'&&faults.read)return route.abort();
      if(inventory&&method==='POST'){
        if(faults.block){faults.block=false;faults.blockCount++;return route.abort();}
        writes.push(request.postDataJSON());
      }
      try{
        const response=await route.fetch({url:local+path+url.search,maxRedirects:0,maxRetries:0,timeout:15000});
        trace.push([method,path,response.status()]);
        if(inventory&&method!=='OPTIONS'){
          safe(await response.text());
          if(method==='GET'&&response.status()===200&&faults.wrongScope){
            faults.wrongScope=false;faults.scopeCount++;
            const body=await response.json();
            body.data.tenantId=rental.tenant;
            return route.fulfill({response,json:body});
          }
          if(method==='POST'&&response.status()===200&&faults.drop){
            faults.drop=false;faults.dropCount++;return route.abort();
          }
        }
        return route.fulfill({response});
      }catch{
        errors.push('Invalid local reply '+path);
        return route.abort().catch(()=>{});
      }
    });
    const page=await context.newPage();
    const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
    const link=(name,root=page)=>root.getByRole('link',{name,exact:true});
    const field=(name,root=page)=>root.getByLabel(name,{exact:true});
    const select=async(name,value)=>page.getByRole('combobox',{name,exact:true}).selectOption(String(value));
    const fill=async(name,value)=>field(name).fill(String(value));
    const text=name=>page.getByText(name,{exact:true}).first().waitFor();
    const card=name=>page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    const keys=async target=>{
      await target.waitFor();
      for(let i=0;i<90;i++){
        if(await target.evaluate(el=>el===document.activeElement)){
          assert.equal(await target.evaluate(el=>el.matches(':focus-visible')),true);
          return page.keyboard.press('Enter');
        }
        await page.keyboard.press('Tab');
      }
      throw Error('Keyboard did not reach requested control');
    };
    const wizardStep=async name=>{
      const heading=page.getByRole('heading',{name,level:2,exact:true});
      await heading.waitFor();
      assert.equal(await heading.evaluate(el=>el===document.activeElement),true,name+' should receive focus');
      const current=page.getByRole('list',{name:'Service setup steps'}).locator('[aria-current="step"]');
      assert.ok((await current.innerText()).endsWith({'Service setup':'Setup','Fill in details':'Details','Review service':'Review'}[name]??name));
    };
    const inspect=async id=>{
      const initial=page.viewportSize();
      const state=await page.evaluate(()=>[document.body.innerText,location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]);
      state.forEach(safe);
      for(const width of widths){
        await page.setViewportSize({width,height:width<768?790:980});
        await page.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));});
        const overflow=await page.evaluate(()=>{
          const viewport=document.documentElement.clientWidth;
          const issues=document.documentElement.scrollWidth>viewport+1?['document']:[];
          const root=document.querySelector('dialog[open]')??document.querySelector('main');
          for(const el of root.querySelectorAll('button,a,input,select,textarea')){
            const box=el.getBoundingClientRect();
            if(box.width>0&&(box.left< -1||box.right>viewport+1))issues.push(el.tagName);
          }
          return issues;
        });
        assert.deepEqual(overflow,[],id+' overflow at '+width);
        if([320,1280].includes(width))await page.screenshot({path:join(report,id+'-'+width+'.png'),fullPage:true,animations:'disabled'});
      }
      await page.setViewportSize(initial);
      proof.layouts.push(id);
    };
    let firstEntry=true;
    const enter=async()=>{
      await fill('Email',owner.email);
      await fill('Password',owner.password);
      await button('Sign in').click();
      await page.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
      if(firstEntry)assert.ok(!assetRequests.some(path=>/Owner(?:Inventory|Journey)Page-/.test(path)), 'Editor modules must not load on the dashboard');
      if(!await link('Services').isVisible())await button('Menu').click();
      await link('Services').click();
      await page.waitForURL(ownerOrigin+'/services');
      // The workspace now has a Resources shortcut before the catalog loads.
      await link('Resources',page.getByRole('navigation',{name:'Catalog sections'})).waitFor();
      if(firstEntry){
        assert.ok(assetRequests.some(path=>/OwnerInventoryPage-/.test(path)));
        assert.ok(!assetRequests.some(path=>/OwnerJourneyPage-/.test(path)));
        firstEntry=false;
        check('Cold authenticated dashboard defers editor assets; Services loads inventory on demand');
      }
    };
    const relogin=async()=>{
      await page.setViewportSize({width:1280,height:960});
      await button('Sign out').click();
      await enter();
    };
    try{
      await page.goto(ownerOrigin+'/');
      await enter();
      const actions={pool,owner,staff,foreign:rental,tenant,page,api,faults,trace,writes,link,button,field,select,fill,
        text,card,keys,wizardStep,inspect,relogin,check};
      await story(actions);
      const current=await api();
      const receipts=(await pool.query('select revision,mutation_id,object_id from public.inventory_receipts where tenant_id=$1 order by revision',[tenant])).rows;
      assert.equal(receipts.length,current.revision);
      assert.equal(receipts.at(-1).mutation_id,current.lastMutationId);
      assert.equal(receipts.at(-1).object_id,current.lastObjectId);
      const audit=await pool.query("select data->>'revision' as revision from public.audit_events where tenant_id=$1 and data->>'section'='inventory' order by (data->>'revision')::int",[tenant]);
      assert.deepEqual(audit.rows.map(row=>Number(row.revision)),receipts.map(row=>row.revision));
      if(owner===tours){
        const {edit,toDetails,toReview}=catalog(actions);
        await edit();
        await toDetails();
        await fill('Price','1.00');
        await toReview('Private Catamaran');
        assert.equal(fixture.revoke(owner),true);
        await button('Save service').click();
        await button('Sign in').waitFor();
        assert.ok(trace.some(([method,path,status])=>method==='POST'&&path===endpoint&&status===401));
        assert.equal(await field('Price').count(),0);
        assert.equal(await page.getByText('Private Catamaran',{exact:true}).count(),0);
        // The review step shows the name and the price as text, not in a field.
        assert.doesNotMatch(await page.locator('body').innerText(),/Private Catamaran|\$1\.00/,'Private details must not stay on the sign-in page');
        const revision=await pool.query('select max(revision) as id from public.inventory_receipts where tenant_id=$1',[tenant]);
        assert.equal(revision.rows[0].id,current.revision);
        check('C · Revoked session cannot save and clears private editing details');
      }
      assert.deepEqual(errors,[]);
      assert.equal(trace.filter(event=>event[2]===429).length,0);
      check(owner.businessType+' · No unhandled errors, unexpected writes or external requests');
    }catch(error){
      console.error('Failed after',proof.checks.at(-1),'recent HTTP statuses',trace.slice(-8),errors);
      console.error('Headings',await page.getByRole('heading').allTextContents());
      if(!errors.length)await page.screenshot({path:join(report,'failure.png'),fullPage:true,
        mask:[field('Password'),field('Email')]}).catch(()=>{});
      throw error;
    }finally{await context.close();}
  }
}
