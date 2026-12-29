import type {
  AssistantNote,NotificationPlannerReceipt,OperatingSettings,OwnerCalendar,OwnerInventory,OwnerOperations,
} from '@lumin/contracts';
import type {JourneyDocument,OwnerJourney,WebsiteWorkspace} from '@lumin/workflow';
import {sameBinding} from './binding';
import {kindOf,type Kinds,type Projection} from './kinds';
import type {BusinessSnapshot,FormLook,FormStatus,MediaLibrary,PlannedStep,ReadPort,WritePort} from './types';

/** The parts of a booking form that can be known before anybody has opened its editor. */
export type JourneyView=Pick<OwnerJourney,'serviceId'|'draft'|'activeVersionId'|'publishedIssues'>&{
  /** Newest first. A version that is only proposed has no date yet. */
  versions:readonly {versionId:string;publishedAt:string|null;document:JourneyDocument}[];
};
export type WebsiteView=Pick<WebsiteWorkspace,'serviceId'|'profile'|'installation'|'health'|'issues'>;

/**
 * One look at the business. Every part is read at most once and never in
 * parallel, because each read locks the business for a moment.
 */
export interface BusinessView {
  /** Whether this deployment has that part of the product. Reading a part that is missing is a programming error. */
  has(part:keyof ReadPort):boolean;
  settings():Promise<OperatingSettings>;
  inventory():Promise<OwnerInventory>;
  /** Without a date: today, with every schedule and every closure. Events only cover the days asked for. */
  calendar(date?:string|null,days?:1|7):Promise<OwnerCalendar>;
  operations():Promise<OwnerOperations>;
  snapshot():Promise<BusinessSnapshot>;
  /** The state of one form, or null when there is none. Much cheaper than reading the form. */
  form(serviceId:string):Promise<FormStatus|null>;
  journey(serviceId:string):Promise<JourneyView>;
  website(serviceId:string):Promise<WebsiteView>;
  media():Promise<MediaLibrary>;
  appearance():Promise<FormLook>;
  notifications():Promise<NotificationPlannerReceipt|null>;
  notes():Promise<AssistantNote[]>;
  /** The connection for emails and texts and the platform's own sender. Null when this deployment has none. */
  messaging():Pick<NonNullable<ReadPort['messages']>,'status'|'sender'>|null;
}

/** A tool was called although its part of the product is switched off. The registry prevents this. */
const missing=():never=>{throw new Error('CAPABILITY_NOT_AVAILABLE');};

/** What was read already, by name. */
export type Known=Map<string,Promise<unknown>>;
export function realView(port:ReadPort,kept:Known=new Map()):BusinessView{
  let queue:Promise<unknown>=Promise.resolve();
  // One after the other, whatever the caller does: two reads of one business would only wait for each other's lock.
  const once=<T>(key:string,read:()=>Promise<T>):Promise<T>=>{
    if(!kept.has(key)){
      const next=queue.then(read,read);
      // A failure is not remembered. The next one who asks tries again.
      queue=next.catch(()=>{kept.delete(key);});
      kept.set(key,next);
    }
    return kept.get(key) as Promise<T>;
  };
  const calendar=(date:string|null=null,days:1|7=1)=>once('calendar:'+date+':'+days,()=>port.calendar?.read(date,days)??missing());
  const snapshot=()=>once('snapshot',()=>port.snapshot?.read()??missing());
  return {
    has:part=>port[part]!==undefined,
    settings:()=>once('settings',()=>port.settings?.read()??missing()),
    // The calendar snapshot contains the inventory, so one read serves both.
    inventory:()=>{
      const read=[...kept.keys()].find(key=>key.startsWith('calendar:'));
      return read?(kept.get(read) as Promise<OwnerCalendar>).then(value=>value.inventory)
        :once('inventory',()=>port.inventory?.read()??missing());
    },
    calendar,
    operations:()=>once('operations',()=>port.operations?.read()??missing()),
    snapshot,
    form:async serviceId=>(await snapshot()).forms.find(form=>form.serviceId===serviceId)??null,
    journey:serviceId=>once('journey:'+serviceId,()=>port.journey?.read(serviceId)??missing()),
    website:serviceId=>once('website:'+serviceId,()=>port.website?.read(serviceId)??missing()),
    media:()=>once('media',()=>port.media?.read()??missing()),
    appearance:()=>once('appearance',()=>port.appearance?.read()??missing()),
    notifications:()=>once('notifications',()=>port.notifications?.read()??missing()),
    notes:()=>once('notes',()=>port.notes.list()),
    messaging:()=>port.messages??null,
  };
}
/**
 * The same port, which remembers what the last change returned: the business right after it. So the next step of an
 * approval does not read all of it once more, while customers wait for the lock. Everything else is forgotten then.
 */
export function remembering(port:WritePort):{port:WritePort;after():Known|null}{
  let after:Known|null=null;
  const keep=async<T>(key:string|null,change:Promise<T>):Promise<T>=>{
    const value=await change;
    after=new Map(key===null?[]:[[key,Promise.resolve(value)]]);
    return value;
  };
  const {settings,inventory,calendar,operations,journey,website,media,appearance,notifications,notes}=port;
  return {after:()=>after,port:{...port,
    ...(settings?{settings:{...settings,write:input=>keep('settings',settings.write(input))}}:{}),
    ...(inventory?{inventory:{...inventory,write:input=>keep('inventory',inventory.write(input))}}:{}),
    ...(calendar?{calendar:{...calendar,write:input=>keep('calendar:null:1',calendar.write(input))}}:{}),
    ...(operations?{operations:{...operations,write:input=>keep('operations',operations.write(input))}}:{}),
    ...(journey?{journey:{...journey,write:input=>keep('journey:'+input.serviceId,journey.write(input))}}:{}),
    ...(website?{website:{...website,write:input=>keep('website:'+input.serviceId,website.write(input))}}:{}),
    ...(media?{media:{...media,write:input=>keep('media',media.write(input))}}:{}),
    ...(appearance?{appearance:{...appearance,write:input=>keep('appearance',appearance.write(input))}}:{}),
    ...(notifications?{notifications:{...notifications,save:input=>keep('notifications',notifications.save(input))}}:{}),
    notes:{...notes,save:note=>keep(null,notes.save(note)),remove:note=>keep(null,notes.remove(note))},
  }};
}

/** Kinds of steps after which a published form may no longer fit. */
export const mayUnpublish=({kind}:Pick<PlannedStep,'kind'>)=>/^(settings|inventory|calendar)\./.test(kind);
/**
 * The business as it will look once these steps are applied. Proposals are
 * drafted and checked against this, so a tour can use a boat that was proposed a
 * moment ago. Never shown to the owner as a fact about the business.
 */
export function plannedView(real:BusinessView,steps:readonly PlannedStep[],kinds:Kinds):BusinessView{
  if(!steps.length)return real;
  const created=new Set(steps.map(step=>step.id));
  async function fold<T>(start:Promise<T>,part:keyof Projection<unknown>):Promise<T>{
    let value=await start as T;
    for(const step of steps){
      const project=kindOf(kinds,step.kind).project?.[part] as ((value:T,command:unknown,id:string)=>T)|undefined;
      if(project)value=project(value,step.command,step.id);
    }
    return value;
  }
  const calendars=new Map<string,{of:OwnerCalendar;then:Promise<OwnerCalendar>}>();
  // Every published form asks for the same one, so it is only worked out once.
  const calendar=async(date?:string|null,days?:1|7)=>{
    const value=await real.calendar(date,days),key=date+':'+days,kept=calendars.get(key);
    if(kept?.of===value)return kept.then;
    const then=fold(fold(Promise.resolve(value.inventory),'inventory').then(inventory=>inventory===value.inventory?value:{...value,inventory}),'calendar');
    calendars.set(key,{of:value,then});
    return then;
  };
  const about=(step:PlannedStep,serviceId:string)=>(step.command as {serviceId?:string}).serviceId===serviceId;
  /** Whether the version that would be live then still fits the offering, its units and its hours. */
  async function stillCurrent(serviceId:string):Promise<boolean>{
    const last=steps.map(step=>(step.kind==='journey.publish'||step.kind==='journey.rollback')&&about(step,serviceId)).lastIndexOf(true);
    if(!steps.slice(last+1).some(mayUnpublish))return true;
    const base=last<0?real:plannedView(real,steps.slice(0,last+1),kinds);
    return sameBinding(await base.calendar(),await calendar(),serviceId);
  }
  return {
    has:part=>real.has(part),
    settings:()=>fold(real.settings(),'settings'),
    inventory:()=>fold(real.inventory(),'inventory'),
    calendar,
    // A booking as it will be once a waiting move or cancellation is approved, so that a message can speak about it.
    operations:()=>fold(real.operations(),'operations'),
    snapshot:()=>real.snapshot(),
    async form(serviceId){
      let form=created.has(serviceId)?null:await real.form(serviceId);
      for(const step of steps.filter(item=>about(item,serviceId))){
        const now=form??{serviceId,versionId:null,draftIsLive:false,current:false,origin:null,site:null};
        const reconnect=now.site&&{...now.site,current:false};
        if(step.kind==='journey.save')form={...now,draftIsLive:false};
        else if(step.kind==='journey.publish')form={...now,versionId:step.id,draftIsLive:true,current:true,site:reconnect};
        else if(step.kind==='journey.rollback')form={...now,versionId:(step.command as {versionId:string}).versionId,draftIsLive:false,current:true,site:reconnect};
        else if(step.kind==='website.profile'){
          const {value,patch}=step.command as {value?:{origin:string};patch?:{origin?:string}},origin=value?.origin??patch?.origin;
          if(origin)form={...now,origin};
        }else if(step.kind==='website.install')form={...now,site:{id:step.id,origin:now.origin??'',current:true,lastLoadedAt:null}};
      }
      return form?.versionId&&form.current&&!await stillCurrent(serviceId)?{...form,current:false}:form;
    },
    // An offering that only exists as a proposal has nothing to read yet.
    async journey(serviceId){
      const form=await fold<JourneyView>(created.has(serviceId)
        ?Promise.resolve({serviceId,draft:null,versions:[],activeVersionId:null,publishedIssues:[]}):real.journey(serviceId),'journey');
      return form.activeVersionId&&!form.publishedIssues.length&&!await stillCurrent(serviceId)
        ?{...form,publishedIssues:['The published form no longer matches the offering or its hours.']}:form;
    },
    website:serviceId=>fold<WebsiteView>(created.has(serviceId)
      ?Promise.resolve({serviceId,profile:null,installation:null,health:'UNKNOWN',issues:[]}):real.website(serviceId),'website'),
    media:()=>fold(real.media(),'media'),
    appearance:()=>fold(real.appearance(),'appearance'),
    notifications:()=>fold(real.notifications(),'notifications'),
    notes:()=>fold(real.notes(),'notes'),
    messaging:()=>real.messaging(),
  };
}
