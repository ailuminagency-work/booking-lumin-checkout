import assert from 'node:assert/strict';

export const processorPath='/api/payment-processors';
const cases=[
  {id:'stripe',label:'Stripe',provider:'stripe_connect',url:'https://connect.stripe.com/setup/synthetic'},
  {id:'paypal',label:'PayPal',provider:'paypal_sandbox',url:'https://www.sandbox.paypal.com/bizsignup/partner/entry?referralToken=synthetic'},
];

// Use the built Portal, authenticated API and disposable connection tables.
// The browser never contacts a processor. Intercept only the precise navigation
// produced by the local fixture. Any other external request fails the suite.
export async function exerciseProcessors({page,keys,inspect,api,check,button,owner,staff,foreign,pool,ownerOrigin,trace}){
  const endpoint=ownerOrigin+'/settings/payments';
  const posts=()=>trace.filter(([method,path])=>method==='POST'&&path===processorPath).length;
  const catalog=()=>api(processorPath);
  const initial=await catalog();
  assert.equal(initial.mode,'SANDBOX');
  const attempt={id:'stripe',action:'begin',revision:0};
  for(const denied of [staff,foreign]){
    await api(processorPath,undefined,denied,403);
    await api(processorPath,attempt,denied,403);
  }
  await api(processorPath,{...attempt,id:'paypal'},owner,400);
  assert.deepEqual(await catalog(),initial);
  check('F · Staff, foreign owners and referrals missing consent cannot start onboarding');

  await page.goto(endpoint);
  for(const [index,{id,label,provider,url}] of cases.entries()){
    const account=()=>page.getByRole('listitem').filter({has:page.getByRole('heading',{name:label,exact:true})});
    const stored=async connected=>{
      const {rows}=await pool.query(
        'select h.resolved_at is not null as resolved,c.status,c.charges_enabled,c.onboarding_complete,'+
        ' coalesce(h.account_id=c.account_id,false) as bound from public.payment_connection_handoffs h '+
        'join public.payment_connections c using(tenant_id,provider) where h.tenant_id=$1 and h.provider=$2',
        [owner.tenant,provider]);
      assert.equal(rows.length,1);
      assert.equal(rows[0].resolved,connected);
      assert.equal(rows[0].bound,connected);
      assert.equal(rows[0].status,connected?'connected':'not_connected');
      assert.equal(rows[0].charges_enabled,connected);
      assert.equal(rows[0].onboarding_complete,connected);
      const snapshot=await catalog();
      assert.equal(snapshot.authorizationUrl,undefined);
      assert.equal(snapshot.processors.find(p=>p.id===id)?.status,connected?'CONNECTED':'AUTHORIZING');
    };
    await keys(button('Add payment processor'));
    const connect=button('Connect '+label);
    if(index===0){
      for(const name of ['Airwallex','Mollie','Mercado Pago']){
        await page.getByRole('heading',{name,exact:true}).waitFor();
        assert.equal(await button('Connect '+name).count(),0);
      }
      await inspect('processor-picker');
    }else{
      const consent=account().getByRole('checkbox',{name:/share this sandbox setup request with paypal/i});
      assert.equal(await consent.isChecked(),false);
      assert.equal(await connect.isEnabled(),false);
      await consent.check();
      assert.equal(await connect.isEnabled(),true);
    }
    const before=posts();
    await page.route(requested=>requested.href===url,async route=>{
      const request=route.request();
      if(!request.isNavigationRequest()||request.method()!=='GET'||request.frame()!==page.mainFrame())return route.abort();
      await route.fulfill({status:200,contentType:'text/plain',body:'Synthetic processor handoff'});
    },{times:1});
    await keys(connect);
    await page.waitForURL(requested=>requested.href===url);
    await page.getByText('Synthetic processor handoff',{exact:true}).waitFor();
    assert.equal(posts(),before+1);
    await stored(false);
    // An untrusted success parameter on return cannot make the UI say Connected.
    await page.goto(endpoint+'?success=true');
    await account().getByText('Authorizing',{exact:true}).waitFor();
    assert.equal(posts(),before+1);
    await keys(button('Refresh status for '+label));
    await account().getByText('Connected',{exact:true}).waitFor();
    assert.equal(posts(),before+2);
    await stored(true);
    await page.reload();
    await account().getByText('Connected',{exact:true}).waitFor();
    assert.equal(posts(),before+2);
    check('F · '+label+' handoff, pending state, verified status and reload agree with one account binding');
  }
  await inspect('processor-accounts');
}
