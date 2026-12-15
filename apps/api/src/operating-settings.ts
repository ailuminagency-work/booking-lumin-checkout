import type {Pool} from 'pg';
import {z} from 'zod';
import {OperatingSettings,SaveOperatingSettings,operatingSettingsMatch} from '@lumin/contracts';
import {FlowError} from './repository';

export type OperatingSettingsApi={
  read:(actor:string,tenant:string)=>Promise<OperatingSettings>;
  write:(actor:string,tenant:string,input:SaveOperatingSettings)=>Promise<OperatingSettings>;
};
const id=z.string().guid().transform(v=>v.toLowerCase());

/** The database serializes every supported mutation by tenant. Reject incomplete
 * or cross-scope receipts before commit, even on an idempotent replay. */
export function createOperatingSettingsApi(pool:Pool):OperatingSettingsApi{
  async function run(actor:string,tenant:string,request:SaveOperatingSettings|null,retry=true):Promise<OperatingSettings>{
    const ids=z.tuple([id,id]).safeParse([actor,tenant]);
    const body=request===null?null:SaveOperatingSettings.safeParse(request);
    if(!ids.success||(body&&!body.success))throw new FlowError('INVALID_REQUEST');
    const [userId,tenantId]=ids.data;
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const rows=await client.query(
        'select public.operating_settings($1::uuid,$2::uuid,$3::jsonb) as result',
        [userId,tenantId,body?JSON.stringify(body.data):null]);
      const state=OperatingSettings.safeParse(rows.rows[0]?.result);
      if(rows.rows.length!==1||!state.success||state.data.tenantId!==tenantId||
        (body&&!operatingSettingsMatch(state.data,body.data)))throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return state.data;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string})?.code;
      if(!broken&&retry&&(code==='55P03'||code==='40P01'))return run(actor,tenant,request,false);
      throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':
        ['22023','22003','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
        ['23505','40001'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
    }finally{client.release(broken);}
  }
  return {read:(actor,tenant)=>run(actor,tenant,null),write:(actor,tenant,request)=>run(actor,tenant,request)};
}
