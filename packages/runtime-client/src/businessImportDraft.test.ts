import {describe,expect,it,vi} from 'vitest';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {createRuntimeClient} from './index';

const tenant='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222',draftId='33333333-3333-4333-8333-333333333333';
const draft=CreateBusinessImportDraft.parse({schemaVersion:1,websiteUrl:'https://example.test/',candidates:[{id:'business-name',fieldKey:'business.name',kind:'business_name',value:'Synthetic Studio',source:{type:'website_page',url:'https://example.test/about',observedAt:'2026-12-03T00:00:00.000Z',excerpt:'Synthetic Studio'},confidence:0.8,validation:{state:'unverified'},decision:'pending'}]});
const input={idempotencyKey:'import-attempt-0001',draft};
const receipt={schemaVersion:1,tenantId:tenant,draftId,status:'pending',candidateCount:1};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});

function fixture(options:{owner?:boolean;enabled?:boolean;wrongReceipt?:boolean}={}){
 const saved=new Map<string,string>();
 const calls:Array<{url:string;method:string;authorization:string|null;body:string|null}>=[];
 const transport=vi.fn<typeof fetch>(async(input,init)=>{
  const url=String(input),method=init?.method??'GET',authorization=new Headers(init?.headers).get('Authorization'),body=typeof init?.body==='string'?init.body:null;
  calls.push({url,method,authorization,body});
  if(url.includes('/auth/v1/token?'))return json({access_token:'synthetic-owner-token'});
  if(url.endsWith('/auth/v1/user'))return json({id:actor});
  if(url.includes('/rest/v1/tenant_members?'))return json([{tenant_id:tenant,role:options.owner===false?'BUSINESS_STAFF':'BUSINESS_OWNER'}]);
  if(url.includes('/api/business-import-drafts?')){
   if(options.enabled===false)return json({ok:false,code:'UNSUPPORTED_CONFIG'},422);
   if(method==='POST'){
    const parsed=JSON.parse(body!);const prior=saved.get(parsed.idempotencyKey);
    if(prior&&prior!==body)return json({ok:false,code:'CONFLICT'},409);
    saved.set(parsed.idempotencyKey,body!);
    return json({ok:true,data:options.wrongReceipt?{...receipt,tenantId:'44444444-4444-4444-8444-444444444444'}:receipt});
   }
   return saved.size?json({ok:true,data:{...receipt,draft}}):json({ok:false,code:'NOT_AVAILABLE'},404);
  }
  throw Error('Unexpected fixture request');
 });
 const client=createRuntimeClient({url:'https://example.supabase.co',publishableKey:'sb_publishable_synthetic',tenantId:tenant,bookingApiOrigin:'https://api.example.test'},transport);
 return {client,transport,calls,saved};
}

describe('pending business import owner client',()=>{
 it('saves and reads only a strict pending draft with a fresh owner membership and bearer token',async()=>{
  const {client,calls}=fixture();expect(client.businessImportActor()).toBeUndefined();await client.signIn('owner@example.test','synthetic');expect(client.businessImportActor()).toBe(actor);
  const saved=await client.saveBusinessImportDraft(tenant,input);expect(saved).toEqual(receipt);
  const loaded=await client.readBusinessImportDraft(tenant,draftId);expect(loaded).toEqual({...receipt,draft});
  const api=calls.filter(call=>call.url.includes('/api/business-import-drafts?'));
  expect(api).toEqual([{url:`https://api.example.test/api/business-import-drafts?tenantId=${tenant}`,method:'POST',authorization:'Bearer synthetic-owner-token',body:JSON.stringify(input)},{url:`https://api.example.test/api/business-import-drafts?tenantId=${tenant}&draftId=${draftId}`,method:'GET',authorization:'Bearer synthetic-owner-token',body:null}]);
  expect(calls.filter(call=>call.url.includes('/tenant_members?'))).toHaveLength(2);
  expect(JSON.stringify(loaded)).not.toContain('synthetic-owner-token');
  client.signOut();expect(client.businessImportActor()).toBeUndefined();
 });
 it('uses the exact same attempt key and facts for an idempotent replay',async()=>{
  const {client,saved}=fixture();await client.signIn('owner@example.test','synthetic');
  expect(await client.saveBusinessImportDraft(tenant,input)).toEqual(receipt);
  expect(await client.saveBusinessImportDraft(tenant,input)).toEqual(receipt);
  expect(saved.size).toBe(1);
 });
 it('rejects non-owner and malformed evidence before any import writer call',async()=>{
  const f=fixture({owner:false});await f.client.signIn('staff@example.test','synthetic');
  await expect(f.client.saveBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:'FORBIDDEN'});
  expect(f.calls.some(call=>call.url.includes('/api/business-import-drafts?'))).toBe(false);
  const g=fixture();await g.client.signIn('owner@example.test','synthetic');
  await expect(g.client.saveBusinessImportDraft(tenant,{...input,draft:{...draft,candidates:[{...draft.candidates[0]!,decision:'accepted'}]} as never})).rejects.toMatchObject({code:'INVALID_REQUEST'});
  expect(g.calls.some(call=>call.url.includes('/api/business-import-drafts?'))).toBe(false);
 });
 it('reports the default-closed capability and rejects mismatched success receipts',async()=>{
  const disabled=fixture({enabled:false});await disabled.client.signIn('owner@example.test','synthetic');
  await expect(disabled.client.saveBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:'UNAVAILABLE'});
  const mismatched=fixture({wrongReceipt:true});await mismatched.client.signIn('owner@example.test','synthetic');
  await expect(mismatched.client.saveBusinessImportDraft(tenant,input)).rejects.toMatchObject({code:'UNKNOWN'});
 });
 it('drops a late writer receipt after sign-out without exposing it as saved',async()=>{
  const f=fixture();await f.client.signIn('owner@example.test','synthetic');
  const original=f.transport.getMockImplementation()!;
  let entered!:(value:void)=>void;
  const writerEntered=new Promise<void>(resolve=>entered=resolve);
  let finish!:(value:Response)=>void;
  f.transport.mockImplementation((input,init)=>{
   if(String(input).includes('/api/business-import-drafts?')&&init?.method==='POST'){
    entered();return new Promise(resolve=>finish=resolve);
   }
   return original(input,init);
  });
  const pending=f.client.saveBusinessImportDraft(tenant,input);
  await writerEntered;
  f.client.signOut();finish(json({ok:true,data:receipt}));
  await expect(pending).rejects.toMatchObject({code:'STALE_CONTEXT'});
 });
});
