import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenant='11111111-1111-4111-8111-111111111111';
const booking='22222222-2222-4222-8222-222222222222';
const actor='33333333-3333-4333-8333-333333333333';
const other='44444444-4444-4444-8444-444444444444';
const marker={expectedState:'confirmed'};
const detail={tenantId:tenant,bookingId:booking,booking:{id:booking,state:'confirmed',notes:'Private fixture notes'},cancellation:marker};
const receipt={schemaVersion:1,tenantId:tenant,bookingId:booking,state:'cancelled',cancelledAt:'2026-12-08T19:12:34.567Z',paymentState:'succeeded',refundIssued:false,replayed:false};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
const success=(data:unknown)=>json({ok:true,data});
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(finish=>resolve=finish);return {promise,resolve};}
function fixture({members=[{tenant_id:tenant,role:'BUSINESS_OWNER'}],read=()=>success(detail),cancel=()=>success(receipt),configured=true}:{members?:unknown;read?:()=>Response|Promise<Response>;cancel?:()=>Response|Promise<Response>;configured?:boolean}={}){
 const transport=vi.fn<typeof fetch>(async input=>{
  const url=String(input);
  if(url.includes('/token?'))return json({access_token:'synthetic-token'});
  if(url.endsWith('/user'))return json({id:actor});
  if(url.includes('/tenant_members?'))return json(members);
  if(url.includes('/api/bookings/detail?'))return read();
  if(url.includes('/api/bookings/cancel?'))return cancel();
  throw Error('Unexpected fixture route');
 });
 const client=createRuntimeClient({url:'https://db.example.test',publishableKey:'sb_publishable_fixture',tenantId:tenant,...(configured?{bookingApiOrigin:'https://booking.example.test'}:{})},transport);
 return {client,transport,login:()=>client.signIn('owner@example.test','fixture'),
  posts:()=>transport.mock.calls.filter(([url])=>String(url).includes('/api/bookings/cancel?'))};
}

it('returns only the exact authorized booking state and availability marker',async()=>{
 const f=fixture();await f.login();
 expect(await f.client.readBookingCancellation(tenant,booking)).toEqual({tenantId:tenant,bookingId:booking,state:'confirmed',cancellation:marker});
 expect(f.posts()).toHaveLength(0);
});

it('distinguishes unavailable setup and signed-out access without network requests',async()=>{
 const disabled=fixture({configured:false}), signedOut=fixture();
 await expect(disabled.client.readBookingCancellation(tenant,booking)).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG',delivery:'not_sent'});
 await expect(signedOut.client.readBookingCancellation(tenant,booking)).rejects.toMatchObject({code:'UNAUTHENTICATED',delivery:'not_sent'});
 expect(disabled.transport).not.toHaveBeenCalled();expect(signedOut.transport).not.toHaveBeenCalled();
});

it('returns the same unsupported code when the detail capability is intentionally disabled',async()=>{
 const f=fixture({read:()=>json({ok:false,code:'UNSUPPORTED_CONFIG'},422)});await f.login();
 await expect(f.client.readBookingCancellation(tenant,booking)).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG',delivery:'not_sent'});
 expect(f.posts()).toHaveLength(0);
});

it('rechecks the current marker and submits only booking identity and expected state',async()=>{
 const f=fixture();await f.login();
 expect(await f.client.cancelOwnerBooking(tenant,booking,'confirmed')).toEqual(receipt);
 expect(f.posts()).toEqual([['https://booking.example.test/api/bookings/cancel?tenantId='+tenant,expect.objectContaining({
  method:'POST',credentials:'omit',redirect:'error',body:JSON.stringify({bookingId:booking,expectedState:'confirmed'}),headers:{Authorization:'Bearer synthetic-token','Content-Type':'application/json'},
 })]]);
});

it('does not send a cancellation when an earlier authorized read no longer matches current state',async()=>{
 const read=vi.fn().mockImplementationOnce(()=>success(detail)).mockImplementationOnce(()=>success({tenantId:tenant,bookingId:booking,booking:{id:booking,state:'completed'}}));
 const f=fixture({read});await f.login();
 expect((await f.client.readBookingCancellation(tenant,booking)).cancellation).toEqual(marker);
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'CONFLICT',delivery:'not_sent'});
 expect(read).toHaveBeenCalledTimes(2);expect(f.posts()).toHaveLength(0);
});

it('keeps older confirmed detail without an availability marker readable but unavailable for cancellation',async()=>{
 const f=fixture({read:()=>success({tenantId:tenant,bookingId:booking,booking:{id:booking,state:'confirmed'}})});await f.login();
 expect(await f.client.readBookingCancellation(tenant,booking)).toEqual({tenantId:tenant,bookingId:booking,state:'confirmed'});
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG',delivery:'not_sent'});
 expect(f.posts()).toHaveLength(0);
});

it('accepts a server replay receipt and distinguishes a definitive state conflict',async()=>{
 const cancel=vi.fn().mockImplementationOnce(()=>success({...receipt,replayed:true})).mockImplementationOnce(()=>json({ok:false,code:'CONFLICT'},409));
 const f=fixture({cancel});await f.login();
 expect(await f.client.cancelOwnerBooking(tenant,booking,'confirmed')).toEqual({...receipt,replayed:true});
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'CONFLICT',delivery:'rejected'});
 expect(f.posts()).toHaveLength(2);
});

it.each([[{tenant_id:tenant,role:'BUSINESS_STAFF'}],[{tenant_id:other,role:'BUSINESS_OWNER'}]])('requires current owner membership of the requested business',async member=>{
 const read=vi.fn(()=>success(detail));const f=fixture({members:[member],read});await f.login();
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'FORBIDDEN',delivery:'not_sent'});
 expect(read).not.toHaveBeenCalled();expect(f.posts()).toHaveLength(0);
});

it.each([{...detail,tenantId:other},{...detail,bookingId:other},{...detail,booking:{id:other,state:'confirmed'}},
 {...detail,booking:{id:booking,state:'cancelled'}},{...detail,cancellation:{...marker,refund:true}}])('ignores mismatched or malformed availability',async invalid=>{
 const f=fixture({read:()=>success(invalid)});await f.login();
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'UNVERIFIED',delivery:'not_sent'});
 expect(f.posts()).toHaveLength(0);
});

it.each([{...receipt,tenantId:other},{...receipt,bookingId:other},{...receipt,state:'confirmed'},
 {...receipt,refundIssued:true},{...receipt,cancelledAt:'2026-02-30T19:12:34.567Z'},{...receipt,refundAmount:12}])('keeps a malformed response explicitly unverified after sending exactly once',async invalid=>{
 const f=fixture({cancel:()=>success(invalid)});await f.login();
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'UNVERIFIED',delivery:'unknown'});
 expect(f.posts()).toHaveLength(1);
});

it('bounded timeout leaves the sent write unverified and never automatically repeats it',async()=>{
 vi.useFakeTimers();
 try{
  const pending=deferred<Response>();const f=fixture({cancel:()=>pending.promise});await f.login();
  const result=f.client.cancelOwnerBooking(tenant,booking,'confirmed');
  const rejected=expect(result).rejects.toMatchObject({code:'UNVERIFIED',delivery:'unknown'});
  await vi.advanceTimersByTimeAsync(0);expect(f.posts()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(15_000);await rejected;
  pending.resolve(success(receipt));await vi.advanceTimersByTimeAsync(0);expect(f.posts()).toHaveLength(1);
 }finally{vi.useRealTimers();}
});

it('cancels a private read even if the response body stalls',async()=>{
 const controller=new AbortController(), body=deferred<unknown>();
 const response=new Response('{}');const parse=vi.spyOn(response,'json').mockImplementation(()=>body.promise);
 const f=fixture({read:()=>response});await f.login();
 const result=f.client.readBookingCancellation(tenant,booking,controller.signal);
 const rejected=expect(result).rejects.toMatchObject({code:'ABORTED',delivery:'not_sent'});
 await vi.waitFor(()=>expect(parse).toHaveBeenCalledTimes(1));controller.abort();await rejected;
 body.resolve({ok:true,data:detail});expect(f.posts()).toHaveLength(0);
});

it('fences duplicate submission and ignores a stale response after replacing the session',async()=>{
 const result=deferred<Response>();const f=fixture({cancel:()=>result.promise});await f.login();
 const first=f.client.cancelOwnerBooking(tenant,booking,'confirmed');
 const rejected=expect(first).rejects.toMatchObject({code:'STALE_CONTEXT',delivery:'unknown'});
 await vi.waitFor(()=>expect(f.posts()).toHaveLength(1));
 await expect(f.client.cancelOwnerBooking(tenant,booking,'confirmed')).rejects.toMatchObject({code:'CONFLICT',delivery:'not_sent'});
 f.client.signOut();await f.login();const auth=f.client.authContextRevision();
 result.resolve(json({ok:false,code:'UNAUTHENTICATED'},401));await rejected;
 expect(f.client.authContextRevision()).toBe(auth);expect(f.posts()).toHaveLength(1);
});
