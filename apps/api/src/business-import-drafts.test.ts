import {afterEach,expect,it,vi} from 'vitest';
import type {Server} from 'node:http';
import {createFlowHttpServer} from './http';
import {businessImportEnabled,BusinessImportDraftDetails,BusinessImportDraftReceipt,createBusinessImportDraftApi,SaveBusinessImportDraft} from './business-import-drafts';
import {FlowError} from './repository';

const id=(n:number)=>`46000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1),tenant=id(2),draftId=id(3),origin='https://portal.example.test';
const draft={schemaVersion:1 as const,websiteUrl:'https://business.example.test/',candidates:[{
  id:'service-cleaning',fieldKey:'service.cleaning',kind:'service' as const,value:'Home cleaning',
  source:{type:'website_page' as const,url:'https://business.example.test/services',observedAt:'2026-12-03T12:00:00Z',excerpt:'Home cleaning'},
  confidence:0.8,validation:{state:'unverified' as const},decision:'pending' as const,
}]};
const input={idempotencyKey:'import-attempt-0001',draft};
const receipt={schemaVersion:1 as const,tenantId:tenant,draftId,status:'pending' as const,candidateCount:1};
const details={...receipt,draft};

it('requires an explicit capability flag independent of payment and environment',()=>{
  expect(businessImportEnabled({})).toBe(false);
  expect(businessImportEnabled({BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_FAKE_PAYMENTS:'1'})).toBe(false);
  expect(businessImportEnabled({BOOKING_LUMIN_ENV:'staging',BOOKING_LUMIN_BUSINESS_IMPORT:'1'})).toBe(true);
  expect(businessImportEnabled({BOOKING_LUMIN_ENV:'production',BOOKING_LUMIN_BUSINESS_IMPORT:'1'})).toBe(true);
});

it('rejects caller authority and fabricated receipt state',()=>{
  for(const extra of [{tenantId:tenant},{actorId:actor},{catalogMutation:true},{publish:true}]){
    expect(SaveBusinessImportDraft.safeParse({...input,...extra}).success).toBe(false);
  }
  expect(SaveBusinessImportDraft.safeParse({...input,idempotencyKey:'short'}).success).toBe(false);
  expect(BusinessImportDraftReceipt.safeParse({...receipt,status:'accepted'}).success).toBe(false);
  expect(BusinessImportDraftDetails.safeParse({...details,candidateCount:2}).success).toBe(false);
});

function pool(result:unknown=receipt,error?:unknown){
  const release=vi.fn(),query=vi.fn(async(sql:string,..._args:unknown[])=>{
    if(sql.startsWith('select')){if(error)throw error;return{rows:[{result}]};}
    return{rows:[]};
  });
  return{query,release,api:createBusinessImportDraftApi({connect:async()=>({query,release})} as never)};
}

it('uses only fixed service-role RPCs, binds verified actor/tenant, and passes evidence as JSON',async()=>{
  const save=pool();
  expect(await save.api.save(actor,tenant,input)).toEqual(receipt);
  expect(save.query).toHaveBeenCalledWith('select public.save_business_import_draft($1::uuid,$2::uuid,$3::jsonb,$4::text) as result',[
    actor,tenant,expect.any(String),input.idempotencyKey]);
  const submitted=save.query.mock.calls.find(call=>call[0].startsWith('select'))?.[1] as unknown[];
  expect(JSON.parse(submitted[2] as string)).toEqual(draft);
  expect(save.query).toHaveBeenLastCalledWith('commit');
  const read=pool(details);
  expect(await read.api.read(actor,tenant,draftId)).toEqual(details);
  expect(read.query).toHaveBeenCalledWith('select public.get_business_import_draft($1::uuid,$2::uuid,$3::uuid) as result',[actor,tenant,draftId]);
  expect(read.query).toHaveBeenLastCalledWith('commit');
});

it.each([{...receipt,tenantId:actor},{...receipt,candidateCount:2},{...receipt,status:'accepted'}])('rolls back inconsistent save receipts',async value=>{
  const candidate=pool(value);
  await expect(candidate.api.save(actor,tenant,input)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
  expect(candidate.query).toHaveBeenLastCalledWith('rollback');
});

it.each([{...details,tenantId:actor},{...details,draftId:actor},{...details,draft:{...draft,candidates:[]}}])('rolls back inconsistent or malformed read receipts',async value=>{
  const candidate=pool(value);
  await expect(candidate.api.read(actor,tenant,draftId)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
  expect(candidate.query).toHaveBeenLastCalledWith('rollback');
});

it.each([['42501','FORBIDDEN'],['P0002','NOT_AVAILABLE'],['22023','INVALID_REQUEST'],['23505','CONFLICT'],['XX000','INTERNAL_ERROR']] as const)('redacts SQL %s without leaking details',async(code,expected)=>{
  const candidate=pool(undefined,{code,message:'private source or database secret'});
  await expect(candidate.api.save(actor,tenant,input)).rejects.toMatchObject({code:expected,message:expected});
  expect(candidate.query).toHaveBeenLastCalledWith('rollback');
});

let server:Server;
afterEach(async()=>{server?.closeAllConnections();if(server)await new Promise<void>(done=>server.close(()=>done()));});
async function http(enabled=true,response:unknown=receipt){
  const save=vi.fn(async()=>{if(response instanceof Error)throw response;return response as typeof receipt;});
  const read=vi.fn(async()=>details);
  server=createFlowHttpServer({repository:{call:vi.fn()},businessImportDrafts:enabled?{save,read}:undefined,
    ownerOrigins:[origin],customerOrigins:[],authenticateOwner:async token=>token==='owner-token-123456'?actor:null});
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/business-import-drafts`;
  const request=(method:string,query=`tenantId=${tenant}`,body:unknown=input,token='owner-token-123456',requestOrigin=origin)=>
    fetch(`${base}?${query}`,{method,headers:{origin:requestOrigin,authorization:`Bearer ${token}`,...(method==='POST'?{'content-type':'application/json'}:{})},
      ...(method==='POST'?{body:JSON.stringify(body)}:{})});
  return{save,read,request};
}

it('POST exposes only a pending receipt and GET returns the same tenant-owned draft',async()=>{
  const f=await http();
  const saved=await f.request('POST');
  expect(saved.status).toBe(200);
  expect(saved.headers.get('cache-control')).toBe('no-store');
  expect(await saved.json()).toEqual({ok:true,data:receipt});
  expect(f.save).toHaveBeenCalledWith(actor,tenant,input);
  const loaded=await f.request('GET',`tenantId=${tenant}&draftId=${draftId}`);
  expect(loaded.status).toBe(200);
  expect(await loaded.json()).toEqual({ok:true,data:details});
  expect(f.read).toHaveBeenCalledWith(actor,tenant,draftId);
});

it('accepts a schema-valid 100-fact Unicode import above the shared small-body limit, but rejects over 3 MiB',async()=>{
  const candidates=Array.from({length:100},(_,index)=>({...draft.candidates[0]!,id:`service-${index}`,fieldKey:`service.${index}`,
    value:`Service ${index} `+'清'.repeat(3900),source:{...draft.candidates[0]!.source,excerpt:'服务'.repeat(1000)}}));
  const large={...input,draft:{...draft,candidates}};
  expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(1024*1024);
  const f=await http(true,{...receipt,candidateCount:100});
  expect((await f.request('POST',undefined,large)).status).toBe(200);
  expect(f.save).toHaveBeenCalledTimes(1);
  expect((await f.request('POST',undefined,{payload:'x'.repeat(3*1024*1024+1)})).status).toBe(400);
  expect(f.save).toHaveBeenCalledTimes(1);
});

it('denies unauthenticated, foreign origin, widened query, and forged tenant in the body before writes',async()=>{
  const f=await http();
  expect((await f.request('POST',undefined,input,'bad-token-123456')).status).toBe(401);
  expect((await f.request('POST',undefined,input,undefined,'https://foreign.example.test')).status).toBe(403);
  expect((await f.request('POST',`tenantId=${tenant}&draftId=${draftId}`)).status).toBe(400);
  expect((await f.request('POST',undefined,{...input,tenantId:actor})).status).toBe(400);
  expect((await f.request('GET',`tenantId=${tenant}&draftId=${draftId}&draftId=${draftId}`)).status).toBe(400);
  expect(f.save).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
});

it('fails closed when capability is off or receipt binding is false',async()=>{
  const disabled=await http(false);
  expect((await disabled.request('POST')).status).toBe(422);
  server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));
  const wrong=await http(true,{...receipt,tenantId:actor});
  expect((await wrong.request('POST')).status).toBe(500);
  expect(wrong.save).toHaveBeenCalledTimes(1);
});

it('preserves safe SQL authorization failures at the HTTP boundary',async()=>{
  const f=await http(true,new FlowError('FORBIDDEN'));
  const response=await f.request('POST');
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ok:false,code:'FORBIDDEN'});
});
