import {z} from 'zod';
import {
  isProcessorHandoff, PaymentConnectionSnapshot, PaymentError, type PaymentConnectionProvider,
} from '@lumin/contracts';

// Partner referrals give the merchant a single-use PayPal link. Only the
// sandbox API can resolve the platform-issued tracking id to a merchant.
type Options={clientId:string;secret:string;partnerId:string;attributionId:string;fetchImpl?:typeof fetch};
const merchant=z.string().regex(/^[A-Z0-9]{13}$/);
const details=z.object({
  merchant_id:merchant,tracking_id:z.string(),payments_receivable:z.boolean(),primary_email_confirmed:z.boolean(),
  products:z.array(z.object({name:z.string(),status:z.string().optional()})),
  oauth_integrations:z.array(z.object({integration_type:z.string(),oauth_third_party:z.array(z.object({
    partner_client_id:z.string(),scopes:z.array(z.string()),
  })).optional()})).optional(),
});
const unavailable=()=>new PaymentError('PROVIDER_UNAVAILABLE','PayPal verification unavailable');
const origin='https://api-m.sandbox.paypal.com';
const provider='paypal_sandbox';

export function createPaypalSandboxConnection(options:Options):PaymentConnectionProvider{
  const {clientId,secret,partnerId,attributionId,fetchImpl=fetch}=options;
  if(!merchant.safeParse(partnerId).success||!clientId||!secret||!attributionId)throw unavailable();
  const base='/v1/customer/partners/'+partnerId+'/merchant-integrations';
  async function request(path:string,init:RequestInit):Promise<unknown>{
    try{
      const result=await fetchImpl(origin+path,{...init,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3500)});
      if(!result.ok)throw unavailable();
      return await result.json();
    }catch{throw unavailable();}
  }
  async function token(){
    const response=await request('/v1/oauth2/token',{method:'POST',body:'grant_type=client_credentials',
      headers:{Authorization:'Basic '+btoa(clientId+':'+secret),'Content-Type':'application/x-www-form-urlencoded'}});
    const grant=z.object({access_token:z.string().min(1),token_type:z.literal('Bearer')}).safeParse(response);
    if(!grant.success)throw unavailable();
    return {Authorization:'Bearer '+grant.data.access_token,'PayPal-Partner-Attribution-Id':attributionId};
  }
  async function verify(tracking:string){
    if(!/^bl_[0-9a-f]{48}$/.test(tracking))throw unavailable();
    const headers=await token();
    const found=await request(base+'?tracking_id='+tracking,{headers});
    const lookup=z.object({merchant_id:merchant,tracking_id:z.literal(tracking)}).safeParse(found);
    if(!lookup.success)throw unavailable();
    const parsed=details.safeParse(await request(base+'/'+lookup.data.merchant_id,{headers}));
    if(!parsed.success||parsed.data.tracking_id!==tracking||parsed.data.merchant_id!==lookup.data.merchant_id)
      throw unavailable();
    const account=parsed.data;
    const granted=account.oauth_integrations?.some(item=>item.integration_type==='OAUTH_THIRD_PARTY'&&
      item.oauth_third_party?.some(app=>app.partner_client_id===clientId&&
        app.scopes.includes('https://uri.paypal.com/services/payments/realtimepayment')));
    const active=account.products.some(p=>p.name==='EXPRESS_CHECKOUT'&&p.status==='ACTIVE');
    const ready=!!granted&&active&&account.payments_receivable&&account.primary_email_confirmed;
    return PaymentConnectionSnapshot.parse({
      provider,accountId:account.merchant_id,chargesEnabled:ready,
      // No bank payout permission was requested or verified.
      payoutsEnabled:false,onboardingComplete:ready,blockedReason:ready?null:'onboarding_incomplete',
      observedAt:new Date().toISOString(),
    });
  }
  return {
    providerName:provider,
    async beginConnection(input){
      const tracking=input.idempotencyKey;
      if(!/^bl_[0-9a-f]{48}$/.test(tracking)||new URL(input.returnUrl).protocol!=='https:')throw unavailable();
      const result=await request('/v2/customer/partner-referrals',{
        method:'POST',headers:{...await token(),'Content-Type':'application/json','PayPal-Request-Id':tracking.slice(3,39)},
        body:JSON.stringify({
          tracking_id:tracking,partner_config_override:{return_url:input.returnUrl},
          products:['EXPRESS_CHECKOUT'],legal_consents:[{type:'SHARE_DATA_CONSENT',granted:true}],
          operations:[{operation:'API_INTEGRATION',api_integration_preference:{rest_api_integration:{
            integration_method:'PAYPAL',integration_type:'THIRD_PARTY',third_party_details:{features:['PAYMENT']},
          }}}],
        }),
      });
      const parsed=z.object({links:z.array(z.object({rel:z.string(),href:z.string()}))}).safeParse(result);
      const links=parsed.success?parsed.data.links.filter(l=>l.rel==='action_url'):[];
      const url=links[0]?.href;
      if(links.length!==1||!url||!isProcessorHandoff('paypal',url))throw unavailable();
      return {provider,handoffId:tracking,onboardingUrl:url,expiresAt:new Date(Date.now()+15*60000).toISOString()};
    },
    resolveConnection:verify,
    // A bare account id cannot prove this grant. Re-resolve the stored tracking id instead.
    async inspectConnection(){throw new PaymentError('CONNECTION_UNVERIFIED','PayPal requires the original referral');},
  };
}
