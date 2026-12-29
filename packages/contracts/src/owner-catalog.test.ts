import {expect,it} from 'vitest';
import {CreateSimpleOffer,SimpleOfferReceipt} from './owner-catalog';
const body={name:'Home cleaning',description:'A fixed cleaning visit',price:{amount:12500,currency:'USD'},durationMinutes:60,idempotencyKey:'offer-attempt-0001'};
it('accepts explicit positive integer minor units with no inferred monetary defaults',()=>{expect(CreateSimpleOffer.parse(body)).toEqual(body);expect(CreateSimpleOffer.safeParse({...body,description:'',price:{amount:Number.MAX_SAFE_INTEGER,currency:'EUR'}}).success).toBe(true);});
it.each([-1,0,1.5,Number.MAX_SAFE_INTEGER+1,Infinity,NaN])('rejects invalid price %s',amount=>{expect(CreateSimpleOffer.safeParse({...body,price:{amount,currency:'USD'}}).success).toBe(false);});
it.each([{name:' padded '},{durationMinutes:4},{durationMinutes:1441},{durationMinutes:60.5},{price:{amount:1,currency:'usd'}},{description:'x'.repeat(2001)},{serviceId:'forged'},{tenantId:'forged'},{actor:'forged'},{archetype:'rental'},{taxRateBp:0},{provider:'stripe'}])('rejects unsupported authoring %j',extra=>{expect(CreateSimpleOffer.safeParse({...body,...extra}).success).toBe(false);});
it('retains UTF-16 catalog bounds',()=>{
 expect(CreateSimpleOffer.safeParse({...body,name:'😀'.repeat(100)}).success).toBe(true);
 expect(CreateSimpleOffer.safeParse({...body,name:'😀'.repeat(101)}).success).toBe(false);
 expect(CreateSimpleOffer.safeParse({...body,description:'😀'.repeat(1001)}).success).toBe(false);
});
it('receipt has exact tenant and simple service identity',()=>{const receipt={schemaVersion:1,tenantId:'46000000-0000-4000-8000-000000000001',service:{id:'46000000-0000-4000-8000-000000000002',name:body.name,description:body.description,archetype:'simple',price:body.price,durationMinutes:60}};expect(SimpleOfferReceipt.parse(receipt)).toEqual(receipt);expect(SimpleOfferReceipt.safeParse({...receipt,service:{...receipt.service,rental:{}}}).success).toBe(false);});
