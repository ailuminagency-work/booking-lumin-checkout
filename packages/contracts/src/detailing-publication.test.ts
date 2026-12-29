import {expect,it} from 'vitest';
import {DetailingQuoteInput,DetailingQuoteReceipt,DetailingCatalog,SaveDetailingDraft,DetailingDraft,PublishDetailingDraft,PublishDetailingDraftWithFulfillment,DetailingPublicationReceipt} from './detailing-publication';
const id='64000000-0000-4000-8000-000000000001',design={accentColor:'#4f46e5',layout:'stacked'},body={expectedRevision:0,serviceId:id,name:'Detail menu',presentation:design};
const catalog={name:'Detail menu',description:'',currency:'USD',durationMinutes:60,packages:[{id:'basic',label:'Basic',amount:12500}],vehicles:[{id:'sedan',label:'Sedan',multiplierBp:10000}],addons:[],locations:[]};
it('preserves explicit catalog rates and pure draft CAS without totals',()=>{expect(DetailingCatalog.parse(catalog)).toEqual(catalog);expect(SaveDetailingDraft.parse(body)).toEqual(body);expect(DetailingDraft.parse({schemaVersion:1,businessType:'AUTO_DETAILING',flowId:id,revision:1,serviceId:id,name:body.name,presentation:design}).revision).toBe(1);});
it.each([{price:1},{total:1},{tenantId:id},{businessType:'HOUSEKEEPING'},{expectedRevision:-1},{presentation:{...design,theme:'rental'}}])('rejects authoring authority %j',extra=>expect(SaveDetailingDraft.safeParse({...body,...extra}).success).toBe(false));
it.each([{packages:[{id:'basic',label:'Basic',amount:-1}]},{packages:[{id:'basic',label:'Basic',amount:1.5}]},{packages:[{id:'basic',label:'Basic',amount:Number.MAX_SAFE_INTEGER}]},{idempotencyKey:'private-key-0001'},{tenantId:id},{price:1}])('rejects unsupported public catalog %j',extra=>expect(DetailingCatalog.safeParse({...catalog,...extra}).success).toBe(false));
it('rejects unapproved origin shapes, duplicates and forged receipt paths',()=>{const b={expectedDraftRevision:1,allowedOrigins:['https://checkout.example.test']};expect(PublishDetailingDraft.parse(b)).toEqual(b);expect(PublishDetailingDraft.safeParse({...b,allowedOrigins:[...b.allowedOrigins,...b.allowedOrigins]}).success).toBe(false);expect(PublishDetailingDraft.safeParse({...b,allowedOrigins:['https://checkout.example.test/path']}).success).toBe(false);expect(DetailingPublicationReceipt.safeParse({flowId:id,draftRevision:1,publication:{versionId:id,installationId:id,renderSchemaVersion:7,hostedPath:'/foreign'}}).success).toBe(false);});

const publish={expectedDraftRevision:1,allowedOrigins:['https://checkout.example.test']};
const policy={schemaVersion:1,locations:[{locationId:'van-service',mode:'mobile'},{locationId:'at-studio',mode:'shop'}]};
it('requires explicit location classification in the versioned Detailing publication contract',()=>{
 const request={...publish,schemaVersion:2,fulfillmentPolicy:policy};
 expect(PublishDetailingDraftWithFulfillment.parse(request)).toEqual(request);
 expect(PublishDetailingDraft.safeParse(request).success).toBe(false);
 expect(PublishDetailingDraft.parse(publish)).toEqual(publish);
 expect(PublishDetailingDraftWithFulfillment.safeParse(publish).success).toBe(false);
});

it.each([
 {...policy,schemaVersion:2},
 {...policy,locations:[]},
 {...policy,locations:[...policy.locations,{locationId:'van-service',mode:'shop'}]},
 {...policy,locations:[{locationId:'van-service',mode:'guess-from-label'}]},
 {...policy,locations:[{locationId:'van-service',mode:'mobile',address:'Private address'}]},
 {...policy,tenantId:id},
])('rejects unsupported, ambiguous, or private fulfillment policy values %j',fulfillmentPolicy=>{
 expect(PublishDetailingDraftWithFulfillment.safeParse({...publish,schemaVersion:2,fulfillmentPolicy}).success).toBe(false);
});

it.each([{total:1},{serviceId:id},{tenantId:id},{packageId:'constructor'},{addonIds:['pet-hair','pet-hair']}])('rejects client-authoritative or ambiguous quote selection %j',extra=>expect(DetailingQuoteInput.safeParse({packageId:'basic',vehicleId:'sedan',addonIds:[],...extra}).success).toBe(false));
it('rejects a money receipt inconsistent with its lines or widened private data',()=>{const money=(amount:number)=>({amount,currency:'USD'}),r={schemaVersion:1,versionId:id,installationId:id,serviceId:id,expiresAt:'2030-01-01T00:00:00Z',pricingModel:'package_subtotal_vehicle_multiplier',selection:{packageId:'basic',vehicleId:'sedan',addonIds:[]},pricing:{lines:[{code:'package',label:'Basic',amount:money(12500),quantity:1}],subtotal:money(12500),tax:money(0),deposit:money(0),total:money(12500)},bookingMode:'unavailable',paymentMode:'unavailable'};expect(DetailingQuoteReceipt.parse(r)).toEqual(r);expect(DetailingQuoteReceipt.safeParse({...r,pricing:{...r.pricing,total:money(1)}}).success).toBe(false);expect(DetailingQuoteReceipt.safeParse({...r,pricing:{...r.pricing,total:{...money(12500),provider:'secret'}}}).success).toBe(false);expect(DetailingQuoteReceipt.safeParse({...r,tenantId:id}).success).toBe(false);});

it('rejects negative final quote and unsafe or inexact intermediate line arithmetic, preserving discounts',()=>{const money=(amount:number)=>({amount,currency:'USD'}),make=(amounts:number[],subtotal:number,quantities=amounts.map(()=>1))=>({schemaVersion:1,versionId:id,installationId:id,serviceId:id,expiresAt:'2030-01-01T00:00:00Z',pricingModel:'package_subtotal_vehicle_multiplier',selection:{packageId:'basic',vehicleId:'sedan',addonIds:[]},pricing:{lines:amounts.map((amount,i)=>({code:'line'+i,label:'Line',amount:money(amount),quantity:quantities[i]})),subtotal:money(subtotal),tax:money(0),deposit:money(0),total:money(subtotal)},bookingMode:'unavailable',paymentMode:'unavailable'});expect(DetailingQuoteReceipt.safeParse(make([-1],-1)).success).toBe(false);expect(DetailingQuoteReceipt.safeParse(make([Number.MAX_SAFE_INTEGER,2,-Number.MAX_SAFE_INTEGER],1)).success).toBe(false);expect(DetailingQuoteReceipt.safeParse(make([Number.MAX_SAFE_INTEGER,2,-Number.MAX_SAFE_INTEGER],2)).success).toBe(false);expect(DetailingQuoteReceipt.safeParse(make([Number.MAX_SAFE_INTEGER,-Number.MAX_SAFE_INTEGER],0,[2,2])).success).toBe(false);expect(DetailingQuoteReceipt.parse(make([2000,-500],1500)).pricing.total.amount).toBe(1500);expect(DetailingQuoteReceipt.parse(make([0],0)).pricing.total.amount).toBe(0);});
