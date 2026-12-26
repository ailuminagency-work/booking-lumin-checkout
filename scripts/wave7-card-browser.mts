import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {BookingRequest,BookingState} from '@lumin/workflow';
import {createFlowHttpServer} from '../apps/api/src/http';
import {createFlowRepository} from '../apps/api/src/repository';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {createJourneyPayments} from '../apps/api/src/journey-wallet';
import {createJourneyStripeHttp} from '../apps/api/src/journey-stripe-http';
import {processorFixture} from './processor-fixture.mts';
import {syntheticSites} from './wave6-host.mts';

// Intercept the browser SDK only. No card numbers, real credentials, or
// external requests. The customer must still explicitly complete the field.
const sdk=`
window.Stripe=function(publicKey,{stripeAccount}){
  const events={},button=document.createElement('button');
  let complete=false;
  const card={
    mount(el){
      button.type='button';
      button.textContent='Use test card';
      button.onclick=()=>{complete=true;events.change({complete});};
      el.append(button);
      events.ready({});
    },
    on(name,fn){events[name]=fn;},
    destroy(){button.remove();}
  };
  return {
    elements:()=>({create(name){if(name!=='card')throw Error('Unexpected Element');return card;}}),
    async confirmCardPayment(token,options){
      const resume=options===undefined;
      if(!resume&&(!complete||options.payment_method.card!==card))throw Error('Card not submitted');
      await fetch('/synthetic-card-confirm',{method:'POST',body:JSON.stringify({publicKey,stripeAccount,token,resume})});
      throw Error('Synthetic lost SDK reply');
    }
  };
};`;

export async function exerciseCard({pool,sites,browser,websiteLocal,apiOrigin,checkoutOrigin,checkoutLocal,proof,persist,listen}){
  const site=sites.island,{owner:{tenant,actor},siteId,origin}=site;
  const {paymentProcessors:settings}=await processorFixture(pool);
  const read=async()=>(await settings.read(actor,tenant)).processors.find(p=>p.id==='stripe')!;
  for(const action of ['begin','refresh']){
    await settings.write(actor,tenant,{id:'stripe',action,revision:(await read()).revision});
  }
  assert.equal((await read()).status,'CONNECTED');
  const {rows:[{facts,date}]}=await pool.query("select public.payment_connection_facts($1,$2) as facts,"+
    "((now() at time zone 'America/Aruba')::date+8)::text as date",[actor,tenant]);
  const accountId=facts.connections.find(c=>c.provider==='stripe_connect').accountId;
  const env={BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_STRIPE_BOOKING_SITE:siteId,BOOKING_LUMIN_STRIPE_TENANT_ID:tenant,
    STRIPE_CONNECTED_ACCOUNT:accountId,STRIPE_SECRET_KEY:['sk','test','x'.repeat(24)].join('_'),
    STRIPE_PUBLISHABLE_KEY:['pk','test','p'.repeat(24)].join('_'),STRIPE_WEBHOOK_SECRET:['whsec','x'.repeat(24)].join('_')};
  const scope={checkoutOrigin,siteIds:[siteId]};
  let intent,creates=0,charges=0,observations=0,challenge=false;
  const transport=async(url,init)=>{
    const headers=new Headers(init.headers);
    assert.equal(headers.get('Stripe-Account'),accountId);
    assert.equal(init.redirect,'error');
    if(init.method==='POST'){
      assert.equal(url,'https://api.stripe.com/v1/payment_intents');
      assert.ok(headers.has('Idempotency-Key'));
      assert.equal(++creates,1);
      const fields=new URLSearchParams(init.body);
      intent={object:'payment_intent',id:'pi_CardBooking382',livemode:false,client_secret:'pi_CardBooking382_secret_Fixture',
        currency:fields.get('currency'),amount:Number(fields.get('amount')),
        metadata:Object.fromEntries(['tenantId','holdId','bookingId','quoteId'].map(k=>[k,fields.get('metadata['+k+']')]))};
      assert.equal(intent.metadata.tenantId,tenant);
    }else{
      assert.equal(url,'https://api.stripe.com/v1/payment_intents/'+intent.id);
      if(charges)observations++;
    }
    return Response.json({...intent,status:charges?'succeeded':challenge?'requires_action':'requires_payment_method',
      amount_received:charges?intent.amount:0});
  };
  const apiLocal=await listen(createFlowHttpServer({repository:createFlowRepository(pool),ownerOrigins:[],
    customerOrigins:[checkoutOrigin],booking:createJourneyPayments(pool,scope,env,transport),
    journeyStripe:createJourneyStripeHttp(pool,env,scope,transport)}));
  const context=await browser.newContext({locale:'en-US',timezoneId:'UTC',serviceWorkers:'block',viewport:{width:390,height:830}});
  context.setDefaultTimeout(15000);
  const errors=[],sessions=new Set(),events=[];
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.name));
  context.on('page',()=>errors.push('Unexpected popup'));
  let intentRequests=0;
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
    try{
      if(request.url()==='https://js.stripe.com/clover/stripe.js'&&method==='GET')
        return route.fulfill({contentType:'text/javascript',body:sdk});
      if(request.url()===origin+'/synthetic-card-confirm'&&method==='POST'){
        const body=request.postDataJSON();
        assert.equal(body.stripeAccount,accountId);
        assert.equal(body.publicKey,env.STRIPE_PUBLISHABLE_KEY);
        assert.ok(intent&&body.token===intent.client_secret);
        assert.equal(body.resume,challenge);
        if(challenge)assert.equal(++charges,1);
        else challenge=true;
        return route.fulfill({status:204});
      }
      const installed=url.origin===origin&&path==='/'+site.key&&method==='GET';
      const component=url.origin===origin&&path==='/component.js'&&method==='GET';
      const module=url.origin===checkoutOrigin&&path==='/journey-embed.js'&&method==='GET';
      const card=url.origin===apiOrigin&&path==='/api/journey-stripe/intent'&&['POST','OPTIONS'].includes(method);
      const api=url.origin===apiOrigin&&path==='/api/website-booking'&&method==='POST';
      assert.ok((installed||component||module||api||card)&&!url.search,'Unexpected browser destination');
      const local=api||card?apiLocal:module?checkoutLocal:websiteLocal+'/'+syntheticSites.indexOf(origin);
      if(api||module||card)assert.equal(request.headers().origin,origin);
      const response=await route.fetch({url:local+path,maxRetries:0,maxRedirects:0,timeout:15000});
      if(api||module||card)assert.equal(response.headers()['access-control-allow-origin'],origin);
      if(module||component)assert.equal(createHash('sha256').update(await response.body()).digest('hex'),
        module?proof.moduleSha256:proof.framerComponentHostSha256);
      if((api||card)&&method==='POST'){
        const body=request.postDataJSON(),result=await response.json();
        assert.equal(body.siteId,siteId);
        sessions.add(body.sessionKey);
        assert.equal(result.ok,true,'Card operation failed '+path+' '+result.error?.code);
        assert.ok(!JSON.stringify(result).includes(env.STRIPE_SECRET_KEY));
        if(card){
          assert.deepEqual(Object.keys(body).sort(),['quoteId','sessionKey','siteId']);
          assert.equal(body.quoteId,events.at(-1).state.quote.id);
          assert.equal(response.headers()['cache-control'],'no-store');
          assert.equal(result.data.intentId,intent.id);
          assert.equal(result.data.livemode,false);
          intentRequests++;
        }else{
          const {command}=BookingRequest.parse(body),state=BookingState.parse(result.data);
          assert.equal(state.website.versionId,site.initial.activeVersionId);
          assert.ok(!intent||!JSON.stringify(result).includes(intent.client_secret));
          events.push({command,state});
        }
      }
      return route.fulfill({response});
    }catch(e){
      errors.push(e.message);
      await route.abort().catch(()=>{});
    }
  });
  const field=name=>page.getByLabel(name,{exact:true});
  const button=name=>page.getByRole('button',{name,exact:true});
  const press=name=>button(name).press('Enter');
  const stage=async phase=>{
    await page.locator('[data-testid=customer-runtime][data-phase='+phase+']').waitFor();
    const state=events.at(-1).state;
    assert.equal(state.phase,phase);
    assert.equal(await button('Pay with test provider').count(),0);
    if(phase!=='CONFIRMED')assert.equal(await page.getByTestId('booking-reference').count(),0);
    return state;
  };
  const email='card-guest@example.test';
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
    await field('Full name').fill('Card Guest');
    await field('Email address').fill(email);
    await field('Phone number').fill('+12025550197');
    await field(site.question).fill('Guest Host');
    await press('Review booking');
    assert.equal((await stage('REVIEW')).processor,'stripe_connect');
    await button('Use test card').waitFor();
    await page.reload();
    const pending=await stage('REVIEW');
    assert.deepEqual(pending.hold,hold);
    assert.deepEqual(pending.quote,quote);
    const pay=button('Pay with Stripe test card');
    await button('Use test card').waitFor();
    assert.ok(await pay.isDisabled());
    assert.equal(creates,0);
    await press('Use test card');
    await page.getByRole('button',{name:'Pay with Stripe test card',disabled:false}).waitFor();
    for(const width of [320,390,768,1280,1920]){
      await page.setViewportSize({width,height:830});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      for(const control of [button('Use test card'),pay])
        assert.ok(await control.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1&&el.getBoundingClientRect().left>=-1));
      proof.layouts.push({id:'card',step:'review',width,overflow:[]});
    }
    await page.setViewportSize({width:390,height:830});
    await pay.press('Enter');
    const resume=page.getByRole('button',{name:'Resume authentication',disabled:false});
    await resume.waitFor();
    assert.equal(charges,0);
    assert.equal((await stage('REVIEW')).stripeAuthentication,true);
    await page.reload();
    await resume.waitFor();
    assert.equal(await button('Use test card').count(),0);
    assert.equal((await stage('REVIEW')).stripeAuthentication,true);
    await resume.press('Enter');
    const receipt=await stage('CONFIRMED');
    assert.equal(events.at(-1).command.action,'status');
    assert.ok(observations>0);
    await page.reload();
    const fresh=await stage('CONFIRMED');
    assert.equal(fresh.reference,receipt.reference);
    assert.equal(fresh.paymentId,receipt.paymentId);
    assert.deepEqual(fresh.quote,quote);
    assert.equal(await page.getByTestId('booking-reference').innerText(),receipt.reference);
    assert.equal(await page.getByTestId('payment-id').innerText(),receipt.paymentId);
    assert.deepEqual([intentRequests,creates,charges,sessions.size],[2,1,1,1]);
    assert.equal(events.filter(e=>e.command.action==='pay').length,0);
    const {rows}=await pool.query(`select a.state,a.account_id,a.intent_id,a.booking_id,p.id,p.provider,p.provider_intent_id,
      p.amount,p.currency,p.state as status,
      (select count(*)::int from public.website_test_attempts where booking_id=a.booking_id) as simulated,
      (select count(*)::int from public.durable_outbox where booking_id=a.booking_id) as events,
      (select status from public.capacity_holds where booking_id=a.booking_id) as capacity,
      (select status from public.resource_reservations where booking_id=a.booking_id) as resource
      from public.journey_stripe_attempts a join public.payments p using(tenant_id,booking_id)
      where a.tenant_id=$1 and a.quote_id=$2 and a.hold_id=$3 and not a.livemode`,[tenant,quote.id,hold.id]);
    assert.equal(rows.length,1);
    const row=rows[0];
    assert.deepEqual([row.state,row.account_id,row.intent_id,row.provider,row.id,Number(row.amount),row.currency,row.status],
      ['verified',accountId,row.provider_intent_id,'stripe_connect',fresh.paymentId,quote.due,'USD','succeeded']);
    assert.deepEqual([row.simulated,row.events,row.capacity,row.resource],[0,1,'consumed','consumed']);
    assert.equal(row.intent_id,intent.id);
    assert.deepEqual(intent.metadata,{tenantId:tenant,quoteId:quote.id,holdId:hold.id,bookingId:row.booking_id});
    const owner=await createOwnerOperationsApi(pool).read(actor,tenant);
    const matches=owner.bookings.filter(b=>b.quoteId===quote.id);
    assert.equal(matches.length,1);
    const b=matches[0];
    assert.deepEqual([b.id,b.reference,b.paymentId,b.provider,b.paid,b.versionId,b.customer.email],
      [row.booking_id,receipt.reference,receipt.paymentId,row.provider,quote.due,site.initial.activeVersionId,email]);
    assert.deepEqual(errors,[]);
    proof.card={provider:row.provider,bookingId:b.id,paymentId:b.paymentId,quoteId:quote.id,creates,charges,observations,paid:b.paid};
    const message='Stripe test transport and SDK simulation through installed charter, keyboard card field, lost SDK reply, status recovery, reload, owner and SQL reconciliation';
    proof.checks.push(message);
    await persist();
    console.log('PASS',message);
  }catch(e){
    if(errors.length)throw Error('Stripe browser: '+errors.join(', '),{cause:e});
    throw e;
  }finally{await context.close();}
}
