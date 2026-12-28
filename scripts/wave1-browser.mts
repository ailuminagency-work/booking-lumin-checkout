import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {ownerSetupQuestions} from '@lumin/contracts';
import {detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';

const cases={
  EQUIPMENT_RENTAL:{name:'Synthetic Equipment',options:['DATE_RANGE_RESOURCE','LOCATION','TURNAROUND'],
    answers:{pricingUnit:'Hour',pickupLocation:'Palm Beach',turnaroundMinutes:'60'},offer:'Camera kit'},
  EVENT_RENTAL:{name:'Synthetic Events',options:['DATE_RANGE_RESOURCE','LOCATION','TURNAROUND'],
    answers:{pricingUnit:'Day',pickupLocation:'Palm Beach',turnaroundMinutes:'60'},offer:'Event tent'},
  AUTO_DETAILING:{name:'Synthetic Auto Spa',options:['TIME_SLOT_SERVICE','CONFIGURABLE_PACKAGE','MOBILE_OR_SHOP','SERVICE_AREA','RESOURCE_CAPACITY','VEHICLE_INPUT','PAYMENTS'],
    answers:{serviceMode:'Both',durationMinutes:'90',serviceArea:'Oranjestad',capacityModel:'Bays'},offer:'Interior and exterior detail'},
  VEHICLE_RENTAL:{name:'Synthetic Island Wheels',options:['DATE_RANGE_RESOURCE','EXCLUSIVE_RESOURCE','LOCATION','TURNAROUND','ODOMETER','MAINTENANCE','VEHICLE_CATEGORIES','PAYMENTS'],
    answers:{pricingUnit:'Day',pickupLocation:'Palm Beach',minimumMinutes:'1440',turnaroundMinutes:'90',ageRule:'Yes',minimumAge:'25'},offer:'Compact car'},
  TOURS_EXPERIENCES:{name:'Aruba Life · Synthetic',options:['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','DATE_RANGE_RESOURCE','RESERVATION_GROUP'],
    answers:{allocation:'Both',schedule:'Mixed',maxGuests:'42',paymentPolicy:'Full payment',ageRule:'Yes',minimumAge:'25'},offer:'Private Catamaran, ATV, motorcycle, event table and package'},
  HOUSEKEEPING:{name:'Synthetic Housekeeping',options:['TIME_SLOT_SERVICE','RESOURCE_CAPACITY','SERVICE_AREA','PROPERTY_INPUT'],
    answers:{serviceArea:'Noord',durationMinutes:'120',crewCapacity:'2'},offer:'Home cleaning'},
  JUNK_REMOVAL:{name:'Synthetic Removal',options:['TIME_SLOT_SERVICE','RESOURCE_CAPACITY','SERVICE_AREA','LOAD_SIZE'],
    answers:{serviceArea:'Oranjestad',crewCapacity:'4'},offer:'Full load removal'},
};
export async function exerciseOwner({browser,destinations,apiOrigin,apiLocal,identity,type,width,pool,report,row,tokens}){
  const {actor,ownerOrigin}=identity;
  const specimen=cases[type],slug='synthetic-'+type.toLowerCase().replaceAll('_','-');
  const website=type==='TOURS_EXPERIENCES',detail=type==='AUTO_DETAILING',rental=type.endsWith('_RENTAL');
  const context=await browser.newContext({viewport:{width,height:width<768?780:980},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
  const trace=[],errors=[];
  const complete=label=>{row.checks.push(label);};
  const readSetup=async()=> (await pool.query('select revision,document,capabilities,tenant_id from public.owner_setup_documents where actor_id=$1',[actor])).rows[0];
  let interrupted=false,lostAck=false,created,readbacks=0,unsent=false,createAttempts=0;
  const write=async body=>fetch(apiLocal+'/api/owner-setup',{method:'POST',headers:{Origin:ownerOrigin,Authorization:'Bearer '+identity.token,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),target=destinations.get(url.origin),method=request.method();
    if(!target){errors.push('Unexpected destination');return route.abort();}
    const login=url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token';
    const setup=url.origin===apiOrigin&&url.pathname==='/api/owner-setup';
    const discovery=url.origin===apiOrigin&&url.pathname==='/api/owner-setup/discover';
    const session=url.origin===ownerOrigin&&url.pathname==='/_portal/session';
    if(!['GET','OPTIONS'].includes(method)&&!(method==='POST'&&(login||setup||discovery||session))){
      errors.push('Unexpected write to '+url.pathname);return route.abort();
    }
    if(detail&&!interrupted&&setup&&method==='GET'){
      interrupted=true;
      return route.abort();
    }
    if(type==='JUNK_REMOVAL'&&!unsent&&setup&&method==='POST'){
      unsent=true;
      return route.abort();
    }
    if(setup&&method==='POST'&&request.postDataJSON().action==='create'){
      createAttempts++;
      if(website)await new Promise(ok=>setTimeout(ok,250));
    }
    // Chromium must handle same-origin session cookies directly. Only the two
    // synthetic HTTPS API origins are translated to isolated loopback endpoints.
    if(url.origin===ownerOrigin)return route.continue();
    try{
      const response=await route.fetch({url:target+url.pathname+url.search,maxRedirects:0,maxRetries:0,timeout:15000});
      trace.push([method,url.pathname,response.status()]);
      if(setup&&method==='POST'&&request.postDataJSON().action==='create'&&response.status()===200){
        created=request.postDataJSON();
        if(rental&&!lostAck){
          lostAck=true;
          return route.abort();
        }
      }
      if(created&&setup&&method==='GET'&&response.status()===200)readbacks++;
      return route.fulfill({response});
    }catch(error){errors.push('Local request failed '+url.pathname);return route.abort().catch(()=>{});}
  });
  const page=await context.newPage();
  page.on('response',reply=>{if(reply.url()===ownerOrigin+'/_portal/session')trace.push(['POST','/_portal/session',reply.status()]);});
  page.on('pageerror',e=>errors.push(e.name));
  page.setDefaultTimeout(8500);
  const button=name=>page.getByRole('button',{name,exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true});
  const field=name=>name==='Password'?page.getByLabel(name,{exact:true}):
    page.getByRole('textbox',{name,exact:true}).or(page.getByRole('combobox',{name,exact:true}));
  const dashboard=heading('Dashboard');
  const login=async()=>{
    await field('Email').fill(identity.email);
    await field('Password').fill(identity.password);
    await button('Sign in').click();
  };
  const viaKeyboard=async target=>{
    await target.waitFor();
    for(let i=0;i<60;i++){
      if(await target.evaluate(el=>el===document.activeElement)){
        assert.equal(await target.evaluate(el=>el.matches(':focus-visible')),true);
        return page.keyboard.press('Enter');
      }
      await page.keyboard.press('Tab');
    }
    throw Error('Action unreachable by keyboard');
  };
  const advance=async()=>detail?viaKeyboard(button('Continue')):button('Continue').click();
  const inspect=async id=>{
    const original=page.viewportSize();
    const widths=[320,390,768,1280,1920,5120];
    for(const w of widths){
      await page.setViewportSize({width:w,height:w===5120?1440:w<768?780:980});
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));});
      const issues=await page.evaluate(()=>{
        const viewport=document.documentElement.clientWidth;
        const errors=document.documentElement.scrollWidth>viewport+1?['page']:[] as string[];
        for(const el of document.querySelectorAll('button,input,select,textarea')){
          const box=el.getBoundingClientRect();
          if(box.width>0&&(box.left< -1||box.right>viewport+1))errors.push(el.tagName);
        }
        return errors;
      });
      assert.deepEqual(issues,[],id+' overflow at '+w);
      if(website&&[320,1280].includes(w))await page.screenshot({path:join(report,id+'-'+w+'.png'),fullPage:true,animations:'disabled',mask:[field('Password')]});
    }
    await page.setViewportSize(original);
    complete(id+' fits '+widths.join('/'));
  };
  const verifyAccount=async()=>{
    const rows=(await pool.query('select m.tenant_id,m.role,t.name,t.slug,t.timezone,t.currency,p.business_type from public.tenant_members m join public.tenants t on t.id=m.tenant_id join public.business_profiles p on p.tenant_id=t.id and p.creator_id=m.user_id where m.user_id=$1',[actor])).rows;
    const state=await readSetup();
    assert.ok(state?.tenant_id);
    assert.deepEqual(rows,[{tenant_id:state.tenant_id,role:'BUSINESS_OWNER',name:specimen.name,slug,timezone:'America/Aruba',currency:'USD',business_type:type}]);
    assert.deepEqual(state.document,created.document);
    assert.deepEqual(state.document.answers,specimen.answers);
    assert.deepEqual([...state.capabilities].sort(),[...specimen.options].sort());
    assert.equal(state.document.source,website?'website':'manual');
    assert.ok(state.document.facts.some(f=>f.key==='offerings'&&f.status==='confirmed'&&f.value===specimen.offer));
    assert.ok(state.document.facts.every(f=>['confirmed','rejected'].includes(f.status)));
    assert.equal(state.revision,created.revision+1);
    return state;
  };
  try{
    await page.goto(ownerOrigin+'/');
    await heading('Sign in to your business').waitFor();
    await inspect('sign-in');
    if(detail){
      await field('Email').fill(identity.email);
      await field('Password').fill('synthetic-incorrect');
      await button('Show password').click();
      assert.equal(await field('Password').getAttribute('type'),'text');
      await button('Hide password').click();
      assert.equal(await field('Password').getAttribute('type'),'password');
      await button('Sign in').click();
      await page.getByRole('alert').first().waitFor();
      assert.equal(await readSetup(),undefined);
      complete('wrong credentials rejected, password visibility works');
    }
    await login();
    if(detail){
      await button('Retry').click();
      assert.ok(interrupted);
      complete('initial read outage recovers');
    }
    await heading('Set up your business').waitFor();
    await button('Configure manually').waitFor();
    await inspect('source');
    if(website){
      await button('Analyze website URL').click();
      await field('Website URL').fill('http://127.0.0.1/private');
      await button('Analyze website').click();
      await page.getByRole('alert').first().waitFor();
      assert.ok(!trace.some(row=>row[1]==='/api/owner-setup/discover'));
      await button('Back').click();
      await button('Analyze website URL').click();
      await field('Website URL').fill('https://island.example.test/');
      await button('Analyze website').click();
      complete('unsafe URL blocked, back and valid URL recover');
    }else if(detail)await viaKeyboard(button('Configure manually'));
    else await button('Configure manually').click();
    if(type==='JUNK_REMOVAL'){
      await button('Retry same request').click();
      assert.ok(unsent);
      complete('blocked write retried safely');
    }
    await field('Business type').waitFor();
    await inspect('type');
    if(website){
      await button('Accept business type').click();
      await button('Accept business type').waitFor({state:'detached'});
      assert.equal(await field('Business type').inputValue(),type);
      await button('Reject business type').click();
      await button('Reject business type').waitFor({state:'detached'});
      await field('Business type').selectOption(type);
    }else await field('Business type').selectOption(type);
    assert.deepEqual((await page.getByRole('list',{name:'Capabilities'}).getByRole('listitem').allTextContents()).sort(),specimen.options.map(c=>c.replaceAll('_',' ').toLowerCase()).sort());
    await advance();
    await field('Business name').waitFor();
    await inspect('facts');
    await field('Business name').fill(specimen.name);
    await field('Business slug').fill(slug);
    await field('Timezone').fill('America/Aruba');
    await field('Currency').fill('USD');
    await field('Location').fill('Palm Beach');
    await field('Offerings').fill(specimen.offer);
    if(website){
      await advance();
      await page.getByRole('alert').first().waitFor();
      assert.equal((await readSetup()).document.step,'facts');
      await button('Reject Visible pricing').click();
      await page.getByText('Draft saved.',{exact:true}).waitFor();
      const accepts=await page.getByRole('button',{name:/^Accept /}).evaluateAll(elements=>elements.map(el=>el.getAttribute('aria-label')));
      assert.ok(accepts.length>0);
      for(const name of accepts){
        await button(name).click();
        await button(name).waitFor({state:'detached'});
      }
      complete('website proposal edited and price rejected');
    }
    if(detail){
      await field('Timezone').fill('Continent/Unknown');
      await advance();
      await page.getByRole('alert').first().waitFor();
      assert.equal((await readSetup()).document.step,'facts');
      await field('Timezone').fill('America/Aruba');
      complete('invalid timezone blocked');
    }
    await button('Save draft').click();
    await page.getByText('Draft saved.',{exact:true}).waitFor();
    assert.equal((await readSetup()).document.name,specimen.name);
    if(type==='JUNK_REMOVAL'){
      tokens.delete(identity.token);
      await field('Business name').fill('Should not persist');
      await button('Save draft').click();
      await heading('Sign in to your business').waitFor();
      assert.equal((await readSetup()).document.name,specimen.name);
      identity.token=randomUUID();
      tokens.set(identity.token,actor);
      await login();
      await field('Business name').waitFor();
      assert.equal(await field('Business name').inputValue(),specimen.name);
      complete('expired credential rejected and fresh login restores saved draft only');
    }
    if(type==='HOUSEKEEPING'){
      const existing=await readSetup();
      const updated={...existing.document,slug:'from-another-tab'};
      const reply=await write({action:'save',revision:existing.revision,document:updated});
      assert.equal(reply.status,200);
      await reply.arrayBuffer();
      await field('Business slug').fill('stale-edit');
      await button('Save draft').click();
      await button('Reload saved setup').click();
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('input')).some(el=>el.value==='from-another-tab'));
      assert.equal(await field('Business slug').inputValue(),updated.slug);
      await field('Business slug').fill(slug);
      await button('Save draft').click();
      await page.getByText('Draft saved.',{exact:true}).waitFor();
      complete('stale draft refused, reloaded competing write and saved');
    }
    await page.reload();
    await field('Business name').waitFor();
    assert.equal(await field('Business name').inputValue(),specimen.name);
    assert.equal(await field('Offerings').inputValue(),specimen.offer);
    complete('draft saved and restored after full refresh');
    if(detail){
      await button('Back').click();
      await heading('Choose your business type').waitFor();
      await button('Back').click();
      await button('Resume setup').click();
      await heading('Choose your business type').waitFor();
      assert.equal(await field('Business type').inputValue(),type);
      await advance();
      await field('Business name').waitFor();
      assert.equal(await field('Business name').inputValue(),specimen.name);
      complete('resume setup from source preserves draft');
    }
    await advance();
    await heading('Operating details').waitFor();
    if(rental){
      await advance();
      await page.getByRole('alert').first().waitFor();
      assert.equal((await readSetup()).document.step,'questions');
      complete('missing rental details blocked');
    }
    if(type==='EQUIPMENT_RENTAL'||type==='EVENT_RENTAL'){
      assert.equal(await page.getByText(/minimum (driver )?age|driver age|guest limit|service area|vehicle odometer/i).count(),0);
    }
    for(const q of ownerSetupQuestions(type,specimen.answers)){
      if(q.options)await field(q.label).selectOption({label:specimen.answers[q.key]});
      else await field(q.label).fill(specimen.answers[q.key]);
    }
    await inspect('questions');
    await advance();
    await heading('Review your business').waitFor();
    await inspect('summary');
    await button('Back').click();
    await heading('Operating details').waitFor();
    await advance();
    await heading('Review your business').waitFor();
    const draft=await readSetup();
    assert.equal(draft.tenant_id,null);
    assert.deepEqual(draft.document.answers,specimen.answers);
    assert.equal((await pool.query('select count(*)::int n from public.tenant_members where user_id=$1',[actor])).rows[0].n,0);
    complete('summary and back retain answers without creation');
    if(detail)await viaKeyboard(button('Create business'));
    else if(website)await button('Create business').dblclick();
    else await button('Create business').click();
    if(rental){
      await button('Reload saved setup').click();
      assert.ok(lostAck);
      complete('lost creation acknowledgement reconciled');
    }
    await heading('Business created').waitFor();
    assert.equal(createAttempts,1);
    if(website)complete('double click creates only one request');
    assert.ok(readbacks>0,'creation did not read its persisted document');
    await inspect('created');
    const stored=await verifyAccount();
    const replay=await Promise.all([write(created),write(created)]);
    for(const reply of replay){
      assert.equal(reply.status,200);
      assert.equal((await reply.json()).data.profile.tenantId,stored.tenant_id);
    }
    const changed=await write({...created,document:{...created.document,slug:'changed-'+slug}});
    assert.equal(changed.status,409);
    await changed.arrayBuffer();
    assert.deepEqual(await verifyAccount(),stored);
    complete('readback, concurrent exact replay, altered replay refused');
    await button('Continue to Dashboard').click();
    await dashboard.waitFor();
    await inspect('dashboard');
    await page.reload();
    await dashboard.waitFor();
    await button('Sign out').click();
    await heading('Sign in to your business').waitFor();
    await page.reload();
    await heading('Sign in to your business').waitFor();
    await login();
    await dashboard.waitFor();
    assert.equal(await button('Configure manually').count(),0);
    assert.deepEqual(await verifyAccount(),stored);
    assert.deepEqual(errors,[]);
    complete('direct Dashboard after refresh, logout respected, fresh login reconciled');
  }catch(error){
    row.requestLog=trace;
    row.errors=errors;
    console.error('Failure',type,'after',row.checks.at(-1),trace.slice(-10),errors);
    console.error('Last screen',await page.getByRole('heading',{level:1}).allTextContents());
    await page.screenshot({path:join(report,'failure.png'),fullPage:true,mask:[field('Password'),field('Email')]}).catch(()=>{});
    throw error;
  }finally{await context.close();}
}
