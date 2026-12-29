// A one-tab, one-use navigation hint, never authentication or authorization.
// The resumed account must have fresh membership before any tenant is selected.
const key='booking-lumin:route-reload-tenant:v1';
export function rememberRouteReloadTenant(tenant:string){
 try{
  sessionStorage.setItem(key,tenant);
  return sessionStorage.getItem(key)===tenant;
 }catch{return false;}
}
export function takeRouteReloadTenant(){
 try{
  const tenant=sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  return tenant||undefined;
 }catch{return undefined;}
}

/** Each hint is for one use. When nobody could answer whether the page may be opened, the next try gets back what this one has taken. */
export function holdReloadHints():()=>void{
 const names=[key,processorKey];
 const held=names.map(name=>{try{return sessionStorage.getItem(name);}catch{return null;}});
 return ()=>held.forEach((value,index)=>{try{if(value!==null)sessionStorage.setItem(names[index]!,value);}catch{/* Navigation convenience only. */}});
}

// An external processor returns to /settings/payments in a new document,
// without React Router state. Preserve only the navigation IDs in this tab.
const processorKey='booking-lumin:processor-journey:v1';
const lifetime=15*60_000;
export type ProcessorJourney={actor:string;tenant:string;service:string;expiresAt:number};
export const isJourneyId=(value:unknown):value is string=>typeof value==='string'&&
 /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function rememberProcessorJourney(actor:string|undefined,tenant:string,service:string|undefined){
 try{
  sessionStorage.removeItem(processorKey);
  if(isJourneyId(actor)&&isJourneyId(tenant)&&isJourneyId(service))
   sessionStorage.setItem(processorKey,JSON.stringify({actor,tenant,service,expiresAt:Date.now()+lifetime}));
 }catch{/* Navigation convenience only. The provider and server remain authoritative. */}
}
export function takeProcessorJourney(actor:string|undefined):ProcessorJourney|undefined{
 try{
  const raw=sessionStorage.getItem(processorKey);
  sessionStorage.removeItem(processorKey);
  if(!raw||raw.length>240||!isJourneyId(actor))return;
  const value=JSON.parse(raw);
  const now=Date.now();
  if(value?.actor!==actor||!isJourneyId(value.tenant)||!isJourneyId(value.service)||
     !Number.isSafeInteger(value.expiresAt)||value.expiresAt<=now||value.expiresAt>now+lifetime)return;
  return {actor,tenant:value.tenant,service:value.service,expiresAt:value.expiresAt};
 }catch{return;}
}
