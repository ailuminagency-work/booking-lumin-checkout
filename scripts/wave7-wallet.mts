import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Simulate only the processor transport. The server still owns quote, merchant,
// hold, credentials, authorization, settlement, receipts and status recovery.
export function paypalTransport(){
  const orders=new Map<string,any>(),captures=new Map<string,string>();
  const id=(key:string)=>createHash('sha256').update(key).digest('hex').slice(0,17).toUpperCase();
  let current='',captureCalls=0;
  const fetchImpl:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,'https://api-m.sandbox.paypal.com');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.credentials,'omit');
    const headers=new Headers(init.headers);
    if(url.pathname==='/v1/oauth2/token'){
      assert.equal(init.method,'POST');
      assert.ok(headers.get('Authorization')?.startsWith('Basic '));
      return Response.json({access_token:'loopback-token',token_type:'Bearer'});
    }
    assert.equal(headers.get('Authorization'),'Bearer loopback-token');
    const [header,claims,tail]=headers.get('PayPal-Auth-Assertion')!.split('.');
    assert.ok(header&&claims&&tail==='');
    const {payer_id}=JSON.parse(Buffer.from(claims,'base64url').toString());
    const key=headers.get('PayPal-Request-Id');
    if(init.method==='POST')assert.match(key!,/^[a-f0-9]{36}$/);
    if(url.pathname==='/v2/checkout/orders'){
      assert.equal(init.method,'POST');
      const request=JSON.parse(String(init.body));
      assert.equal(request.intent,'CAPTURE');
      assert.equal(request.purchase_units.length,1);
      assert.equal(request.purchase_units[0].payee.merchant_id,payer_id);
      current=id(key!);
      const href='https://www.sandbox.paypal.com/checkoutnow?token='+current;
      if(!orders.has(current))orders.set(current,{id:current,intent:'CAPTURE',status:'PAYER_ACTION_REQUIRED',
        purchase_units:request.purchase_units,links:[{rel:'payer-action',method:'GET',href}]});
      else assert.deepEqual(orders.get(current).purchase_units,request.purchase_units);
      return Response.json(orders.get(current),{status:201});
    }
    const match=/^\/v2\/checkout\/orders\/([A-Z0-9]{17})(\/capture)?$/.exec(url.pathname);
    assert.ok(match);
    const order=orders.get(match[1]!);
    assert.ok(order);
    const unit=order.purchase_units[0];
    assert.equal(unit.payee.merchant_id,payer_id);
    if(!match[2]){
      assert.equal(init.method,'GET');
      return Response.json(order);
    }
    assert.equal(init.method,'POST');
    captureCalls++;
    if(captures.has(key!)){
      assert.equal(captures.get(key!),order.id);
      return Response.json(order);
    }
    assert.equal(order.status,'APPROVED');
    captures.set(key!,order.id);
    order.status='COMPLETED';
    unit.payments={captures:[{id:id(key!),status:'COMPLETED',amount:unit.amount,final_capture:true}]};
    return Response.json(order,{status:201});
  };
  return {
    fetchImpl,captures:()=>captureCalls,
    approvalUrl:()=>orders.get(current)?.links[0].href,
    approve(){
      const order=orders.get(current);
      assert.equal(order?.status,'PAYER_ACTION_REQUIRED');
      order.status='APPROVED';
    },
    decline(){
      const order=orders.get(current);
      assert.equal(order?.status,'PAYER_ACTION_REQUIRED');
      order.status='VOIDED';
    },
  };
}
