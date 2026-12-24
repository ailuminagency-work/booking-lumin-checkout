import type {
  AssistantNote,NotificationPlannerReceipt,OperatingSettings,OwnerCalendar,OwnerInventory,OwnerOperations,
} from '@lumin/contracts';
import type {OwnerJourney,WebsiteWorkspace} from '@lumin/workflow';
import {kindOf,type Kinds,type Projection} from './kinds';
import type {BusinessSnapshot,FormStatus,PlannedStep,ReadPort} from './types';

/** The parts of a booking form that can be known before anybody has opened its editor. */
export type JourneyView=Pick<OwnerJourney,'serviceId'|'draft'|'versions'|'activeVersionId'|'publishedIssues'>;
export type WebsiteView=Pick<WebsiteWorkspace,'serviceId'|'profile'|'installation'|'health'|'issues'>;

/**
 * One look at the business. Every part is read at most once and never in
 * parallel, because each read locks the business for a moment.
 */
export interface BusinessView {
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
  notifications():Promise<NotificationPlannerReceipt|null>;
  notes():Promise<AssistantNote[]>;
}

/** A tool was called although its part of the product is switched off. The registry prevents this. */
const missing=():never=>{throw new Error('CAPABILITY_NOT_AVAILABLE');};

export function realView(port:ReadPort):BusinessView{
  const kept=new Map<string,Promise<unknown>>();
  let queue:Promise<unknown>=Promise.resolve();
  // One after the other, whatever the caller does: two reads of one business would only wait for each other's lock.
  const once=<T>(key:string,read:()=>Promise<T>):Promise<T>=>{
    if(!kept.has(key)){
      const next=queue.then(read,read);
      queue=next.catch(()=>undefined);
      kept.set(key,next);
    }
    return kept.get(key) as Promise<T>;
  };
  const calendar=(date:string|null=null,days:1|7=1)=>once('calendar:'+date+':'+days,()=>port.calendar?.read(date,days)??missing());
  const snapshot=()=>once('snapshot',()=>port.snapshot?.read()??missing());
  return {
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
    notifications:()=>once('notifications',()=>port.notifications?.read()??missing()),
    notes:()=>once('notes',()=>port.notes.list()),
  };
}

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
  return {
    settings:()=>fold(real.settings(),'settings'),
    inventory:()=>fold(real.inventory(),'inventory'),
    calendar:async(date,days)=>{
      const value=await real.calendar(date,days);
      return fold(Promise.resolve({...value,inventory:await fold(Promise.resolve(value.inventory),'inventory')}),'calendar');
    },
    // Nothing about a booking or an enquiry is assumed before it has happened.
    operations:()=>real.operations(),
    snapshot:()=>real.snapshot(),
    form:serviceId=>created.has(serviceId)?Promise.resolve(null):real.form(serviceId),
    // An offering that only exists as a proposal has nothing to read yet.
    journey:serviceId=>fold<JourneyView>(created.has(serviceId)
      ?Promise.resolve({serviceId,draft:null,versions:[],activeVersionId:null,publishedIssues:[]}):real.journey(serviceId),'journey'),
    website:serviceId=>fold<WebsiteView>(created.has(serviceId)
      ?Promise.resolve({serviceId,profile:null,installation:null,health:'UNKNOWN',issues:[]}):real.website(serviceId),'website'),
    notifications:()=>fold(real.notifications(),'notifications'),
    notes:()=>fold(real.notes(),'notes'),
  };
}
