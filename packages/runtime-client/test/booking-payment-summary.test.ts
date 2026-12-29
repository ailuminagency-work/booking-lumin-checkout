import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenantId='11111111-1111-4111-8111-111111111111';
const bookingId='22222222-2222-4222-8222-222222222222';
const actor='33333333-3333-4333-8333-333333333333';
const foreign='44444444-4444-4444-8444-444444444444';
const usd=(amount:number)=>({amount,currency:'USD'});
const available={
 tenantId,bookingId,status:'available',
 pricing:{
  lines:[{label:'Housekeeping',amount:usd(10000),quantity:2},{label:'Discount',amount:usd(-5000),quantity:1}],
  subtotal:usd(15000),tax:usd(1200),total:usd(16200),
 },
 payment:{state:'succeeded',amount:usd(16200),simulated:true},
};
const unavailable={tenantId,bookingId,status:'unavailable'};
const max=Number.MAX_SAFE_INTEGER;
const line=(label:string,amount:number,quantity=1)=>({label,amount:usd(amount),quantity});
const response=(data:unknown,status=200)=>Response.json(data,{status});
function fixture(role='BUSINESS_OWNER',read=async()=>response({ok:true,data:available})){
 const transport=vi.fn<typeof fetch>(async input=>{
  const url=new URL(String(input));
  if(url.pathname==='/auth/v1/token')return response({access_token:'synthetic-owner-token'});
  if(url.pathname==='/auth/v1/user')return response({id:actor});
  if(url.pathname==='/rest/v1/tenant_members')return response([{tenant_id:tenantId,role}]);
  if(url.pathname==='/api/bookings/payment-summary')return read();
  throw Error('Unexpected fixture request');
 });
 return {transport,client:createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic_fixture',tenantId,allowMembershipDiscovery:true,bookingApiOrigin:'https://api.example.test'},transport)};
}
const enter=(client:ReturnType<typeof createRuntimeClient>)=>client.signIn('owner@example.test','synthetic');

it('reads the exact saved payment summary using a fresh owner check and uncached GET',async()=>{
 const {client,transport}=fixture();
 await enter(client);
 transport.mockClear();
 const result=await client.readBookingPaymentSummary(tenantId,bookingId);
 expect(result).toEqual(available);
 expect(Object.isFrozen(result.status==='available'&&result.pricing.lines[0]?.amount)).toBe(true);
 expect(transport).toHaveBeenCalledTimes(2);
 expect(String(transport.mock.calls[0]?.[0])).toContain('/rest/v1/tenant_members?');
 expect(transport.mock.calls[1]).toEqual([
  `https://api.example.test/api/bookings/payment-summary?tenantId=${tenantId}&bookingId=${bookingId}`,
  expect.objectContaining({method:'GET',cache:'no-store',redirect:'error',credentials:'omit',headers:{Authorization:'Bearer synthetic-owner-token'}}),
 ]);
 expect(transport.mock.calls[1]?.[1]).not.toHaveProperty('body');
});

it('uses the scoped unavailable result without inventing payment or pricing fields',async()=>{
 const {client}=fixture('BUSINESS_OWNER',async()=>response({ok:true,data:unavailable}));
 await enter(client);
 await expect(client.readBookingPaymentSummary(tenantId,bookingId)).resolves.toEqual(unavailable);
});

it.each([
 ['another business',{...available,tenantId:foreign}],
 ['another booking',{...available,bookingId:foreign}],
 ['unexpected provider metadata',{...available,payment:{...available.payment,providerReference:'private'}}],
 ['unverified currency',{...available,payment:{...available.payment,amount:{amount:16200,currency:'BHD'}}}],
 ['mismatched total',{...available,pricing:{...available.pricing,total:usd(15000)}}],
 ['inconsistent line amounts',{...available,pricing:{...available.pricing,lines:[{label:'Housekeeping',amount:usd(10001),quantity:2}]}}],
 ['unavailable with private data',{...unavailable,pricing:available.pricing}],
])('rejects %s',async(_label,data)=>{
 const {client}=fixture('BUSINESS_OWNER',async()=>response({ok:true,data}));
 await enter(client);
 await expect(client.readBookingPaymentSummary(tenantId,bookingId)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it.each([
 ['negative subtotal offset by tax',{...available.pricing,lines:[line('Discount',-10000)],subtotal:usd(-10000),tax:usd(26200)}],
 ['unsafe individual contribution with safe running totals',{
  ...available.pricing,lines:[line('First adjustment',-max),line('Oversized line',max,2),line('Second adjustment',-max),line('Service',15000)],
 }],
 ['unsafe positive running total corrected by a discount',{
  ...available.pricing,lines:[line('First line',max),line('Additional item',1),line('Discount',-max),line('Correction',-1),line('Service',15000)],
 }],
 ['unsafe negative running total corrected by later lines',{
  ...available.pricing,lines:[line('First adjustment',-max),line('Second adjustment',-1),line('Correction',max),line('Add-on',1),line('Service',15000)],
 }],
])('rejects a server-inconsistent projection with %s',async(_label,pricing)=>{
 const {client}=fixture('BUSINESS_OWNER',async()=>response({ok:true,data:{...available,pricing}}));
 await enter(client);
 await expect(client.readBookingPaymentSummary(tenantId,bookingId)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('denies a staff membership before reading owner payment data',async()=>{
 const {client,transport}=fixture('BUSINESS_STAFF');
 await expect(client.readBookingPaymentSummary(tenantId,bookingId)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 await enter(client);
 transport.mockClear();
 await expect(client.readBookingPaymentSummary(tenantId,bookingId)).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(transport).toHaveBeenCalledTimes(1);
});

it('uses typed unavailable errors for the disabled route and missing booking',async()=>{
 for(const [status,code] of [[422,'UNSUPPORTED_CONFIG'],[404,'NOT_AVAILABLE']] as const){
  const {client}=fixture('BUSINESS_OWNER',async()=>response({ok:false,code},status));
  await enter(client);
  await expect(client.readBookingPaymentSummary(tenantId,bookingId)).rejects.toMatchObject({code});
 }
});

it('aborts a pending read and discards the result when the signed-in account changes',async()=>{
 let respond!:(value:Response)=>void;
 const read=vi.fn(()=>new Promise<Response>(resolve=>{respond=resolve;}));
 const {client}=fixture('BUSINESS_OWNER',read);
 await enter(client);
 const result=client.readBookingPaymentSummary(tenantId,bookingId);
 const rejected=expect(result).rejects.toMatchObject({code:'STALE_CONTEXT'});
 await vi.waitFor(()=>expect(read).toHaveBeenCalledOnce());
 client.signOut();
 await enter(client);
 const epoch=client.authContextRevision();
 respond(response({ok:false,code:'UNAUTHENTICATED'},401));
 await rejected;
 expect(client.authContextRevision()).toBe(epoch);
});

it('uses a finite deadline for a payment read that never settles',async()=>{
 vi.useFakeTimers();
 try{
  const read=vi.fn(()=>new Promise<Response>(()=>{}));
  const {client}=fixture('BUSINESS_OWNER',read);
  await enter(client);
  const result=client.readBookingPaymentSummary(tenantId,bookingId);
  const rejected=expect(result).rejects.toMatchObject({code:'UNVERIFIED'});
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(15000);
  await rejected;
 }finally{vi.useRealTimers();}
});
