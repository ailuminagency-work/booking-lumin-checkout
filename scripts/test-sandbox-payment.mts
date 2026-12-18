// Run with: node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/test-sandbox-payment.mts
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {createJourneyStripeSandbox} from '../apps/api/src/journey-stripe-sandbox';
import {createRuntimeApi,readReviewedJourneyQuote} from '../apps/api/src/customer-runtime';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Network guard required');
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async pool=>{
  const {island}=await prepareRuntimeFixtures(pool,checkout);
  const {origin,siteId}=island;
  const api=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
  const sessionKey=randomUUID();
  const send=command=>api.execute(origin,{siteId,sessionKey,command});
  const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+5)::text as date");
  const answers={date,guests:2};
  const customer={name:'Test Guest',email:randomUUID()+'@example.test'};
  async function prepare(){
    const [option]=(await send({action:'availability',answers})).options;
    assert.ok(option);
    const quoted=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
    const quoteId=quoted.quote.id;
    assert.equal((await send({action:'hold',quoteId,idempotencyKey:randomUUID()})).phase,'HELD');
    assert.equal((await send({action:'customer',quoteId,customer,idempotencyKey:randomUUID()})).phase,'REVIEW');
    return {quoteId,idempotencyKey:randomUUID()};
  }
  const first=await prepare();
  // Use the actual calendar allocation, quote and session. Stop at a forced
  // transport outage. No external provider or simulated Stripe success.
  const tenantId=island.owner.tenant,accountId='acct_SandboxFixture';
  const load=(id,overrides={})=>readReviewedJourneyQuote(pool,checkout,{siteIds:overrides.sites??[siteId]},
    overrides.origin??origin,{siteId,sessionKey:overrides.key??sessionKey},overrides.tenant??tenantId,id);
  const reviewed=await load(first.quoteId);
  assert.ok(reviewed.quote.due>0);
  assert.deepEqual(Object.keys(reviewed).sort(),['bookingId','hold','quote','tenantId']);
  for(const overrides of [{tenant:randomUUID()},{key:randomUUID()},{sites:[]},{origin:'https://unlisted.example.test'}])
    await assert.rejects(load(first.quoteId,overrides));
  await assert.rejects(load(randomUUID()));
  const requests=[];
  const stripe=createJourneyStripeSandbox({
    environment:'staging',tenantId,accountId,secretKey:['sk','test','x'.repeat(24)].join('_'),
    webhookSecret:['whsec','x'.repeat(24)].join('_'),
    loadVerifiedQuote:async id=>({...await load(id),accountId,intentId:null}),
    fetchImpl:async(url,init)=>{
      requests.push({url,account:new Headers(init.headers).get('Stripe-Account'),
        fields:Object.fromEntries(new URLSearchParams(init.body))});
      return new Response('',{status:503});
    },
  });
  await assert.rejects(stripe.createIntent(first.quoteId),/STRIPE_SANDBOX_UNVERIFIED/);
  assert.deepEqual(requests,[{url:'https://api.stripe.com/v1/payment_intents',account:accountId,
    fields:{amount:String(reviewed.quote.due),currency:'usd','automatic_payment_methods[enabled]':'true',
      'metadata[tenantId]':tenantId,'metadata[bookingId]':reviewed.bookingId,
      'metadata[holdId]':reviewed.hold.id,'metadata[quoteId]':first.quoteId}}]);
  assert.deepEqual(await load(first.quoteId),reviewed);
  const unchanged=await send({action:'status'});
  assert.deepEqual([unchanged.phase,unchanged.reference,unchanged.paymentId],['REVIEW',null,null]);
  console.log('PASS server quote, hold, merchant and session checks. A forced Stripe transport outage left review unchanged.');
  const decline={action:'pay',...first,testInstrument:'declined_test_card'};
  for(const command of [decline,decline,{action:'status'}]){
    const state=await send(command);
    assert.deepEqual([state.phase,state.reference,state.paymentId],['FAILED',null,null]);
  }
  await assert.rejects(load(first.quoteId));
  await assert.rejects(send({action:'pay',...first}),{code:'BOOKING_CONFLICT'});
  const restarted=await send({action:'restart',quoteId:first.quoteId,idempotencyKey:randomUUID()});
  assert.equal(restarted.phase,'CONFIGURE');
  const query=quoteId=>pool.query('select a.state as outcome,b.state as booking,c.status as capacity,r.status as resource,'+
    '(select count(*)::int from public.payments p where p.booking_id=b.id) as payments,'+
    '(select count(*)::int from public.durable_outbox o where o.booking_id=b.id) as events '+
    'from public.website_test_attempts a join public.bookings b on b.id=a.booking_id '+
    'join public.capacity_holds c on c.booking_id=b.id join public.resource_reservations r on r.booking_id=b.id '+
    'where a.quote_id=$1',[quoteId]);
  assert.deepEqual((await query(first.quoteId)).rows,[{outcome:'FAILED',booking:'failed',capacity:'released',
    resource:'released',payments:0,events:0}]);
  console.log('PASS declined test card, replay, changed request rejected, restart released both holds without payment or confirmation');
  const second=await prepare();
  assert.notEqual(first.quoteId,second.quoteId);
  const paid=await send({action:'pay',...second});
  assert.equal(paid.phase,'CONFIRMED');
  await assert.rejects(load(second.quoteId));
  assert.ok(paid.reference&&paid.paymentId);
  assert.equal((await send({action:'pay',...second})).reference,paid.reference);
  assert.deepEqual((await query(second.quoteId)).rows,[{outcome:'SUCCEEDED',booking:'confirmed',
    capacity:'consumed',resource:'consumed',payments:1,events:1}]);
  console.log('PASS default test payment after restart created one confirmation, duplicate returned same receipt');
});
