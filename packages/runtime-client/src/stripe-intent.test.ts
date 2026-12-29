import {expect,it} from 'vitest';
import {stripeIntent} from './booking-runtime';

const api='https://engine.example.test';
const input={siteId:crypto.randomUUID(),sessionKey:crypto.randomUUID(),quoteId:crypto.randomUUID()};
const card={quoteId:input.quoteId,livemode:false,intentId:'pi_Test123',clientToken:'pi_Test123_secret_Stub',state:'requires_payment'};
it('requests only the existing session quote, never a client amount or merchant',async()=>{
  const result=await stripeIntent(api,{...input,...{amount:1}},async (url,options)=>{
    expect(url).toBe(api+'/api/journey-stripe/intent');
    expect(options).toMatchObject({redirect:'error',credentials:'omit',cache:'no-store'});
    expect(JSON.parse(String(options?.body))).toEqual(input);
    return Response.json({ok:true,data:card});
  });
  expect(result).toEqual({intentId:card.intentId,clientToken:card.clientToken});
});
it.each([{livemode:true},{quoteId:crypto.randomUUID()},{state:'verified'},
  {clientToken:'pi_Other_secret_Stub'},{clientToken:null},{state:'reconciliation_required'}])(
  'does not give the card form a token for an unsafe response %#',async override=>{
    await expect(stripeIntent(api,input,async()=>Response.json({ok:true,data:{...card,...override}})))
      .rejects.toMatchObject({code:'PAYMENT_UNKNOWN'});
  });
it('does not automatically repeat a lost intent request',async()=>{
  let attempts=0;
  await expect(stripeIntent(api,input,async()=>{attempts++;throw Error('lost');}))
    .rejects.toMatchObject({code:'PAYMENT_UNKNOWN'});
  expect(attempts).toBe(1);
});
it('requires the original authentication step and never substitutes a new card',async()=>{
  const challenge=async()=>Response.json({ok:true,data:{...card,state:'requires_action'}});
  await expect(stripeIntent(api,input,challenge)).rejects.toMatchObject({code:'PAYMENT_UNKNOWN'});
  const continuation={...input,authentication:true as const};
  await expect(stripeIntent(api,continuation,challenge)).resolves.toMatchObject({intentId:card.intentId});
  await expect(stripeIntent(api,continuation,async()=>Response.json({ok:true,data:card})))
    .rejects.toMatchObject({code:'PAYMENT_UNKNOWN'});
});
