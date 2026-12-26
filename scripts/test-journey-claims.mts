// Disposable database only. Verify processor exclusivity below the HTTP layer.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {withWaveOneDatabase} from './wave1-postgres.mjs';
import {processorFixture} from './processor-fixture.mts';
import {prepareRuntimeFixtures} from './wave7-fixtures.mts';
import {createRuntimeApi} from '../apps/api/src/customer-runtime';

assert.ok(process.execArgv.some((arg,i,args)=>args[i-1]==='--import'&&
  resolve(arg)===resolve('apps/api/scripts/deny-external-network.mjs')),'Use network guard');
const checkout='https://checkout.wave7.example.test';
await withWaveOneDatabase(async pool=>{
  const {island:{siteId,origin,owner:{actor,tenant}}}=await prepareRuntimeFixtures(pool,checkout);
  const {paymentProcessors}=await processorFixture(pool);
  for(const id of ['stripe','paypal'] as const){
    for(const action of ['begin','refresh'] as const){
      const {revision}=(await paymentProcessors.read(actor,tenant)).processors.find(p=>p.id===id)!;
      await paymentProcessors.write(actor,tenant,{id,action,revision,...(id==='paypal'&&action==='begin'?{shareSetup:true as const}:{})});
    }
  }
  const {rows:[{facts}]}=await pool.query('select public.payment_connection_facts($1,$2) facts',[actor,tenant]);
  const merchant=(id:string)=>facts.connections.find(row=>row.provider===id).accountId;
  const stripe=merchant('stripe_connect'),paypal=merchant('paypal_sandbox');
  const {rows:[permissions]}=await pool.query(`select
    has_table_privilege('service_role','public.payment_connections','SELECT') can_check,
    has_table_privilege('authenticated','public.journey_paypal_attempts','SELECT') exposed,
    has_table_privilege('service_role','lumin.journey_payment_claims','UPDATE') mutable,
    has_function_privilege('authenticated','public.confirm_journey_paypal_attempt(uuid)','EXECUTE') executable`);
  assert.deepEqual(permissions,{can_check:true,exposed:false,mutable:false,executable:false});
  const api=createRuntimeApi(pool,checkout,{siteIds:[siteId]});
  const sessionKey=randomUUID();
  const send=command=>api.execute(origin,{siteId,sessionKey,command});
  const {rows:[{date}]}=await pool.query("select ((now() at time zone 'America/Aruba')::date+5)::text as date");
  const answers={date,guests:2};
  const [option]=(await send({action:'availability',answers})).options;
  assert.ok(option);
  const {quote}=await send({action:'quote',answers,option,idempotencyKey:randomUUID()});
  const {hold}=await send({action:'hold',quoteId:quote.id,idempotencyKey:randomUUID()});
  const guest={name:'Test Guest',email:randomUUID()+'@example.test'};
  assert.equal((await send({action:'customer',quoteId:quote.id,customer:guest,idempotencyKey:randomUUID()})).phase,'REVIEW');
  const {rows:[{booking_id:booking}]}=await pool.query('select booking_id from public.website_booking_sessions where quote_id=$1',[quote.id]);

  const submit=(db,provider,account,amount=quote.due)=>db.query(
    'insert into public.journey_'+provider+'_attempts (id,tenant_id,booking_id,quote_id,hold_id,account_id,amount,currency,state) '+
    "values ($1,$2,$3,$4,$5,$6,$7,'USD','created')",[randomUUID(),tenant,booking,quote.id,hold.id,account,amount]);
  const confirm=()=>pool.query('select public.confirm_journey_paypal_attempt($1) as receipt',[quote.id]);
  const change=(state,order=null,capture=null)=>pool.query(
    'update public.journey_paypal_attempts set state=$2,order_id=coalesce($3,order_id),capture_id=coalesce($4,capture_id) where quote_id=$1',
    [quote.id,state,order,capture]);
  await assert.rejects(submit(pool,'paypal','BADACCOUNT123'),{code:'42501'});
  await assert.rejects(submit(pool,'stripe','acct_Invalid123'),{code:'42501'});
  await assert.rejects(submit(pool,'paypal',paypal,quote.due+1),{code:'22023'});

  // Stripe's repeatable-read snapshot starts first and cannot see PayPal's
  // later write. A read-then-write duplicate check alone would let both win.
  const a=await pool.connect(),b=await pool.connect();
  try{
    await b.query('begin isolation level repeatable read;set local role service_role');
    await b.query('select count(*) from public.journey_paypal_attempts');
    await a.query('begin;set local role service_role');
    await submit(a,'paypal',paypal);
    const blocked=assert.rejects(submit(b,'stripe',stripe),e=>e.code==='23505'||e.code==='40001');
    await a.query('commit');
    await blocked;
  }finally{
    await a.query('rollback');
    await b.query('rollback');
    a.release();b.release();
  }
  await assert.rejects(pool.query(
    'insert into public.website_test_attempts (id,tenant_id,booking_id,quote_id,amount,currency,intent_id,state) '+
    "values ($1,$2,$3,$4,$5,'USD',$6,'SUCCEEDED')",[randomUUID(),tenant,booking,quote.id,quote.due,'staging_mock:'+booking]),{code:'23505'});
  await assert.rejects(confirm(),{code:'22023'});
  const order='TESTORDER12345678',capture='CAPTURE1234567890';
  await change('approval',order);
  await assert.rejects(change('verified',order,capture),{code:'22023'});
  await change('capturing');
  await assert.rejects(change('capturing'),{code:'22023'});
  await change('reconciliation_required');
  await assert.rejects(change('capturing'),{code:'22023'});
  await assert.rejects(confirm(),{code:'22023'});
  await change('verified',order,capture);
  await assert.rejects(change('verified',order,'CAPTURE1234567891'),{code:'22023'});
  await assert.rejects(change('failed'),{code:'22023'});
  const {rows:[{receipt}]}=await confirm();
  const {rows:[{receipt:replay}]}=await confirm();
  assert.deepEqual(replay,{...receipt,replayed:true});
  assert.equal(receipt.provider,'paypal_sandbox');
  assert.equal(receipt.captureId,capture);
  const status=await send({action:'status'});
  assert.equal(status.phase,'CONFIRMED');
  assert.equal(status.paymentId,receipt.paymentId);
  const {rows:[counts]}=await pool.query(`select
    (select count(*)::int from public.payments where booking_id=$1) payments,
    (select count(*)::int from public.durable_outbox where booking_id=$1) events,
    (select count(*)::int from public.website_test_attempts where booking_id=$1) mock,
    (select count(*)::int from public.journey_stripe_attempts where booking_id=$1) stripe`,[booking]);
  assert.deepEqual(counts,{payments:1,events:1,mock:0,stripe:0});
  console.log('PASS merchant and quote binding, competing processor writes, capture recovery, one reservation and receipt');
});
