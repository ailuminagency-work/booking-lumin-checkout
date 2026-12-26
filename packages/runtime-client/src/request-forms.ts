import {ConfigurableCatalog} from '@lumin/workflow';
import {SettingsError} from './settings';

type Actor={token?:string;generation:number};
type Input={name:string;service:ConfigurableCatalog;order:string[];flowId:string;revision:number};
type Field={flowId:string;name:string;revision:number;serviceId:string;publishedVersionId:string|null};
type RecordValue=Record<string,unknown>;
type Publication={versionId:string;installationId:string;hostedPath:string};
const record=(v:unknown):v is RecordValue=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const key=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=100&&!['__proto__','constructor','prototype'].includes(v);
const name=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=200;
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const unique=(keys:string[])=>new Set(keys).size===keys.length;
function invalid():never{throw new SettingsError('invalid');}
function unverified():never{throw new SettingsError('dependency');}
function checkedService(raw:unknown){
  // The owner endpoint supplies only eligible, unpriced service snapshots.
  const result=ConfigurableCatalog.safeParse(raw);
  if(!result.success||!id(result.data.id))return unverified();
  return result.data;
}
function orderOf(config:unknown,service:ConfigurableCatalog){
  if(!record(config)||!name(config.key)||!Array.isArray(config.steps)||config.steps.length!==service.questions.length)return unverified();
  const keys:string[]=[];
  const order=config.steps.map((step:unknown)=>{
    if(!record(step)||!key(step.key)||step.kind!=='question'||!key(step.questionKey))return unverified();
    const q=service.questions.find(item=>item.id===step.questionKey);
    if(!q||step.required!==q.required)return unverified();
    keys.push(step.key);
    return q.id;
  });
  if(!unique(order)||!unique(keys))return unverified();
  return order;
}
function same(left:Input,right:Input){
  return left.flowId===right.flowId&&left.name===right.name&&left.revision===right.revision
    &&JSON.stringify(left.order)===JSON.stringify(right.order)&&JSON.stringify(left.service)===JSON.stringify(right.service);
}

export function createRequestForms(
  origin:string|undefined, transport:typeof fetch, auth:()=>Actor, invalidate:()=>void,
  readRows:(path:string,signal:AbortSignal)=>Promise<unknown>, guard:(tenant:string)=>void,
){
  const writes=new Set<string>();
  function check(actor:Actor){
    if(!actor.token||auth().generation!==actor.generation||auth().token!==actor.token)throw new SettingsError('session');
  }
  function scope(tenant:string){
    const actor=auth();
    check(actor);
    if(!id(tenant))return invalid();
    if(!origin)throw new SettingsError('unsupported');
    async function api(path:string,body?:unknown):Promise<RecordValue>{
      check(actor);
      const failure=()=>new SettingsError(body?'unknown':'dependency');
      const signal=AbortSignal.timeout(20000);
      try{
        const response=await transport(origin+'/api/'+path+'?tenantId='+tenant,{
          signal,method:body?'POST':'GET',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
          headers:{Authorization:'Bearer '+actor.token,...(body?{'Content-Type':'application/json'}:{})},
          ...(body?{body:JSON.stringify(body)}:{}),
        });
        check(actor);
        if(response.status===401){invalidate();throw new SettingsError('session');}
        if(response.status===403)throw new SettingsError('forbidden');
        if(response.status===400)return invalid();
        if(response.status===409)throw new SettingsError('stale');
        if([404,422].includes(response.status))throw new SettingsError('unsupported');
        if(response.status!==200)throw failure();
        const result:unknown=await response.json();
        check(actor);
        if(signal.aborted||!record(result)||result.ok!==true||!record(result.data))throw failure();
        return result.data;
      }catch(error){
        check(actor);
        if(error instanceof SettingsError)throw error;
        throw failure();
      }
    }
    async function listing(){
      const {flows}=await api('flows');
      if(!Array.isArray(flows)||flows.length>100)return unverified();
      const result:Field[]=[];
      for(const item of flows){
        if(!record(item))return unverified();
        if(item.serviceId===null||item.status==='archived')continue;
        if(!id(item.flowId)||!id(item.serviceId)||!revision(item.revision)||!name(item.name)
          ||(item.status!=='draft'&&item.status!=='active')
          ||(item.publishedVersionId!==null&&(!id(item.publishedVersionId)||item.status!=='active')))return unverified();
        result.push({flowId:item.flowId,name:item.name,revision:item.revision,serviceId:item.serviceId,publishedVersionId:item.publishedVersionId});
      }
      if(!unique(result.map(row=>row.flowId)))return unverified();
      return result;
    }
    async function draft(flowId:string):Promise<Input>{
      if(!id(flowId))return invalid();
      const result=await api('flows/'+flowId+'/draft');
      const service=checkedService(result.service);
      if(result.flowId!==flowId||result.serviceId!==service.id||!revision(result.revision)||!name(result.name))return unverified();
      return {flowId,revision:result.revision,name:result.name,service,order:orderOf(result.config,service)};
    }
    async function row(path:string){
      check(actor);
      const result=await readRows('/rest/v1/'+path+'&limit=2',AbortSignal.timeout(15000)).catch(()=>undefined);
      check(actor);
      if(!Array.isArray(result)||result.length!==1||!record(result[0])||result[0].tenant_id!==tenant)return unverified();
      return result[0];
    }
    // Read both immutable rows using the owner's existing RLS-protected
    // session. A draft or a successful POST alone never proves installation.
    async function verify(input:Input,checkout:string):Promise<Publication|null>{
      if(!id(input.flowId)||!revision(input.revision))return invalid();
      const flow=(await listing()).find(row=>row.flowId===input.flowId);
      if(!flow||flow.serviceId!==input.service.id||flow.name!==input.name||flow.revision!==input.revision)throw new SettingsError('stale');
      if(!flow.publishedVersionId)return null;
      const query='&tenant_id=eq.'+tenant+'&flow_id=eq.'+flow.flowId;
      const version=await row('flow_versions?select=tenant_id,id,flow_id,source_revision,render_schema_version,submission_mode,config'+query+'&id=eq.'+flow.publishedVersionId);
      if(version.id!==flow.publishedVersionId||version.flow_id!==input.flowId||version.render_schema_version!==1
          ||version.submission_mode!=='unconfirmed_request'||!revision(version.source_revision)||version.source_revision>flow.revision)return unverified();
      if(version.source_revision!==input.revision)return null;
      if(JSON.stringify(orderOf(version.config,input.service))!==JSON.stringify(input.order))return unverified();
      const installation=await row('flow_installations?select=tenant_id,id,flow_id,version_id,allowed_origins'+query+'&version_id=eq.'+version.id);
      if(!id(installation.id)||installation.flow_id!==flow.flowId||installation.version_id!==version.id||
        !Array.isArray(installation.allowed_origins)||installation.allowed_origins.length!==1||installation.allowed_origins[0]!==checkout)return unverified();
      return {versionId:version.id,installationId:installation.id,hostedPath:'/checkout/flow/'+installation.id};
    }
    async function write<T>(operation:()=>Promise<T>){
      const lock=actor.generation+'/'+tenant;
      if(writes.has(lock))throw new SettingsError('stale');
      guard(tenant);
      writes.add(lock);
      try{const result=await operation();check(actor);return result;}
      finally{writes.delete(lock);}
    }
    return {api,listing,draft,verify,write,check:()=>check(actor)};
  }
  function checkoutOrigin(value:string){
    if(value!=='https://booking-lumin-checkout-staging-staging.up.railway.app')return invalid();
    return value;
  }
  return {
    async catalog(tenant:string){
      const client=scope(tenant);
      const [{services},flows]=await Promise.all([client.api('services'),client.listing()]);
      client.check();
      if(!Array.isArray(services)||services.length>100)return unverified();
      const eligible=services.map(checkedService);
      if(!unique(eligible.map(s=>s.id)))return unverified();
      return {services:eligible,flows};
    },
    async load(tenant:string,flowId:string){return scope(tenant).draft(flowId);},
    async save(tenant:string,raw:Input){
      const client=scope(tenant);
      const input=structuredClone(raw);
      if(!id(input.flowId)||!name(input.name)||!(input.revision===0||revision(input.revision))||!Array.isArray(input.order))return invalid();
      input.name=input.name.trim();
      input.service=checkedService(input.service);
      const config={key:'request',steps:input.order.map((questionKey,i)=>({
        key:'question-'+i,kind:'question',questionKey,required:input.service.questions.find(q=>q.id===questionKey)?.required,
      }))};
      try{orderOf(config,input.service);}catch{return invalid();}
      return client.write(async()=>{
        const expected={...input,revision:input.revision+1};
        try{
          const result=await client.api('flows/'+input.flowId+'/draft',{
            expectedRevision:input.revision,name:input.name,serviceId:input.service.id,config,
          });
          if(result.flowId!==input.flowId||result.revision!==expected.revision)throw new SettingsError('unknown');
        }catch(err){if(!(err instanceof SettingsError&&err.kind==='unknown'))throw err;}
        try{
          const saved=await client.draft(input.flowId);
          if(same(saved,expected))return saved;
        }catch{/* A lost acknowledgement requires the same draft to be reloaded. */}
        client.check();
        throw new SettingsError('unknown');
      });
    },
    async verifyPublication(tenant:string,input:Input,checkout:string){
      return scope(tenant).verify(structuredClone(input),checkoutOrigin(checkout));
    },
    async publish(tenant:string,raw:Input,checkout:string){
      const client=scope(tenant);
      const input=structuredClone(raw);
      checkoutOrigin(checkout);
      return client.write(async()=>{
        if(!same(await client.draft(input.flowId),input))throw new SettingsError('stale');
        const existing=await client.verify(input,checkout);
        if(existing)return existing;
        guard(tenant);
        let receipt:RecordValue|undefined;
        try{
          receipt=await client.api('flows/'+input.flowId+'/publish',{expectedRevision:input.revision,allowedOrigins:[checkout]});
        }catch(err){if(!(err instanceof SettingsError&&err.kind==='unknown'))throw err;}
        try{
          const verified=await client.verify(input,checkout);
          if(verified&&(!receipt||receipt.installationId===verified.installationId&&receipt.versionId===verified.versionId
            &&receipt.hostedPath===verified.hostedPath))return verified;
        }catch{/* Recover only from independently matched records. */}
        client.check();
        throw new SettingsError('unknown');
      });
    },
  };
}
