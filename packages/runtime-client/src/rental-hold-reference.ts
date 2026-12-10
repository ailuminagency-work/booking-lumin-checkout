import {z,type ZodType} from 'zod';
import {
  RentalReferenceAvailability,RentalReferenceHoldInput,RentalReferenceHoldStatus,
  RentalReferenceId,RentalReferenceInterval,RentalReferenceOffer,RentalReferenceToken,
} from '@lumin/contracts';

const allowedCodes={INVALID_REQUEST:400,UNAUTHENTICATED:401,FORBIDDEN:403,NOT_AVAILABLE:404,CONFLICT:409,UNSUPPORTED_CONFIG:422,RATE_LIMITED:429} as const;
type Code=keyof typeof allowedCodes|'UNVERIFIED';
const Failure=z.object({ok:z.literal(false),code:z.enum(Object.keys(allowedCodes) as [keyof typeof allowedCodes,...(keyof typeof allowedCodes)[]])}).strict();
const DefinitiveConflict=z.object({ok:z.literal(false),code:z.literal('CONFLICT'),outcome:z.literal('unavailable'),
  installationId:RentalReferenceId,versionId:RentalReferenceId}).strict();
export class RentalHoldReferenceError extends Error{
  constructor(readonly code:Code,readonly definitivelyUnavailable=false){super('Rental hold response was unavailable.');}
}

function sameInterval(left:RentalReferenceInterval,right:RentalReferenceInterval){
  return left.start===right.start&&left.end===right.end;
}

export function createRentalHoldReferenceClient(apiOrigin:string,installation:string,fetcher=fetch){
  const installationId=RentalReferenceId.parse(installation);
  const api=new URL(apiOrigin);
  if(api.protocol!=='https:'||api.origin!==apiOrigin)throw new RentalHoldReferenceError('UNSUPPORTED_CONFIG');
  const link=api.origin+'/api/public/rental-hold-installations/'+installationId+'/';
  async function request<T>(schema:ZodType<T>,path:string,signal?:AbortSignal,token?:string,body?:RentalReferenceHoldInput,versionId?:string){
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(signal?.aborted)abort();
    signal?.addEventListener('abort',abort,{once:true});
    const deadline=setTimeout(abort,15_000);
    try{
      const response=await fetcher(link+path,{
        method:body?'POST':'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        signal:controller.signal,headers:{
          ...(token?{Authorization:'Bearer '+RentalReferenceToken.parse(token)}:{}),
          ...(body?{'Content-Type':'application/json'}:{}),
        },...(body?{body:JSON.stringify(body)}:{}),
      });
      const value:unknown=await response.json();
      if(controller.signal.aborted||response.redirected)throw new RentalHoldReferenceError('UNVERIFIED');
      if(body&&response.status===409){
        const definitive=DefinitiveConflict.safeParse(value);
        if(definitive.success&&definitive.data.installationId===installationId&&definitive.data.versionId===versionId)
          throw new RentalHoldReferenceError('CONFLICT',true);
      }
      const rejected=Failure.safeParse(value);
      if(rejected.success&&allowedCodes[rejected.data.code]===response.status)throw new RentalHoldReferenceError(rejected.data.code);
      const result=z.object({ok:z.literal(true),data:schema}).strict().safeParse(value);
      if(response.status!==200||!result.success)throw new RentalHoldReferenceError('UNVERIFIED');
      return result.data.data;
    }catch(error){
      if(error instanceof RentalHoldReferenceError)throw error;
      throw new RentalHoldReferenceError('UNVERIFIED');
    }finally{
      clearTimeout(deadline);
      signal?.removeEventListener('abort',abort);
    }
  }
  function scope<T extends {installationId:string;versionId:string}>(result:T,versionId?:string){
    if(result.installationId!==installationId||(versionId!==undefined&&result.versionId!==versionId))throw new RentalHoldReferenceError('UNVERIFIED');
    return result;
  }
  return {
    async offer(signal?:AbortSignal){return scope(await request(RentalReferenceOffer,'offer',signal));},
    async availability(versionId:string,interval:RentalReferenceInterval,signal?:AbortSignal){
      const exact=RentalReferenceInterval.parse(interval);
      const result=scope(await request(RentalReferenceAvailability,'availability?'+new URLSearchParams(exact),signal),versionId);
      if(!sameInterval(result.interval,exact))throw new RentalHoldReferenceError('UNVERIFIED');
      return result;
    },
    async hold(versionId:string,key:string,input:RentalReferenceHoldInput,signal?:AbortSignal){
      const body=RentalReferenceHoldInput.parse(input);
      const result=scope(await request(RentalReferenceHoldStatus,'hold',signal,key,body,versionId),versionId);
      if('interval' in result&&!sameInterval(result.interval,body.interval))throw new RentalHoldReferenceError('UNVERIFIED');
      return result;
    },
    async read(versionId:string,key:string,signal?:AbortSignal){
      return scope(await request(RentalReferenceHoldStatus,'hold',signal,key),versionId);
    },
  };
}
