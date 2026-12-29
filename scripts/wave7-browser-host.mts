import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {syntheticSites} from './wave6-host.mts';

// Intercept the three test domains and forward unmodified traffic to loopback.
// All successful replies must come from the built module and the actual HTTP server.
export async function openCustomer({browser,apiOrigin,apiLocal,websiteLocal,checkoutOrigin,checkoutLocal,proof,report,provider},site,id){
  const context=await browser.newContext({locale:'en-US',timezoneId:'UTC',serviceWorkers:'block',
    viewport:{width:390,height:830}});
  context.setDefaultTimeout(7500);
  const page=await context.newPage();
  const messages=[],errors=[],sessions=new Set();
  const duplicateMessages=[];
  let duplicate,opening=false,payGate,releaseGate,gateTimer;
  const payments=[];
  let blockBefore='',dropAfter='',modules=0;
  let failFirstModule=id==='charter',retried=false;
  page.on('pageerror',e=>errors.push(e.name));
  context.on('page',p=>{
    if(!opening||duplicate)errors.push('Unexpected secondary window');
    p.on('pageerror',e=>errors.push(e.name));
  });
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
    try{
      const installed=url.origin===site.origin&&path==='/'+site.key&&method==='GET';
      const module=url.origin===checkoutOrigin&&path==='/journey-embed.js'&&method==='GET';
      const api=url.origin===apiOrigin&&path==='/api/website-booking'&&method==='POST';
      const component=url.origin===site.origin&&path==='/component.js'&&method==='GET'&&['shared','charter'].includes(id);
      const retry=module&&id==='charter'&&!failFirstModule&&!retried&&url.search==='?retry=1';
      assert.ok((installed||module||api||component)&&(!url.search||retry),'Unexpected browser destination or method');
      const local=api?apiLocal:module?checkoutLocal:websiteLocal+'/'+syntheticSites.indexOf(site.origin);
      if(api||module)assert.equal(request.headers().origin,site.origin);
      if(module&&failFirstModule){
        failFirstModule=false;
        return route.abort();
      }
      if(retry)retried=true;
      const body=api?BookingRequest.parse(JSON.parse(request.postData())):null;
      const action=body?.command.action;
      const isPrimary=body&&request.frame().page()===page;
      const events=isPrimary?messages:duplicateMessages;
      if(body){
        assert.equal(request.headers().authorization,undefined);
        assert.equal(body.siteId,site.siteId);
        sessions.add(body.sessionKey);
        if(isPrimary&&action===blockBefore){
          messages.push({action,blocked:true});
          blockBefore='';
          return route.abort();
        }
        // Real browser tabs both press Pay. Let the HTTP requests race rather
        // than completing one before sending the other. No reply is generated here.
        if(action==='pay'&&payGate){
          payments.push(body.command);
          if(payments.length===2){clearTimeout(gateTimer);releaseGate();}
          await payGate;
          assert.equal(payments.length,2);
        }
      }
      const response=await route.fetch({url:local+path+url.search,maxRetries:0,maxRedirects:0,timeout:15000});
      if(api||module)assert.equal(response.headers()['access-control-allow-origin'],site.origin);
      if(component)assert.equal(createHash('sha256').update(await response.body()).digest('hex'),proof.framerComponentHostSha256);
      if(module){
        assert.equal(createHash('sha256').update(await response.body()).digest('hex'),proof.moduleSha256);
        modules++;
      }
      if(body){
        const result=await response.json();
        if(result.ok){
          assert.equal(response.status(),200);
          const data=BookingState.parse(result.data);
          assert.equal(data.website.versionId,site.initial.activeVersionId);
          assert.equal(data.website.siteId,site.siteId);
          assert.deepEqual(data.website.profile,site.profile);
          assert.equal(data.website.contract.serviceName,site.service.name);
          // Keep the actual HTTP response in flight while the provider
          // delivers twice. The browser still receives the stale response.
          const earlyReference=id==='shared'&&action==='pay'&&data.phase==='PROCESSING'
            ?await provider.finish(data.quote.id):undefined;
          events.push({action,data,command:body.command,earlyReference});
          if(isPrimary&&action===dropAfter){
            dropAfter='';
            messages.at(-1).dropped=true;
            return route.abort();
          }
        }else{
          assert.ok(result.error?.code);
          events.push({action,error:result.error.code});
        }
      }
      return route.fulfill({response});
    }catch(error){
      errors.push(error.name+' '+String(error.message).slice(0,180));
      return route.abort().catch(()=>{});
    }
  });

  const runtime=page.getByTestId('customer-runtime');
  const incident=async()=>{
    proof.failure={id,errors,actions:messages.map(m=>[m.action,m.error??m.data?.phase??'blocked']),
      duplicate:duplicateMessages.map(m=>[m.action,m.error??m.data?.phase]),
      anomaly:await page.locator('[role=alert]').allTextContents().catch(()=>[])};
    await page.screenshot({path:join(report,id+'-failure.png')}).catch(()=>{});
    console.error(proof.failure);
  };
  const inspect=async step=>{
    const prior=page.viewportSize();
    const widths=['shared','charter'].includes(id)?[320,390,768,810,1200,1280,1920]:[320,390,768,1280,1920];
    for(const width of widths){
      await page.setViewportSize({width,height:width<768?830:1000});
      const actual=await runtime.evaluate(async root=>{
        await document.fonts.ready;
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
        const css=getComputedStyle(root),viewport=document.documentElement.clientWidth;
        const overflow=document.documentElement.scrollWidth>viewport+1?['document']:[];
        let controls=0;
        for(const el of root.querySelectorAll('h2,h3,button,input,select,dd,dt,[role=alert]')){
          const box=el.getBoundingClientRect();
          if(el.matches('button,input,select'))controls++;
          if(!box.width||!box.height||box.left< -1||box.right>viewport+1||
            (!el.matches('input,select')&&el.scrollWidth>el.clientWidth+2))overflow.push(el.tagName);
        }
        return {width:viewport,overflow,controls,phase:root.dataset.phase,version:root.dataset.version,
          primary:css.getPropertyValue('--site-primary').trim(),radius:css.getPropertyValue('--site-radius').trim(),
          heading:getComputedStyle(root.querySelector('h2')).fontFamily,body:css.fontFamily};
      });
      proof.layouts.push({id,step,...actual});
      assert.equal(actual.width,width);
      assert.deepEqual(actual.overflow,[],id+' '+step+' '+width+' layout');
      assert.equal(actual.version,site.initial.activeVersionId);
      assert.equal(actual.radius,site.profile.radius+'px');
      assert.equal(actual.primary,site.profile.primary);
      assert.ok(actual.heading.includes(site.profile.headingFont)&&actual.body.includes(site.profile.bodyFont));
      if((width===320||width===1280)&&['configure','review','confirmed'].includes(step))
        await page.screenshot({path:join(report,id+'-'+step+'-'+width+'.png'),fullPage:true});
    }
    await page.setViewportSize(prior);
  };
  const data=(action,phase)=>{
    const last=messages.at(-1);
    assert.equal(last.action,action);
    assert.equal(last.data?.phase,phase);
    return last.data;
  };
  const verify=()=>{
    assert.deepEqual(errors,[]);
    assert.equal(sessions.size,1,'Refresh lost the logical transaction');
    assert.ok(modules>=3);
    assert.equal(retried,id==='charter');
    assert.equal(blockBefore+dropAfter,'');
    assert.equal(messages.filter(m=>m.action==='pay').length,1);
    return messages.map(m=>({action:m.action,state:m.error??m.data?.phase??'blocked',dropped:m.dropped??false}));
  };
  const keyboard=async (control,tab=page)=>{
    await control.waitFor();
    for(let i=0;i<90;i++){
      if(await control.evaluate(el=>el.getRootNode().activeElement===el)){
        assert.equal(await control.evaluate(el=>el.matches(':focus-visible')),true);
        return tab.keyboard.press('Enter');
      }
      await tab.keyboard.press('Tab');
    }
    throw Error('Unreachable keyboard action in '+id);
  };
  const payInBothTabs=async review=>{
    opening=true;
    const popup=page.waitForEvent('popup');
    // The browser itself inherits tab storage through its same-origin opener.
    await page.evaluate(()=>{window.open(location.href,'_blank');});
    duplicate=await popup;
    opening=false;
    const pay=tab=>tab.getByRole('button',{name:'Pay with test provider',exact:true});
    await pay(duplicate).waitFor();
    assert.equal(duplicateMessages.length,1);
    assert.equal(duplicateMessages[0].action,'status');
    assert.equal(duplicateMessages[0].data.phase,'REVIEW');
    assert.deepEqual(duplicateMessages[0].data.quote,review.quote);
    assert.deepEqual(duplicateMessages[0].data.hold,review.hold);
    assert.deepEqual(duplicateMessages[0].data.customer,review.customer);
    payGate=new Promise<void>(ok=>{
      releaseGate=ok;
      gateTimer=setTimeout(ok,6000);
    });
    await Promise.all([keyboard(pay(page)),keyboard(pay(duplicate),duplicate)]);
    await duplicate.getByTestId('booking-reference').waitFor();
    assert.equal(payments.length,2);
    assert.equal(new Set(payments.map(p=>p.quoteId)).size,1);
    assert.equal(new Set(payments.map(p=>p.idempotencyKey)).size,2);
    await duplicate.reload();
    await duplicate.getByTestId('booking-reference').waitFor();
    assert.deepEqual(duplicateMessages.map(m=>m.action),['status','pay','status']);
    await page.bringToFront();
  };
  const checkDuplicate=async receipt=>{
    const reference=await duplicate.getByTestId('booking-reference').innerText();
    assert.equal(reference,receipt.reference);
    for(const event of duplicateMessages.slice(1)){
      assert.equal(event.data.phase,'CONFIRMED');
      assert.equal(event.data.reference,receipt.reference);
      assert.equal(event.data.paymentId,receipt.paymentId);
      assert.deepEqual(event.data.quote,receipt.quote);
    }
    assert.equal(await duplicate.getByTestId('payment-id').innerText(),receipt.paymentId);
    return duplicateMessages.map(m=>({action:m.action,state:m.data.phase}));
  };
  return {page,runtime,messages,inspect,incident,data,verify,keyboard,payInBothTabs,checkDuplicate,
    close:()=>{clearTimeout(gateTimer);return context.close();},
    interrupt:fault=>{blockBefore=fault.before??'';dropAfter=fault.after??'';}};
}
