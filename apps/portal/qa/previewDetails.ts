// Development-only boundary. No live config, network transport or database client.
// Exercise the same processor binding and Stripe parsers used by the owner API.
import type {Pool} from 'pg';
import {createStripeConnectProvider,createStripeTestInsights} from '@lumin/adapters';
import {createPaymentProcessors} from '../../api/src/payment-processors';

export const testTenant='10000000-0000-4000-8000-000000000001';
export const testOwner='10000000-0000-4000-8000-000000000002';
const account='acct_synthetic1234';
const fixtureKey='sk_'+'test_'+'offlinefixtureonly';
const method=(value:string)=>({available:true,display_preference:{value}});
const list=(object:string,row:object)=>Response.json({
  object:'list',has_more:false,data:[{object,livemode:false,...row}],
});

export const sampleTransport:typeof fetch=async (url,init)=>{
  const path=String(url);
  if(init?.method!=='GET')throw Error('Unexpected write');
  if(path==='https://api.stripe.com/v1/accounts/'+account)return Response.json({
    object:'account',id:account,charges_enabled:true,payouts_enabled:true,details_submitted:true,
    requirements:{currently_due:[],past_due:[],disabled_reason:null},
  });
  if(new Headers(init.headers).get('stripe-account')!==account)throw Error('Unexpected account');
  switch(path){
    case 'https://api.stripe.com/v1/payment_method_configurations?limit=100':
      return list('payment_method_configuration',{is_default:true,active:true,card:method('on'),
        apple_pay:method('on'),google_pay:method('off')});
    case 'https://api.stripe.com/v1/payment_method_domains?limit=100':
      return list('payment_method_domain',{domain_name:'payments.example.test',enabled:true,
        apple_pay:{status:'active'},google_pay:{status:'inactive'}});
    case 'https://api.stripe.com/v1/payouts?limit=10':
      return list('payout',{amount:32750,currency:'usd',status:'paid',arrival_date:1767225600});
    default:throw Error('Unexpected test path');
  }
};

export function sampleProcessors(revision:number,transport=sampleTransport,allow=()=>true){
  const idempotency='bl_'+'a'.repeat(48);
  const provider='stripe_connect';
  const client={
    async query(sql:string,args?:string[]){
      if(sql.startsWith('select lumin.flow_actor')){
        if(!allow()||args?.[0]!==testOwner||args[1]!==testTenant||!sql.includes('true'))throw {code:'42501'};
      }else if(sql.startsWith('select public.payment_connection_facts')){
        return {rows:[{facts:{connections:[{provider,status:'connected',accountId:account,chargesEnabled:true,
          payoutsEnabled:true,onboardingComplete:true,blockedReason:null,lastObservedAt:new Date(revision).toISOString()}]},
          allowed:[provider]}]};
      }else if(sql.startsWith('select distinct on (provider)')){
        return {rows:[{provider,handoff_id:account+'.'+idempotency,idempotency_key:idempotency,account_id:account,
          created_at:new Date(revision-1000),resolved_at:new Date(revision)}]};
      }else if(!/^(begin|set local|commit|rollback)/.test(sql))throw Error('Unexpected test operation');
      return {rows:[]};
    },release(){},
  };
  return createPaymentProcessors({connect:async()=>client} as unknown as Pool,{
    gateways:{stripe:createStripeConnectProvider({secretKey:fixtureKey,country:'US',fetchImpl:transport}),
      testInsights:createStripeTestInsights(fixtureKey,transport)},returnUrl:'',
  });
}
export async function previewDetails(){
  const revision=Math.floor(Date.now()/300000)*300000;
  const data=await sampleProcessors(revision).testDetails!(testOwner,testTenant,revision);
  return {ok:true,data};
}
