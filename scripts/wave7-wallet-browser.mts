import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createJourneyPayments} from '../apps/api/src/journey-wallet';
import {processorFixture} from './processor-fixture.mts';
import {syntheticSites} from './wave6-host.mts';
import {paypalTransport} from './wave7-wallet.mts';

export async function exerciseWallet({pool,sites,browser,websiteLocal,apiOrigin,checkoutOrigin,checkoutLocal,proof,persist,listen}){
  const site=sites.island,{owner:{tenant,actor},siteId,origin}=site;
  const {paymentProcessors:settings}=await processorFixture(pool);
  const read=async()=>(await settings.read(actor,tenant)).processors.find(p=>p.id==='paypal')!;
  for(const action of ['begin','refresh']){
    await settings.write(actor,tenant,{id:'paypal',action,revision:(await read()).revision,...(action==='begin'?{shareSetup:true}:{})});
  }
  assert.equal((await read()).status,'CONNECTED');
  const {rows:[{facts,date}]}=await pool.query("select public.payment_connection_facts($1,$2) as facts,"+
    "((now() at time zone 'America/Aruba')::date+6)::text as date",[actor,tenant]);
  const merchant=facts.connections.find(c=>c.provider==='paypal_sandbox').accountId;
  const transport=paypalTransport();
  const booking=createJourneyPayments(pool,{checkoutOrigin,siteIds:[siteId]},{
    BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_PAYPAL_BOOKING_SITE:siteId,BOOKING_LUMIN_PAYPAL_TENANT_ID:tenant,
    PAYPAL_SANDBOX_MERCHANT_ID:merchant,BOOKING_LUMIN_PAYPAL_RETURN_URL:checkoutOrigin+'/journey-paypal/return',
    PAYPAL_SANDBOX_CLIENT_ID:'synthetic-application',PAYPAL_SANDBOX_SECRET:'fixture',PAYPAL_SANDBOX_ATTRIBUTION_ID:'sandbox',
  },transport.fetchImpl);
  const apiLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
    customerOrigins:[checkoutOrigin],booking}));
  const context=await browser.newContext({locale:'en-US',timezoneId:'UTC',serviceWorkers:'block',viewport:{width:390,height:830}});
  context.setDefaultTimeout(15000);
  const errors=[],sessions=new Set(),events=[];
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.name)));
  const page=await context.newPage();
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
    try{
      // No provider traffic. Only a real navigation to this exact order may
      // display the synthetic approval page, and an explicit POST approves.
      if(request.url()===transport.approvalUrl()){
        assert.ok(request.isNavigationRequest());
        if(method==='GET')return route.fulfill({contentType:'text/html',body:'<form method="post"><button>Approve sandbox order</button></form>'});
        assert.equal(method,'POST');
        assert.equal(request.headers().origin,url.origin);
        transport.approve();
        return route.fulfill({contentType:'text/html',body:'<h1>Approved</h1>'});
      }
      const installed=url.origin===origin&&path==='/'+site.key&&method==='GET';
      const component=url.origin===origin&&path==='/component.js'&&method==='GET';
      const module=url.origin===checkoutOrigin&&path==='/journey-embed.js'&&method==='GET';
      const api=url.origin===apiOrigin&&path==='/api/website-booking'&&method==='POST';
      assert.ok((installed||component||module||api)&&!url.search,'Unexpected browser destination');
      const local=api?apiLocal:module?checkoutLocal:websiteLocal+'/'+syntheticSites.indexOf(origin);
      if(api||module)assert.equal(request.headers().origin,origin);
      const response=await route.fetch({url:local+path,maxRetries:0,maxRedirects:0,timeout:15000});
      if(api||module)assert.equal(response.headers()['access-control-allow-origin'],origin);
      if(module||component)assert.equal(createHash('sha256').update(await response.body()).digest('hex'),
        module?proof.moduleSha256:proof.framerComponentHostSha256);
      if(api){
        const body=BookingRequest.parse(request.postDataJSON()),result=await response.json();
        assert.equal(body.siteId,siteId);
        sessions.add(body.sessionKey);
        assert.equal(result.ok,true,'Wallet operation failed '+body.command.action+' '+result.error?.code);
        const state=BookingState.parse(result.data);
        assert.equal(state.website.versionId,site.initial.activeVersionId);
        events.push({command:body.command,state});
      }
      return route.fulfill({response});
    }catch(e){
      errors.push(e.message);
      await route.abort().catch(()=>{});
    }
  });
  const field=name=>page.getByLabel(name,{exact:true});
  const press=name=>page.getByRole('button',{name,exact:true}).press('Enter');
  const stage=async phase=>{
    await page.locator('[data-testid=customer-runtime][data-phase='+phase+']').waitFor();
    const state=events.at(-1).state;
    assert.equal(state.phase,phase);
    assert.equal(await page.getByRole('button',{name:'Pay with test provider'}).count(),0);
    if(phase!=='CONFIRMED')assert.equal(await page.getByTestId('booking-reference').count(),0);
    return state;
  };
  const email='wallet-guest@example.test';
  try{
    await page.goto(site.source);
    await stage('CONFIGURE');
    await field('Guest count').fill('6');
    await field('Private lunch').check();
    await page.locator('[data-field=date] input').fill(date);
    await press('Check availability');
    await page.getByTestId('booking-option').first().press('Enter');
    const {quote}=await stage('QUOTED');
    assert.equal(quote.due,96000);
    assert.equal(quote.currency,'USD');
    await press('Hold selection');
    const {hold}=await stage('HELD');
    await field('Full name').fill('Wallet Guest');
    await field('Email address').fill(email);
    await field('Phone number').fill('+12025550198');
    await field(site.question).fill('Guest Host');
    await press('Review booking');
    assert.equal((await stage('REVIEW')).processor,'paypal_sandbox');
    await press('Pay with PayPal sandbox');
    assert.equal((await stage('ACTION_REQUIRED')).approvalUrl,transport.approvalUrl());
    await page.reload();
    const pending=await stage('ACTION_REQUIRED');
    assert.deepEqual(pending.hold,hold);
    assert.deepEqual(pending.quote,quote);
    const link=page.getByRole('link',{name:/Open PayPal sandbox/});
    assert.equal(await link.getAttribute('href'),transport.approvalUrl());
    assert.match(await link.getAttribute('rel'),/noopener/);
    for(const width of [320,390,768,1280,1920]){
      await page.setViewportSize({width,height:830});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.ok(await link.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
      proof.layouts.push({id:'wallet',step:'approval',width,overflow:[]});
    }
    await page.setViewportSize({width:390,height:830});
    const [popup]=await Promise.all([context.waitForEvent('page'),link.press('Enter')]);
    await popup.getByRole('button',{name:'Approve sandbox order'}).press('Enter');
    await popup.getByRole('heading',{name:'Approved'}).waitFor();
    await popup.close();
    await page.bringToFront();
    await press('Check status');
    assert.equal((await stage('REVIEW')).captureReady,true);
    assert.equal(transport.captures(),0);
    await press('Confirm PayPal payment');
    const receipt=await stage('CONFIRMED');
    await page.reload();
    const fresh=await stage('CONFIRMED');
    assert.equal(fresh.reference,receipt.reference);
    assert.equal(fresh.paymentId,receipt.paymentId);
    assert.deepEqual(fresh.quote,quote);
    assert.equal(await page.getByTestId('booking-reference').innerText(),receipt.reference);
    assert.equal(await page.getByTestId('payment-id').innerText(),receipt.paymentId);
    assert.equal(transport.captures(),1);
    assert.equal(sessions.size,1);
    assert.deepEqual(events.filter(e=>e.command.action==='pay').map(e=>e.command.testInstrument),['paypal_sandbox','paypal_capture']);
    const {rows}=await pool.query(`select a.state,a.account_id,a.capture_id,a.booking_id,p.id,p.provider,p.provider_intent_id,
      p.amount,p.currency,p.state as status,
      (select count(*)::int from public.website_test_attempts where booking_id=a.booking_id) as simulated,
      (select count(*)::int from public.durable_outbox where booking_id=a.booking_id) as events,
      (select status from public.capacity_holds where booking_id=a.booking_id) as capacity,
      (select status from public.resource_reservations where booking_id=a.booking_id) as resource
      from public.journey_paypal_attempts a join public.payments p using(tenant_id,booking_id)
      where a.tenant_id=$1 and a.quote_id=$2 and a.hold_id=$3 and not a.livemode`,[tenant,quote.id,hold.id]);
    assert.equal(rows.length,1);
    const row=rows[0];
    assert.deepEqual([row.state,row.account_id,row.capture_id,row.provider,row.id,Number(row.amount),row.currency,row.status],
      ['verified',merchant,row.provider_intent_id,'paypal_sandbox',fresh.paymentId,quote.due,'USD','succeeded']);
    assert.deepEqual([row.simulated,row.events,row.capacity,row.resource],[0,1,'consumed','consumed']);
    const owner=await createOwnerOperationsApi(pool).read(actor,tenant);
    const matches=owner.bookings.filter(b=>b.quoteId===quote.id);
    assert.equal(matches.length,1);
    const b=matches[0];
    assert.deepEqual([b.id,b.reference,b.paymentId,b.provider,b.paid,b.versionId,b.customer.email],
      [row.booking_id,receipt.reference,receipt.paymentId,row.provider,quote.due,site.initial.activeVersionId,email]);
    assert.deepEqual(errors,[]);
    proof.wallet={provider:row.provider,bookingId:b.id,paymentId:b.paymentId,quoteId:quote.id,captures:transport.captures(),paid:b.paid};
    const message='PayPal sandbox transport simulation through installed charter, approval tab, keyboard confirmation, reload, owner and SQL reconciliation';
    proof.checks.push(message);
    await persist();
    console.log('PASS',message);
  }catch(e){
    if(errors.length)throw Error('Wallet browser: '+errors.join(', '),{cause:e});
    throw e;
  }finally{await context.close();}
}
