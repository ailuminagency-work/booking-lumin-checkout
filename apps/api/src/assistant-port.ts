import type {MediaLibrary,ReadPort,WebsiteFacts,WritePort} from '@lumin/assistant';
import {CalendarCheck,ownerSetupFactLabels} from '@lumin/contracts';
import type {OwnerJourneyApi,StyleProposal,WebsiteApi} from '@lumin/workflow';
import {calendarDepartures,calendarObstacle,withOccupancy} from './calendar-allocation';
import type {BookingAppearanceApi} from './booking-appearance';
import type {NotificationPlannerConfigApi} from './notification-planner-config';
import type {OperatingSettingsApi} from './operating-settings';
import type {OwnerCalendarApi} from './owner-calendar';
import type {OwnerInventoryApi} from './owner-inventory';
import type {OwnerMediaApi} from './owner-media';
import type {OwnerOperationsApi} from './owner-operations';
import type {OwnerPaymentConnectionsReader} from './owner-payment-connections';
import {FlowError} from './repository';
import {createOwnerSetupDiscovery,createStyleDiscovery} from './website-discovery';

/** The owner functions this deployment has switched on. */
export type AssistantAreas={
  settings?:OperatingSettingsApi;inventory?:OwnerInventoryApi;calendar?:OwnerCalendarApi;operations?:OwnerOperationsApi;
  journey?:OwnerJourneyApi;website?:WebsiteApi;notifications?:NotificationPlannerConfigApi;media?:Pick<OwnerMediaApi,'read'|'write'>;
  appearance?:BookingAppearanceApi;payments?:{read:OwnerPaymentConnectionsReader};
};
/** What the assistant needs besides the owner functions. Made once, because it counts how often an owner looks at websites. */
export type PortExtras={
  /** Missing when this deployment may not open other people's pages. */
  pages?:{style(url:string,owner:string):Promise<StyleProposal>;facts(url:string,owner:string):Promise<WebsiteFacts>};
  switches:{originEnabled(origin:string):boolean|null;siteEnabled(siteId:string):boolean|null};
};

/** Everything that leaves the port is a FlowError. What went wrong stays reachable as its cause, for the log and for a retry. */
const refusal=(cause:unknown,code:'INTERNAL_ERROR'|'NOT_AVAILABLE'='INTERNAL_ERROR'):FlowError=>
  cause instanceof FlowError?cause:Object.defineProperty(new FlowError(code),'cause',{value:cause});
/** For what is worked out on a calendar that was read before. */
function worked<T>(work:()=>T):T{try{return work();}catch(error){throw refusal(error);}}
/** Not found, too large, too slow or not a page: for the owner it is all the same. */
async function looked<T>(work:()=>Promise<T>):Promise<T>{try{return await work();}catch(error){throw refusal(error,'NOT_AVAILABLE');}}

/**
 * The real owner functions, bound to one verified owner and one business. Each
 * function checks the owner again and brings its own transaction, or a savepoint
 * when an approval passes areas that work on its own connection. So nothing is
 * opened or kept here, and two calls never run at once, whatever the caller does.
 */
export function ownerPort(areas:AssistantAreas,actor:string,tenant:string,extras:PortExtras):Omit<WritePort,'notes'|'snapshot'|'messages'>{
  const {settings,inventory,calendar,operations,journey,website,notifications,media,appearance,payments}=areas,{pages,switches}=extras,business=tenant.toLowerCase();
  let last:Promise<unknown>=Promise.resolve();
  const call=<T extends {tenantId:string}|null>(work:()=>Promise<T>):Promise<T>=>{
    const result=last.then(work).then(value=>{
      // The functions check this themselves. What leaves here goes to an AI provider, so it is checked twice.
      if(value&&value.tenantId!==business)throw new FlowError('INTERNAL_ERROR');
      return value;
    }).catch(error=>{throw refusal(error);});
    last=result.catch(()=>undefined);
    return result;
  };
  return {
    ...(settings?{settings:{
      read:()=>call(()=>settings.read(actor,tenant)),
      write:input=>call(()=>settings.write(actor,tenant,input)),
    }}:{}),
    ...(inventory?{inventory:{
      read:()=>call(()=>inventory.read(actor,tenant)),
      write:input=>call(()=>inventory.write(actor,tenant,input)),
    }}:{}),
    ...(calendar?{calendar:{
      read:(date,days)=>call(()=>calendar.read(actor,tenant,date,days)),
      check:query=>call(()=>calendar.check(actor,tenant,query)),
      write:input=>call(()=>calendar.write(actor,tenant,input,null,1)),
      // Both know only the bookings of the days in the calendar they get. `check` knows all of them.
      departures:(snapshot,{serviceId,date,quantity,periods})=>worked(()=>{
        const asked=CalendarCheck.safeParse({serviceId,start:date+'T12:00:00Z',quantity,periods,resourceId:null});
        if(!asked.success)throw new FlowError('INVALID_REQUEST');
        const service=snapshot.inventory.services.find(item=>item.id===asked.data.serviceId);
        if(!service)throw new FlowError('NOT_AVAILABLE');
        return calendarDepartures(withOccupancy(snapshot),service,date,quantity,periods);
      }),
      obstacle:(snapshot,query)=>worked(()=>calendarObstacle(withOccupancy(snapshot),query)),
    }}:{}),
    ...(operations?{operations:{
      read:()=>call(()=>operations.read(actor,tenant)),
      preview:input=>call(()=>operations.preview(actor,tenant,input)),
      write:input=>call(()=>operations.write(actor,tenant,input)),
    }}:{}),
    ...(journey?{journey:{
      read:serviceId=>call(()=>journey.read(actor,tenant,serviceId)),
      write:input=>call(()=>journey.write(actor,tenant,input)),
    }}:{}),
    ...(website?{website:{
      read:serviceId=>call(()=>website.read(actor,tenant,serviceId)),
      write:input=>call(()=>website.write(actor,tenant,input)),
      ...(pages?{style:(url:string)=>looked(()=>pages.style(url,actor)),facts:(url:string)=>looked(()=>pages.facts(url,actor))}:{}),
      originEnabled:origin=>switches.originEnabled(origin),siteEnabled:siteId=>switches.siteEnabled(siteId),
    }}:{}),
    ...(media?{media:{
      read:()=>call(()=>media.read(actor,tenant)).then(aboutPictures),
      // The library can also add, replace and delete pictures. None of that can be reached from here.
      write:({serviceId,assetId,expectedAssetId})=>call(()=>media.write(actor,tenant,{action:'setCover',serviceId,assetId,expectedAssetId})).then(aboutPictures),
    }}:{}),
    ...(appearance?{appearance:{
      read:()=>call(()=>appearance.read(actor,tenant)),
      write:({revision,design,name,key})=>call(()=>appearance.write(actor,tenant,{revision,design,name,mutationId:key})),
    }}:{}),
    ...(payments?{payments:{
      // The number of an account stays here. Nobody needs it to understand what is missing.
      read:()=>call(()=>payments.read(actor,tenant)).then(({connections})=>connections.map(({provider,health,onboardingComplete,blockedReason,lastObservedAt})=>
        ({provider,health,onboardingComplete,blockedReason,lastObservedAt}))),
    }}:{}),
    ...(notifications?{notifications:{
      read:()=>call(()=>notifications.read(actor,tenant)),
      save:input=>call(()=>notifications.save(actor,tenant,input)),
    }}:{}),
  };
}

/** Without the place where a picture is stored. */
const aboutPictures=({assets,covers}:Awaited<ReturnType<OwnerMediaApi['read']>>):MediaLibrary=>({covers:covers??[],
  assets:assets.map(({id,mimeType,bytes,altText,createdAt,updatedAt})=>({id,mimeType,bytes,altText,createdAt,updatedAt}))});

type Added={[P in keyof WritePort]-?:Exclude<keyof NonNullable<WritePort[P]>,keyof NonNullable<ReadPort[P]>>}[keyof WritePort];
/** Everything a WritePort can do that a ReadPort cannot. The compiler refuses this list as soon as one is missing. */
const CHANGES:Record<Added,true>={write:true,save:true,remove:true,queue:true};
/** The same port without anything that changes or sends something. A running model gets only this one. */
export function readOnly(port:WritePort):ReadPort{
  return Object.fromEntries(Object.entries(port).map(([part,functions])=>
    [part,Object.fromEntries(Object.entries(functions).filter(([name])=>!Object.hasOwn(CHANGES,name)))])) as unknown as ReadPort;
}

/** The reader cuts a long list after 400 characters, also in the middle of a price. Half of a price is a wrong one. */
function wholeWords(value:string):string{
  if(value.length<398)return value;
  const item=value.lastIndexOf(' / ');
  return value.slice(0,item>200?item:value.lastIndexOf(' '))+' … (the page has more)';
}
/** What a page says about the business itself. The kind of business is a guess of ours, and colours belong to the look. */
const QUOTED=['name','contact','location','offerings','pricing'] as const;
/**
 * Reads the owner's public website with the reader and the limits of the
 * Portal: one https page, public addresses only, the connection pinned to the
 * checked address, no redirects, at most 256 KiB and five seconds, and only a
 * few looks a minute for one owner.
 */
export function websitePages(dependencies?:Parameters<typeof createStyleDiscovery>[0],now:()=>number=Date.now):NonNullable<PortExtras['pages']>{
  const readStyle=createStyleDiscovery(dependencies),readPage=createOwnerSetupDiscovery(dependencies),looks=new Map<string,number[]>();
  function count(owner:string,kind:string,most:number){
    for(const [key,times] of looks)if(times.at(-1)!<=now()-60000)looks.delete(key);
    const key=kind+owner,recent=(looks.get(key)??[]).filter(time=>time>now()-60000);
    if(recent.length>=most)throw new FlowError('RATE_LIMITED');
    looks.set(key,[...recent,now()]);
  }
  return {
    async style(url,owner){count(owner,'style:',6);return readStyle(url);},
    async facts(url,owner){
      count(owner,'facts:',5);
      const {websiteUrl,facts}=await readPage(url);
      return {url:websiteUrl,facts:QUOTED.flatMap(key=>facts.filter(fact=>fact.key===key).map(({value})=>({key,label:ownerSetupFactLabels[key],value:wholeWords(value)})))};
    },
  };
}
/** What the operator has enabled, as far as this server was told. Without a list the answer is null, never a guess. */
export function websiteSwitches(enabled:{origins?:readonly string[];sites?:readonly string[]}):PortExtras['switches']{
  return {
    originEnabled:origin=>enabled.origins?.includes(origin)??null,
    siteEnabled:siteId=>enabled.sites?.includes(siteId)??null,
  };
}
