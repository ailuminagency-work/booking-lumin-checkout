/**
 * Server-only Stripe Connect test mode. No HTTP route, payment writer, webhook
 * handler or booking authority is installed here. A separate durable attempt
 * ledger must bind the returned intent to the same quote before any client
 * token is released. Never feed these observations into website_test_attempts.
 */
import {createHash} from 'node:crypto';
import {createStripePaymentProvider} from '@lumin/adapters';
import {TenantId} from '@lumin/contracts';
import {BookingQuote, type BookingState} from '@lumin/workflow';

export type JourneyStripeQuote = Readonly<{
  tenantId:string;
  accountId:string;
  bookingId:string;
  hold:NonNullable<BookingState['hold']>;
  quote:BookingQuote;
  // null only for a new, server-authorized attempt. Once bound, never replace.
  intentId:string|null;
}>;

export type JourneyStripeSandboxOptions = Readonly<{
  environment:string;
  tenantId:string;
  accountId:string;
  secretKey:string;
  webhookSecret:string;
  // Trusted server code must authorize the session, reprice and lock the hold
  // before creating an attempt. This is never a browser-provided quote.
  loadVerifiedQuote:(quoteId:string)=>Promise<JourneyStripeQuote|null>;
  fetchImpl?:typeof fetch;
}>;

const matches=(value:unknown,pattern:RegExp):value is string=>typeof value==='string'&&pattern.test(value);
const intentPattern=/^pi_[A-Za-z0-9]{8,128}$/;
const validId=(value:unknown)=>TenantId.safeParse(value).success;
const invalid=():never=>{throw new Error('STRIPE_SANDBOX_INVALID_BINDING');};

// Local readiness only. It proves neither credential validity nor account access.
export function journeyStripeSandboxPreflight(options:Partial<JourneyStripeSandboxOptions>){
  const missing:string[]=[];
  if(options.environment!=='staging')missing.push('STAGING_ONLY');
  if(!validId(options.tenantId))missing.push('TENANT');
  if(!matches(options.accountId,/^acct_[A-Za-z0-9]{8,64}$/))missing.push('CONNECTED_ACCOUNT');
  if(!matches(options.secretKey,/^sk_test_[a-zA-Z0-9]{16,256}$/))missing.push('TEST_SECRET_KEY');
  if(!matches(options.webhookSecret,/^whsec_[a-zA-Z0-9]{16,256}$/))missing.push('WEBHOOK_SECRET');
  if(typeof options.loadVerifiedQuote!=='function')missing.push('SERVER_QUOTE_LOADER');
  return {configured:missing.length===0,missing};
}

export function createJourneyStripeSandbox(options:JourneyStripeSandboxOptions){
  const config={...options};
  if(!journeyStripeSandboxPreflight(config).configured)throw new Error('STRIPE_SANDBOX_CONFIGURATION');
  const {accountId,tenantId,secretKey,webhookSecret,loadVerifiedQuote,fetchImpl=fetch}=config;

  async function request(action:'create'|'read',quoteId:string){
    if(!validId(quoteId))return invalid();
    const row=await loadVerifiedQuote(quoteId);
    if(!row||row.tenantId!==tenantId||row.accountId!==accountId||!validId(row.bookingId)||
       !validId(row.hold?.id)||typeof row.hold.expiresAt!=='string')return invalid();
    const {bookingId,intentId,hold:{id:holdId,expiresAt}}=row;
    const parsed=BookingQuote.safeParse(row.quote);
    if(!parsed.success||parsed.data.id!==quoteId)return invalid();
    const {due,currency}=parsed.data;
    // Initial direct-charge rollout is USD only. Amounts already include any
    // applicable deposit and are expressed in cents. Never scale again.
    if(currency!=='USD'||due<50||due>99_999_999)return invalid();
    const deadline=Math.min(Date.parse(expiresAt),Date.parse(parsed.data.expiresAt));
    if(!Number.isFinite(deadline))return invalid();
    if(action==='create'){
      if(intentId!==null||deadline<=Date.now()||deadline-Date.now()>=86_400_000)return invalid();
    }else if(!matches(intentId,intentPattern))return invalid();

    const metadata={tenantId,bookingId,quoteId,holdId};
    // Deliberately exclude amount and any browser retry key. A price change on
    // the same booking must cause an idempotency conflict, not a new charge.
    const idempotencyKey='journey-test-'+createHash('sha256')
      .update(JSON.stringify([tenantId,accountId,bookingId])).digest('hex');

    // The shared adapter normalizes PaymentIntent responses, dropping metadata
    // and amount_received. Check those at the transport boundary per request.
    let intentStatus:string|undefined;
    const checkedFetch:typeof fetch=async(url,init)=>{
      const response=await fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.timeout(10_000)});
      if(!response.ok||response.redirected)return invalid();
      const body=await response.clone().json();
      if(body?.object!=='payment_intent'||body.livemode!==false||!matches(body.id,intentPattern)||
         (intentId!==null&&intentId!==body.id)||body.amount!==due||body.currency!=='usd'||
         Object.entries(metadata).some(([field,value])=>body.metadata?.[field]!==value)||
         !['requires_payment_method','requires_confirmation','requires_action','processing','succeeded','canceled'].includes(body.status)||
         body.amount_received!==(body.status==='succeeded'?due:0))return invalid();
      intentStatus=body.status;
      return response;
    };
    const provider=createStripePaymentProvider({secretKey,webhookSecret,fetchImpl:checkedFetch,
      directChargeSource:{accountId,livemode:false}});
    try{
      const result=intentId===null
        ?await provider.createIntent({tenantId,bookingId,amount:{amount:due,currency},idempotencyKey,
          metadata:{quoteId,holdId}})
        :await provider.getIntent(intentId);
      if(!result||result.source?.accountId!==accountId||result.source.livemode!==false||
         result.amount.amount!==due||result.amount.currency!==currency)return invalid();
      return {result,deadline,intentStatus};
    }catch{
      // Do not expose provider bodies, client tokens or credential-bearing errors.
      throw new Error('STRIPE_SANDBOX_UNVERIFIED');
    }
  }
  return {
    async createIntent(quoteId:string){
      const {result,deadline,intentStatus}=await request('create',quoteId);
      const prefix=result.intentId+'_secret_';
      if(Date.now()>=deadline||intentStatus!=='requires_payment_method'||result.state!=='requires_payment'||typeof result.clientToken!=='string'||
        !result.clientToken.startsWith(prefix)||!matches(result.clientToken.slice(prefix.length),/^[a-zA-Z0-9]+$/))
        throw new Error('STRIPE_SANDBOX_UNVERIFIED');
      return {intentId:result.intentId,clientToken:result.clientToken};
    },
    async verifyIntent(quoteId:string){
      const {result,deadline,intentStatus}=await request('read',quoteId);
      // A Stripe observation never creates a receipt or confirms a booking.
      const status=Date.now()>=deadline?'reconciliation_required':
        intentStatus==='canceled'?'canceled':
        intentStatus==='requires_action'?'requires_action':
        intentStatus==='requires_confirmation'?'reconciliation_required':
        result.state==='succeeded'?'stripe_test_payment_verified':result.state;
      return {intentId:result.intentId,status,accountId,tenantId,quoteId,amount:result.amount,livemode:false as const};
    },
    async resumeIntent(quoteId:string){
      const {result,deadline,intentStatus}=await request('read',quoteId);
      const prefix=result.intentId+'_secret_';
      const payable=(intentStatus==='requires_payment_method'||intentStatus==='requires_action')&&
        Date.now()<deadline&&result.state==='requires_payment'&&typeof result.clientToken==='string'
        &&result.clientToken.startsWith(prefix)&&matches(result.clientToken.slice(prefix.length),/^[a-zA-Z0-9]+$/);
      // The client token is returned only while the same test intent can still be paid.
      return {intentId:result.intentId,clientToken:payable?result.clientToken:null,
        state:intentStatus==='requires_action'?'requires_action':'requires_payment',livemode:false as const};
    },
  };
}
