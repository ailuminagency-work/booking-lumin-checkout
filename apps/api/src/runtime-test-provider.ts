import type {Pool} from 'pg';
import {z} from 'zod';
import {createMockPaymentProvider} from '@lumin/adapters';
import {mockPaymentsEnabled} from './mock-payment';
import {recoverTestAttempt,runtimeTransaction} from './customer-runtime';
import {RuntimeProblem} from './runtime-configuration';

// This is a simulator consumer, never a customer route. Each attempt has
// one final outcome and its event ID is the attempt ID. The database handles
// duplicate delivery both within one worker and across concurrent workers.
const outcome=z.strictObject({
  id:z.uuid(),kind:z.enum(['payment_succeeded','payment_failed']),
  tenantId:z.uuid(),bookingId:z.uuid(),quoteId:z.uuid(),intentId:z.string(),
  amount:z.number().int().positive().safe(),currency:z.string().regex(/^[A-Z]{3}$/),
});

export function testPaymentReceiver(pool:Pool,checkout:string,sites:readonly string[],
  env:Record<string,string|undefined>,webhookSecret:string){
  if(!mockPaymentsEnabled(env)||!webhookSecret||!sites.length)throw new RuntimeProblem('CAPABILITY_UNSUPPORTED');
  return async (payload:string,signature:string|null)=>{
    // The mock's in-memory replay set records a delivery before persistence.
    // Scope it to verification only. A failed write must allow redelivery.
    const provider=createMockPaymentProvider({webhookSecret});
    const verified=await provider.parseWebhook(payload,signature);
    const event=outcome.parse(verified.raw);
    if(event.kind!==verified.kind||event.intentId!==verified.intentId||event.intentId!=='staging_mock:'+event.bookingId)
      throw new RuntimeProblem('BOOKING_CONFLICT');
    const state=event.kind==='payment_succeeded'?'SUCCEEDED':'FAILED';
    // Commit the provider observation separately. A later failure in booking
    // or event persistence must not discard the payment outcome.
    await runtimeTransaction(pool,async client=>{
      const result=await client.query(
        'select a.state from public.website_test_attempts a join public.website_booking_sessions s '+
        'using(tenant_id,booking_id,quote_id) where a.id=$1 and a.tenant_id=$2 and a.booking_id=$3 '+
        'and a.quote_id=$4 and a.intent_id=$5 and a.amount=$6 and a.currency=$7 and s.site_id=any($8::uuid[]) '+
        'for update of a',[event.id,event.tenantId,event.bookingId,event.quoteId,event.intentId,
          event.amount,event.currency,sites]);
      const old=result.rows[0]?.state;
      if(old===state)return;
      if(!['PROCESSING','ACTION_REQUIRED','UNKNOWN'].includes(old))throw new RuntimeProblem('BOOKING_CONFLICT');
      const saved=await client.query('update public.website_test_attempts set state=$1 where id=$2 returning state',
        [state,event.id]);
      if(saved.rows[0]?.state!==state)throw new RuntimeProblem('PAYMENT_UNKNOWN');
    });
    return recoverTestAttempt(pool,checkout,sites,event.id);
  };
}
