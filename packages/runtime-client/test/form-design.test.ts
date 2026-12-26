import {expect,it,vi} from 'vitest';
import {createRuntimeClient} from '../src/index';

const tenantId='11111111-1111-4111-8111-111111111111';
const flowId='22222222-2222-4222-8222-222222222222';
const userId='33333333-3333-4333-8333-333333333333';
const design='#bl1-121210020100112012';
const receipt={tenantId,flowId,draftRevision:7,revision:1,design};
const read={p_tenant:tenantId,p_flow:flowId,p_draft_revision:7,p_expected_revision:null,p_design:null};
const write={...read,p_expected_revision:0,p_design:design};

async function fixture(){
 const rpc=vi.fn<(body:typeof write|typeof read)=>Promise<Response>>();
 const url='https://example.supabase.co';
 const client=createRuntimeClient({url,publishableKey:'sb_publishable_synthetic_fixture',tenantId,
   allowMembershipDiscovery:true},async(input,init)=>{
   if(String(input).includes('/token?'))return Response.json({access_token:'synthetic-owner'});
   if(String(input).endsWith('/user'))return Response.json({id:userId});
   expect(String(input)).toBe(url+'/rest/v1/rpc/booking_form_design');
   expect(init?.method).toBe('POST');
   expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-owner');
   expect(init?.signal).toBeInstanceOf(AbortSignal);
   return rpc(JSON.parse(String(init?.body)));
 });
 await client.signIn('owner@example.test','synthetic');
 const load=()=>client.formDesign(tenantId,flowId,7);
 const save=()=>client.formDesign(tenantId,flowId,7,{revision:0,design});
 return {client,rpc,load,save};
}

it('reads empty preferences, writes with both revision guards, then reads the same design back',async()=>{
 const {rpc,load,save}=await fixture();
 let stored:{revision:number;design:string|null}={revision:0,design:null};
 rpc.mockImplementation(async body=>{
   if(body.p_design!==null)stored={revision:body.p_expected_revision+1,design:body.p_design};
   return Response.json({...receipt,...stored});
 });
 await expect(load()).resolves.toEqual({revision:0,design:null});
 await expect(save()).resolves.toEqual({revision:1,design});
 await expect(load()).resolves.toEqual({revision:1,design});
 expect(rpc.mock.calls).toEqual([[read],[write],[read],[read]]);
});

it('reconciles a lost acknowledgement with a single read instead of repeating the write',async()=>{
 const {rpc,save}=await fixture();
 rpc.mockRejectedValueOnce(new TypeError('response lost')).mockResolvedValueOnce(Response.json(receipt));
 await expect(save()).resolves.toEqual({revision:1,design});
 expect(rpc.mock.calls).toEqual([[write],[read]]);
});

it.each([
 ['unchanged',{revision:0,design:null}],
 ['concurrent edit',{revision:2}],
 ['different design',{design:'#bl1-'+'0'.repeat(18)}],
 ['invalid design',{design:'#bl1-'+'3'.repeat(18)}],
 ['another draft revision',{draftRevision:8}],
 ['other tenant',{tenantId:userId}],
 ['other form',{flowId:userId}],
] as const)('rejects a successful write followed by a read of %s',async(_label,changed)=>{
 const {rpc,save}=await fixture();
 rpc.mockResolvedValueOnce(Response.json(receipt)).mockResolvedValueOnce(Response.json({...receipt,...changed}));
 await expect(save()).rejects.toThrow();
 expect(rpc.mock.calls).toEqual([[write],[read]]);
});

it('does not report saved when readback is unavailable, then allows a fresh read',async()=>{
 const {rpc,load,save}=await fixture();
 rpc.mockResolvedValueOnce(Response.json(receipt)).mockRejectedValueOnce(new TypeError('read lost'))
   .mockResolvedValueOnce(Response.json(receipt));
 await expect(save()).rejects.toThrow(/connection/i);
 await expect(load()).resolves.toEqual({revision:1,design});
 expect(rpc.mock.calls).toEqual([[write],[read],[read]]);
});

it('ignores a late write after sign-out and never reconciles it under a new session',async()=>{
 const {client,rpc,save}=await fixture();
 let resolve!:(r:Response)=>void;
 rpc.mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;}));
 const pending=save();
 expect(rpc).toHaveBeenCalledTimes(1);
 client.signOut();
 await client.signIn('next@example.test','synthetic');
 resolve(Response.json(receipt));
 await expect(pending).rejects.toThrow(/session changed/i);
 expect(rpc.mock.calls).toEqual([[write]]);
});

it('fails closed on expired authorization, including subsequent reads',async()=>{
 const {client,rpc,save,load}=await fixture();
 const epoch=client.authContextRevision();
 rpc.mockResolvedValueOnce(Response.json({}, {status:401}));
 await expect(save()).rejects.toThrow(/session changed/i);
 expect(client.authContextRevision()).toBeGreaterThan(epoch);
 await expect(load()).rejects.toThrow(/sign in again/i);
 expect(rpc.mock.calls).toEqual([[write]]);
});

it('rejects malformed preferences before network access',async()=>{
 const {client,rpc}=await fixture();
 for(const invalid of [design+'0',design.slice(1),'#bl1-'+'2'.repeat(18),design+'\n']){
   await expect(client.formDesign(tenantId,flowId,7,{revision:0,design:invalid})).rejects.toThrow(/invalid/i);
 }
 expect(rpc).not.toHaveBeenCalled();
});
