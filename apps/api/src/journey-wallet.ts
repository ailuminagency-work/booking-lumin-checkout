import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {BookingRequest,BookingState,WebsiteOrigin} from '@lumin/workflow';
import {createJourneyPayPalSandbox,type PayPalOrderInput,type PayPalOrderResult} from './journey-paypal-sandbox';
import {createRuntimeApi,runtimeTransaction} from './customer-runtime';
import {withMerchant,type JourneyScope} from './journey-merchant';
import {RuntimeProblem} from './runtime-configuration';
import {FlowError} from './repository';
import {createJourneyStripeHttp} from './journey-stripe-http';

const provider='paypal_sandbox';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const unknown=():never=>{throw new RuntimeProblem('PAYMENT_UNKNOWN');};
const unavailable=():never=>{throw new RuntimeProblem('INTEGRATION_UNAVAILABLE');};
const conflict=():never=>{throw new RuntimeProblem('BOOKING_CONFLICT');};
const config=z.strictObject({
  siteId:z.uuid(),tenantId:z.uuid(),accountId:z.string().regex(/^[A-Z0-9]{13}$/),
  returnUrl:z.url({protocol:/^https$/}).max(2048).refine(raw=>{
    const u=new URL(raw);
    return u.href===raw&&!u.search&&!u.hash&&!u.username&&!u.password;
  }),
});
type Order={id:string;order_id:string|null;capture_id:string|null;state:string};
type Payment=Extract<BookingRequest['command'],{action:'pay'}>;

// A platform must explicitly route ONE installed test site. Never select a
// merchant from a request body. A selected but unavailable wallet cannot fall
// through to a successful simulated payment.
function walletRuntime(pool:Pool,scope:JourneyScope,env:NodeJS.ProcessEnv,fetchImpl?:typeof fetch){
  const base=createRuntimeApi(pool,scope.checkoutOrigin,scope);
  if(!env.BOOKING_LUMIN_PAYPAL_BOOKING_SITE)return base;
  const settings=config.parse({
    siteId:env.BOOKING_LUMIN_PAYPAL_BOOKING_SITE,tenantId:env.BOOKING_LUMIN_PAYPAL_TENANT_ID,
    accountId:env.PAYPAL_SANDBOX_MERCHANT_ID,returnUrl:env.BOOKING_LUMIN_PAYPAL_RETURN_URL,
  });
  const {tenantId,siteId,accountId,returnUrl}=settings;
  if(env.BOOKING_LUMIN_ENV!=='staging'||!scope.siteIds.includes(siteId)||
    returnUrl!==scope.checkoutOrigin+'/journey-paypal/return')throw Error('PAYPAL_SANDBOX_CONFIGURATION');
  const wallet=createJourneyPayPalSandbox({environment:'staging',clientId:env.PAYPAL_SANDBOX_CLIENT_ID??'',
    secret:env.PAYPAL_SANDBOX_SECRET??'',attributionId:env.PAYPAL_SANDBOX_ATTRIBUTION_ID??'',fetchImpl});

  async function checkout(origin:string,sessionKey:string,snapshot:BookingState,pay?:Payment){
    const quote=snapshot.quote;
    if(!quote||!snapshot.hold||snapshot.website.contract.tenantId!==tenantId||
      quote.currency!=='USD')return unavailable();
    if(pay&&(pay.quoteId!==quote.id||!['paypal_sandbox','paypal_capture'].includes(pay.testInstrument??'')))return conflict();
    const input={siteId,sessionKey,quoteId:quote.id};
    const sessionHash=sha(siteId+':'+sessionKey);
    const context=()=>withMerchant(pool,scope,origin,input,tenantId,provider,accountId,async(db,row)=>{
      const order:PayPalOrderInput={tenantId,bookingId:row.bookingId,quoteId:quote.id,holdId:row.hold.id,
        amount:row.quote.due,currency:row.quote.currency,accountId,returnUrl,cancelUrl:returnUrl+'?cancel=1',
        deadline:Math.min(Date.parse(row.hold.expiresAt),Date.parse(row.quote.expiresAt))};
      if(pay){
        const fingerprint=sha(JSON.stringify(['paypal',pay.testInstrument,quote.id]));
        await db.query('insert into public.website_booking_receipts(session_hash,mutation_id,request_digest,quote_id) '+
          'values($1,$2,$3,$4) on conflict do nothing',[sessionHash,pay.idempotencyKey,fingerprint,quote.id]);
        if(!(await db.query('select 1 from public.website_booking_receipts where session_hash=$1 and '+
          'mutation_id=$2 and request_digest=$3 and quote_id=$4',[sessionHash,pay.idempotencyKey,fingerprint,quote.id])).rowCount)
          return conflict();
        if(pay.testInstrument==='paypal_sandbox'){
          await db.query(`insert into public.journey_paypal_attempts
            (id,tenant_id,booking_id,quote_id,hold_id,account_id,amount,currency,state)
            values ($1,$2,$3,$4,$5,$6,$7,$8,'created') on conflict(quote_id) do nothing`,
          [randomUUID(),tenantId,order.bookingId,order.quoteId,order.holdId,accountId,order.amount,order.currency]);
        }
      }
      const attempt=(await db.query<Order>(`select id,order_id,capture_id,state from public.journey_paypal_attempts
        where tenant_id=$1 and booking_id=$2 and quote_id=$3 and account_id=$4 and hold_id=$5
          and amount=$6 and currency=$7 and not livemode for update`,
        [tenantId,order.bookingId,order.quoteId,accountId,order.holdId,order.amount,order.currency])).rows[0];
      if(!attempt&&pay)return conflict();
      return {attempt,order};
    });
    // An expired hold or unavailable merchant can veto a new charge and
    // settlement, but must not erase the outcome of an existing capture.
    // This recovery path can only GET a previously claimed order and flag
    // its verified capture for review. No hold extension or commit.
    const current=await context().catch(async error=>{
      if(pay||snapshot.phase!=='UNKNOWN'||!snapshot.hold)throw error;
      const hold=snapshot.hold;
      const saved=await runtimeTransaction(pool,async db=>(await db.query(
        `select a.id,a.booking_id,a.order_id from public.journey_paypal_attempts a
          join public.website_booking_sessions s on a.booking_id=s.booking_id
            and a.tenant_id=s.tenant_id and a.quote_id=s.quote_id
          where s.session_hash=$1 and s.site_id=$2 and s.tenant_id=$3 and s.quote_id=$4
            and a.hold_id=$5 and a.account_id=$6 and a.amount=$7 and a.currency=$8
            and a.state='capturing' and a.order_id is not null and not a.livemode`,
        [sessionHash,siteId,tenantId,quote.id,hold.id,accountId,quote.due,quote.currency])).rows[0]);
      if(!saved)throw error;
      const observed=await wallet.read({tenantId,bookingId:saved.booking_id,quoteId:quote.id,holdId:hold.id,
        amount:quote.due,currency:quote.currency,accountId,returnUrl,cancelUrl:returnUrl+'?cancel=1',
        deadline:Math.min(Date.parse(hold.expiresAt),Date.parse(quote.expiresAt))},saved.order_id);
      if(observed.state==='COMPLETED'&&observed.captureId){
        await runtimeTransaction(pool,db=>db.query(
          `update public.journey_paypal_attempts set state='reconciliation_required',capture_id=$3,updated_at=clock_timestamp()
            where id=$1 and order_id=$2 and state='capturing'`,[saved.id,observed.orderId,observed.captureId]));
      }
      return unknown();
    });
    const {attempt,order}=current;
    if(attempt?.state==='reconciliation_required'&&attempt.capture_id)return unknown();
    const show=(phase:BookingState['phase'],extra:Record<string,unknown>={})=>
      BookingState.parse({...snapshot,phase,processor:provider,...extra});
    if(!attempt)return snapshot.phase==='REVIEW'?show('REVIEW'):unknown();
    if(attempt.state==='failed')return show('FAILED');
    if(!attempt.order_id&&!pay)return show('REVIEW');
    const mutate=async(sql:string,params:unknown[])=>runtimeTransaction(pool,async db=>
      (await db.query(sql,[attempt.id,...params])).rowCount===1);
    let result:PayPalOrderResult;
    let stage=attempt.state;
    if(!attempt.order_id){
      if(stage!=='created'||pay?.testInstrument!=='paypal_sandbox')return unknown();
      result=await wallet.create(order);
      if(result.state!=='CREATED'||!result.approvalUrl)return unknown();
      if(!await mutate(`update public.journey_paypal_attempts set order_id=$2,state='approval',updated_at=clock_timestamp()
        where id=$1 and state='created' and order_id is null`,[result.orderId]))return unknown();
      stage='approval';
    }else if(stage==='approval'&&pay?.testInstrument==='paypal_capture'){
      const observation=await wallet.read(order,attempt.order_id);
      if(observation.state!=='APPROVED')return conflict();
      // A single durable claim before I/O. Worker restarts, timeouts and
      // concurrent clicks can subsequently reconcile, never recapture.
      await withMerchant(pool,scope,origin,input,tenantId,provider,accountId,async db=>{
        const claim=await db.query(`update public.journey_paypal_attempts set state='capturing',updated_at=clock_timestamp()
          where id=$1 and state='approval' and order_id=$2`,[attempt.id,attempt.order_id]);
        if(claim.rowCount!==1)return unknown();
      });
      stage='capturing';
      result=await wallet.capture(order,attempt.order_id);
    }else result=await wallet.read(order,attempt.order_id);

    if(stage==='approval'){
      if(result.state==='CREATED'&&result.approvalUrl)return show('ACTION_REQUIRED',{approvalUrl:result.approvalUrl});
      if(result.state==='APPROVED')return show('REVIEW',{captureReady:true});
    }
    if(result.state==='FAILED'&&stage!=='verified'){
      const failed=await mutate(`update public.journey_paypal_attempts set state='failed',updated_at=clock_timestamp()
        where id=$1 and order_id=$2 and state=$3`,[result.orderId,stage]);
      if(failed)return show('FAILED');
    }
    if(result.state==='PENDING')return show('PROCESSING');
    if(result.state!=='COMPLETED'||!result.captureId||!['capturing','verified','reconciliation_required'].includes(stage))
      return unknown();
    if(stage==='verified'&&attempt.capture_id!==result.captureId)return unknown();
    if(stage!=='verified'){
      const verified=await mutate(`update public.journey_paypal_attempts set state='verified',capture_id=$3,updated_at=clock_timestamp()
        where id=$1 and order_id=$2 and state in ('capturing','reconciliation_required')`,[result.orderId,result.captureId]);
      if(!verified)return unknown();
    }
    // Settlement is a separate transaction. Provider evidence survives a failed booking write.
    await withMerchant(pool,scope,origin,input,tenantId,provider,accountId,async db=>{
      const receipt=(await db.query('select public.confirm_journey_paypal_attempt($1) as value',[quote.id])).rows[0]?.value;
      if(receipt?.provider!==provider||receipt?.livemode!==false||receipt?.captureId!==result.captureId||
        receipt?.quoteId!==quote.id||receipt?.orderId!==result.orderId||receipt?.bookingId!==order.bookingId||
        receipt?.state!=='confirmed')return unknown();
    });
    const fresh=await base.execute(origin,{siteId,sessionKey,command:{action:'status'}});
    if(fresh.phase!=='CONFIRMED'||fresh.quote?.id!==quote.id)return unknown();
    return fresh;
  }
  return {async execute(origin:string,raw:unknown){
    const request=BookingRequest.safeParse(raw);
    if(!request.success||!WebsiteOrigin.safeParse(origin).success)throw new FlowError('FORBIDDEN');
    const {siteId:site,command,sessionKey}=request.data;
    if(site!==siteId)return base.execute(origin,raw);
    const pay=command.action==='pay'?command:undefined;
    if(pay&&pay.testInstrument!=='paypal_sandbox'&&pay.testInstrument!=='paypal_capture')return conflict();
    const snapshot=await base.execute(origin,pay?{siteId,sessionKey,command:{action:'status'}}:raw);
    if(pay&&pay.quoteId!==snapshot.quote?.id)return conflict();
    if(pay&&['CONFIRMED','COMPLETED','CANCELLED','FAILED'].includes(snapshot.phase)){
      const found=await runtimeTransaction(pool,db=>db.query(
        'select 1 from public.website_booking_receipts where session_hash=$1 and mutation_id=$2 and quote_id=$3 and request_digest=$4',
        [sha(siteId+':'+sessionKey),pay.idempotencyKey,pay.quoteId,sha(JSON.stringify(['paypal',pay.testInstrument,pay.quoteId]))]));
      if(found.rowCount!==1)return conflict();
    }
    if(!['REVIEW','UNKNOWN'].includes(snapshot.phase))return snapshot;
    try{return await checkout(origin,sessionKey,snapshot,pay);}
    catch(e){
      if(e instanceof RuntimeProblem||e instanceof FlowError&&e.code==='FORBIDDEN')throw e;
      if(pay||snapshot.phase==='UNKNOWN')return unknown();
      return unavailable();
    }
  }};
}

// Route by the installed site, never by a caller-supplied account, amount,
// payment instrument or redirect. A routed card site cannot use mock pay.
export function createJourneyPayments(pool:Pool,scope:JourneyScope,env:NodeJS.ProcessEnv,fetchImpl?:typeof fetch){
  const base=walletRuntime(pool,scope,env,fetchImpl);
  const cardSite=env.BOOKING_LUMIN_STRIPE_BOOKING_SITE;
  if(!cardSite)return base;
  const tenant=env.BOOKING_LUMIN_STRIPE_TENANT_ID,account=env.STRIPE_CONNECTED_ACCOUNT,key=env.STRIPE_PUBLISHABLE_KEY;
  if(env.BOOKING_LUMIN_ENV!=='staging'||!scope.siteIds.includes(cardSite)||cardSite===env.BOOKING_LUMIN_PAYPAL_BOOKING_SITE||
    !tenant||!account||!key||!/^pk_test_[A-Za-z0-9]{12,200}$/.test(key))throw Error('STRIPE_SANDBOX_CONFIGURATION');
  const stripe=createJourneyStripeHttp(pool,env,{...scope,siteIds:[cardSite]},fetchImpl);
  return {async execute(origin:string,raw:unknown){
    const req=BookingRequest.safeParse(raw);
    if(!req.success||req.data.siteId!==cardSite)return base.execute(origin,raw);
    const {siteId,sessionKey,command}=req.data;
    if(command.action==='pay')return conflict();
    const state=await base.execute(origin,raw);
    if(!state.quote||!state.hold||!['REVIEW','UNKNOWN'].includes(state.phase))return state;
    if(state.website.contract.tenantId!==tenant||state.quote.currency!=='USD')return unavailable();
    const input={siteId,sessionKey,quoteId:state.quote.id};
    try{
      const attempt=await withMerchant(pool,scope,origin,input,tenant,'stripe_connect',account,async(db,row)=>
        (await db.query(`select intent_id,state from public.journey_stripe_attempts
          where tenant_id=$1 and booking_id=$2 and quote_id=$3 and account_id=$4 and not livemode`,
          [tenant,row.bookingId,input.quoteId,account])).rows[0]);
      if(state.phase==='UNKNOWN'&&!attempt)return unknown();
      let challenge=false;
      if(attempt?.intent_id){
        if(attempt.state==='reconciliation_required')return unknown();
        const observed=await stripe.verify(origin,input);
        if(observed.state==='verified'){
          const receipt=await stripe.confirm(origin,input);
          const fresh=await base.execute(origin,{siteId,sessionKey,command:{action:'status'}});
          if(fresh.phase!=='CONFIRMED'||receipt.paymentId!==fresh.paymentId||fresh.quote?.id!==input.quoteId)return unknown();
          return fresh;
        }
        if(observed.state==='processing')return BookingState.parse({...state,phase:'PROCESSING'});
        if(observed.state==='canceled')return BookingState.parse({...state,phase:'FAILED'});
        challenge=observed.status==='requires_action';
        if(observed.state!=='requires_payment'||(!challenge&&observed.status!=='requires_payment'))return unknown();
      }
      return BookingState.parse({...state,phase:'REVIEW',processor:'stripe_connect',
        stripeAccountId:account,stripePublicKey:key,...(attempt?{stripeStarted:true}:{}),...(challenge?{stripeAuthentication:true}:{})});
    }catch{
      if(state.phase==='UNKNOWN')return unknown();
      return unavailable();
    }
  }};
}
