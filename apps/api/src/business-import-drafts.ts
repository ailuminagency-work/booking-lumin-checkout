import type {Pool} from 'pg';
import {z} from 'zod';
import {CreateBusinessImportDraft} from '@lumin/contracts';
import {capabilityEnabled} from './capability-flags';
import {FlowError} from './repository';

const Uuid=z.string().guid().transform(value=>value.toLowerCase());
const IdempotencyKey=z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const SaveBusinessImportDraft=z.object({
  idempotencyKey:IdempotencyKey,
  draft:CreateBusinessImportDraft,
}).strict();
export type SaveBusinessImportDraft=z.infer<typeof SaveBusinessImportDraft>;
export const BusinessImportDraftReceipt=z.object({
  schemaVersion:z.literal(1),
  tenantId:Uuid,
  draftId:Uuid,
  status:z.literal('pending'),
  candidateCount:z.number().int().min(1).max(100),
}).strict();
export type BusinessImportDraftReceipt=z.infer<typeof BusinessImportDraftReceipt>;
export const BusinessImportDraftDetails=BusinessImportDraftReceipt.extend({
  draft:CreateBusinessImportDraft,
}).strict().refine(value=>value.candidateCount===value.draft.candidates.length,'Candidate count mismatch');
export type BusinessImportDraftDetails=z.infer<typeof BusinessImportDraftDetails>;
export type BusinessImportDraftApi={
  save:(actor:string,tenant:string,input:SaveBusinessImportDraft)=>Promise<BusinessImportDraftReceipt>;
  read:(actor:string,tenant:string,draftId:string)=>Promise<BusinessImportDraftDetails>;
};

export function businessImportEnabled(env:Record<string,string|undefined>):boolean{
  return capabilityEnabled(env,'BOOKING_LUMIN_BUSINESS_IMPORT');
}

function mapError(error:unknown):FlowError{
  if(error instanceof FlowError)return error;
  const code=(error as {code?:string})?.code;
  return new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':code==='22023'?'INVALID_REQUEST':
    ['23505','40001','40P01','55P03','57014'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
}

/** Fixed owner-only RPCs. No dynamic SQL, website fetch, catalog write or promotion. */
export function createBusinessImportDraftApi(pool:Pool):BusinessImportDraftApi{
  async function call(actor:string,tenant:string,action:'save'|'read',value:unknown):Promise<BusinessImportDraftReceipt|BusinessImportDraftDetails>{
    const ids=z.tuple([Uuid,Uuid]).safeParse([actor,tenant]);
    const body=action==='save'?SaveBusinessImportDraft.safeParse(value):Uuid.safeParse(value);
    if(!ids.success||!body.success)throw new FlowError('INVALID_REQUEST');
    const [normalizedActor,normalizedTenant]=ids.data;
    const client=await pool.connect();let broken=false;
    try{
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result=action==='save'
        ? await client.query('select public.save_business_import_draft($1::uuid,$2::uuid,$3::jsonb,$4::text) as result',[
            normalizedActor,normalizedTenant,JSON.stringify((body.data as SaveBusinessImportDraft).draft),(body.data as SaveBusinessImportDraft).idempotencyKey])
        : await client.query('select public.get_business_import_draft($1::uuid,$2::uuid,$3::uuid) as result',[
            normalizedActor,normalizedTenant,body.data as string]);
      const receipt=action==='save'?BusinessImportDraftReceipt.safeParse(result.rows[0]?.result):BusinessImportDraftDetails.safeParse(result.rows[0]?.result);
      if(result.rows.length!==1||!receipt.success||receipt.data.tenantId!==normalizedTenant
        ||(action==='save'&&receipt.data.candidateCount!==(body.data as SaveBusinessImportDraft).draft.candidates.length)
        ||(action==='read'&&receipt.data.draftId!==body.data))throw new FlowError('INTERNAL_ERROR');
      await client.query('commit');
      return receipt.data;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      throw mapError(error);
    }finally{client.release(broken);}
  }
  return{
    save:async(actor,tenant,input)=>await call(actor,tenant,'save',input) as BusinessImportDraftReceipt,
    read:async(actor,tenant,draftId)=>await call(actor,tenant,'read',draftId) as BusinessImportDraftDetails,
  };
}
