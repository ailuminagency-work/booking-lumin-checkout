import {isDeepStrictEqual} from 'node:util';
import type {Pool} from 'pg';
import {z} from 'zod';
import {normalizedSetupZone,OwnerSetupRequest,OwnerSetupState,ownerSetupCapabilities} from '@lumin/contracts';
import {FlowError} from './repository';

type StoredSetup=Omit<OwnerSetupState,'discoveryEnabled'>;
export type OwnerSetupApi={
  read:(actor:string)=>Promise<StoredSetup>;
  write:(actor:string,request:OwnerSetupRequest)=>Promise<StoredSetup>;
};

/** A draft can hold a time zone name that has been replaced since. It opens with the new one, and a finished review goes
 * back one step, so that continuing stores the new name before the business is created. */
function renewed(raw:{document?:{timezone?:unknown;step?:unknown}|null;profile?:unknown}):object{
  const {document,profile}=raw,timezone=typeof document?.timezone==='string'?normalizedSetupZone(document.timezone):undefined;
  return !document||timezone===undefined||timezone===document.timezone?raw
    :{...raw,document:{...document,timezone,step:document.step==='review'&&!profile?'questions':document.step}};
}
/** Check the returned row before commit. A malformed/partial reply must never
 * become a successful create or allow a later read to use guessed defaults. */
export function verifyOwnerSetup(raw:unknown,request:OwnerSetupRequest|null,discoveryEnabled:boolean):OwnerSetupState{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new FlowError('INTERNAL_ERROR');
  const parsed=OwnerSetupState.safeParse({...renewed(raw),discoveryEnabled});
  if(!parsed.success)throw new FlowError('INTERNAL_ERROR');
  const state=parsed.data;
  const {revision,document,profile}=state;
  if((profile&&!OwnerSetupRequest.safeParse({action:'create',document,revision:revision-1}).success)
     ||(request&&(request.revision+1!==revision||!isDeepStrictEqual(document,request.document)
        ||(request.action==='create')!==(profile!==null))))throw new FlowError('INTERNAL_ERROR');
  return state;
}

export function createOwnerSetupApi(pool:Pool):OwnerSetupApi{
  async function run(actor:string,input:OwnerSetupRequest|null,retryLock=true):Promise<StoredSetup>{
    const id=z.string().guid().safeParse(actor);
    if(!id.success)throw new FlowError('FORBIDDEN');
    const body=input===null?null:OwnerSetupRequest.parse(input);
    const doc=body?.document;
    const capabilities=doc?.businessType?ownerSetupCapabilities(doc.businessType):[];
    const client=await pool.connect();
    let broken=false;
    try{
      await client.query('begin');
      await client.query("set local statement_timeout='5s'");
      await client.query("set local lock_timeout='3s'");
      await client.query('set local role service_role');
      const result=await client.query('select public.owner_setup($1::uuid,$2::text,$3::integer,$4::jsonb,$5::jsonb) as result',
        [id.data,body?.action??'read',body?.revision??null,doc?JSON.stringify(doc):null,JSON.stringify(capabilities)]);
      if(result.rows.length!==1)throw new FlowError('INTERNAL_ERROR');
      const {discoveryEnabled:_,...state}=verifyOwnerSetup(result.rows[0]?.result,body,false);
      await client.query('commit');
      return state;
    }catch(error){
      try{await client.query('rollback');}catch{broken=true;}
      if(error instanceof FlowError)throw error;
      const code=(error as {code?:string})?.code;
      // A concurrent replay can wait behind its own first creation. Retry
      // once only after a known rollback, using the exact reviewed revision.
      // A transport loss or an unknown commit outcome is never retried here.
      if(!broken&&retryLock&&(code==='55P03'||code==='40P01'))return run(actor,input,false);
      throw new FlowError(code==='42501'?'FORBIDDEN':
        ['22023','22003','23514','22P02','22P05'].includes(code??'')?'INVALID_REQUEST':
        ['23505','40001'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');
    }finally{client.release(broken);}
  }
  return {read:actor=>run(actor,null),write:(actor,input)=>run(actor,input)};
}
