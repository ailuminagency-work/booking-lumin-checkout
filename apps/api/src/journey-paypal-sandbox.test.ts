import {describe,expect,it,vi} from 'vitest';
import {createJourneyPayPalSandbox,type PayPalOrderInput} from './journey-paypal-sandbox';

const id=(n:number)=>'43210000-0000-4000-8000-'+String(n).padStart(12,'0');
const orderId='5O190127TN364715T',captureId='8MC585209K746392H';
const approvalUrl='https://www.sandbox.paypal.com/checkoutnow?token='+orderId;
const callback='https://checkout.example.test/return';
const config={environment:'staging',clientId:'synthetic-client',secret:'synthetic-secret',attributionId:'synthetic-bn'};
const amount={currency_code:'USD',value:'100.07'};
const link={rel:'payer-action',href:approvalUrl,method:'GET'};
const unknown='PAYPAL_SANDBOX_UNVERIFIED';

function fixture(){
  const input:PayPalOrderInput={tenantId:id(1),accountId:'TESTPARTNER01',bookingId:id(2),quoteId:id(3),
    holdId:id(4),amount:10007,currency:'USD',deadline:Date.now()+300_000,returnUrl:callback,cancelUrl:callback+'?cancel=1'};
  type Unit={amount:typeof amount;custom_id:string;reference_id:string;payee:{merchant_id:string}};
  const capture={id:captureId,status:'COMPLETED',amount,final_capture:true};
  const provider={
    status:'PAYER_ACTION_REQUIRED',unit:null as Unit|null,captures:[] as Record<string,unknown>[],
    links:[link],orderId,mode:'normal',getCalls:0,captureCalls:0,
    requests:[] as {headers:Headers;body:Record<string,unknown>;operation:string}[],
  };
  const fetchImpl=vi.fn(async (inputUrl:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(inputUrl)),headers=new Headers(init?.headers);
    expect(url.origin).toBe('https://api-m.sandbox.paypal.com');
    expect(init).toMatchObject({redirect:'error',credentials:'omit'});
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    if(url.pathname==='/v1/oauth2/token'){
      expect(headers.get('authorization')).toBe('Basic '+btoa(config.clientId+':'+config.secret));
      if(provider.mode==='denied')throw new Error('sensitive-body');
      return Response.json({access_token:'synthetic-access',token_type:'Bearer'});
    }
    expect(headers.get('authorization')).toBe('Bearer synthetic-access');
    expect(headers.get('paypal-partner-attribution-id')).toBe(config.attributionId);
    const [header,payload,signature]=headers.get('paypal-auth-assertion')!.split('.');
    expect(JSON.parse(Buffer.from(header!,'base64url').toString())).toEqual({alg:'none'});
    expect(JSON.parse(Buffer.from(payload!,'base64url').toString())).toEqual({iss:config.clientId,payer_id:input.accountId});
    expect(signature).toBe('');
    if(init?.method==='GET'){
      expect(url.pathname).toBe('/v2/checkout/orders/'+orderId);
      provider.getCalls++;
      if(provider.mode==='outage')return Response.json({sensitive:'provider'}, {status:503});
      return Response.json({id:provider.orderId,intent:'CAPTURE',status:provider.status,
        links:provider.mode==='post-link-only'?undefined:provider.links,
        purchase_units:[{...provider.unit,payments:{captures:provider.captures}}]});
    }
    expect(init?.method).toBe('POST');
    const body=JSON.parse(String(init?.body));
    if(url.pathname==='/v2/checkout/orders'){
      provider.requests.push({headers,body,operation:'create'});
      provider.unit=body.purchase_units[0];
      return Response.json({id:orderId,links:provider.links},{status:201});
    }
    expect(url.pathname).toBe('/v2/checkout/orders/'+orderId+'/capture');
    provider.captureCalls++;
    provider.requests.push({headers,body,operation:'capture'});
    if(provider.mode==='lost-before')throw new Error('private');
    if(provider.mode==='false-success')return Response.json({id:orderId,status:'COMPLETED'});
    provider.status='COMPLETED';
    provider.captures=[capture];
    if(provider.mode==='lost-after')throw new Error('private');
    return Response.json({id:orderId,status:'COMPLETED'},{status:201});
  });
  return {input,provider,fetchImpl,api:createJourneyPayPalSandbox({...config,fetchImpl}),capture};
}

describe('PayPal sandbox checkout',()=>{
  it('binds one purchase unit to the merchant and exact quote, and independently verifies every mutation',async()=>{
    const {input,provider,api}=fixture();
    const created=await api.create(input);
    expect(created).toEqual({orderId,approvalUrl,state:'CREATED'});
    const unit=provider.unit!;
    expect(unit).toMatchObject({payee:{merchant_id:input.accountId},amount,reference_id:input.bookingId});
    expect(unit.custom_id).toMatch(/^[a-f0-9]{64}$/);
    expect(provider.requests[0]!.body).toEqual({
      intent:'CAPTURE',purchase_units:[unit],payment_source:{paypal:{experience_context:{
        user_action:'PAY_NOW',shipping_preference:'NO_SHIPPING',return_url:input.returnUrl,cancel_url:input.cancelUrl,
      }}},
    });
    await api.create(input);
    expect(provider.getCalls).toBe(2);
    expect(await api.capture(input,orderId)).toEqual(created);
    expect(provider.captureCalls).toBe(0);
    provider.status='APPROVED';
    const pair=await Promise.all([api.capture(input,orderId),api.capture(input,orderId)]);
    expect(pair).toEqual(Array(2).fill({orderId,state:'COMPLETED',captureId}));
    expect(provider.getCalls).toBe(5);
    expect(await api.capture(input,orderId)).toEqual(pair[0]);
    expect(provider.captureCalls).toBe(1);
    const [first,retry,capture]=provider.requests.map(r=>r.headers.get('PayPal-Request-Id'));
    expect(first).toMatch(/^[a-f0-9]{36}$/);
    expect(first).toBe(retry);
    expect(capture).toMatch(/^[a-f0-9]{36}$/);
    expect(first).not.toBe(capture);
    expect(Object.keys(api).sort()).toEqual(['capture','create','read']);
  });

  it('fails closed before network I/O on unsafe configuration, callbacks, amounts and identifiers',async()=>{
    const {input,fetchImpl,api}=fixture();
    expect(()=>createJourneyPayPalSandbox({...config,environment:'production',fetchImpl})).toThrow('PAYPAL_SANDBOX_CONFIGURATION');
    for(const patch of [{amount:1.5},{amount:-1},{amount:0},{amount:Number.MAX_SAFE_INTEGER},{currency:'EUR'},
      {returnUrl:'http://checkout.example.test/return'},{cancelUrl:'https://other.example.test/stop'},
      {returnUrl:'invalid'},{returnUrl:'https://user@checkout.example.test/return'},
      {deadline:Date.now()-1},{accountId:'other'},{quoteId:'invalid'}])
      await expect(api.create({...input,...patch})).rejects.toThrow(unknown);
    await expect(api.read(input,'../invalid')).rejects.toThrow(unknown);
    await expect(api.capture(input,'')).rejects.toThrow(unknown);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('recovers a POST-only approval link after a worker restart without creating a second order',async()=>{
    const {provider,api,fetchImpl,input}=fixture();
    provider.mode='post-link-only';
    const created=await api.create(input);
    expect(created).toEqual({orderId,state:'CREATED',approvalUrl});
    const fresh=createJourneyPayPalSandbox({...config,fetchImpl});
    expect(await fresh.read(input,orderId)).toEqual(created);
    expect(await fresh.read({...input,deadline:Date.now()-1},orderId)).toEqual({orderId,state:'CREATED'});
    provider.mode='normal';
    provider.links=[{...link,rel:'self',href:'https://api-m.sandbox.paypal.com/v2/checkout/orders/'+orderId}];
    provider.status='CREATED';
    expect(await fresh.read(input,orderId)).toEqual(created);
    provider.status='APPROVED';
    expect(await fresh.read(input,orderId)).toEqual({orderId,state:'APPROVED'});
    expect(provider.requests.map(r=>r.operation)).toEqual(['create']);
  });

  it('never repairs an invalid approval link or an unbound order on readback',async()=>{
    const {provider,api,input}=fixture();
    await api.create(input);
    for(const links of [[link,link],[{...link,href:approvalUrl+'&redirect=other'}],[{...link,href:approvalUrl+'2'}],
      [{...link,method:''}],[{...link,method:'POST'}]]){
      provider.links=links;
      await expect(api.read(input,orderId)).rejects.toThrow(unknown);
    }
    provider.links=[];
    provider.unit!.payee.merchant_id='OTHERSELLER01';
    await expect(api.read(input,orderId)).rejects.toThrow(unknown);
  });

  it('rejects redirect manipulation before returning a link',async()=>{
    const {provider,api,input}=fixture();
    for(const links of [[],[link,link],[{...link,href:approvalUrl+'&redirect=other'}],
      [{...link,href:approvalUrl+'1'}],[{...link,href:approvalUrl.replace('sandbox.','')}],[{...link,method:'POST'}]]){
      provider.links=links;
      await expect(api.create(input)).rejects.toThrow(unknown);
    }
  });

  it('rejects the wrong account, quote, tenant, hold or amount before any capture',async()=>{
    const {api,input,provider}=fixture();
    await api.create(input);
    provider.status='APPROVED';
    const original=provider.unit!;
    for(const patch of [{payee:{merchant_id:'OTHERSELLER01'}},{custom_id:'other'},{reference_id:id(6)},
      {amount:{...amount,currency_code:'EUR'}},{amount:{...amount,value:'100.08'}},{amount:{...amount,value:'100.070'}}]){
      provider.unit={...original,...patch};
      await expect(api.capture(input,orderId)).rejects.toThrow(unknown);
    }
    provider.unit=original;
    for(const patch of [{tenantId:id(7)},{quoteId:id(8)},{holdId:id(9)},{amount:1}])
      await expect(api.capture({...input,...patch},orderId)).rejects.toThrow(unknown);
    provider.orderId='9O190127TN364715T';
    await expect(api.capture(input,orderId)).rejects.toThrow(unknown);
    expect(provider.captureCalls).toBe(0);
  });

  it('rejects missing, partial, duplicate, reversed and differently valued capture evidence',async()=>{
    const {api,input,provider,capture}=fixture();
    await api.create(input);
    provider.status='COMPLETED';
    for(const captures of [[],[capture,capture],[{...capture,final_capture:false}],[{...capture,status:'REFUNDED'}],
      [{...capture,custom_id:'other'}],[{...capture,amount:{...amount,value:'0.01'}}],[{...capture,id:'invalid'}]]){
      provider.captures=captures;
      await expect(api.capture(input,orderId)).rejects.toThrow(unknown);
    }
    provider.captures=[{...capture,status:'PENDING'}];
    expect(await api.read(input,orderId)).toEqual({orderId,state:'PENDING'});
    provider.captures=[{...capture,status:'DECLINED'}];
    expect(await api.read(input,orderId)).toEqual({orderId,state:'FAILED'});
    expect(provider.captureCalls).toBe(0);
  });

  it.each(['lost-before','lost-after','false-success'])('reconciles %s through independent status without a repeated charge',async mode=>{
    const {api,input,provider}=fixture();
    await api.create(input);
    provider.status='APPROVED';
    provider.mode=mode;
    const observed=await api.capture(input,orderId);
    expect(observed).toEqual(mode==='lost-after'?{orderId,state:'COMPLETED',captureId}:{orderId,state:'PENDING'});
    expect(provider.captureCalls).toBe(1);
    expect(provider.getCalls).toBe(3);
  });

  it('refuses a late capture but lets the caller reconcile an earlier one and hides errors',async()=>{
    const {api,input,provider,capture}=fixture();
    await api.create(input);
    provider.status='APPROVED';
    const expired={...input,deadline:Date.now()-1};
    await expect(api.capture(expired,orderId)).rejects.toThrow(unknown);
    expect(provider.captureCalls).toBe(0);
    provider.status='COMPLETED';
    provider.captures=[capture];
    expect(await api.read(expired,orderId)).toEqual({orderId,state:'COMPLETED',captureId});
    for(const mode of ['outage','denied']){
      provider.mode=mode;
      await expect(api.read(input,orderId)).rejects.toThrow(unknown);
    }
  });
});
