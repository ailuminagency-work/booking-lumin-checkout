import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {PaymentProcessors, ProviderSettingsItem} from '@lumin/contracts';
import {SettingsError, type RuntimeClient} from '@lumin/runtime-client';

type Reader = RuntimeClient['settings'];
export type PaymentOverviewClient = Pick<RuntimeClient,'authContextRevision'> & {
  settings: Partial<Pick<Reader,'paymentProcessors'|'journeyPaymentStatus'|'providers'|'read'>>;
};
type Facts = {
  catalog?: PaymentProcessors;
  connections?: Awaited<ReturnType<Reader['journeyPaymentStatus']>>;
  provider?: ProviderSettingsItem;
  profile?: {name:string; currency:string; domain?:string};
};
type Snapshot = Facts & {
  previousCatalog?: PaymentProcessors;
  errors: Partial<Record<keyof Facts, 'unknown'|'unsupported'|'stale'>>;
  busy:boolean;
  denied:boolean;
  cancelled:boolean;
  /** When our read finished. Only checkedAt / lastObservedAt are server observations. */
  readAt?:string;
};
export type PaymentOverview = Snapshot & {refresh:()=>void; cancel:()=>void};
type Props = {client?:PaymentOverviewClient; tenantId:string; role?:string; enabled:boolean};
const empty:Snapshot = {errors:{},busy:false,denied:false,cancelled:false};

// The SANDBOX processor catalog, historical connection observations and TEST
// adapter are different authorities. Never substitute one for a failed read.
async function readFacts(settings:PaymentOverviewClient['settings'], tenant:string):Promise<Snapshot>{
  const errors:Snapshot['errors']={};
  async function read<T>(key:keyof Facts, available:unknown, get:()=>Promise<T>){
    if(!available){errors[key]='unsupported';return;}
    try{return await get();}
    catch(error){
      const code=error instanceof SettingsError?error.kind:'unknown';
      if(code==='forbidden'||code==='session')throw error;
      errors[key]=(code==='unsupported'||code==='stale')?code:'unknown';
    }
  }
  function checkTenant(id:string){
    if(id!==tenant.toLowerCase())throw new SettingsError('forbidden');
  }
  const allowSimulator=!settings.paymentProcessors||import.meta.env.VITE_PROCESSOR_DIAGNOSTICS==='true';
  const [catalog,connections,provider,profile]=await Promise.all([
    read('catalog',settings.paymentProcessors,async()=>{
      const value=await settings.paymentProcessors!(tenant);
      checkTenant(value.tenantId);
      if(value.authorizationUrl!==undefined)throw new SettingsError('dependency');
      return PaymentProcessors.parse(value);
    }),
    read('connections',settings.journeyPaymentStatus,async()=>{
      // The SDK verifies the tenant before reducing the response to these fields.
      const rows=await settings.journeyPaymentStatus!(tenant);
      return rows.map(({provider,health,onboardingComplete,blockedReason,lastObservedAt})=>
        ({provider,health,onboardingComplete,blockedReason,lastObservedAt}));
    }),
    !allowSimulator?undefined:read('provider',settings.providers,async()=>{
      const value=await settings.providers!(tenant);
      checkTenant(value.tenantId);
      if(value.mode!=='TEST'||value.intent)throw new SettingsError('dependency');
      return ProviderSettingsItem.parse(value.connections.find(item=>item.provider==='payment'));
    }),
    read('profile',settings.read,async()=>{
      const value=await settings.read!(tenant);
      checkTenant(value.tenantId);
      const site=value.websiteUrl?new URL(value.websiteUrl):undefined;
      return {name:value.name,currency:value.currency,domain:site?.protocol==='https:'?site.hostname:undefined};
    }),
  ]);
  return {...empty,errors,catalog,connections,provider,profile,readAt:new Date().toISOString()};
}

export function usePaymentOverview({client,tenantId,role,enabled}:Props):PaymentOverview{
  const allowed=!!client&&!!tenantId&&enabled&&role==='BUSINESS_OWNER';
  const auth=client?.authContextRevision();
  // A new scope also hides the previous frame before React runs effect cleanup.
  const scope=useMemo(()=>Symbol(),[client,tenantId,auth,allowed]);
  const [state,set]=useState<{scope:symbol; data:Snapshot}>();
  const active=useRef<symbol>();
  const refresh=useCallback(()=>{
    if(!allowed||active.current||client.authContextRevision()!==auth)return;
    const request=active.current=Symbol();
    set(previous=>({scope,data:{...empty,busy:true,previousCatalog:previous?.scope===scope?
      previous.data.previousCatalog??previous.data.catalog:undefined}}));
    function finish(data:Snapshot){
      if(active.current!==request)return;
      active.current=undefined;
      if(client?.authContextRevision()!==auth){set(undefined);return;}
      set(previous=>{
        const unknown=data.errors.catalog==='unknown'||data.catalog?.processors.some(row=>row.status==='UNKNOWN');
        return {scope,data:unknown?{...data,previousCatalog:previous?.data.previousCatalog}:data};
      });
    }
    void readFacts(client.settings,tenantId).then(finish,()=>finish({...empty,denied:true}));
  },[allowed,client,tenantId,auth,scope]);
  // The SDK owns the transport timeout. Cancel invalidates every pending result,
  // including after navigation or a second check in the same workspace.
  const cancel=useCallback(()=>{
    if(!active.current)return;
    active.current=undefined;
    set({scope,data:{...empty,cancelled:true}});
  },[scope]);
  useEffect(()=>{
    if(!allowed)return;
    refresh();
    function restored(event:PageTransitionEvent){
      if(event.persisted){active.current=undefined;set(undefined);refresh();}
    }
    window.addEventListener('pageshow',restored);
    return ()=>{active.current=undefined;window.removeEventListener('pageshow',restored);};
  },[allowed,refresh]);
  const data=allowed&&state?.scope===scope?state.data:undefined;
  useEffect(()=>{
    if(!data?.readAt)return;
    const timeout=window.setTimeout(()=>set({scope,data:{...empty,errors:{
      catalog:'stale',connections:'stale',profile:'stale',provider:'stale',
    }}}),5*60_000);
    return ()=>window.clearTimeout(timeout);
  },[data,scope]);
  return {...(data??{...empty,busy:allowed}),previousCatalog:data?.busy?undefined:data?.previousCatalog,refresh,cancel};
}
