/**
 * PayPal Orders v2, sandbox only. The caller must resolve the owner-approved
 * merchant, recheck the hold and persist a unique attempt before calling here.
 * Payment observations do not create bookings. Read back unknown attempts.
 */
import {createHash} from 'node:crypto';
import {z} from 'zod';

const api='https://api-m.sandbox.paypal.com';
const path='/v2/checkout/orders';
const sandboxId=z.string().regex(/^[A-Z0-9]{17}$/);
const callback=z.string().url().max(2048).refine(raw=>{
  try{
    const url=new URL(raw);
    return url.protocol==='https:'&&url.href===raw&&!url.hash&&!url.username&&!url.password;
  }catch{return false;}
});
const orderInput=z.strictObject({
  tenantId:z.uuid(),accountId:z.string().regex(/^[A-Z0-9]{13}$/),bookingId:z.uuid(),quoteId:z.uuid(),holdId:z.uuid(),
  amount:z.number().int().positive().max(99_999_999),currency:z.literal('USD'),deadline:z.number().int().positive().safe(),
  returnUrl:callback,cancelUrl:callback,
});
export type PayPalOrderInput=Readonly<Omit<z.infer<typeof orderInput>,'currency'>&{currency:string}>;
export type PayPalOrderResult=Readonly<{
  orderId:string;
  state:'CREATED'|'APPROVED'|'COMPLETED'|'PENDING'|'FAILED';
  approvalUrl?:string;
  captureId?:string;
}>;
type SandboxConfig=Readonly<{
  environment:string;clientId:string;secret:string;attributionId:string;fetchImpl?:typeof fetch;
}>;
const money=z.object({currency_code:z.literal('USD'),value:z.string().regex(/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/)});
const links=z.array(z.object({rel:z.string(),href:z.string(),method:z.string().optional()}));
const providerOrder=z.object({
  id:sandboxId,intent:z.literal('CAPTURE'),status:z.string(),links:links.optional(),
  purchase_units:z.tuple([z.object({
    reference_id:z.string(),custom_id:z.string(),payee:z.object({merchant_id:z.string()}),amount:money,
    payments:z.object({
      captures:z.array(z.object({
        id:sandboxId,amount:money,final_capture:z.literal(true),status:z.string(),custom_id:z.string().optional(),
      })).max(1).optional(),
      authorizations:z.array(z.never()).optional(),refunds:z.array(z.never()).optional(),
    }).optional(),
  })]),
});
const unavailable=():never=>{throw new Error('PAYPAL_SANDBOX_UNVERIFIED');};
const digest=(...parts:(string|number)[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const encode=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
const price=(amount:number)=>Math.floor(amount/100)+'.'+String(amount%100).padStart(2,'0');
const cents=(value:string)=>{const [whole,frac='']=value.split('.');return Number(whole)*100+Number(frac.padEnd(2,'0'));};
const binding=(row:PayPalOrderInput)=>digest(row.tenantId,row.accountId,row.bookingId,row.quoteId,row.holdId,row.amount,row.currency);

function checked(input:PayPalOrderInput){
  const result=orderInput.safeParse(input);
  if(!result.success||new URL(result.data.returnUrl).origin!==new URL(result.data.cancelUrl).origin)return unavailable();
  return result.data;
}

const approvalUrlFor=(orderId:string)=>'https://www.sandbox.paypal.com/checkoutnow?token='+orderId;
function approval(orderId:string,values:z.infer<typeof links>|undefined){
  const options=values?.filter(link=>link.rel==='approve'||link.rel==='payer-action')??[];
  if(!options.length)return undefined;
  const link=options[0]!;
  // A single exact destination. Never forward provider-controlled redirect parameters.
  if(options.length!==1||(link.method!==undefined&&link.method!=='GET')||
    link.href!==approvalUrlFor(orderId))return unavailable();
  return link.href;
}

function verified(input:PayPalOrderInput,orderId:string,body:unknown):PayPalOrderResult{
  const result=providerOrder.safeParse(body);
  if(!result.success)return unavailable();
  const order=result.data;
  const unit=order.purchase_units[0];
  if(order.id!==orderId||unit.reference_id!==input.bookingId||unit.custom_id!==binding(input)||
    unit.payee.merchant_id!==input.accountId||cents(unit.amount.value)!==input.amount)return unavailable();
  const capture=unit.payments?.captures?.[0];
  if(capture){
    if(cents(capture.amount.value)!==input.amount||capture.custom_id!==undefined&&capture.custom_id!==unit.custom_id)
      return unavailable();
    if(capture.status==='PENDING')return {orderId,state:'PENDING'};
    if(['DECLINED','DENIED','FAILED'].includes(capture.status))return {orderId,state:'FAILED'};
    if(order.status!=='COMPLETED'||capture.status!=='COMPLETED')return unavailable();
    return {orderId,state:'COMPLETED',captureId:capture.id};
  }
  switch(order.status){
    case 'VOIDED':return {orderId,state:'FAILED'};
    case 'APPROVED':return {orderId,state:'APPROVED'};
    case 'PAYER_ACTION_REQUIRED':case 'CREATED':{
      const approvalUrl=approval(orderId,order.links);
      return {orderId,state:'CREATED',...(approvalUrl&&Date.now()<input.deadline?{approvalUrl}:{})};
    }
    default:return unavailable();
  }
}

export function createJourneyPayPalSandbox(config:SandboxConfig){
  const {environment,clientId,secret,attributionId,fetchImpl=fetch}=config;
  if(environment!=='staging'||![clientId,secret,attributionId].every(x=>typeof x==='string'&&/^[\x21-\x7e]+$/.test(x))
    ||clientId.includes(':'))throw new Error('PAYPAL_SANDBOX_CONFIGURATION');

  async function request(endpoint:string,init:RequestInit){
    try{
      const response=await fetchImpl(api+endpoint,{...init,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(4500)});
      if(!response.ok||response.redirected)return unavailable();
      return await response.json() as unknown;
    }catch{return unavailable();}
  }

  async function authorize(row:PayPalOrderInput){
    const response=await request('/v1/oauth2/token',{method:'POST',headers:{
      Authorization:'Basic '+Buffer.from(clientId+':'+secret).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded',
    },body:'grant_type=client_credentials'});
    const token=z.object({token_type:z.literal('Bearer'),access_token:z.string().regex(/^[\x21-\x7e]+$/)}).safeParse(response);
    if(!token.success)return unavailable();
    // PayPal multiparty seller assertion. OAuth authenticates the partner.
    const assertion=encode({alg:'none'})+'.'+encode({iss:clientId,payer_id:row.accountId})+'.';
    const headers={Authorization:'Bearer '+token.data.access_token,'PayPal-Partner-Attribution-Id':attributionId,
      'PayPal-Auth-Assertion':assertion,'Content-Type':'application/json'};
    const get=async(orderId:string)=>verified(row,orderId,await request(path+'/'+orderId,{method:'GET',headers}));
    const post=(action:'create'|'capture',suffix:string,body:object)=>{
      // Deliberately keep retry identity stable across request keys and price edits.
      const key=digest(action,row.tenantId,row.accountId,row.bookingId).slice(0,36);
      return request(path+suffix,{method:'POST',headers:{...headers,'PayPal-Request-Id':key,Prefer:'return=representation'},
        body:JSON.stringify(body)});
    };
    return {get,post};
  }

  // Coalesce concurrent calls in one worker. The durable attempt and PayPal's
  // operation-specific request ID protect retries across workers and restarts.
  const inFlight=new Map<string,Promise<PayPalOrderResult>>();
  async function settle(row:PayPalOrderInput,orderId:string):Promise<PayPalOrderResult>{
    const {get,post}=await authorize(row);
    const before=await get(orderId);
    if(before.state!=='APPROVED')return before;
    if(Date.now()>=row.deadline)return unavailable();
    // A timeout can occur after capture. Never retry the mutation here.
    await post('capture','/'+orderId+'/capture',{}).catch(()=>undefined);
    const after=await get(orderId);
    return after.state==='APPROVED'||after.state==='CREATED'?{orderId,state:'PENDING'}:after;
  }
  return {
    async create(input:PayPalOrderInput):Promise<PayPalOrderResult>{
      const row=checked(input);
      if(Date.now()>=row.deadline)return unavailable();
      const {get,post}=await authorize(row);
      if(Date.now()>=row.deadline)return unavailable();
      const result=await post('create','',{
        intent:'CAPTURE',
        purchase_units:[{reference_id:row.bookingId,custom_id:binding(row),payee:{merchant_id:row.accountId},
          amount:{currency_code:row.currency,value:price(row.amount)}}],
        payment_source:{paypal:{experience_context:{return_url:row.returnUrl,cancel_url:row.cancelUrl,
          shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW'}}},
      });
      const parsed=z.object({id:sandboxId,links:links.optional()}).safeParse(result);
      if(!parsed.success)return unavailable();
      const fresh=await get(parsed.data.id);
      if(fresh.state!=='CREATED')return fresh;
      const approvalUrl=approval(fresh.orderId,parsed.data.links)??fresh.approvalUrl;
      if(!approvalUrl||Date.now()>=row.deadline)return unavailable();
      return {...fresh,approvalUrl};
    },
    async read(input:PayPalOrderInput,orderId:string):Promise<PayPalOrderResult>{
      if(!sandboxId.safeParse(orderId).success)return unavailable();
      const row=checked(input);
      const fresh=await (await authorize(row)).get(orderId);
      // PayPal may only include the approval link on creation. Reconstruct it
      // for a previously bound order only after GET verifies its full identity,
      // amount and state. A supplied invalid link is rejected by verified().
      if(fresh.state==='CREATED'&&!fresh.approvalUrl&&Date.now()<row.deadline)
        return {...fresh,approvalUrl:approvalUrlFor(fresh.orderId)};
      return fresh;
    },
    async capture(input:PayPalOrderInput,orderId:string):Promise<PayPalOrderResult>{
      if(!sandboxId.safeParse(orderId).success)return unavailable();
      const row=checked(input);
      const key=digest(orderId,binding(row),row.deadline);
      const active=inFlight.get(key);
      if(active)return active;
      const work=settle(row,orderId);
      inFlight.set(key,work);
      try{return await work;}finally{inFlight.delete(key);}
    },
  };
}
