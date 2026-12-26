import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {createStripeConnectProvider,createPaypalSandboxConnection} from '@lumin/adapters';
import {createPaymentProcessors} from '../apps/api/src/payment-processors';

// Called only from withWaveOneDatabase. No platform or merchant credentials,
// provider traffic, live authorization, or change to a deployed allowlist.
export async function processorFixture(pool:Pool){
  const {rows:[db]}=await pool.query('select current_database() as name,inet_server_addr()::text as host');
  assert.match(db.name,/^lumin_phase_a_wave1_[0-9a-f]{12}$/);
  assert.equal(db.host,'127.0.0.1/32');
  await pool.query("insert into public.confirmable_payment_providers(provider,note) values('paypal_sandbox','Disposable onboarding test only') on conflict (provider) do nothing");
  const observed={accounts:0,referrals:0,authorized:true,unreachable:false,wrongAccount:false,
    paypalGrant:true,paypalUnavailable:false,paypalMerchant:'',expiredStripeLink:false,linkRequests:0};
  const referrals=new Map<string,string>();
  const digest=(id:string)=>createHash('sha256').update(id).digest('hex');
  const merchant='TESTPARTNER01';
  const stripe=createStripeConnectProvider({secretKey:'fixture',fetchImpl:async(input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,'https://api.stripe.com');
    if(url.pathname==='/v1/accounts'){
      const key=new Headers(init?.headers).get('Idempotency-Key')!;
      assert.ok(key);
      observed.accounts++;
      return Response.json({id:'acct_'+digest(key).slice(0,16)});
    }
    if(url.pathname==='/v1/account_links'){
      observed.linkRequests++;
      const replay=observed.expiredStripeLink&&new Headers(init?.headers).has('Idempotency-Key');
      return Response.json({url:'https://connect.stripe.com/setup/synthetic',expires_at:Math.floor(Date.now()/1000)+(replay?-300:300)});
    }
    assert.match(url.pathname,/^\/v1\/accounts\/acct_[a-z0-9]+$/);
    if(observed.unreachable)throw Error('Provider unavailable');
    return Response.json({object:'account',id:observed.wrongAccount?'acct_unrelated123':url.pathname.split('/').at(-1),
      details_submitted:observed.authorized,charges_enabled:observed.authorized,payouts_enabled:observed.authorized});
  }});
  const paypal=createPaypalSandboxConnection({clientId:'synthetic-application',secret:'fixture',partnerId:merchant,
    attributionId:'sandbox',fetchImpl:async(input,init)=>{
      const url=new URL(String(input));
      assert.equal(url.origin,'https://api-m.sandbox.paypal.com');
      assert.equal(init?.redirect,'error');
      if(url.pathname==='/v1/oauth2/token')return Response.json({access_token:'fixture-only',token_type:'Bearer'});
      assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer fixture-only');
      if(url.pathname==='/v2/customer/partner-referrals'){
        const body=JSON.parse(String(init?.body));
        assert.deepEqual(body.operations[0].api_integration_preference.rest_api_integration.third_party_details.features,['PAYMENT']);
        assert.equal(body.legal_consents[0].granted,true);
        observed.referrals++;
        referrals.set(observed.paypalMerchant||digest(body.tracking_id).slice(0,13).toUpperCase(),body.tracking_id);
        return Response.json({links:[{rel:'action_url',href:'https://www.sandbox.paypal.com/bizsignup/partner/entry?referralToken=synthetic'}]});
      }
      if(observed.unreachable||observed.paypalUnavailable)throw Error('Provider unavailable');
      const base='/v1/customer/partners/'+merchant+'/merchant-integrations';
      if(url.pathname===base){
        const tracking_id=url.searchParams.get('tracking_id')!;
        return Response.json({tracking_id,merchant_id:observed.paypalMerchant||digest(tracking_id).slice(0,13).toUpperCase()});
      }
      assert.ok(url.pathname.startsWith(base+'/'));
      const merchant_id=url.pathname.slice(base.length+1);
      return Response.json({merchant_id,tracking_id:observed.wrongAccount?'other':referrals.get(merchant_id),
        payments_receivable:observed.authorized,primary_email_confirmed:true,products:[{name:'EXPRESS_CHECKOUT',status:'ACTIVE'}],
        oauth_integrations:[{integration_type:'OAUTH_THIRD_PARTY',oauth_third_party:[{
          partner_client_id:observed.paypalGrant?'synthetic-application':'unrelated-application',
          scopes:['https://uri.paypal.com/services/payments/realtimepayment'],
        }]}]});
    }});
  return {observed,paymentProcessors:createPaymentProcessors(pool,{
    gateways:{stripe,paypal},returnUrl:'https://portal.example.test/settings/payments',
  })};
}
