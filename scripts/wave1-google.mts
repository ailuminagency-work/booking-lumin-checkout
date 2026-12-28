import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {detailingFixtureIdentityOrigin} from './detailing-owner-portal-fixture.mts';

export const googlePortal='https://portal.wave1.example.test';

// No Google calls. Model only the provider handoff and proof-key exchange.
export async function verifyGoogleEntry({browser,apiOrigin,apiLocal,portalLocal,identityLocal,identity}){
  const context=await browser.newContext({viewport:{width:390,height:860},serviceWorkers:'block'});
  const errors=[],states=new Set<string>();
  let callback='',challenge='',code='',exchanged=0;
  const cors={'Access-Control-Allow-Origin':googlePortal,'Content-Type':'application/json'};
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    try{
      if(url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/authorize'&&request.method()==='GET'){
        const params=url.searchParams;
        const next=new URL(params.get('redirect_to')!);
        const state=params.get('state')??'';
        assert.equal(params.get('provider'),'google');
        assert.equal(params.get('code_challenge_method'),'S256');
        challenge=params.get('code_challenge')??'';
        assert.match(challenge,/^[a-zA-Z0-9_-]{43}$/);
        assert.equal(next.origin,googlePortal);
        assert.equal(next.searchParams.get('booking_lumin_google_oauth_state'),state);
        assert.match(state,/^[a-f0-9]{64}$/);
        assert.ok(!states.has(state));
        states.add(state);
        if(states.size===1)next.searchParams.set('error','access_denied');
        else {
          code=randomUUID();
          next.searchParams.set('code',code);
        }
        callback=next.href;
        return route.fulfill({status:200,contentType:'text/html',body:'<a href="'+callback.replaceAll('&','&amp;')+'">Return to Portal</a>'});
      }
      if(url.origin===detailingFixtureIdentityOrigin&&url.pathname==='/auth/v1/token'&&request.method()==='POST'){
        assert.equal(url.searchParams.get('grant_type'),'pkce');
        const payload=request.postDataJSON();
        assert.ok(code&&payload.auth_code===code);
        assert.equal(createHash('sha256').update(payload.code_verifier).digest('base64url'),challenge);
        code='';
        exchanged++;
        return route.fulfill({status:200,headers:cors,body:JSON.stringify({access_token:identity.token})});
      }
      if(url.origin===googlePortal&&url.pathname==='/_portal/session'&&request.method()==='POST'){
        // Cover the degraded browser case explicitly. Full cookie persistence uses
        // the real static host directly in the seven password-based stories.
        return route.fulfill({status:503,body:''});
      }
      const target=url.origin===googlePortal?portalLocal:url.origin===apiOrigin?apiLocal:url.origin===detailingFixtureIdentityOrigin?identityLocal:null;
      assert.ok(target&&['GET','OPTIONS'].includes(request.method()));
      const response=await route.fetch({url:target+url.pathname+url.search,maxRetries:0,maxRedirects:0});
      return route.fulfill({response});
    }catch{
      errors.push('Unexpected synthetic OAuth request '+url.pathname);
      return route.abort().catch(()=>{});
    }
  });
  try{
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.name));
    const start=page.getByRole('button',{name:'Continue with Google',exact:true});
    const back=page.getByRole('link',{name:'Return to Portal'});
    await page.goto(googlePortal+'/');
    await start.click();
    await back.click();
    await page.getByText(/Google sign-in was cancelled or rejected/).waitFor();
    assert.equal(exchanged,0);
    await start.click();
    await back.click();
    await page.getByRole('button',{name:'Configure manually'}).waitFor();
    await page.getByText(/Sign in again after refreshing this browser/).waitFor();
    assert.equal(exchanged,1);
    assert.equal(new URL(page.url()).search,'');
    await page.getByRole('button',{name:'Sign out'}).click();
    await start.waitFor();
    await page.goto(callback);
    await page.getByText(/Google sign-in could not be verified/).waitFor();
    assert.equal(exchanged,1);
    assert.deepEqual(errors,[]);
    return {synthetic:true,denied:true,pkceVerified:true,callbackReplayRejected:true,resumeOutageDisclosed:true};
  }finally{await context.close();}
}
