import {afterEach,expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenant='21111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const actor='24444444-4444-4444-8444-444444444444';
const api='https://payment-api.example.test';
const auth='https://payment-identity.example.test';
const saved={provider:'staging_mock',status:'connected',health:'chargeable',accountId:'acct_fixture_no_provider',
 chargesEnabled:true,payoutsEnabled:true,onboardingComplete:true,blockedReason:null,lastObservedAt:'2026-09-08T15:30:00+00:00'};
const reply=(connections:unknown[]=[saved],target=tenant)=>Response.json({ok:true,data:{schemaVersion:1,tenantId:target,connections}});

function fixture(bookingApiOrigin:string|undefined=api){
 let role='BUSINESS_OWNER';
 let paymentResponse:()=>Response|Promise<Response>=()=>reply();
 const transport=vi.fn<typeof fetch>(async(input,init)=>{
  const url=new URL(String(input));
  if(url.origin===auth&&url.pathname==='/auth/v1/token')return Response.json({access_token:'synthetic-owner-only'});
  if(url.origin===auth&&url.pathname==='/auth/v1/user')return Response.json({id:actor});
  if(url.origin===auth&&url.pathname==='/rest/v1/tenant_members')return Response.json([{tenant_id:tenant,role}]);
  if(url.origin===api&&url.pathname==='/api/payment-connections'&&init?.method==='GET')return paymentResponse();
  throw Error('Unexpected synthetic connection route');
 });
 const client=createRuntimeClient({url:auth,publishableKey:'sb_publishable_fixture',tenantId:tenant,
  ...(bookingApiOrigin?{bookingApiOrigin}:{})},transport);
 return {client,transport,setRole:(value:string)=>{role=value;},respond:(next:typeof paymentResponse)=>{paymentResponse=next;},
  payments:()=>transport.mock.calls.filter(([input])=>new URL(String(input)).origin===api),
  async signIn(){await client.signIn('owner@example.test','synthetic-only');transport.mockClear();}};
}
afterEach(()=>vi.useRealTimers());

it('checks exactly one recorded tenant using only scoped reads and strips account references',async()=>{
 const f=fixture();await f.signIn();
 const {accountId:_,...visible}=saved;
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).resolves.toEqual({schemaVersion:1,tenantId:tenant,connections:[visible]});
 expect(f.payments()).toHaveLength(1);
 const [target,options]=f.payments()[0]!;
 expect(String(target)).toBe(api+'/api/payment-connections?tenantId='+tenant);
 expect(options).toMatchObject({method:'GET',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
 expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer synthetic-owner-only');
 expect(f.transport.mock.calls.map(([input])=>new URL(String(input)).pathname))
  .toEqual(['/rest/v1/tenant_members','/api/payment-connections','/rest/v1/tenant_members']);
 expect(f.transport.mock.calls.every(([,init])=>init?.method==='GET'&&init.body===undefined)).toBe(true);
});

it('returns a verified empty list and distinguishes a disabled API capability',async()=>{
 const f=fixture();await f.signIn();
 f.respond(()=>reply([]));
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).resolves.toEqual({schemaVersion:1,tenantId:tenant,connections:[]});
 f.respond(()=>Response.json({ok:false,code:'UNSUPPORTED_CONFIG'},{status:422}));
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG'});
 f.respond(()=>new Response(null,{status:403}));
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
 const noApi=fixture('');
 await expect(noApi.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'UNSUPPORTED_CONFIG'});
 expect(noApi.transport).not.toHaveBeenCalled();
});

it('requires current exact owner membership before calling the API and before returning evidence',async()=>{
 const f=fixture();
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'AUTH_REQUIRED'});
 await f.signIn();
 await expect(f.client.readOwnerPaymentConnectionEvidence(other)).rejects.toMatchObject({code:'UNVERIFIED'});
 f.setRole('BUSINESS_STAFF');
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'UNVERIFIED'});
 expect(f.payments()).toHaveLength(0);
 f.setRole('BUSINESS_OWNER');
 f.respond(()=>{f.setRole('BUSINESS_STAFF');return reply();});
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'UNVERIFIED'});
 expect(f.payments()).toHaveLength(1);
});

it.each([()=>reply([saved],other),()=>reply([saved,saved]),()=>reply([{...saved,payoutsEnabled:false}]),
 ()=>reply([{...saved,lastObservedAt:'unknown'}]),()=>reply([{...saved,extra:'irrelevant'}])])('refuses unusable or inconsistent recorded responses %#',async(response)=>{
 const f=fixture();await f.signIn();f.respond(response);
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'UNVERIFIED'});
});

it('bounds a stalled body, recovers on another explicit check and invalidates a current 401',async()=>{
 const f=fixture();await f.signIn();vi.useFakeTimers();
 const started=vi.fn();
 f.respond(()=>new Response(new ReadableStream({start:()=>{started();}}),{status:200}));
 const pending=expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'TIMEOUT'});
 await vi.advanceTimersByTimeAsync(0);
 expect(started).toHaveBeenCalledOnce();
 await vi.advanceTimersByTimeAsync(15000);
 await pending;
 f.respond(()=>reply([]));
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).resolves.toMatchObject({connections:[]});
 const listener=vi.fn();f.client.onAuthenticatedSessionInvalidated(listener);
 f.respond(()=>new Response(null,{status:401}));
 await expect(f.client.readOwnerPaymentConnectionEvidence(tenant)).rejects.toMatchObject({code:'AUTH_REQUIRED'});
 expect(listener).toHaveBeenCalledOnce();
});
