import {isUnavailable,withoutAnswer} from './no-answer';
// A portal tab can resume an unexpired access token. No refresh
// token is accepted. A fresh /auth/v1/user and membership read are mandatory.
const storageKey='booking-lumin:portal-reload:v1';
// Share only the sealed reload envelope. The server-held cookie, validated
// Supabase account and a matching single owner membership are still required.
export type PortalPeer={actor:string;tenant:string};
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function answerPortalPeer(channel:BroadcastChannel,data:unknown,peer:PortalPeer){
  if(typeof data!=='object'||!data||!('resumeRequest' in data)||typeof data.resumeRequest!=='string'||
    !uuid.test(data.resumeRequest)||!uuid.test(peer.actor)||!uuid.test(peer.tenant))return;
  try{
    const sealed=sessionStorage.getItem(storageKey);
    if(sealed&&sealed.length<=65536)channel.postMessage({resumeResponse:data.resumeRequest,sealed,actor:peer.actor,tenant:peer.tenant});
  }catch{/* Private storage may be unavailable. */}
}
export function requestPortalPeer(channel:BroadcastChannel,signal:AbortSignal):Promise<PortalPeer|undefined>{
  return new Promise(resolve=>{
    if(signal.aborted||hasPortalResume()||!globalThis.crypto?.randomUUID){resolve(undefined);return;}
    const id=crypto.randomUUID();
    const finish=(peer?:PortalPeer)=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
      channel.removeEventListener('message',receive);
      resolve(peer);
    };
    const cancel=()=>finish();
    function receive({data}:MessageEvent){
      if(data==='changed'){cancel();return;}
      if(signal.aborted||data?.resumeResponse!==id||typeof data.sealed!=='string'||data.sealed.length>65536||
        typeof data.actor!=='string'||typeof data.tenant!=='string'||!uuid.test(data.actor)||!uuid.test(data.tenant))return;
      try{
        const parts=JSON.parse(data.sealed);
        if(!Array.isArray(parts)||parts.length!==2||!parts.every(a=>Array.isArray(a)&&a.every(n=>Number.isInteger(n)&&n>=0&&n<=255))||
          parts[0].length!==12||parts[1].length<17||hasPortalResume())return;
        sessionStorage.setItem(storageKey,data.sealed);
        finish({actor:data.actor,tenant:data.tenant});
      }catch{/* Ignore malformed replies or unavailable session storage. */}
    }
    const timer=setTimeout(cancel,400);
    signal.addEventListener('abort',cancel,{once:true});
    channel.addEventListener('message',receive);
    try{channel.postMessage({resumeRequest:id});}catch{cancel();}
  });
}
export function hasPortalResume(){
  try{return !!sessionStorage.getItem(storageKey);}catch{return false;}
}
async function key(action:'begin'|'resume'|'end'){
  const unavailable=Error('Session unavailable.');
  let status:number,raw:string;
  try{
    const response=await fetch('/_portal/session',{method:'POST',credentials:'same-origin',
      headers:{'X-Portal-Session':action},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)});
    if(action==='end')return;
    status=response.status;raw=await response.text();
  }catch{throw withoutAnswer(unavailable);}
  if(isUnavailable(status))throw withoutAnswer(unavailable);
  if(status!==200||!/^[a-f0-9]{64}$/.test(raw))throw unavailable;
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
