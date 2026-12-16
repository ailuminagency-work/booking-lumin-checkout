import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {exerciseConnections,exerciseProviderIsolation} from './wave2-connections.mts';

const operating='/api/operating-settings',providers='/api/provider-settings';
const widths=[320,390,768,1280,1920];
const forbidden=/(?:\b(?:sk|rk)_(?:live|test)_|acct_mock_[0-9a-f]{24}|Bearer\s|"(?:access_token|refresh_token|secret|secretKey|privateKey|client_secret|password|code_verifier|verifier)"\s*:)/i;
export async function exerciseSettings(fixture){
  const {browser,pool,owner,staff,foreign,ownerOrigin,apiOrigin,apiLocal,authOrigin,proof,report}=fixture;
  const tenant=owner.tenant,trace=[],errors=[],privateValues=[owner,staff,foreign].flatMap(user=>[user.token,user.password]);
  const check=label=>{proof.checks.push(label);console.log('PASS',label);};
  const safe=value=>{
    assert.ok(!forbidden.test(value)&&!privateValues.some(secret=>value.includes(secret)),'Sensitive material visible outside auth boundary');
  };
  const api=async(path,body?,identity=owner,expected=200,target=tenant)=>{
    const headers={Origin:ownerOrigin,'Content-Type':'application/json',...(identity?{Authorization:'Bearer '+identity.token}:{})};
    const result=await fetch(apiLocal+path+'?tenantId='+target,{
      method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,redirect:'error'});
    assert.equal(result.status,expected,path+' '+(body?.action??'read'));
    const raw=await result.text();
    safe(raw);
    const json=JSON.parse(raw);
    if(expected!==200){assert.equal(json.ok,false);assert.ok(!json.data);return;}
    assert.equal(json.ok,true);
    assert.equal(json.data.tenantId,target);
    return json.data;
  };
  let dropReply=false,blockWrite=false,dropped=false,blocked=false,offline=false;
  const makePage=async identity=>{
    const context=await browser.newContext({viewport:{width:1280,height:970},locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),method=request.method();
      const path=url.pathname;
      const login=path==='/auth/v1/token'&&url.origin===authOrigin;
      const session=path==='/_portal/session'&&url.origin===ownerOrigin;
      const settings=url.origin===apiOrigin&&[operating,providers].includes(path);
      const target=url.origin===apiOrigin?apiLocal:url.origin===authOrigin?identity.identityLocal:url.origin===ownerOrigin?ownerOrigin:null;
      if(!target||(!['GET','OPTIONS'].includes(method)&&!(method==='POST'&&(settings||session||login)))){
        errors.push('Unexpected destination or mutation');return route.abort();
      }
      if(url.origin===ownerOrigin)return route.continue();
      if(settings&&method==='GET'&&offline)return route.abort();
      if(settings&&method==='POST'&&blockWrite){blocked=true;blockWrite=false;return route.abort();}
      try{
        const response=await route.fetch({url:target+path+url.search,maxRedirects:0,maxRetries:0,timeout:15000});
        trace.push([method,path,response.status()]);
        if(settings&&method!=='OPTIONS'){
          const raw=await response.text();
          safe(raw);
          if(method==='POST'&&path===providers){
            const payload=request.postDataJSON();
            if(payload.verifier)privateValues.push(payload.verifier);
          }
          if(method==='POST'&&response.status()===200&&dropReply){
            dropped=true;dropReply=false;return route.abort();
          }
        }
        return route.fulfill({response});
      }catch{
        errors.push('Invalid local reply '+path);
        return route.abort().catch(()=>{});
      }
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.name));
    page.setDefaultTimeout(9000);
    await page.goto(ownerOrigin+'/');
    return page;
  };
  const page=await makePage(owner);
  const button=(name,host=page)=>host.getByRole('button',{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const visible=text=>page.getByText(text,{exact:true}).first().waitFor();
  const keys=async target=>{
    await target.waitFor();
    for(let i=0;i<70;i++){
      if(await target.evaluate(el=>el===document.activeElement)){
        assert.equal(await target.evaluate(el=>el.matches(':focus-visible')),true);
        return page.keyboard.press('Enter');
      }
      await page.keyboard.press('Tab');
    }
    throw Error('Keyboard navigation did not reach expected control');
  };
  const login=async(p,identity)=>{
    await p.getByLabel('Email',{exact:true}).fill(identity.email);
    await p.getByLabel('Password',{exact:true}).fill(identity.password);
    await button('Sign in',p).click();
    await p.getByRole('heading',{name:'Dashboard',exact:true}).waitFor();
  };
  const inspect=async id=>{
    const original=page.viewportSize();
    const text=await page.evaluate(()=>[document.body.innerText,location.href,JSON.stringify(sessionStorage),JSON.stringify(localStorage)]);
    text.forEach(safe);
    for(const width of widths){
      await page.setViewportSize({width,height:width>=768?980:790});
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));});
      const overflows=await page.evaluate(()=>{
        const viewport=document.documentElement.clientWidth;
        const issues=document.documentElement.scrollWidth>viewport+1?['document']:[];
        for(const tile of document.querySelectorAll('.settings-groups > a')){
          const title=tile.querySelector('strong').getBoundingClientRect();
          const summary=tile.querySelector('span').getBoundingClientRect();
          if(summary.top<title.bottom-1&&summary.left<title.right+3)issues.push('title/summary spacing');
        }
        const active=document.querySelector('[role=dialog],dialog[open]')??document.querySelector('main');
        for(const el of active.querySelectorAll('button,input,select,textarea,a')){
          const box=el.getBoundingClientRect();
          if(box.width>0&&(box.left< -1||box.right>viewport+1))issues.push(el.tagName);
        }
        return issues;
      });
      assert.deepEqual(overflows,[],id+' overflow at '+width);
      if([320,1280].includes(width))await page.screenshot({path:join(report,id+'-'+width+'.png'),fullPage:true,animations:'disabled'});
    }
    await page.setViewportSize(original);
    proof.layouts.push(id);
  };
  const settings=async p=>{
    const action=p.getByRole('link',{name:'Settings',exact:true});
    if(!await action.isVisible())await button('Menu',p).click();
    await action.click();
  };
  const navigate=async(label,path)=>{
    if(new URL(page.url()).pathname!=='/settings')await page.getByRole('link',{name:/Back to settings/}).click();
    await page.getByRole('navigation',{name:'Settings sections'}).getByRole('link',{name:new RegExp('^'+label+'\\b','i')}).click();
    await page.waitForURL(ownerOrigin+'/settings/'+path);
  };
  const pending=()=>page.getByRole('alert').first().waitFor();
  const stored=async()=> (await pool.query("select settings->'operating' as data from public.tenant_settings where tenant_id=$1",[tenant])).rows[0]?.data;
  const locations=async()=> (await pool.query("select id,name,address->>'display' as address,location_type as type,active from public.locations where tenant_id=$1 order by name",[tenant])).rows;
  const saved=()=>visible('Saved and verified.');
  try{
    const initial=await api(operating);
    const started=Date.now();
    assert.equal(initial.locations.length,0);
    const first={action:'location',revision:initial.revision,idempotencyKey:randomUUID(),location:{id:null,name:'First office',type:'office',address:'Palm Beach 1',active:true}};
    await api(operating,first);
    await login(page,owner);
    await settings(page);
    await page.getByRole('navigation',{name:'Settings sections'}).waitFor();
    await page.getByText('Checking current settings…',{exact:true}).first().waitFor({state:'hidden'});
    await inspect('settings');
    await navigate('Business','business');
    await button('Edit business').waitFor();
    await inspect('business');
    await keys(button('Edit business'));
    await field('Business phone').fill('invalid');
    await button('Save changes').click();
    await pending();
    assert.equal((await api(operating)).phone,'');
    await button('Cancel').click();
    await button('Edit business').click();
    assert.equal(await field('Business phone').inputValue(),'');
    check('A · Invalid phone refused and Cancel restores verified value');
    await field('Business phone').fill('+1 (202) 555-0101');
    const identity={name:'Island Tours & Sails',email:'sales@example.test',locale:'en-US',websiteUrl:'https://island.example.test/',timezone:'UTC'};
    await field('Business name').fill(identity.name);
    await field('Business email').fill(identity.email);
    await field('Locale').fill('en-us');
    await field('Website').fill(identity.websiteUrl);
    await field('Timezone').fill(identity.timezone);
    await button('Save changes').click();
    await visible('Confirm the impact of changing your timezone.');
    assert.equal((await api(operating)).timezone,'America/Aruba');
    await page.getByRole('checkbox',{name:/Confirm timezone change/}).check();
    await inspect('edit-business');
    await keys(button('Save changes'));
    await saved();
    await page.locator('.portal-account-label strong').filter({hasText:identity.name}).waitFor();
    assert.equal((await pool.query('select name from public.tenants where id=$1',[tenant])).rows[0].name,identity.name);
    await visible('+12025550101');
    assert.equal((await stored()).phone,'+12025550101');
    assert.equal((await api(operating)).phone,'+12025550101');
    await page.reload();
    await visible('+12025550101');
    await page.locator('.portal-account-label strong').filter({hasText:identity.name}).waitFor();
    await button('Sign out').click();
    await login(page,owner);
    await settings(page);
    await navigate('Business','business');
    await visible('+12025550101');
    check('A · Normalized phone reconciles in UI, API, SQL, reload and fresh login');
    const base=await api(operating);
    const settingsRow=await stored();
    const tenantRow=(await pool.query('select name,timezone from public.tenants where id=$1',[tenant])).rows[0];
    for(const [key,value] of Object.entries(identity)){
      await visible(value);
      assert.equal(base[key],value);
      assert.equal(tenantRow[key]??settingsRow[key],value);
    }
    check('A · Name, contact, website, normalized locale and explicitly approved timezone persist');
    await button('Edit business').click();
    const concurrent={action:'identity',revision:base.revision,idempotencyKey:randomUUID(),phone:'+12025550102',
      name:base.name,email:base.email,locale:base.locale,websiteUrl:base.websiteUrl,timezone:base.timezone,acknowledgeTimezone:false};
    await api(operating,concurrent);
    await field('Business phone').fill('+12025550103');
    await button('Save changes').click();
    await button('Reload settings').click();
    await visible('+12025550102');
    assert.equal((await stored()).phone,'+12025550102');
    check('A · Concurrent change wins over stale form and can be reloaded');
    await button('Edit business').click();
    await field('Business phone').fill('+12025550104');
    blockWrite=true;
    await button('Save changes').click();
    await pending();
    assert.ok(blocked);
    assert.equal((await stored()).phone,'+12025550102');
    assert.equal(await page.getByText('Saved and verified.',{exact:true}).count(),0);
    await page.reload();
    await visible('+12025550102');
    check('A · Request lost before send cannot claim a successful save');
    await button('Edit business').click();
    await field('Business phone').fill('+12025550105');
    dropReply=true;
    await button('Save changes').click();
    await page.getByText('Saved and verified.',{exact:true}).or(page.getByRole('alert')).first().waitFor();
    assert.ok(dropped);
    assert.equal((await stored()).phone,'+12025550105');
    await page.reload();
    await visible('+12025550105');
    check('A · Lost reply after commit recovers persisted phone');
    offline=true;
    await page.reload();
    await button('Retry').click({trial:true});
    assert.equal(await button('Edit business').count(),0);
    offline=false;
    await button('Retry').click();
    await visible('+12025550105');
    check('A · Read outage stays bounded and retries successfully');

    await page.setViewportSize({width:390,height:840});
    await navigate('Locations','locations');
    await visible('First office');
    await button('Add location').click();
    await field('Location name').fill('Second office');
    await button('Save location').click();
    await visible('Enter a location address.');
    assert.equal((await locations()).length,1);
    await field('Address').fill('Oranjestad 2');
    await page.getByRole('combobox',{name:'Location role'}).selectOption('departure');
    await inspect('add-location');
    await button('Save location').click();
    await saved();
    await visible('Second office');
    const rows=await locations();
    assert.equal(rows.length,2);
    const second=rows.find(r=>r.name==='Second office');
    assert.ok(second?.active&&second.address==='Oranjestad 2'&&second.type==='departure');
    await page.reload();
    await visible('Second office');
    await inspect('locations');
    const read=await api(operating);
    assert.ok(read.locations.some(l=>l.id===second.id&&l.address===second.address));
    check('B · Second location persists with an authoritative identity');
    const locationCard=page.getByRole('article').filter({hasText:'Second office'});
    await button('Edit location',locationCard).click();
    await field('Address').fill('Oranjestad 3');
    await button('Save location').click();
    await visible('Oranjestad 3');
    await button('Deactivate',locationCard).click();
    await button('Activate',locationCard).waitFor();
    assert.equal((await locations()).find(r=>r.id===second.id).active,false);
    await button('Activate',locationCard).click();
    await button('Deactivate',locationCard).waitFor();
    const finalLocations=await locations();
    assert.equal(finalLocations.length,2);
    assert.deepEqual(finalLocations.find(r=>r.id===second.id),{...second,address:'Oranjestad 3'});
    check('B · Edit and activation preserve the location ID');

    await navigate('Booking defaults','defaults');
    await button('Edit defaults').click();
    await field('Lead time (minutes)').fill('1440');
    await field('Booking horizon (days)').fill('1');
    await page.getByRole('combobox',{name:'Slot interval (minutes)'}).selectOption('30');
    await button('Save defaults').click();
    await visible('Minimum notice must be shorter than the booking horizon.');
    assert.equal((await api(operating)).defaults,null);
    await field('Lead time (minutes)').fill('120');
    await field('Booking horizon (days)').fill('14');
    await inspect('booking-defaults');
    await button('Save defaults').click();
    await saved();
    const expected={leadTimeMinutes:120,horizonDays:14,slotIntervalMinutes:30};
    assert.deepEqual((await stored()).defaults,expected);
    await page.reload();
    await button('Edit defaults').click();
    assert.equal(await field('Lead time (minutes)').inputValue(),'120');
    await button('Cancel').click();
    await navigate('Website','domains');
    await visible(identity.websiteUrl);
    await page.getByText(/first-owner\.example\.test/).first().waitFor();
    await inspect('website');
    await page.getByRole('link',{name:'Manage business information'}).click();
    await visible('+12025550105');
    check('B · Saved booking defaults and Wave 1 website source survive navigation');

    // Keep the server's real shared rate limit. Pace the three groups into independent
    // minute windows even on fast runners or when the provider matrix grows.
    const nextWindow=async start=>new Promise<void>(ok=>setTimeout(ok,Math.max(0,start+61000-Date.now())));
    await nextWindow(started);
    const connectionsStarted=Date.now();
    const loseReply=async send=>{
      dropped=false;dropReply=true;
      await send();
      await page.getByRole('alert').first().waitFor();
      assert.equal(dropped,true);
    };
    const writeCount=()=>trace.filter(([method,path])=>method==='POST'&&path===providers).length;
    await exerciseConnections({...fixture,page,button,api,check,inspect,keys,navigate,providers,loseReply,writeCount});
    await nextWindow(connectionsStarted);
    await exerciseProviderIsolation({...fixture,api,check,providers});
    await page.goto(ownerOrigin+'/integrations');
    await page.waitForURL(ownerOrigin+'/settings/integrations');
    await page.getByRole('heading',{name:'Integrations',exact:true}).waitFor();
    const calendarCard=page.getByRole('article',{name:'Calendar',exact:true});
    await calendarCard.locator('[data-status="CONNECTED"]').filter({hasText:/^Connected \(test\)$/}).waitFor();
    const calendarSettings=calendarCard.getByRole('link',{name:'Open calendar settings',exact:true});
    assert.equal(await calendarSettings.getAttribute('href'),'/settings/calendar');
    await inspect('integrations');
    await calendarSettings.click();
    await page.waitForURL(ownerOrigin+'/settings/calendar');
    await page.getByRole('region',{name:'Calendar provider'}).locator('[data-status="CONNECTED"]').waitFor();
    check('E · Direct integrations alias routes to the verified calendar connection');

    const final=await api(operating);
    for(const unauthorized of [staff,foreign]){
      await api(operating,undefined,unauthorized,403);
      await api(operating,{...concurrent,revision:final.revision,idempotencyKey:randomUUID()},unauthorized,403);
    }
    assert.deepEqual(await api(operating),final);
    assert.equal((await api(operating,undefined,foreign,200,foreign.tenant)).locations.length,0);
    const staffPage=await makePage(staff);
    await login(staffPage,staff);
    await staffPage.goto(ownerOrigin+'/settings/payments');
    await staffPage.getByText(/Only a business owner can manage/).waitFor();
    assert.equal(await button('Connect',staffPage).count(),0);
    await staffPage.context().close();
    check('E · Staff UI blocks connection edits and staff and foreign settings writes are rejected');

    await navigate('Business','business');
    await button('Edit business').click();
    assert.equal(await field('Timezone').isEditable(),false,'Timezone must lock after calendar provisioning');
    await field('Business phone').fill('+12025550109');
    assert.equal(fixture.revokeOwner(),true);
    await button('Save changes').click();
    await button('Sign in').waitFor();
    assert.ok(trace.some(([method,path,status])=>method==='POST'&&path===operating&&status===401));
    assert.equal(await field('Business phone').count(),0);
    assert.equal(await page.getByText(identity.name,{exact:true}).count(),0);
    assert.equal((await stored()).phone,'+12025550105');
    check('E · Calendar locks timezone, revoked owner session clears data and cannot save');
    assert.deepEqual(errors,[]);
    assert.equal(trace.filter(row=>row[2]===429).length,0);
    check('E · No unexpected destinations, runtime errors or sensitive responses observed');
  }catch(error){
    console.error('Failed after',proof.checks.at(-1),'recent API statuses',trace.slice(-9),errors);
    console.error('Headings',await page.getByRole('heading').allTextContents());
    if(!errors.length)await page.screenshot({path:join(report,'failure.png'),fullPage:true,mask:[field('Password'),field('Email')]}).catch(()=>{});
    throw error;
  }finally{await page.context().close();}
}
