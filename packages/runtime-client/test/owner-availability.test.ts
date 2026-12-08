import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenant='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const service='33333333-3333-4333-8333-333333333333';
const owner='44444444-4444-4444-8444-444444444444';
const date='2035-07-15';
const api='https://api.example.test';
const supabase='https://supabase.example.test';
const credential='synthetic-owner-bearer';
const membership={tenant_id:tenant,role:'BUSINESS_OWNER'};
const slots=[{start:date+'T09:00:00.000Z',end:date+'T10:00:00.000Z',remainingCapacity:1}];
const response=(extra:Record<string,unknown>={})=>Response.json({ok:true,data:{schemaVersion:1,serviceId:service,durationMinutes:60,slots,...extra}});

function fixture(){
 let profileType='HOUSEKEEPING',member=membership;
 let availability:(()=>Promise<Response>)|undefined;
 let intercept:((url:URL,init?:RequestInit)=>Promise<Response>|undefined)|undefined;
 const fetcher=vi.fn<typeof fetch>(async(input,init)=>{
  const url=new URL(String(input));
  const intercepted=intercept?.(url,init);
  if(intercepted)return intercepted;
  if(url.pathname==='/auth/v1/token')return Response.json({access_token:credential});
  if(url.pathname==='/auth/v1/user')return Response.json({id:owner});
  if(url.pathname==='/rest/v1/tenant_members')return Response.json([member]);
  if(url.pathname==='/api/business-profile')return Response.json({ok:true,data:{schemaVersion:1,tenantId:tenant,businessType:profileType,templateVersion:1}});
  if(url.pathname==='/api/profile')return Response.json({ok:true,data:{schemaVersion:1,profile:{id:tenant,name:'Verified test business',slug:'verified-test',timezone:'UTC',currency:'USD',status:'active'}}});
  if(url.pathname==='/rest/v1/services')return Response.json([{id:service,tenant_id:tenant,name:'Standard cleaning'}]);
  if(url.pathname==='/api/availability')return availability?availability():response();
  throw new Error('Unexpected request in availability test');
 });
 const client=createRuntimeClient({url:supabase,publishableKey:'sb_publishable_fixture',tenantId:tenant,bookingApiOrigin:api},fetcher);
 return {
  client,fetcher,
  ownerAs(value:typeof membership){member=value;},
  typeAs(value:string){profileType=value;},
  respondsWith(handler:()=>Promise<Response>){availability=handler;},
  intercept(handler:(url:URL,init?:RequestInit)=>Promise<Response>|undefined){intercept=handler;},
  availabilityRequests:()=>fetcher.mock.calls.filter(([input])=>new URL(String(input)).pathname==='/api/availability'),
 };
}
async function authenticate(f:ReturnType<typeof fixture>){
 await f.client.signIn('owner@example.test','synthetic-password');
 f.fetcher.mockClear();
}

it('requests exactly one verified service and UTC day with an authenticated read only',async()=>{
 const f=fixture();
 await authenticate(f);

 await expect(f.client.readOwnerServiceAvailability(tenant,service,date))
  .resolves.toEqual({tenantId:tenant,serviceId:service,utcDate:date,durationMinutes:60,slots});

 expect(f.availabilityRequests()).toHaveLength(1);
 const [target,init]=f.availabilityRequests()[0]!;
 expect(new URL(String(target)).origin).toBe(api);
 expect(Object.fromEntries(new URL(String(target)).searchParams)).toEqual({
  tenantId:tenant,serviceId:service,from:date+'T00:00:00.000Z',to:date+'T23:59:59.999Z',
 });
 expect(init).toMatchObject({method:'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
 expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer '+credential);
 expect(f.fetcher.mock.calls.every(([,options])=>options?.method==='GET'&&options.body===undefined)).toBe(true);
 expect(f.fetcher.mock.calls.map(([input])=>new URL(String(input)).pathname))
  .toEqual(['/rest/v1/tenant_members','/api/business-profile','/api/profile','/api/availability','/rest/v1/tenant_members']);
});

it('withholds availability before transport when the session is missing or the date is invalid or expired',async()=>{
 const f=fixture();
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 await authenticate(f);
 await expect(f.client.readOwnerServiceAvailability(tenant,service,'2035-02-30')).rejects.toMatchObject({code:'INVALID_DATE'});
 await expect(f.client.readOwnerServiceAvailability(tenant,service,'2000-01-01')).rejects.toMatchObject({code:'EXPIRED'});
 expect(f.fetcher).not.toHaveBeenCalled();
});

it.each(['staff','foreign tenant','non-Housekeeping'] as const)('blocks %s before the availability request',async(kind)=>{
 const f=fixture();
 await authenticate(f);
 if(kind==='staff')f.ownerAs({...membership,role:'BUSINESS_STAFF'});
 if(kind==='non-Housekeeping')f.typeAs('AUTO_DETAILING');

 await expect(f.client.readOwnerServiceAvailability(kind==='foreign tenant'?other:tenant,service,date))
  .rejects.toMatchObject({code:'UNVERIFIED'});
 expect(f.availabilityRequests()).toHaveLength(0);
});

it.each([
 {serviceId:other},
 {slots:[{...slots[0],start:'2035-07-16T00:00:00.000Z',end:'2035-07-16T01:00:00.000Z'}]},
 {slots:[{...slots[0],end:date+'T10:05:00.000Z'}]},
 {slots:[{...slots[0],remainingCapacity:0}]},
 {slots:[slots[0],slots[0]]},
 {slots:[{...slots[0],private:'do not expose'}]},
])('rejects a mismatched or malformed response %j',async(extra)=>{
 const f=fixture();
 f.respondsWith(async()=>response(extra));
 await authenticate(f);
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('omits valid overnight slots whose capacity was not checked through slot end',async()=>{
 const f=fixture();
 await authenticate(f);
 const overnight={start:date+'T23:45:00.000Z',end:'2035-07-16T00:45:00.000Z',remainingCapacity:1};
 f.respondsWith(async()=>response({slots:[...slots,overnight]}));
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).resolves.toMatchObject({slots});

 f.respondsWith(async()=>response({slots:[overnight,...slots]}));
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNVERIFIED'});
});
it('returns a verified empty slot list without classifying an outage as no availability',async()=>{
 const f=fixture();
 await authenticate(f);
 f.respondsWith(async()=>response({slots:[]}));
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).resolves.toMatchObject({slots:[]});
 f.respondsWith(async()=>new Response('private-provider-error',{status:503}));
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({
  code:'UNVERIFIED',message:'Open times could not be verified for this service. Check again.',
 });
});

it('checks the exact owner role again before returning a valid response',async()=>{
 const f=fixture();
 await authenticate(f);
 f.respondsWith(async()=>{
  f.ownerAs({...membership,role:'BUSINESS_STAFF'});
  return response();
 });
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('discards an old response after the authenticated session changes',async()=>{
 const f=fixture();
 await authenticate(f);
 let finish!:(value:Response)=>void;
 let reached!:()=>void;
 const started=new Promise<void>(resolve=>{reached=resolve;});
 f.respondsWith(()=>new Promise(resolve=>{finish=resolve;reached();}));
 const attempt=f.client.readOwnerServiceAvailability(tenant,service,date);
 await started;
 f.client.signOut();
 finish(response());
 await expect(attempt).rejects.toMatchObject({code:'UNAUTHENTICATED'});
});

it('clears the old session when the authenticated endpoint rejects it',async()=>{
 const f=fixture();
 await authenticate(f);
 f.respondsWith(async()=>new Response('private-auth-error',{status:401}));
 const auth=f.client.authContextRevision();
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 expect(f.client.authContextRevision()).toBeGreaterThan(auth);
 const calls=f.fetcher.mock.calls.length;
 await expect(f.client.readOwnerServiceAvailability(tenant,service,date)).rejects.toMatchObject({code:'UNAUTHENTICATED'});
 expect(f.fetcher.mock.calls).toHaveLength(calls);
});

it('reads only verified active simple-service IDs and names before checking slots',async()=>{
 const f=fixture();
 await authenticate(f);
 await expect(f.client.readOwnerAvailabilityServices(tenant)).resolves.toEqual([{id:service,name:'Standard cleaning'}]);
 const catalog=f.fetcher.mock.calls.find(([input])=>new URL(String(input)).pathname==='/rest/v1/services');
 expect(Object.fromEntries(new URL(String(catalog?.[0])).searchParams)).toMatchObject({
  tenant_id:'eq.'+tenant,active:'eq.true',archetype:'eq.simple',select:'id,tenant_id,name',
 });
 expect(f.fetcher.mock.calls.every(([,init])=>init?.method==='GET'&&init.body===undefined)).toBe(true);
 expect(f.availabilityRequests()).toHaveLength(0);
});

it.each([
 {operation:'catalog',stage:'profile response',path:'/api/business-profile',kind:'transport'},
 {operation:'catalog',stage:'catalog body',path:'/rest/v1/services',kind:'body'},
 {operation:'catalog',stage:'role revalidation',path:'/rest/v1/tenant_members',kind:'role'},
 {operation:'availability',stage:'profile response',path:'/api/profile',kind:'transport'},
 {operation:'availability',stage:'availability transport',path:'/api/availability',kind:'transport'},
 {operation:'availability',stage:'availability body',path:'/api/availability',kind:'body'},
 {operation:'availability',stage:'role revalidation',path:'/rest/v1/tenant_members',kind:'role'},
] as const)('releases $operation if the $stage stalls and allows a fresh attempt',async({operation,path,kind})=>{
 vi.useFakeTimers();
 try{
  const f=fixture();
  await authenticate(f);
  let reached!:()=>void;
  let unstall!:(value:Response)=>void;
  let signal:AbortSignal|null|undefined;
  let remaining=kind==='role'?2:1;
  const started=new Promise<void>(resolve=>{reached=resolve;});
  f.intercept((url,init)=>{
   if(url.pathname!==path||--remaining!==0)return undefined;
   signal=init?.signal;
   const withheld=new Promise<Response>(resolve=>{unstall=resolve;});
   if(kind==='body'){
    const pending=response();
    Object.defineProperty(pending,'json',{value:()=>{reached();return withheld.then(value=>value.json());}});
    return Promise.resolve(pending);
   }
   reached();
   return withheld;
  });
  const read=()=>operation==='catalog'?f.client.readOwnerAvailabilityServices(tenant):f.client.readOwnerServiceAvailability(tenant,service,date);
  const stalled=expect(read()).rejects.toMatchObject({code:'TIMEOUT'});
  await started;
  await vi.advanceTimersByTimeAsync(15_000);
  await stalled;
  expect(signal?.aborted).toBe(true);
  const staleCalls=f.fetcher.mock.calls.length;
  unstall(response());
  await vi.advanceTimersByTimeAsync(0);
  expect(f.fetcher.mock.calls).toHaveLength(staleCalls);
  await expect(read()).resolves.toBeDefined();
 }finally{vi.useRealTimers();}
});
