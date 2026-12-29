import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {signMockWebhook} from '@lumin/adapters';
import {testPaymentReceiver} from '../apps/api/src/runtime-test-provider';

// A loopback-only simulator. The browser has no path to this listener.
// Deliver a signed result through two independent workers to exercise
// persistent deduplication even when they share no adapter memory.
export async function openPaymentFixture(pool,checkout,siteIds,listen){
  const pending=new Set<string>();
  const key=randomBytes(32).toString('hex');
  const worker=()=>testPaymentReceiver(pool,checkout,siteIds,
    {BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_FAKE_PAYMENTS:'1'},key);
  const workers=[worker(),worker()];
  let delivery=0;
  const origin=await listen(createServer(async(req,res)=>{
    if(req.url!=='/test-outcome'||req.method!=='POST'){res.writeHead(404).end();return;}
    try{
      let payload='';
      req.setEncoding('utf8');
      for await(const chunk of req){
        payload+=chunk;
        if(payload.length>2048)throw Error('Oversized fixture');
      }
      const phase=await workers[delivery++%2](payload,req.headers['x-test-signature']??null);
      res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({phase}));
    }catch{
      res.writeHead(409).end();
    }
  }));
  const read=async quoteId=>{
    const {rows}=await pool.query(
      'select a.id,a.tenant_id,a.booking_id,a.intent_id,a.amount,a.currency,a.state as outcome,'+
      'b.state,b.reference,b.payment_id,(select count(*)::int from public.payments p where p.booking_id=b.id) payments,'+
      '(select count(*)::int from public.durable_outbox d where d.booking_id=b.id) events '+
      'from public.website_test_attempts a join public.bookings b on b.id=a.booking_id and b.tenant_id=a.tenant_id '+
      'where a.quote_id=$1',[quoteId]);
    assert.equal(rows.length,1);
    return rows[0];
  };
  const assertPending=async quoteId=>{
    const row=await read(quoteId);
    assert.deepEqual([row.outcome,row.state,row.payment_id,row.payments,row.events],['PROCESSING','draft',null,0,0]);
    return row;
  };
  const finish=async (quoteId,interruptFirstWrite=false)=>{
    const a=await assertPending(quoteId);
    const body=JSON.stringify({id:a.id,kind:'payment_succeeded',tenantId:a.tenant_id,bookingId:a.booking_id,
      quoteId,intentId:a.intent_id,amount:Number(a.amount),currency:a.currency});
    const deliver=async (expected=200)=>{
      const reply=await fetch(origin+'/test-outcome',{method:'POST',body,
        headers:{'x-test-signature':signMockWebhook(body,key)}});
      assert.equal(reply.status,expected);
      if(expected===200)assert.deepEqual(await reply.json(),{phase:'CONFIRMED'});
    };
    if(interruptFirstWrite){
      await pool.query(`create function public.wave7_observation_outage() returns trigger language plpgsql as $$
        begin raise exception 'fixture observation outage' using errcode='P0001'; end $$;
        create trigger wave7_observation_outage before update on public.website_test_attempts
        for each row execute function public.wave7_observation_outage()`);
      try{
        await deliver(409);
        await assertPending(quoteId);
      }finally{
        await pool.query('drop trigger wave7_observation_outage on public.website_test_attempts;drop function public.wave7_observation_outage()');
      }
    }
    await Promise.all([deliver(),deliver()]);
    if(interruptFirstWrite)await deliver();
    const complete=await read(quoteId);
    assert.deepEqual([complete.outcome,complete.state,complete.payment_id,complete.payments,complete.events],
      ['SUCCEEDED','confirmed',a.id,1,1]);
    assert.ok(complete.reference);
    return complete.reference;
  };
  return {defer:quoteId=>pending.add(quoteId),simulate:quoteId=>pending.has(quoteId)?'PROCESSING':'SUCCEEDED',
    assertPending,finish};
}
