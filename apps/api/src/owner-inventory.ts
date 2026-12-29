import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool} from 'pg';
import {z} from 'zod';
import {
  InventoryService,OwnerInventory,SaveOwnerInventory,Service,
  inventoryMatches,inventoryScopeError,toInventoryService,
} from '@lumin/contracts';
import {FlowError} from './repository';

export type OwnerInventoryApi={
  read:(actor:string,tenant:string)=>Promise<OwnerInventory>;
  write:(actor:string,tenant:string,input:SaveOwnerInventory)=>Promise<OwnerInventory>;
};
const id=z.string().guid().transform(value=>value.toLowerCase());
const stored=z.object({
  services:z.array(z.object({
    settings:z.record(z.string(),z.unknown()),resourceId:id.nullable(),service:Service,
  }).strict()),
}).passthrough();
const generated=new Set(['package','vehicle','location','guests']);

/** Derive editable pricing from the same rows read by the reservation engine.
 * Verify the reverse projection, including generated prices and option order.
 * A configured catalog entry is never a published or schedulable offer. */
function readState(raw:unknown,tenant:string):OwnerInventory{
  const result=stored.parse(raw);
  const services=result.services.map(({settings,resourceId,service:s})=>{
    const {pricePerPeriod,...rental}=s.rental??{};
    const price=settings.mode==='CONFIGURABLE_PACKAGE'
      ?s.questions.find(q=>q.id==='package')?.choices[0]?.priceDelta
      :settings.mode==='SCHEDULED_CAPACITY'
        ?s.questions.find(q=>q.id==='guests')?.unitPrice
        :pricePerPeriod??s.basePrice;
    const entry=InventoryService.parse({
      ...settings,id:s.id,name:s.name,description:s.description,resourceId,price,
      taxRateBp:s.taxRateBp,durationMinutes:settings.mode==='RESERVATION_GROUP'?0:s.durationMinutes,
      rental:s.rental?rental:null,addons:s.addons,
      questions:s.questions.filter(q=>!generated.has(q.id)).map(q=>({
        unitPrice:0,minQty:0,maxQty:1,...q,
        choices:q.choices.map(({id,label,priceDelta})=>({id,label,priceDelta})),
      })),
    });
    const canonical=toInventoryService(entry,tenant,s.currency)??Service.parse({
      id:s.id,tenantId:tenant,name:entry.name,description:entry.description,
      currency:s.currency,archetype:'simple',durationMinutes:5,
    });
    if(!isDeepStrictEqual(s,{...canonical,active:false})||s.currency!==result.currency)
      throw new FlowError('INTERNAL_ERROR');
    return entry;
  });
  const state=OwnerInventory.parse({...result,services});
  if(state.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
  return state;
}

export {readState as readInventoryState};
export function createOwnerInventoryApi(pool:Pool):OwnerInventoryApi{
  async function run(actor:string,tenant:string,input:SaveOwnerInventory|null,retry=true):Promise<OwnerInventory>{
    const scope=z.tuple([id,id]).safeParse([actor,tenant]);
    const request=input===null?null:SaveOwnerInventory.safeParse(input);
    if(!scope.success||(request&&!request.success))throw new FlowError('INVALID_REQUEST');
    const [owner,tenantId]=scope.data;
    const body=request?.data;
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const call=async(write?:SaveOwnerInventory,projection?:Service|null)=>{
        const rows=await client.query(
          'select public.owner_inventory($1::uuid,$2::uuid,$3::jsonb,$4::jsonb) as result',
          [owner,tenantId,write?JSON.stringify(write):null,projection?JSON.stringify(projection):null]);
        if(rows.rows.length!==1)throw new FlowError('INTERNAL_ERROR');
        return readState(rows.rows[0]?.result,tenantId);
      };
      // The first RPC locks the tenant and verifies fresh membership. Keep
      // the lock through scope validation, SQL mutation and final readback.
      let state=await call();
      if(body){
        const replay=state.lastMutationId===body.idempotencyKey&&state.revision===body.revision+1;
        if(!replay&&state.revision!==body.revision)throw new FlowError('CONFLICT');
        if(!replay&&inventoryScopeError(state,body))throw new FlowError('INVALID_REQUEST');
        const service=body.action==='service'?body.service:null;
        const projection=service&&!replay
          ?toInventoryService({...service,id:service.id??randomUUID()},tenantId,state.currency):null;
        state=await call(body,projection);
        if(!inventoryMatches(state,body))throw new FlowError('INTERNAL_ERROR');
      }
      await client.query('commit');
      return state;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string})?.code;
      if(!broken&&retry&&(code==='55P03'||code==='40P01'))return run(actor,tenant,input,false);
      throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
        ['22023','22003','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
        ['23505','40001','23P01'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
    }finally{client.release(broken);}
  }
  return {
    read:(actor,tenant)=>run(actor,tenant,null),
    write:async(actor,tenant,input)=>{
      if(input==null)throw new FlowError('INVALID_REQUEST');
      return run(actor,tenant,input);
    },
  };
}
