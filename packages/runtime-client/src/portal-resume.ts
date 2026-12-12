// One tab can resume an unexpired access token after a reload. No refresh
// token is accepted. A fresh /auth/v1/user and membership read are mandatory.
const storageKey='booking-lumin:portal-reload:v1';
export function hasPortalResume(){
  try{return !!sessionStorage.getItem(storageKey);}catch{return false;}
}
async function key(action:'begin'|'resume'|'end'){
  const response=await fetch('/_portal/session',{method:'POST',credentials:'same-origin',
    headers:{'X-Portal-Session':action},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)});
  if(action==='end')return;
  const raw=await response.text();
  if(response.status!==200||!/^[a-f0-9]{64}$/.test(raw))throw Error('Session unavailable.');
  return crypto.subtle.importKey('raw',Uint8Array.from(raw.match(/../g)!,v=>parseInt(v,16)),'AES-GCM',false,['encrypt','decrypt']);
}
const context=(authority:string)=>new TextEncoder().encode(authority);
export async function rememberPortal(token:string,authority:string,current:()=>boolean){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(authority)},(await key('begin'))!,context(token));
  if(current())sessionStorage.setItem(storageKey,JSON.stringify([Array.from(iv),Array.from(new Uint8Array(cipher))]));
}
export async function restorePortal(authority:string){
  const [iv,data]=JSON.parse(sessionStorage.getItem(storageKey)??'null');
  const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(iv),additionalData:context(authority)},(await key('resume'))!,new Uint8Array(data));
  return new TextDecoder().decode(decoded);
}
export function forgetPortal(server=true){
  try{sessionStorage.removeItem(storageKey);}catch{/* Storage unavailable. */}
  if(server)void key('end').catch(()=>{});
}
