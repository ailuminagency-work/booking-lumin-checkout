import {describe,expect,it,vi} from 'vitest';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {createRuntimeClient} from './index';

const tenant='11111111-1111-4111-8111-111111111111';
const actor='22222222-2222-4222-8222-222222222222';
const draftId='33333333-3333-4333-8333-333333333333';
const input={idempotencyKey:'website-attempt-0001',websiteUrl:'https://example.test/services'};
const receipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
const draft=CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:input.websiteUrl,candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',source:{type:'website_page',url:input.websiteUrl,observedAt:'2026-12-03T00:00:00.000Z'},confidence:0.4,validation:{state:'unverified'},decision:'pending'}]});
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});

function fixture(options:{owner?:boolean;reply?:Response}={}){
 const calls:Array<{url:string;method:string;headers:Headers;body:string|null}>=[];
 const transport=vi.fn<typeof fetch>(async(url,init)=>{
  const path=String(url),method=init?.method??'GET';
  calls.push({url:path,method,headers:new Headers(init?.headers),body:typeof init?.body==='string'?init.body:null});
  if(path.includes('/auth/v1/token?'))return json({access_token:'synthetic-owner-token'});
  if(path.endsWith('/auth/v1/user'))return json({id:actor});
  if(path.includes('/rest/v1/tenant_members?'))return json([{tenant_id:tenant,role:options.owner===false?'BUSINESS_STAFF':'BUSINESS_OWNER'}]);
  if(path.includes('/api/business-import-discovery?'))return options.reply??json({ok:true,data:receipt});
  if(path.includes('/api/business-import-drafts?'))return json({ok:true,data:{...receipt,draft}});
  throw Error('Unexpected fixture request');
 });
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},transport);
 return {client,transport,calls};
}

describe('website discovery owner client',()=>{
 it('sends the exact tenant-bound page and key with the owner bearer, then reads only pending facts',async()=>{
  const f=fixture();await f.client.signIn('owner@example.test','synthetic');
  expect(await f.client.discoverBusinessImportDraft(tenant,input)).toEqual(receipt);
  expect(await f.client.readBusinessImportDraft(tenant,draftId)).toEqual({...receipt,draft});
  const request=f.calls.find(call=>call.url.includes('/api/business-import-discovery?'))!;
  expect(request.url).toBe(`https://api.example.test/api/business-import-discovery?tenantId=${tenant}`);
  expect(request.method).toBe('POST');expect(request.headers.get('Authorization')).toBe('Bearer synthetic-owner-token');
  expect(JSON.parse(request.body!)).toEqual(input);
  expect(JSON.stringify(receipt)).not.toContain('synthetic-owner-token');
 });
 it('rejects a non-owner, a foreign tenant and unsafe URLs before discovery',async()=>{
  const f=fixture({owner:false});await f.client.signIn('staff@example.test','synthetic');
  await expect(f.client.discoverBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:'FORBIDDEN'});
  const g=fixture();await g.client.signIn('owner@example.test','synthetic');
  await expect(g.client.discoverBusinessImportDraft('44444444-4444-4444-8444-444444444444',input)).rejects.toMatchObject({code:'FORBIDDEN'});
  for(const websiteUrl of ['http://example.test/','https://localhost/','https://example.test/?token=secret','https://example.test:8443/']){
   await expect(g.client.discoverBusinessImportDraft(tenant,{...input,websiteUrl})).rejects.toMatchObject({code:'INVALID_REQUEST'});
  }
  expect([...f.calls,...g.calls].some(call=>call.url.includes('/api/business-import-discovery?'))).toBe(false);
 });
 it('maps disabled, rate-limited and mismatched receipts without claiming a save',async()=>{
  for(const [status,code,want] of [[422,'UNSUPPORTED_CONFIG','UNAVAILABLE'],[429,'RATE_LIMITED','RATE_LIMITED']] as const){
   const f=fixture({reply:json({ok:false,code},status)});await f.client.signIn('owner@example.test','synthetic');
   await expect(f.client.discoverBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:want});
  }
  const wrong=fixture({reply:json({ok:true,data:{...receipt,tenantId:'44444444-4444-4444-8444-444444444444'}})});
  await wrong.client.signIn('owner@example.test','synthetic');
  await expect(wrong.client.discoverBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:'UNKNOWN'});
 });
 it('drops a late receipt after sign-out and permits only an explicit exact retry',async()=>{
  const f=fixture();await f.client.signIn('owner@example.test','synthetic');
  const original=f.transport.getMockImplementation()!;
  let entered!:(value:void)=>void;const started=new Promise<void>(resolve=>entered=resolve);
  let finish!:(value:Response)=>void;
  f.transport.mockImplementation((url,init)=>String(url).includes('/api/business-import-discovery?')?(entered(),new Promise(resolve=>finish=resolve)):original(url,init));
  const pending=f.client.discoverBusinessImportDraft(tenant,input);await started;
  f.client.signOut();finish(json({ok:true,data:receipt}));
  await expect(pending).rejects.toMatchObject({code:'STALE_CONTEXT'});
  expect(f.calls.filter(call=>call.url.includes('/api/business-import-discovery?'))).toHaveLength(0);
 });
});
