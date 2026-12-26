import type {Pool} from 'pg';
import {describe,it,expect,vi} from 'vitest';
import type {SaveOwnerInventory} from '@lumin/contracts';
import {createOwnerInventoryApi} from './owner-inventory';

const uuid=(n:number)=>'81000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),tenant=uuid(2),target=uuid(3);
const empty={
  tenantId:tenant,businessType:'HOUSEKEEPING',currency:'USD',
  revision:0,lastMutationId:null,lastObjectId:null,locations:[],categories:[],resources:[],services:[],
};
const request:SaveOwnerInventory={
  revision:0,idempotencyKey:'synthetic-owner-mutation',action:'service',
  service:{
    id:null,name:'Clean',description:'',mode:'TIME_SLOT_SERVICE',active:true,price:5000,
    taxRateBp:0,durationMinutes:60,locationId:null,resourceId:null,categoryId:null,capacity:1,
    turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null,
  },
};
const settings={mode:'TIME_SLOT_SERVICE',active:true,locationId:null,categoryId:null,capacity:1,turnaroundMinutes:0,detailing:null};
const service={id:target,tenantId:tenant,name:'Clean',description:'',currency:'USD',archetype:'simple',basePrice:5000,
  active:false,durationMinutes:60,taxRateBp:0,questions:[],addons:[]};
const changed={...empty,revision:1,lastMutationId:request.idempotencyKey,lastObjectId:target,
  services:[{settings,resourceId:null,service}]};
function adapter(...results:unknown[]){
  const query=vi.fn(async(sql:string)=>{
    if(!sql.startsWith('select public.owner_inventory'))return {rows:[]};
    const result=results.shift();
    if(result instanceof Error)throw result;
    return {rows:[{result}]};
  });
  const release=vi.fn();
  const pool={connect:vi.fn(async()=>({query,release}))};
  return {api:createOwnerInventoryApi(pool as unknown as Pool),query,release,pool};
}

describe('owner inventory adapter commit gate',()=>{
  it('rejects untrusted scope, financial overrides and null mutation bodies before connecting',async()=>{
    const {api,pool}=adapter();
    for(const input of [null,{...request,tenantId:tenant},{...request,projection:service},
      {...request,service:{...request.service,price:-1}}]){
      await expect(api.write(owner,tenant,input as SaveOwnerInventory)).rejects.toMatchObject({code:'INVALID_REQUEST'});
    }
    expect(pool.connect).not.toHaveBeenCalled();
  });
  it('commits only after canonical storage and owner projection agree',async()=>{
    const {api,query,release}=adapter(empty,changed);
    const result=await api.write(owner,tenant,request);
    expect(result.services).toEqual([{...request.service,id:target}]);
    expect(query).toHaveBeenLastCalledWith('commit');
    expect(release).toHaveBeenCalledOnce();
  });
  it.each([
    {...changed,tenantId:uuid(4)},
    {...changed,revision:2},
    {...changed,lastMutationId:'different-operation-id'},
    ...[{active:true},{currency:'EUR'},{basePrice:100},{tenantId:uuid(4)},{durationMinutes:30}]
      .map(override=>({...changed,services:[{settings,resourceId:null,service:{...service,...override}}]})),
  ])('rolls back mismatched readback %#',async state=>{
    const {api,query}=adapter(empty,state);
    await expect(api.write(owner,tenant,request)).rejects.toMatchObject({code:'INTERNAL_ERROR'});
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(query).not.toHaveBeenCalledWith('commit');
  });
  it('does not retry a lost database response or expose its contents',async()=>{
    const {api,query}=adapter(empty,new Error('unexpected sensitive data'));
    await expect(api.write(owner,tenant,request)).rejects.toThrow('INTERNAL_ERROR');
    expect(query).toHaveBeenLastCalledWith('rollback');
    expect(query.mock.calls.filter(([sql])=>sql.startsWith('select public.owner_inventory'))).toHaveLength(2);
  });
});
