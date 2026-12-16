import assert from 'node:assert/strict';
import {join} from 'node:path';
import {exerciseProfiles} from './wave6-stories.mts';
import {syntheticSites} from './wave6-host.mts';

const ownerEndpoint='/api/website-adaptation';
const sessionEndpoint='/api/website-session';
const widths=[320,390,768,1280,1920];

export async function exerciseWebsites(fixture){
  const {browser,pool,auto,rental,tour,staff,sites,websiteLocal,siteHost,ownerOrigin,apiOrigin,apiLocal,authOrigin,checkoutOrigin,checkoutLocal,proof,report}=fixture;
  const check=message=>{proof.checks.push(message);console.log('PASS',message);};
  const privateValues=[auto,rental,tour,staff].flatMap(identity=>[identity.token,identity.password]);
  const safe=value=>assert.ok(!privateValues.some(secret=>value.includes(secret))&&
    !/(?:\b(?:sk|rk)_(?:live|test)_|Bearer\s|"(?:token|access_token|refresh_token|secret|secretKey|privateKey|password)"\s*:)/i.test(value),
    'Sensitive data outside authentication boundary');
  let started=Date.now(),calls=0;
  // Pace test traffic through the actual shared loopback limiter, including reloads.
  const pace=async(reserve=1)=>{
    if(Date.now()>=started+63000){calls=0;started=Date.now();}
    if(calls+reserve>110){
      await new Promise<void>(ok=>setTimeout(ok,Math.max(0,started+63000-Date.now())));
      calls=0;started=Date.now();
    }
    if(reserve===1)calls++;
  };
  const journeyWrites=[];
  const contexts=[],trace=[],errors=[],writes=[],sessions=[],modules=[];
  const pageCalls=new WeakMap();
  const faults={drop:false,block:false,read:false,wrongScope:false,customer:false,module:false,validation:false,
    dropCount:0,blockCount:0,scopeCount:0};
  async function request(path,identity,origin,body,expected){
    await pace();
    const response=await fetch(apiLocal+path,{method:body?'POST':'GET',redirect:'error',
      headers:{Origin:origin,'Content-Type':path===sessionEndpoint?'text/plain':'application/json',...(identity?{Authorization:'Bearer '+identity.token}:{})},
      body:body?JSON.stringify(body):undefined});
    assert.ok([expected].flat().includes(response.status),'Expected '+expected+', got '+response.status+' at '+path.split('?')[0]);
    const raw=await response.text();
    safe(raw);
    if(response.status!==200){
      if(raw&&response.headers.get('content-type')?.includes('json'))assert.equal(JSON.parse(raw).data,undefined);
      return;
    }
    const result=JSON.parse(raw);
    assert.equal(result.ok,true);
    return result.data;
  }
  const api=async(owner,service,body?,identity=owner,expected=200,origin=ownerOrigin)=>{
    const path=ownerEndpoint+'?tenantId='+owner.tenant+(body?'':'&serviceId='+service.id);
    const result=await request(path,identity,origin,body,expected);
    if(result){assert.equal(result.tenantId,owner.tenant);assert.equal(result.serviceId,service.id);}
    return result;
  };
  const session=async(body,expected,origin=checkoutOrigin)=>request(sessionEndpoint,null,origin,body,expected);
  async function newContext(identity){
    const context=await browser.newContext({viewport:{width:1280,height:950},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
    contexts.push(context);
    context.setDefaultTimeout(10000);
    context.on('page',page=>page.on('pageerror',e=>errors.push(e.name)));
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method(),path=url.pathname;
      const auth=identity&&url.origin===authOrigin,owner=identity&&url.origin===ownerOrigin;
      const api=url.origin===apiOrigin,checkout=url.origin===checkoutOrigin;
      const login=auth&&path==='/auth/v1/token',key=owner&&path==='/_portal/session';
      const website=api&&path===ownerEndpoint&&identity;
      const journey=api&&identity===auto&&(path==='/api/owner-journey'||path==='/api/owner-journey/validate');
      if(journey&&method==='POST'&&path==='/api/owner-journey')journeyWrites.push(request.postDataJSON().action);
      const analyze=api&&path.startsWith(ownerEndpoint+'/')&&identity;
      const site=syntheticSites.indexOf(url.origin);
      const customer=api&&path===sessionEndpoint;
      if(!identity&&method!=='OPTIONS'){
        const tab=request.frame().page();
        if(request.isNavigationRequest())pageCalls.set(tab,[]);
        if(api)pageCalls.get(tab)?.push(path);
      }
      const local=api?apiLocal:checkout?checkoutLocal:auth?identity.identityLocal:owner?ownerOrigin:site!==-1?websiteLocal+'/'+site:null;
      if(!local||(!['GET','OPTIONS'].includes(method)&&!(method==='POST'&&(website||analyze||customer||key||login||journey)))||
        (customer&&request.headers().authorization)||(!identity&&api&&!customer)){
        errors.push('Unexpected destination, credential or mutation');return route.abort();
      }
      if(owner)return route.continue();
      if(customer&&method==='POST'&&!syntheticSites.includes(request.headers().origin)){
        errors.push('Unexpected session origin');return route.abort();
      }
      if(checkout&&path==='/journey-embed.js'&&faults.module){faults.module=false;return route.abort();}
      if(analyze&&method==='POST'&&faults.validation){faults.validation=false;return route.abort();}
      if(customer&&method==='POST'&&faults.customer){faults.customer=false;return route.abort();}
      if(website&&method==='GET'&&faults.read)return route.abort();
      if(website&&method==='POST'){
        if(faults.block){faults.block=false;faults.blockCount++;return route.abort();}
        writes.push(request.postDataJSON());
      }
      try{
        if(api)await pace();
        const response=await route.fetch({url:local+path+url.search,maxRedirects:0,maxRetries:0,timeout:15000});
        if(api)trace.push([method,path,response.status()]);
        if(checkout&&path==='/journey-embed.js'){
          assert.equal(response.headers()['access-control-allow-origin'],request.headers().origin);
          modules.push({origin:request.headers().origin,path});
        }
        if((website||analyze||customer)&&method!=='OPTIONS'){
          safe(await response.text());
          if(customer&&response.ok()){
            const data=(await response.json()).data;
            assert.equal(response.headers()['access-control-allow-origin'],request.headers().origin);
            sessions.push({origin:request.headers().origin,input:request.postDataJSON(),data});
          }
          if(website&&method==='GET'&&response.ok()&&faults.wrongScope){
            faults.wrongScope=false;faults.scopeCount++;
            const body=await response.json();
            body.data.tenantId=rental.tenant;
            return route.fulfill({response,json:body});
          }
          if(website&&method==='POST'&&response.ok()&&faults.drop){
            faults.drop=false;faults.dropCount++;return route.abort();
          }
        }
        return route.fulfill({response});
      }catch{
        errors.push('Invalid local reply '+(api?path:'asset'));
        return route.abort().catch(()=>{});
      }
    });
    return context;
  }
  const page=await (await newContext(auto)).newPage();
  const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
  const link=(name,root=page)=>root.getByRole('link',{name,exact:true});
  const field=(name,root=page)=>root.getByLabel(name,{exact:true});
  const keys=async (target,subject=page)=>{
    await target.waitFor();
    for(let i=0;i<90;i++){
      if(await target.evaluate(el=>el===el.getRootNode().activeElement)){
        assert.equal(await target.evaluate(el=>el.matches(':focus-visible')),true);
        return subject.keyboard.press('Enter');
      }
      await subject.keyboard.press('Tab');
    }
    throw Error('Keyboard did not reach requested control');
  };
  const inspect=async (id,subject=page)=>{
    const initial=subject.viewportSize();
    const state=await subject.evaluate(()=>[document.body.innerText,location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]);
    state.forEach(safe);
    for(const width of widths){
      await subject.setViewportSize({width,height:width<768?790:980});
      await subject.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));});
      const overflow=await subject.evaluate(()=>{
        const viewport=document.documentElement.clientWidth;
        const issues=document.documentElement.scrollWidth>viewport+1?['document']:[];
        const root=document.querySelector('dialog[open]')??document.querySelector('main')??document.body;
        const roots=[root];
        for(const parent of roots){
          for(const el of parent.querySelectorAll('*')){
            if(el.shadowRoot)roots.push(el.shadowRoot);
            if(!el.matches('button,a,input,select,textarea'))continue;
            const box=el.getBoundingClientRect();
            if(box.width>0&&(box.left< -1||box.right>viewport+1))issues.push(el.tagName);
          }
        }
        return issues;
      });
      assert.deepEqual(overflow,[],id+' overflow at '+width);
      if([320,1280].includes(width))await subject.screenshot({path:join(report,id+'-'+width+'.png'),fullPage:true,animations:'disabled'});
    }
    await subject.setViewportSize(initial);
    proof.layouts.push(id);
  };

  const signIn=async(subject,identity)=>{
    await field('Email',subject).fill(identity.email);
    await field('Password',subject).fill(identity.password);
    await button('Sign in',subject).click();
    await subject.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
  };
  const signOutIn=async(subject,identity)=>{
    await subject.setViewportSize({width:1280,height:960});
    await button('Sign out',subject).click();
    await signIn(subject,identity);
  };
  const ownerPage=async identity=>{
    const subject=await (await newContext(identity)).newPage();
    await subject.goto(ownerOrigin+'/');
    await signIn(subject,identity);
    return subject;
  };
  const guestPage=async url=>{
    assert.ok(syntheticSites.includes(new URL(url).origin));
    const subject=await (await newContext(null)).newPage();
    await subject.goto(url);
    return subject;
  };
  try{
    await page.goto(ownerOrigin+'/');
    await signIn(page,auto);
    const actions={pool,auto,rental,tour,staff,sites,siteHost,ownerOrigin,checkoutOrigin,api,session,page,proof,
      button,link,field,keys,inspect,ownerPage,guestPage,signIn,signOutIn,faults,trace,writes,sessions,modules,check,pace,
      pageCalls,revoke:fixture.revoke};
    await exerciseProfiles(actions);
    assert.deepEqual(journeyWrites,['save','publish']);
    assert.deepEqual(errors,[]);
    assert.equal(trace.filter(event=>event[2]===429).length,0);
    check('Only authorized loopback requests, bounded writes, no rate limits or uncaught browser exceptions');
  }catch(error){
    console.error('Failed after',proof.checks.at(-1),'recent HTTP statuses',trace.slice(-8),errors);
    let index=0;
    for(const context of contexts)for(const tab of context.pages()){
      if(tab.isClosed())continue;
      const labels=await tab.getByRole('heading').allTextContents().catch(()=>[]);
      const alerts=await tab.getByRole('alert').allTextContents().catch(()=>[]);
      const state=await tab.locator('body').innerText({timeout:1000}).catch(()=>'');
      safe(state);
      console.error('Page',index,labels.slice(-6),alerts.slice(-3));
      await tab.screenshot({path:join(report,'failure-'+index+'.png'),fullPage:true,animations:'disabled',
        mask:[field('Password',tab),field('Email',tab)]}).catch(()=>{});
      index++;
    }
    throw error;
  }finally{await Promise.all(contexts.map(c=>c.close()));}
}
