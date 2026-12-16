import {describe,expect,it,vi} from 'vitest';
import type {SaveOwnerInventory} from '@lumin/contracts';
import {createSettingsClient} from './settings';

const tenant='2b80e3b7-de4e-4eed-9629-65a724e9604c';
const id='ceb91d8c-4408-43bf-9fcf-604b0159c427';
const key='catalog-mutation-key-001';
const category={id,name:'Pool',active:true,description:'Fleet'};
const input:SaveOwnerInventory={revision:3,action:'category',idempotencyKey:key,category:{...category,id:null}};
const state={tenantId:tenant,businessType:'VEHICLE_RENTAL',currency:'USD',revision:4,lastMutationId:key,
  lastObjectId:id,categories:[category],services:[],resources:[],locations:[]};
const response=(data:unknown,status=200)=>new Response(JSON.stringify({ok:status===200,data}),{status});
function rig(...answers:(Response|Error|(()=>Response))[]){
  const identity={generation:1,token:'synthetic-identity'};
  const invalidate=vi.fn();
  const transport=vi.fn(async(_url:RequestInfo|URL,_init?:RequestInit)=>{
    const answer=answers.shift();
    if(!answer||answer instanceof Error)throw answer??Error('Unexpected call');
    return typeof answer==='function'?answer():answer;
  });
  const client=createSettingsClient('https://api.invalid',transport,()=>({...identity}),invalidate);
  return {client,transport,identity,invalidate};
}
describe('inventory readback',()=>{
  it.each([new Error('response lost'),response(state),response({},500),response({...state,tenantId:id})])(
    'accepts a save only after verifying the independent read %#',async ack=>{
      const {client,transport}=rig(ack,response(state));
      expect(await client.saveInventory(tenant,input)).toEqual(state);
      expect(transport.mock.calls.map(([url,init])=>[url,init?.method,init?.cache])).toEqual(
        ['POST','GET'].map(method=>['https://api.invalid/api/owner-inventory?tenantId='+tenant,method,'no-store']));
    });
  it.each([{tenantId:id},{revision:3},{lastObjectId:tenant},{lastMutationId:key+'-old'},
    {categories:[{...category,name:'Other'}]},{categories:[category,category]},{categories:[]},{unexpected:true}])(
    'rejects unverified receipt %#',async changes=>{
      const {client,transport}=rig(response(state),response({...state,...changes}));
      await expect(client.saveInventory(tenant,input)).rejects.toMatchObject({kind:'unknown'});
      expect(transport).toHaveBeenCalledTimes(2);
    });
  it.each([[400,'invalid'],[401,'session'],[403,'forbidden'],[409,'stale'],[422,'unsupported']] as const)(
    'stops after rejected write %i',async(status,kind)=>{
      const {client,transport,invalidate}=rig(response({},status));
      await expect(client.saveInventory(tenant,input)).rejects.toMatchObject({kind});
      expect(transport).toHaveBeenCalledTimes(1);
      expect(invalidate).toHaveBeenCalledTimes(status===401?1:0);
    });
  it('never reconciles using a replacement session',async()=>{
    const {client,identity,transport}=rig(()=>{identity.generation++;return response(state);},response(state));
    await expect(client.saveInventory(tenant,input)).rejects.toMatchObject({kind:'session'});
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('rejects an edit receipt for another object and a stale revision',async()=>{
    const {client}=rig(response(state),response(state),response(state),response({...state,revision:5}));
    await expect(client.saveInventory(tenant,{...input,category:{...category,id:tenant}})).rejects.toMatchObject({kind:'unknown'});
    await expect(client.saveInventory(tenant,input)).rejects.toMatchObject({kind:'stale'});
  });
  it('never sends extra authority fields',async()=>{
    const {client,transport}=rig();
    const invalid={...input,tenantId:tenant};
    await expect(client.saveInventory(tenant,invalid)).rejects.toMatchObject({kind:'invalid'});
    expect(transport).not.toHaveBeenCalled();
  });
});
