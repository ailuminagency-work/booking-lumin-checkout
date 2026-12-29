import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenantId='11111111-1111-4111-8111-111111111111';
const bookingId='22222222-2222-4222-8222-222222222222';
const actor='33333333-3333-4333-8333-333333333333';
const serviceId='44444444-4444-4444-8444-444444444444';
const location={mode:'mobile',serviceId,address:{line1:'10 Example Road',city:'Montréal',country:'CA'}};
const scopedDetail={tenantId,bookingId,booking:{id:bookingId,state:'confirmed'}};
const response=(data: unknown)=>Response.json({ok:true,data});

function fixture(authRole='BUSINESS_OWNER',read:()=>Promise<Response>|Response=()=>response({...scopedDetail,detailingLocation:location})){
 const transport=vi.fn<typeof fetch>(async input=>{
  const {pathname}=new URL(String(input));
  if(pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-token'});
  if(pathname==='/auth/v1/user')return Response.json({id:actor});
  if(pathname==='/rest/v1/tenant_members')return Response.json([{tenant_id:tenantId,role:authRole}]);
  if(pathname==='/api/bookings/detail')return read();
  throw Error('Unexpected fixture request');
 });
 const client=createRuntimeClient({
  url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic_fixture',
  tenantId,allowMembershipDiscovery:true,bookingApiOrigin:'https://api.example.test',
 },transport);
 return {client,transport};
}

it('checks current owner membership and reads the scoped immutable Mobile address with an uncached GET',async()=>{
 const {client,transport}=fixture();
 await client.signIn('owner@example.test','synthetic');
 transport.mockClear();
 const signal=new AbortController().signal;
 const receipt=await client.readBookingDetailingLocation(tenantId,bookingId,signal);
 expect(receipt).toEqual({tenantId,bookingId,location});
 expect(receipt.location?.mode==='mobile'&&Object.isFrozen(receipt.location.address)).toBe(true);
 expect(transport).toHaveBeenCalledTimes(2);
 expect(String(transport.mock.calls[0]?.[0])).toContain('/rest/v1/tenant_members?');
 expect(transport.mock.calls[1]).toEqual([
  `https://api.example.test/api/bookings/detail?tenantId=${tenantId}&bookingId=${bookingId}`,
  expect.objectContaining({method:'GET',cache:'no-store',redirect:'error',credentials:'omit',signal:expect.any(AbortSignal)}),
 ]);
 expect(transport.mock.calls[1]?.[1]).not.toHaveProperty('body');
});

it('keeps legacy omission distinct from an explicitly known Shop or unverified location',async()=>{
 const read=vi.fn()
  .mockReturnValueOnce(response(scopedDetail))
  .mockReturnValueOnce(response({...scopedDetail,detailingLocation:{mode:'shop',serviceId,address:null}}))
  .mockReturnValueOnce(response({...scopedDetail,detailingLocation:{mode:'unverified'}}));
 const {client}=fixture('BUSINESS_OWNER',read);
 await client.signIn('owner@example.test','synthetic');
 await expect(client.readBookingDetailingLocation(tenantId,bookingId)).resolves.toMatchObject({location:null});
 await expect(client.readBookingDetailingLocation(tenantId,bookingId)).resolves.toMatchObject({location:{mode:'shop',address:null}});
 await expect(client.readBookingDetailingLocation(tenantId,bookingId)).resolves.toMatchObject({location:{mode:'unverified'}});
});

it.each([
 {...scopedDetail,tenantId:actor,detailingLocation:location},
 {...scopedDetail,booking:{id:actor},detailingLocation:location},
 {...scopedDetail,detailingLocation:{mode:'shop',serviceId,address:location.address}},
 {...scopedDetail,detailingLocation:{...location,address:{...location.address,rawSecret:'omitted'}}},
])('rejects an inconsistent location or booking scope',async data=>{
 const {client}=fixture('BUSINESS_OWNER',()=>response(data));
 await client.signIn('owner@example.test','synthetic');
 await expect(client.readBookingDetailingLocation(tenantId,bookingId)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('does not request owner location with an authenticated staff membership',async()=>{
 const read=vi.fn();
 const {client}=fixture('BUSINESS_STAFF',read);
 await client.signIn('staff@example.test','synthetic');
 await expect(client.readBookingDetailingLocation(tenantId,bookingId)).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(read).not.toHaveBeenCalled();
});

it('aborts the pending owner read and withholds late private location data after sign-out',async()=>{
 let complete!:(value:Response)=>void;
 let started!:()=>void;
 const requestStarted=new Promise<void>(resolve=>{started=resolve;});
 const {client,transport}=fixture('BUSINESS_OWNER',()=>new Promise(resolve=>{complete=resolve;started();}));
 await client.signIn('owner@example.test','synthetic');
 const result=client.readBookingDetailingLocation(tenantId,bookingId);
 await requestStarted;
 const {signal}=transport.mock.calls.at(-1)?.[1]??{};
 client.signOut();
 await expect(result).rejects.toMatchObject({code:'STALE_CONTEXT'});
 expect(signal?.aborted).toBe(true);
 complete(response({...scopedDetail,detailingLocation:location}));
});
