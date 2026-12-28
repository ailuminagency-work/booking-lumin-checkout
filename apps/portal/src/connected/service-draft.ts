import {createContext} from 'react';
import type {OwnerInventory} from '@lumin/contracts';

const handoffKey='booking-lumin:service-draft:v1';
const lifetime=600_000;
const bytes=(text:string)=>new TextEncoder().encode(text);
const serviceId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export type ServiceDraft={
  tenant:string;id:string|null;revision:number;currency:string;businessType:string;
  sections:{image:boolean;description:boolean;addons:boolean;questions:boolean;notes:boolean};
  fields:[string,string][];submitted:boolean;
};
type Pending=ServiceDraft&{actor:string;expires:number};

const serviceFields=new Set(['mode','location','binding','name','description','price','tax','period','minPeriods','maxPeriods',
  'deposit','duration','turnaround','guests','serviceMode','area','surcharge','vehicle','addon','question']);
const optionField=/^[a-z][a-z0-9_-]{0,39}(?::[a-z][a-z0-9_-]{0,39})?-(?:label|mult|name|price|prompt|kind|required|unit|min|max|choice|delta)$/;
export const serviceField=(name:string)=>serviceFields.has(name)||optionField.test(name);
const sectionNames=['image','description','addons','questions','notes'];
function validField(pair:unknown){
  if(!Array.isArray(pair)||pair.length!==2)return false;
  const [name,value]=pair;
  if(typeof name!=='string'||!serviceField(name)||typeof value!=='string'||value.length>2000)return false;
  if(['addon','vehicle','question'].includes(name)||name.endsWith('-choice'))return /^[a-z][a-z0-9_-]{0,39}$/.test(value);
  if(name.endsWith('-kind'))return ['single_choice','multi_choice','quantity'].includes(value);
  return true;
}
function validDraft(value:unknown):value is Pending{
  if(typeof value!=='object'||!value||Array.isArray(value)||Object.keys(value).length!==10)return false;
  const d=value as Partial<Pending>;
  return typeof d.actor==='string'&&serviceId.test(d.actor)&&typeof d.tenant==='string'&&serviceId.test(d.tenant)&&
    (d.id===null||typeof d.id==='string'&&serviceId.test(d.id))&&typeof d.revision==='number'&&Number.isSafeInteger(d.revision)&&d.revision>=0&&
    typeof d.currency==='string'&&typeof d.businessType==='string'&&typeof d.submitted==='boolean'&&Number.isSafeInteger(d.expires)&&
    !!d.sections&&typeof d.sections==='object'&&Object.keys(d.sections).length===sectionNames.length&&
    sectionNames.every(name=>typeof d.sections?.[name as keyof Pending['sections']]==='boolean')&&
    Array.isArray(d.fields)&&d.fields.length>0&&d.fields.length<=1600&&d.fields.every(validField);
}
const byteArray=(part:unknown):part is number[]=>Array.isArray(part)&&part.every(n=>Number.isInteger(n)&&n>=0&&n<=255);

async function wrappingKey(action:'draft-begin'|'draft-consume',id:string){
  const response=await fetch('/_portal/session',{method:'POST',credentials:'same-origin',
    headers:{'X-Portal-Session':action,'X-Portal-Draft':id},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000)});
  const raw=await response.text();
  if(response.status!==200||!/^[a-f0-9]{64}$/.test(raw))throw Error('Draft recovery unavailable.');
  return crypto.subtle.importKey('raw',Uint8Array.from(raw.match(/../g)!,v=>parseInt(v,16)),
    'AES-GCM',false,[action==='draft-begin'?'encrypt':'decrypt']);
}

// One mounted service editor, one tab. Never persist a session, photo, save
// command or idempotency key. Email sign-in keeps the draft entirely in RAM.
export class ServiceDraftRecovery{
  private capture?:()=>Pending|undefined;
  private pending?:Pending;
  private timer?:ReturnType<typeof setTimeout>;
  constructor(private authority:string){}
  watch(actor:string,read:()=>ServiceDraft|undefined){
    // Leaving a recovery offer to start another draft supersedes it. Its
    // expiry timer must never unregister the newly mounted editor.
    if(this.pending)this.clear();
    const capture=()=>{
      const draft=read();
      return draft&&{...draft,actor,expires:Date.now()+lifetime};
    };
    this.capture=capture;
    return ()=>{if(this.capture===capture)this.capture=undefined;};
  }
  private keep(draft:Pending){
    const remaining=draft.expires-Date.now();
    if(!Number.isSafeInteger(remaining)||remaining<=0||remaining>lifetime)return;
    this.pending=draft;
    this.timer=setTimeout(()=>this.clear(),remaining);
  }
  clear(){
    clearTimeout(this.timer);
    this.pending=undefined;
    this.capture=undefined;
    try{sessionStorage.removeItem(handoffKey);}catch{/* No storage access. */}
  }
  expire(){
    const capture=this.capture;
    this.clear();
    try{
      const draft=capture?.();
      if(validDraft(draft))this.keep(draft);
    }catch{/* A draft must never block session invalidation. */}
  }
  private aad(actor:string,state:string,id:string){return bytes(JSON.stringify([handoffKey,this.authority,actor,state,id]));}
  async beforeGoogle(state:string){
    const draft=this.pending;
    if(!draft||draft.expires<=Date.now())return;
    try{
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:this.aad(draft.actor,state,id)},
        await wrappingKey('draft-begin',id),bytes(JSON.stringify(draft)));
      if(this.pending===draft&&draft.expires>Date.now()){
        sessionStorage.setItem(handoffKey,JSON.stringify([id,Array.from(iv),Array.from(new Uint8Array(encrypted))]));
      }
    }catch{/* Sign-in must still work when draft storage is unavailable. */}
  }
  // Called only AFTER successful sign-in and a fresh membership read. A
  // normal reload or peer handoff must never unlock an interrupted OAuth trip.
  async reauthenticate(actor:string|undefined,owners:string[],state?:string,current=()=>true){
    let sealed:string|null=null;
    try{sealed=sessionStorage.getItem(handoffKey);}catch{/* No storage access. */}
    let draft:unknown=this.pending;
    this.clear();
    if(!actor||!owners.length)return;
    if(state&&sealed){
      try{
        if(sealed.length>4_000_000)return;
        const parts:unknown=JSON.parse(sealed);
        if(!Array.isArray(parts)||parts.length!==3)return;
        const [id,iv,cipher]=parts;
        if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||!byteArray(iv)||iv.length!==12||
          !byteArray(cipher)||cipher.length<17)return;
        const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(iv),additionalData:this.aad(actor,state,id)},
          await wrappingKey('draft-consume',id),new Uint8Array(cipher));
        draft=JSON.parse(new TextDecoder().decode(decoded));
      }catch{return;}
    }
    if(!current()||!validDraft(draft)||draft.actor!==actor||!owners.includes(draft.tenant))return;
    this.keep(draft);
    if(!this.pending)return;
    return {tenant:draft.tenant,path:draft.id?'/services/'+draft.id+'/edit':'/services/new'};
  }
  offer(actor:string,data:OwnerInventory,id:string|null){
    const draft=this.pending;
    if(!draft||draft.expires<=Date.now()||draft.actor!==actor||draft.tenant!==data.tenantId||draft.id!==id)return;
    const changed=draft.revision!==data.revision||draft.currency!==data.currency||draft.businessType!==data.businessType||
      (id!==null&&!data.services.some(item=>item.id===id));
    return {changed,submitted:draft.submitted,expires:draft.expires};
  }
  take(actor:string,data:OwnerInventory,id:string|null){
    const draft=this.offer(actor,data,id)?.changed===false?this.pending:undefined;
    this.clear();
    return draft;
  }
}
export const ServiceDraftContext=createContext<{actor:string;recovery:ServiceDraftRecovery}|undefined>(undefined);
