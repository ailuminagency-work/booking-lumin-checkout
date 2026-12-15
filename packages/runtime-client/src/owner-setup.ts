import {OwnerSetupRequest, OwnerSetupState, OwnerSetupDiscovery, OwnerSetupWebsite} from '@lumin/contracts';

export class OwnerSetupError extends Error {
  constructor(readonly kind:'stale'|'forbidden'|'invalid'|'dependency'|'unknown'|'session'){
    super(kind);
  }
}

// JSONB reorders object keys. Arrays (including reviewed facts) are ordered.
function same(a:unknown,b:unknown):boolean {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  return Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>
    Object.hasOwn(b,k)&&same(v,(b as Record<string,unknown>)[k]));
}
export function createOwnerSetupClient(origin:string|undefined,transport:typeof fetch,
  auth:()=>{token?:string;generation:number},invalidate:()=>void){
  async function call(body?:OwnerSetupRequest|{websiteUrl:string},signal?:AbortSignal){
    const actor=auth();
    if(!actor.token)throw new OwnerSetupError('session');
    if(!origin)throw new OwnerSetupError('dependency');
    const mutation=body&&'action' in body;
    const failed=()=>new OwnerSetupError(mutation?'unknown':'dependency');
    const current=()=>actor.generation===auth().generation;
    const controller=new AbortController();
    const abort=()=>controller.abort();
    const timeout=setTimeout(abort,12000);
    signal?.addEventListener('abort',abort);
    try{
      if(signal?.aborted)throw failed();
      const response=await transport(origin+'/api/owner-setup'+(body&&!mutation?'/discover':''),{
        method:body?'POST':'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+actor.token,...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,
      });
      if(!current())throw new OwnerSetupError('session');
      if(response.status===401){invalidate();throw new OwnerSetupError('session');}
      if(response.status===409)throw new OwnerSetupError('stale');
      if(response.status===403)throw new OwnerSetupError('forbidden');
      if(response.status===400||response.status===422)throw new OwnerSetupError('invalid');
      const result=await response.json();
      if(!current())throw new OwnerSetupError('session');
      if(controller.signal.aborted||response.status!==200||result?.ok!==true)throw failed();
      return result.data as unknown;
    }catch(error){
      if(error instanceof OwnerSetupError)throw error;
      throw failed();
    }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
  }
  async function read(signal?:AbortSignal){
    const result=OwnerSetupState.safeParse(await call(undefined,signal));
    if(!result.success)throw new OwnerSetupError('dependency');
    return result.data;
  }
  return {
    read,
    async save(request:OwnerSetupRequest){
      const body=OwnerSetupRequest.safeParse(request);
      if(!body.success)throw new OwnerSetupError('invalid');
      const result=OwnerSetupState.safeParse(await call(body.data));
      if(!result.success||result.data.revision!==request.revision+1||
        !same(result.data.document,body.data.document)||!!result.data.profile!==(request.action==='create'))
        throw new OwnerSetupError('unknown');
      if(request.action==='create'){
        try{
          const verified=await read();
          if(!same(verified,result.data))throw new OwnerSetupError('unknown');
          return verified;
        }catch(error){
          if(error instanceof OwnerSetupError&&error.kind==='session')throw error;
          throw new OwnerSetupError('unknown');
        }
      }
      return result.data;
    },
    async discover(input:string){
      const url=OwnerSetupWebsite.safeParse(input);
      if(!url.success)throw new OwnerSetupError('invalid');
      const result=OwnerSetupDiscovery.safeParse(await call({websiteUrl:url.data}));
      if(!result.success||result.data.websiteUrl!==url.data)throw new OwnerSetupError('dependency');
      return result.data;
    },
  };
}
