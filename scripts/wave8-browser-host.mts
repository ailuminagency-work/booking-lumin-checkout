import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {OwnerOperations,MovePreview} from '@lumin/contracts';
import {BookingRequest,BookingState,WebsiteSession,JourneyDocument,SaveJourney} from '@lumin/workflow';

const endpoint='/api/owner-operations';
const widths=[320,390,768,1280,1920,5120];
const viewports=widths.map(width=>({width,height:width===5120?1440:width<768?780:960}));
const saved='Saved and verified.';
export const button=(root,name)=>root.getByRole('button',{name,exact:true});
export const link=(root,name)=>root.getByRole('link',{name,exact:true});
export const field=(root,name)=>['Offering','Booking state','Sort by','Confirmed booking'].includes(name)
  ?root.getByRole('combobox',{name,exact:true}):root.getByLabel(name,{exact:true});
export const heading=(root,name)=>root.getByRole('heading',{name,exact:true,level:1}).waitFor();
export const body=page=>page.getByTestId('operations-detail');
export const dialog=page=>page.getByTestId('operations-action');
export const shown=(root,text)=>root.getByText(text,{exact:true}).first().waitFor();
export const nav=(page,name)=>link(page.getByRole('navigation',{name:'Owner operations'}),name);

// Check the final foreground and opaque alert surface together. The shell
// and editor both style alerts, and a mixed light/dark pair can hide a conflict.
export async function alertContrast(root){
  const [fg,bg]=await root.getByRole('alert').evaluate(el=>[
    getComputedStyle(el.querySelector('p')??el).color,getComputedStyle(el).backgroundColor,
  ]);
  function luminance(rgb){
    assert.match(rgb,/^rgb\(/);
    const [r,g,b]=rgb.match(/\d+/g).map(v=>Number(v)/255)
      .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return 0.2126*r+0.7152*g+0.0722*b;
  }
  const a=luminance(fg),b=luminance(bg);
  assert.ok((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,'Unreadable alert '+fg+' on '+bg);
}

export async function keyboard(page,target){
  await target.waitFor();
  for(let n=0;n<110;n++){
    if(await target.evaluate(el=>el===document.activeElement)){
      assert.ok(await target.evaluate(el=>el.matches(':focus-visible')),'Missing visible focus');
      return page.keyboard.press('Enter');
    }
    await page.keyboard.press('Tab');
  }
  throw Error('Keyboard did not reach '+target);
}

// Only the isolated Journey trial opts into validating and saving a draft.
// Never forward a publication, rollback, another offering or another tenant.
function trialDraft(req,url,identity,site){
  if(req.headers().origin!==identity.ownerOrigin||req.headers().authorization!=='Bearer '+identity.token||
     url.search!=='?tenantId='+identity.tenant)return false;
  try{
    const input=req.postDataJSON();
    if(url.pathname==='/api/owner-journey/validate')
      return JourneyDocument.parse(input).serviceId===site.service.id;
    if(url.pathname==='/api/owner-journey'){
      const save=SaveJourney.parse(input);
      return save.action==='save'&&save.serviceId===site.service.id&&save.document.serviceId===site.service.id;
    }
  }catch{return false;}
  return false;
}

export async function ownerBrowser(harness,site,run){
  const {browser,apiOrigin,authOrigin,ownerOrigin,proof,report,login,persist}=harness;
  const identity=await login(site.owner);
  const errors=[],posts=[],reads=[],previews=[],trace=[],guestReplies=[];
  const faults={read:false,drop:false,dropped:0};
  const context=await browser.newContext({viewport:{width:1280,height:950},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  // Browser requests target separate public aliases. Playwright's route.fetch
  // would otherwise add Portal's loopback cookie after rewriting their hosts.
  // Forward the browser's actual guest headers and bytes in a clean transport.
  const publicTransport=await harness.request.newContext();
  context.setDefaultTimeout(12000);
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.name)));
  const safe=value=>assert.ok(![identity.password,identity.token].some(secret=>value.includes(secret)),'Credential in rendered output');
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
    const api=url.origin===apiOrigin,owner=url.origin===ownerOrigin,auth=url.origin===authOrigin;
    const operation=api&&path===endpoint,preview=api&&path===endpoint+'/preview';
    const module=url.origin===harness.checkoutOrigin&&path==='/journey-embed.js'&&method==='GET';
    const guestBooking=api&&path==='/api/website-booking'&&method==='POST';
    const guestPreview=api&&path==='/api/website-session'&&method==='POST';
    const guest=guestBooking||guestPreview;
    const website=harness.sites.get(url.origin);
    const local=module?harness.checkoutLocal:guest?harness.guestLocal:api?identity.apiLocal:auth?identity.identityLocal:owner?ownerOrigin:website;
    const draft=harness.trialDrafts===true&&api&&method==='POST'&&path.startsWith('/api/owner-journey')&&trialDraft(req,url,identity,site);
    const allowedPost=draft||operation||preview||guest||(api&&path==='/api/owner-calendar/check')||(owner&&path==='/_portal/session')||(auth&&path==='/auth/v1/token');
    if(!local||website&&(path!=='/'||url.search||req.headers().authorization)||
      !['GET','OPTIONS'].includes(method)&&!(method==='POST'&&allowedPost)){
      errors.push('Unexpected origin or mutation');return route.abort();
    }
    if(owner)return route.continue();
    if(operation&&method==='GET'&&faults.read)return route.abort();
    try{
      if(guest||module){
        assert.equal(req.headers().origin,site.origin);
        assert.equal(req.headers().authorization,undefined);
        assert.equal(url.search,'');
      }
      const destination=local+path+url.search,options={maxRedirects:0,maxRetries:0,timeout:10000};
      const headers=guest||module||website?await req.allHeaders():null;
      if(headers)assert.ok(!('cookie' in headers)&&!('authorization' in headers));
      const response=headers
        ?await publicTransport.fetch(destination,{...options,headers,method,data:req.postDataBuffer()??undefined})
        :await route.fetch({...options,url:destination});
      if(api)trace.push([method,path,response.status()]);
      if(guest||module)assert.equal(response.headers()['access-control-allow-origin'],site.origin);
      if(module)assert.equal(createHash('sha256').update(await response.body()).digest('hex'),proof.moduleSha256);
      if(guestPreview){
        assert.equal(response.status(),200);
        const data=WebsiteSession.parse((await response.json()).data);
        assert.equal(data.siteId,site.siteId);
        assert.equal(data.versionId,site.initial.activeVersionId);
        assert.equal('testBookingAvailable' in data,false);
      }
      if(guestBooking){
        const input=BookingRequest.parse(req.postDataJSON());
        assert.equal(input.siteId,site.siteId);
        assert.equal(response.status(),200);
        const data=BookingState.parse((await response.json()).data);
        assert.equal(data.website.siteId,site.siteId);
        assert.equal(data.website.versionId,site.initial.activeVersionId);
        guestReplies.push({action:input.command.action,data});
      }
      if((operation||preview)&&method!=='OPTIONS'){
        safe(await response.text());
        const input=method==='POST'?req.postDataJSON():null;
        if(operation&&method==='POST')posts.push({input,status:response.status()});
        if(response.ok()){
          const reply=await response.json();
          assert.equal(reply.ok,true);
          const data=preview?MovePreview.parse(reply.data):OwnerOperations.parse(reply.data);
          assert.equal(data.tenantId,identity.tenant);
          if(preview)previews.push({input,data});
          else if(method==='GET')reads.push(data);
          else if(faults.drop){faults.drop=false;faults.dropped++;return route.abort();}
        }
      }
      return await route.fulfill({response});
    }catch(e){
      errors.push('Invalid local response '+path+' '+e.name);
      return route.abort().catch(()=>{});
    }
  });
  const page=await context.newPage();
  const inspect=async id=>{
    const initial=page.viewportSize();
    for(const value of await page.evaluate(()=>[location.href,document.body.innerText,JSON.stringify(localStorage),JSON.stringify(sessionStorage)]))safe(value);
    for(const {width,height} of viewports){
      await page.setViewportSize({width,height});
      assert.deepEqual(await page.evaluate(()=>[window.innerWidth,window.innerHeight]),[width,height]);
      const problems=await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
        const viewport=document.documentElement.clientWidth;
        const list=document.documentElement.scrollWidth>viewport+1?['document']:[];
        for(const el of document.querySelectorAll(':is(.owner-operations,.owner-payments,.owner-journey) :is(button,input,select,a,textarea,summary)')){
          const b=el.getBoundingClientRect();
          if(b.width&&(b.left< -1||b.right>viewport+1))list.push(el.tagName+' '+el.textContent.slice(0,60));
        }
        return list;
      });
      if(width===320||width===1280)await page.screenshot({path:join(report,id+'-'+width+'.png'),animations:'disabled',fullPage:true});
      assert.deepEqual(problems,[],id+' at '+width+' '+JSON.stringify(problems));
    }
    proof.layouts.push({id,widths,viewports});
    await page.setViewportSize(initial);
  };
  const save=async(label,action,keys=false)=>{
    const n=posts.length,m=reads.length;
    const target=button(page,label);
    const started=page.waitForRequest(req=>new URL(req.url()).pathname===endpoint&&req.method()==='POST');
    await Promise.all([started,keys?keyboard(page,target):target.click()]);
    await shown(page,saved);
    assert.equal(posts.length,n+1,'Expected a single write for '+action);
    const {input,status}=posts[n];
    assert.equal(input.action,action);
    assert.equal(status,200);
    const result=reads.slice(m).find(data=>data.receipt?.idempotencyKey===input.idempotencyKey);
    assert.ok(result,'Missing independent readback for '+action);
    const row=(result.leads.find(l=>l.id===result.receipt.objectId)??result.bookings.find(b=>b.id===result.receipt.objectId));
    assert.ok(row);
    assert.equal(result.receipt.action,action);
    assert.equal(result.receipt.revision,row.revision);
    if(input.revision!==undefined)assert.equal(row.revision,input.revision+1);
    proof.transitions.push({action,state:row.state,phase:row.phase,revision:row.revision});
    return row;
  };
  try{
    await page.goto(ownerOrigin+'/');
    await field(page,'Email').fill(identity.email);
    await field(page,'Password').fill(identity.password);
    await button(page,'Sign in').click();
    await heading(page,'Dashboard');
    await run({page,identity,inspect,save,faults,reads,posts,previews,trace,context,guestReplies});
    // Drain pending deliveries before asserting the error log and disposing
    // the request context that owns the fetched responses.
    await context.unrouteAll({behavior:'wait'});
    assert.deepEqual(errors,[]);
    assert.equal(trace.filter(([,path,code])=>path.startsWith(endpoint)&&code>=500).length,0);
  }catch(error){
    console.log('Last API responses',trace.slice(-8),'Browser errors',errors);
    const visible=await page.locator('body').innerText({timeout:2000}).catch(()=>'');
    safe(visible);
    console.log('Last page',visible.slice(0,1500));
    throw error;
  }finally{
    await context.close();
    await publicTransport.dispose();
    await persist();
  }
}
