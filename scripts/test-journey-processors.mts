// Disposable Journey -> connected merchant -> verified payment -> owner readback.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createJourneyStripeHttp} from '../apps/api/src/journey-stripe-http';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';
import {createOwnerOperationsApi} from '../apps/api/src/owner-operations';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {processorFixture} from './processor-fixture.mts';
import {paypalTransport} from './wave7-wallet.mts';
import {createJourneyPayments} from '../apps/api/src/journey-wallet';
import {signStripeTestWebhook} from '@lumin/adapters';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network guard');
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async pool=>{
  const {island}=await prepareRuntimeFixtures(pool,checkout);
  const {origin,siteId,owner:{actor,tenant}}=island;
  const {paymentProcessors:settings}=await processorFixture(pool);
  const state=async id=>(await settings.read(actor,tenant)).processors.find(p=>p.id===id);
  async function connect(id){
    for(const action of ['begin','refresh']){
      await settings.write(actor,tenant,{id,action,revision:(await state(id)).revision,
        ...(id==='paypal'&&action==='begin'?{shareSetup:true}:{})});
    }
    assert.equal((await state(id)).status,'CONNECTED');
    const {rows:[row]}=await pool.query('select public.payment_connection_facts($1,$2) as facts',[actor,tenant]);
    return row.facts.connections.find(c=>c.provider===(id==='paypal'?'paypal_sandbox':'stripe_connect')).accountId;
  }
  const accountId=await connect('stripe');
  const paypal=await connect('paypal');
  assert.ok(accountId&&paypal&&paypal!==accountId);
  const api=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
  async function review(day,runtime=api){
    const sessionKey=randomUUID();
    const send=command=>runtime.execute(origin,{siteId,sessionKey,command});
    const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+$1::int)::text as date",[day]);
    const answers={date,guests:2},customer={name:'Test Guest',email:randomUUID()+'@example.test'};
    const [option]=(await send({action:'availability',answers})).options;
    assert.ok(option);
    const {quote}=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
    const quoteId=quote.id;
    const held=await send({action:'hold',quoteId,idempotencyKey:randomUUID()});
    assert.equal(held.phase,'HELD');
    assert.equal((await send({action:'customer',quoteId,customer,idempotencyKey:randomUUID()})).phase,'REVIEW');
    return {input:{siteId,sessionKey,quoteId},send,quote,customer};
  }
  const env={BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_STRIPE_TENANT_ID:tenant,
    STRIPE_CONNECTED_ACCOUNT:accountId,STRIPE_SECRET_KEY:['sk','test','x'.repeat(24)].join('_'),
    STRIPE_WEBHOOK_SECRET:['whsec','x'.repeat(24)].join('_')};
  let intent,paid=false;
  const transport=async(url,init)=>{
    const headers=new Headers(init.headers);
    assert.equal(headers.get('Stripe-Account'),accountId);
    if(init.method==='POST'){
      assert.equal(url,'https://api.stripe.com/v1/payment_intents');
      const fields=new URLSearchParams(init.body);
      intent={object:'payment_intent',id:'pi_TestBooking382',livemode:false,client_secret:'pi_TestBooking382_secret_Fixture',
        currency:fields.get('currency'),amount:Number(fields.get('amount')),
        metadata:Object.fromEntries(['tenantId','holdId','bookingId','quoteId'].map(k=>[k,fields.get('metadata['+k+']')]))};
    }else assert.equal(url,'https://api.stripe.com/v1/payment_intents/'+intent.id);
    return Response.json({...intent,status:paid?'succeeded':'requires_payment_method',amount_received:paid?intent.amount:0});
  };
  const scope={checkoutOrigin:checkout,siteIds:[siteId]};
  const stripe=createJourneyStripeHttp(pool,env,scope,transport);
  const first=await review(5);
  const created=await stripe.createIntent(origin,first.input);
  assert.equal(created.intentId,intent.id);
  assert.equal(intent.amount,first.quote.due);
  console.log('Stripe payment request bound to verified merchant and server quote');
  const failedEvent=JSON.stringify({id:'evt_declined',type:'payment_intent.payment_failed',account:accountId,livemode:false,
    data:{object:{id:intent.id,object:'payment_intent'}}});
  const failedSignature=signStripeTestWebhook(failedEvent,env.STRIPE_WEBHOOK_SECRET,Math.floor(Date.now()/1000));
  const wrongBusiness=createJourneyStripeHttp(pool,{...env,BOOKING_LUMIN_STRIPE_TENANT_ID:randomUUID()},scope,transport);
  const attemptState=async()=>(await pool.query('select state from public.journey_stripe_attempts where quote_id=$1',[first.quote.id])).rows[0].state;
  assert.deepEqual(await wrongBusiness.webhook(failedEvent,failedSignature),{accepted:true,matched:false});
  assert.equal(await attemptState(),'requires_payment');
  assert.equal((await stripe.webhook(failedEvent,failedSignature)).state,'failed');
  assert.equal(await attemptState(),'failed');
  paid=true;
  const successEvent=(id:string)=>JSON.stringify({id:'evt_paid',type:'payment_intent.succeeded',account:accountId,livemode:false,
    data:{object:{id,object:'payment_intent'}}});
  const signed=(payload:string)=>signStripeTestWebhook(payload,env.STRIPE_WEBHOOK_SECRET,Math.floor(Date.now()/1000));
  const succeeded=successEvent(intent.id);
  assert.equal((await stripe.webhook(succeeded,signed(succeeded))).state,'verified');
  assert.equal(await attemptState(),'verified');
  const verified=await stripe.verify(origin,first.input);
  assert.equal(verified.state,'verified');
  assert.equal((await stripe.webhook(failedEvent,failedSignature)).state,'verified');
  assert.equal(await attemptState(),'verified');
  console.log('PASS signed failure requires the same tenant and account, retry cannot demote verified payment');
  const [receipt,duplicate]=await Promise.all([stripe.confirm(origin,first.input),stripe.confirm(origin,first.input)]);
  assert.deepEqual(duplicate,receipt);
  assert.equal(receipt.provider,'stripe_connect');
  const current=await first.send({action:'status'});
  assert.equal(current.phase,'CONFIRMED');
  const owner=await createOwnerOperationsApi(pool).read(actor,tenant);
  const booking=owner.bookings.find(row=>row.paymentId===current.paymentId);
  assert.equal(booking.provider,receipt.provider);
  assert.equal(booking.paid,first.quote.due);
  assert.equal(booking.reference,current.reference);
  assert.equal(booking.customer.email,first.customer.email);
  console.log('PASS Stripe sandbox fresh receipt',current.phase);
  const replay=await Promise.allSettled([stripe.confirm(origin,first.input)]);
  console.log('Same confirmation after lost reply:',replay[0].status);
  const other=await review(6);
  paid=false;
  const alt=createJourneyStripeHttp(pool,env,scope,async (url,init)=>{
    const body=await (await transport(init.method==='POST'?url:url.replace('pi_SecondOrder',intent.id),init)).json();
    return Response.json({...body,id:'pi_SecondOrder',client_secret:'pi_SecondOrder_secret_Fixture'});
  });
  await alt.createIntent(origin,other.input);
  const otherPay=await Promise.allSettled([other.send({action:'pay',quoteId:other.input.quoteId,idempotencyKey:randomUUID()})]);
  console.log('Simulator after creating Stripe intent:',otherPay[0].status);
  assert.equal(otherPay[0].status,'rejected');
  assert.equal(replay[0].status,'fulfilled');
  assert.deepEqual(replay[0].value,receipt);
  await assert.rejects(other.send({action:'restart',quoteId:other.input.quoteId,idempotencyKey:randomUUID()}));
  const simulator=paypalTransport();
  const walletEnv={BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_PAYPAL_BOOKING_SITE:siteId,
    BOOKING_LUMIN_PAYPAL_TENANT_ID:tenant,PAYPAL_SANDBOX_MERCHANT_ID:paypal,
    BOOKING_LUMIN_PAYPAL_RETURN_URL:checkout+'/journey-paypal/return',
    PAYPAL_SANDBOX_CLIENT_ID:'synthetic-application',PAYPAL_SANDBOX_SECRET:'fixture',PAYPAL_SANDBOX_ATTRIBUTION_ID:'sandbox'};
  const wallet=createJourneyPayments(pool,scope,walletEnv,simulator.fetchImpl);
  const third=await review(7,wallet);
  const quoteId=third.quote.id;
  const start={action:'pay',idempotencyKey:randomUUID(),testInstrument:'paypal_sandbox',quoteId};
  const capture={...start,idempotencyKey:randomUUID(),testInstrument:'paypal_capture'};
  const status={action:'status'};
  assert.equal((await third.send(status)).processor,'paypal_sandbox');
  await assert.rejects(api.execute(origin,{siteId,sessionKey:third.input.sessionKey,command:start}),{code:'INTEGRATION_UNAVAILABLE'});
  await assert.rejects(third.send({...start,testInstrument:'declined_test_card'}));
  const order=await third.send(start);
  assert.equal(order.phase,'ACTION_REQUIRED');
  assert.ok(order.approvalUrl);
  assert.equal((await third.send(start)).approvalUrl,order.approvalUrl);
  await assert.rejects(third.send(capture));
  simulator.approve();
  assert.equal((await third.send(status)).captureReady,true);
  assert.equal(simulator.captures(),0);
  await assert.rejects(third.send({...capture,idempotencyKey:start.idempotencyKey}));
  await pool.query(`create function public.inject_after_capture() returns trigger language plpgsql as $$
    begin raise exception 'synthetic confirmation outage'; end $$;
    create trigger inject_after_capture before insert on public.payments for each row execute function public.inject_after_capture()`);
  await Promise.all([assert.rejects(third.send(capture)),assert.rejects(third.send(capture))]);
  assert.equal(simulator.captures(),1);
  await pool.query('drop trigger inject_after_capture on public.payments');
  const recovered=await third.send(status);
  assert.equal(recovered.phase,'CONFIRMED');
  assert.equal((await third.send(capture)).paymentId,recovered.paymentId);
  await assert.rejects(third.send({...capture,testInstrument:'paypal_sandbox'}));
  assert.equal(simulator.captures(),1);
  const bookings=(await createOwnerOperationsApi(pool).read(actor,tenant)).bookings;
  const matches=bookings.filter(b=>b.quoteId===quoteId);
  assert.equal(matches.length,1);
  assert.equal(matches[0].provider,'paypal_sandbox');
  assert.equal(matches[0].reference,recovered.reference);
  assert.equal(matches[0].paid,third.quote.due);
  assert.equal(matches[0].paymentId,recovered.paymentId);
  assert.equal(matches[0].paymentState,'succeeded');
  const {rows:[counts]}=await pool.query(`select
    (select count(*)::int from public.payments where booking_id=$1) as payments,
    (select count(*)::int from public.durable_outbox where booking_id=$1) as events,
    (select status from public.capacity_holds where booking_id=$1) as capacity,
    (select status from public.resource_reservations where booking_id=$1) as resource`,[matches[0].id]);
  assert.deepEqual(counts,{payments:1,events:1,capacity:'consumed',resource:'consumed'});
  console.log('PASS one PayPal capture across two submissions and failed commit, status recovery, owner and DB reconciliation');
  const fourth=await review(8,wallet);
  const q=fourth.quote.id;
  await fourth.send({...start,quoteId:q,idempotencyKey:randomUUID()});
  simulator.decline();
  assert.equal((await fourth.send(status)).phase,'FAILED');
  assert.equal((await fourth.send({action:'restart',quoteId:q,idempotencyKey:randomUUID()})).phase,'CONFIGURE');
  assert.equal(simulator.captures(),1);
  console.log('PASS declined wallet order, restart without another capture');

  async function expire(id){
    const {rows:[{booking_id,stamp}]}=await pool.query("select booking_id,clock_timestamp()-interval '1 second' stamp "+
      "from public.website_booking_sessions where quote_id=$1",[id]);
    for(const table of ['resource_reservations','capacity_holds']){
      const change=await pool.query('update public.'+table+' set expires_at=$2 where booking_id=$1',[booking_id,stamp]);
      assert.equal(change.rowCount,1);
    }
    await pool.query("update public.website_booking_sessions set record=jsonb_set(jsonb_set(record,"+
      "'{allocation,expiresAt}',to_jsonb($2::text)),'{hold,expiresAt}',to_jsonb($2::text)) where quote_id=$1",
      [id,stamp.toISOString()]);
  }
  await expire(other.input.quoteId);
  paid=true;
  const event=JSON.stringify({id:'evt_late',type:'payment_intent.succeeded',account:accountId,livemode:false,
    data:{object:{id:'pi_SecondOrder',object:'payment_intent'}}});
  const signature=signStripeTestWebhook(event,env.STRIPE_WEBHOOK_SECRET,Math.floor(Date.now()/1000));
  assert.equal((await alt.webhook(event,signature)).state,'reconciliation_required');
  await assert.rejects(alt.confirm(origin,other.input));
  assert.equal((await other.send(status)).phase,'UNKNOWN');

  let outage=true;
  const delayed=createJourneyPayments(pool,scope,walletEnv,async (url,init)=>{
    const reply=await simulator.fetchImpl(url,init);
    if(outage&&simulator.captures()>1)throw Error('lost provider reply');
    return reply;
  });
  const late=await review(9,delayed);
  const lateId=late.quote.id;
  await late.send({...start,quoteId:lateId,idempotencyKey:randomUUID()});
  simulator.approve();
  await assert.rejects(late.send({...capture,quoteId:lateId,idempotencyKey:randomUUID()}));
  await expire(lateId);
  outage=false;
  await assert.rejects(late.send(status),{code:'PAYMENT_UNKNOWN'});
  const observed=(await pool.query(`select a.state,a.capture_id,b.payment_id from public.journey_paypal_attempts a
    join public.bookings b on a.booking_id=b.id where a.quote_id=$1`,[lateId])).rows[0];
  assert.equal(observed.state,'reconciliation_required');
  assert.ok(observed.capture_id);
  assert.equal(observed.payment_id,null);
  await assert.rejects(late.send({action:'restart',quoteId:lateId,idempotencyKey:randomUUID()}));
  assert.equal(simulator.captures(),2);
  console.log('PASS late Stripe success and lost PayPal capture recorded for review without booking or recapture');

  // Receive a stale GET after a newer webhook on a separate DB connection.
  // The older status must never make a review-required intent payable again.
  paid=false;
  const cardEnv={...env,BOOKING_LUMIN_STRIPE_BOOKING_SITE:siteId,STRIPE_PUBLISHABLE_KEY:'pk_test_'+'a'.repeat(24)};
  const stale=async(url,init)=>{
    const body=await (await transport(init.method==='POST'?url:url.replace('pi_ThirdOrder',intent.id),init)).json();
    if(init.method!=='POST'){
      const changed=await pool.query("update public.journey_stripe_attempts set state='reconciliation_required' "+
        "where intent_id='pi_ThirdOrder' and state='requires_payment'");
      assert.equal(changed.rowCount,1);
    }
    return Response.json({...body,id:'pi_ThirdOrder',client_secret:'pi_ThirdOrder_secret_Fixture'});
  };
  const card=createJourneyPayments(pool,scope,cardEnv,stale);
  const handler=createJourneyStripeHttp(pool,cardEnv,scope,stale);
  const fifth=await review(10,card);
  assert.equal((await fifth.send(status)).processor,'stripe_connect');
  await assert.rejects(fifth.send({action:'pay',quoteId:fifth.input.quoteId,idempotencyKey:randomUUID()}));
  await handler.createIntent(origin,fifth.input);
  await assert.rejects(handler.verify(origin,fifth.input),{code:'CONFLICT'});
  await assert.rejects(handler.createIntent(origin,fifth.input));
  await assert.rejects(fifth.send(status),{code:'PAYMENT_UNKNOWN'});
  const after=(await pool.query("select state from public.journey_stripe_attempts where intent_id='pi_ThirdOrder'")).rows[0];
  assert.equal(after.state,'reconciliation_required');
  console.log('PASS stale Stripe GET cannot replace review state, retry a charge or trigger simulator fallback');

  let stripeState='requires_payment_method',creations=0;
  const threeDS=async(url,init)=>{
    if(init.method==='POST')creations++;
    const body=await (await transport(init.method==='POST'?url:url.replace('pi_FourthOrder',intent.id),init)).json();
    return Response.json({...body,id:'pi_FourthOrder',client_secret:'pi_FourthOrder_secret_Fixture',status:stripeState});
  };
  const cardFlow=createJourneyPayments(pool,scope,cardEnv,threeDS);
  const cardHttp=createJourneyStripeHttp(pool,cardEnv,scope,threeDS);
  const sixth=await review(11,cardFlow);
  const original=await cardHttp.createIntent(origin,sixth.input);
  stripeState='requires_action';
  assert.equal((await sixth.send(status)).stripeAuthentication,true);
  const resumed=await cardHttp.createIntent(origin,sixth.input);
  assert.equal(resumed.state,'requires_action');
  assert.equal(resumed.intentId,original.intentId);
  assert.equal(creations,1);
  const restart={action:'restart',quoteId:sixth.input.quoteId,idempotencyKey:randomUUID()};
  await assert.rejects(sixth.send(restart));
  stripeState='canceled';
  assert.equal((await sixth.send(status)).phase,'FAILED');
  assert.equal((await sixth.send(status)).phase,'FAILED');
  await assert.rejects(cardHttp.createIntent(origin,sixth.input));
  assert.equal((await sixth.send(restart)).phase,'CONFIGURE');
  const contradictory=successEvent(original.intentId);
  await assert.rejects(cardHttp.webhook(contradictory,signed(contradictory)),{code:'CONFLICT'});
  assert.equal((await pool.query('select state from public.journey_stripe_attempts where quote_id=$1',[sixth.input.quoteId])).rows[0].state,'canceled');
  assert.equal(creations,1);
  console.log('PASS same-intent Stripe authentication resume and verified cancellation releases only the unpaid booking');
});
