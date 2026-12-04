import {afterEach,expect,it,vi} from 'vitest';
import type {Server} from 'node:http';
import {createFlowHttpServer} from './http';
import {extractPendingWebsiteDraft,websiteDiscoveryEnabled} from './website-discovery';
import {FlowError} from './repository';

const id=(n:number)=>`48000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1),tenant=id(2),foreignTenant=id(3),draftId=id(4);
const origin='https://portal.example.test',websiteUrl='https://cleaning.example.com/services';
const draft=extractPendingWebsiteDraft(websiteUrl,'<title>Green Home Cleaning</title>','2026-12-04T00:00:00Z');
const input={idempotencyKey:'website-discovery-0001',websiteUrl};
const receipt={schemaVersion:1 as const,tenantId:tenant,draftId,status:'pending' as const,candidateCount:1};
let server:Server|undefined;
afterEach(async()=>{server?.closeAllConnections();if(server)await new Promise<void>(done=>server!.close(()=>done()));server=undefined;});

function host(overrides:{profile?:null|{tenantId:string};ownerDenied?:boolean;discovered?:typeof draft;receipt?:typeof receipt;enabled?:boolean}={}){
  const profile=vi.fn(async()=>{
    if(overrides.ownerDenied)throw new FlowError('FORBIDDEN');
    return overrides.profile===undefined?{schemaVersion:1,tenantId:tenant,businessType:'HOUSEKEEPING',templateVersion:1}:
      overrides.profile===null?null:{schemaVersion:1,tenantId:overrides.profile.tenantId,businessType:'HOUSEKEEPING',templateVersion:1};
  });
  const discover=vi.fn(async()=>overrides.discovered??draft);
  const save=vi.fn(async()=>overrides.receipt??receipt);
  server=createFlowHttpServer({repository:{call:vi.fn()},ownerOrigins:[origin],customerOrigins:[],authenticateOwner:async token=>token==='owner-token-123456'?actor:null,
    businessImportOwnerProfile:profile as never,businessImportDrafts:{save,read:vi.fn()} as never,
    ...(overrides.enabled===false?{}:{businessImportDiscovery:discover})});
  return new Promise<{request:(method?:string,tenantId?:string,body?:unknown,token?:string,requestOrigin?:string)=>Promise<Response>;profile:typeof profile;discover:typeof discover;save:typeof save}>(resolve=>{
    server!.listen(0,'127.0.0.1',()=>{
      const base=`http://127.0.0.1:${(server!.address() as {port:number}).port}/api/business-import-discovery`;
      resolve({profile,discover,save,request:(method='POST',tenantId=tenant,body=input,token='owner-token-123456',requestOrigin=origin)=>
        fetch(`${base}?tenantId=${tenantId}`,{method,headers:{origin:requestOrigin,authorization:`Bearer ${token}`,...(method==='POST'?{'content-type':'application/json'}:{})},
          ...(method==='POST'?{body:JSON.stringify(body)}:{})})});
    });
  });
}

it('keeps website fetching off by default and impossible in production',()=>{
  expect(websiteDiscoveryEnabled({BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_BUSINESS_IMPORT:'1'})).toBe(false);
  expect(websiteDiscoveryEnabled({BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_WEBSITE_DISCOVERY:'1'})).toBe(false);
  expect(websiteDiscoveryEnabled({BOOKING_LUMIN_ENV:'production',BOOKING_LUMIN_BUSINESS_IMPORT:'1',BOOKING_LUMIN_WEBSITE_DISCOVERY:'1'})).toBe(false);
  expect(websiteDiscoveryEnabled({BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_BUSINESS_IMPORT:'1',BOOKING_LUMIN_WEBSITE_DISCOVERY:'1'})).toBe(true);
});

it('authenticates owner and active tenant before fetch, then saves only a pending draft',async()=>{
  const h=await host();const response=await h.request();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ok:true,data:receipt});
  expect(h.profile).toHaveBeenCalledWith(actor,tenant);
  expect(h.discover).toHaveBeenCalledWith(websiteUrl);
  expect(h.save).toHaveBeenCalledWith(actor,tenant,{idempotencyKey:input.idempotencyKey,draft});
  expect(h.profile.mock.invocationCallOrder[0]).toBeLessThan(h.discover.mock.invocationCallOrder[0]!);
});

it('rejects wrong identity, origin, tenant, status and unsafe input before outbound fetch',async()=>{
  const h=await host({profile:null});
  expect((await h.request('POST',tenant,input,'bad-token')).status).toBe(401);
  expect((await h.request('POST',tenant,input,undefined,'https://foreign.example.test')).status).toBe(403);
  expect((await h.request('POST',foreignTenant)).status).toBe(403);
  expect((await h.request('POST',tenant,{...input,websiteUrl:'https://127.0.0.1/'})).status).toBe(400);
  expect(h.discover).not.toHaveBeenCalled();expect(h.save).not.toHaveBeenCalled();
  server!.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));server=undefined;
  const suspended=await host({ownerDenied:true});
  expect((await suspended.request()).status).toBe(403);
  expect(suspended.discover).not.toHaveBeenCalled();
  server!.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));server=undefined;
  const nonOwner=await host({ownerDenied:true});
  expect((await nonOwner.request()).status).toBe(403);
  expect(nonOwner.discover).not.toHaveBeenCalled();
});

it('rejects unconfigured capability and inconsistent discovery or SQL receipts',async()=>{
  const off=await host({enabled:false});expect((await off.request()).status).toBe(422);expect(off.save).not.toHaveBeenCalled();
  server!.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));server=undefined;
  const wrongProfile=await host({profile:{tenantId:foreignTenant}});
  expect((await wrongProfile.request()).status).toBe(500);expect(wrongProfile.discover).not.toHaveBeenCalled();
  server!.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));server=undefined;
  const wrongDraft=await host({discovered:{...draft,websiteUrl:'https://other.example.com/'}});
  expect((await wrongDraft.request()).status).toBe(500);expect(wrongDraft.save).not.toHaveBeenCalled();
  server!.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));server=undefined;
  const wrongReceipt=await host({receipt:{...receipt,tenantId:foreignTenant}});
  expect((await wrongReceipt.request()).status).toBe(500);
});

it('limits external discovery attempts per authenticated owner and tenant',async()=>{
  const h=await host();
  for(let index=0;index<5;index++)expect((await h.request()).status).toBe(200);
  expect((await h.request()).status).toBe(429);
  expect(h.discover).toHaveBeenCalledTimes(5);
  expect(h.save).toHaveBeenCalledTimes(5);
});
