import {
  calendarMatches,CalendarDate,inventoryMatches,inventoryScopeError,OperatingSettings,OwnerCalendar,OwnerInventory,OwnerOperations,
  SaveNotificationPlannerConfig,SaveOperatingSettings,SaveOwnerCalendar,SaveOwnerInventory,SaveOwnerOperation,toInventoryService,
  type AssistantNote,type BusinessType,type CalendarProof,type InventoryResource,type InventoryService,type NotificationPlannerReceipt,
  type OperationBooking,type OperationLead,type OutboundMessage,
} from '@lumin/contracts';
import {
  ChangeWebsite,compileJourney,inspectJourney,inspectJourneyStructure,OwnerJourney,SaveJourney,WebsiteWorkspace,
  type JourneyDocument,type JourneyVersion,type SiteProfile,
} from '@lumin/workflow';
import {canonical} from '../changes';
import {addDays,localDate,toInstant,toLocal,toMinute,fromMinute} from '../time';
import type {BusinessSnapshot,OutgoingMessage,WebsiteFacts,WritePort} from '../types';

/**
 * A business that lives in memory and follows the same contracts as the real
 * owner functions: revisions, scope rules, required form steps, publication that
 * breaks when prices or hours change. For tests, evaluations and the demo. It
 * is not a second implementation: what only the database enforces is covered by
 * the integration tests against the real modules.
 */
export const uuid=(n:number)=>'b0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const fail=(code:string):never=>{throw Object.assign(new Error(code),{code});};
const CHECKOUT='https://checkout.example.test';

interface Form {revision:number;draft:JourneyDocument|null;versions:(JourneyVersion&{binding:string})[];active:string|null;installation:string|null;last:string|null}
interface Site {revision:number;profile:SiteProfile|null;site:{id:string;versionId:string;installationId:string;origin:string;loaded:string|null}|null;last:string|null}
interface State {
  settings:OperatingSettings;inventory:OwnerInventory;calendar:Pick<OwnerCalendar,'revision'|'lastMutationId'|'schedules'|'blocks'>;
  bookings:OperationBooking[];leads:OperationLead[];customers:OwnerOperations['customers'];
  forms:Record<string,Form>;sites:Record<string,Site>;planner:NotificationPlannerReceipt|null;
  notes:AssistantNote[];outbox:(OutgoingMessage&{from:string;replyTo:string|null})[];
}

export class PracticeBusiness {
  state:State;
  /** Set to make every write of that part fail, as a running checkout or a changed revision would. */
  conflicts=new Set<string>();
  answers:Record<string,string>={};facts:{key:string;value:string}[]=[];
  suppressed=new Set<string>();connection:'connected'|'simulated'|'not_connected'='connected';
  pages:Record<string,WebsiteFacts>={};enabledOrigins:string[]|null=null;
  private next=1000;
  constructor(readonly type:BusinessType,public now='2026-12-24T14:00:00.000Z',over:Partial<OperatingSettings>={}){
    const tenantId=uuid(1);
    this.state={
      settings:OperatingSettings.parse({tenantId,status:'active',businessType:type,revision:0,lastMutationId:null,lastLocationId:null,
        name:'Sunny Side',slug:'sunny-side',currency:'USD',timezone:'America/New_York',timezoneLocked:false,email:'hello@sunny.example',
        phone:'+13055550100',websiteUrl:'',locale:'en-US',setupSource:'manual',setupWebsiteUrl:'',defaults:null,locations:[],...over}),
      inventory:OwnerInventory.parse({tenantId,businessType:type,currency:over.currency??'USD',revision:0,lastMutationId:null,lastObjectId:null,
        locations:[],services:[],resources:[],categories:[]}),
      calendar:{revision:0,lastMutationId:null,schedules:[],blocks:[]},
      bookings:[],leads:[],customers:[],forms:{},sites:{},planner:null,notes:[],outbox:[],
    };
  }
  id(){return uuid(this.next++);}
  /** All or nothing, like the approval transaction. */
  async transaction<T>(work:(port:WritePort)=>Promise<T>):Promise<T>{
    const before=structuredClone(this.state);
    try{return await work(this.port());}catch(error){this.state=before;throw error;}
  }

  private binding(serviceId:string):string{
    const {inventory,calendar,settings}=this.state,service=inventory.services.find(s=>s.id===serviceId);
    const units=inventory.resources.filter(r=>service&&(r.id===service.resourceId||r.categoryId!==null&&r.categoryId===service.categoryId));
    return canonical([service,units.map(({vehicle:_,...unit})=>unit),inventory.categories.find(c=>c.id===service?.categoryId)?.name,
      inventory.locations.filter(l=>l.id===service?.locationId||units.some(u=>u.locationId===l.id)),settings.timezone,settings.currency,
      calendar.schedules.filter(s=>s.scope==='business'||s.targetId===serviceId||units.some(u=>u.id===s.targetId))]);
  }
  private calendarAt(date:string|null,days:1|7):OwnerCalendar{
    const {inventory,calendar,settings,bookings}=this.state,day=date??localDate(this.now,settings.timezone);
    CalendarDate.parse(day);
    const from=toInstant(day+'T00:00',settings.timezone)??day+'T00:00:00.000Z',to=toInstant(addDays(day,days)+'T00:00',settings.timezone)??addDays(day,days)+'T00:00:00.000Z';
    return OwnerCalendar.parse(structuredClone({
      tenantId:settings.tenantId,timezone:settings.timezone,inventory,...calendar,defaults:settings.defaults&&{...settings.defaults},
      date:day,days,now:this.now,events:bookings.filter(b=>b.state==='confirmed'&&b.start<to&&b.end>from).map(b=>({
        id:'booking:'+b.id,kind:'confirmed',start:b.start,end:b.end,serviceId:b.serviceId,resourceId:b.resourceId,bookingId:b.id,quantity:b.quantity,label:b.serviceName})),
    }));
  }
  /** Start times by hours and grid alone. The real rules live in the API and are tested there. */
  private starts(calendar:OwnerCalendar,serviceId:string,date:string):string[]{
    const service=calendar.inventory.services.find(s=>s.id===serviceId),business=calendar.schedules.find(s=>s.scope==='business');
    const own=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===serviceId),weekday=new Date(date+'T00:00:00Z').getUTCDay();
    if(!service?.active||!business||!own?.policy)return [];
    const hours=(s:typeof business)=>s.special.find(w=>w.date===date)??s.windows.find(w=>w.weekday===weekday);
    const outer=hours(business),inner=own.windows.length||own.special.some(w=>w.date===date)?hours(own):outer;
    if(!outer||!inner)return [];
    const result:string[]=[],end=Math.min(outer.endMinute,inner.endMinute);
    for(let m=inner.startMinute;m+(service.rental?0:service.durationMinutes)<=end;m+=own.policy.slotIntervalMinutes){
      const start=m>=outer.startMinute?toInstant(date+'T'+fromMinute(m),calendar.timezone):null;
      if(!start||calendar.blocks.some(b=>(b.scope==='business'||b.targetId===serviceId)&&b.start<=start&&b.end>start))continue;
      result.push(start);
    }
    return result;
  }
  private operations():OwnerOperations{
    const {settings,inventory,bookings,leads,customers,sites}=this.state;
    return OwnerOperations.parse(structuredClone({tenantId:settings.tenantId,timezone:settings.timezone,now:this.now,bookings,leads,customers,
      services:inventory.services.map(s=>({id:s.id,name:s.name,active:s.active,website:sites[s.id]?.site?.origin??null})),receipt:null}));
  }
  private form(serviceId:string):Form{
    if(!this.state.inventory.services.some(s=>s.id===serviceId&&s.mode!=='RESERVATION_GROUP'))fail('NOT_AVAILABLE');
    return this.state.forms[serviceId]??{revision:0,draft:null,versions:[],active:null,installation:null,last:null};
  }
  private journey(serviceId:string):OwnerJourney{
    const form=this.form(serviceId),calendar=this.calendarAt(null,1),active=form.versions.find(v=>v.versionId===form.active);
    return OwnerJourney.parse(structuredClone({
      tenantId:calendar.tenantId,serviceId,revision:form.revision,inventoryRevision:calendar.inventory.revision,calendarRevision:calendar.revision,
      timezone:calendar.timezone,lastMutationId:form.last,draft:form.draft,versions:form.versions.map(({binding:_,...version})=>version),
      activeVersionId:form.active,installationId:form.installation,checkoutOrigin:CHECKOUT,
      issues:form.draft?inspectJourney(calendar,form.draft):[],
      publishedIssues:active&&active.binding!==this.binding(serviceId)?['The published form no longer matches the current service or hours.']:[],
    }));
  }
  private website(serviceId:string):WebsiteWorkspace{
    const form=this.form(serviceId),site=this.state.sites[serviceId],journey=this.journey(serviceId),installed=site?.site??null;
    const issues=installed&&(installed.versionId!==form.active||installed.origin!==site?.profile?.origin)?['Connect the published version again.']:journey.publishedIssues;
    return WebsiteWorkspace.parse(structuredClone({
      tenantId:journey.tenantId,serviceId,revision:site?.revision??0,lastMutationId:site?.last??null,profile:site?.profile??null,
      installation:installed&&{siteId:installed.id,installationId:installed.installationId,versionId:installed.versionId,origin:installed.origin,compatibility:1},
      health:!installed||!installed.loaded?'UNKNOWN':issues.length?'BROKEN':'HEALTHY',issues,
    }));
  }

  port():WritePort{
    const refuse=(part:string)=>{if(this.conflicts.has(part))fail('CONFLICT');};
    const parse=<T>(schema:{safeParse(value:unknown):{success:boolean;data?:T}},value:unknown):T=>{
      const parsed=schema.safeParse(value);
      return parsed.success?parsed.data as T:fail('INVALID_REQUEST');
    };
    return {
      settings:{
        read:async()=>OperatingSettings.parse(structuredClone(this.state.settings)),
        write:async request=>{
          refuse('settings');
          const input=parse<SaveOperatingSettings>(SaveOperatingSettings,request),settings=this.state.settings;
          if(input.revision!==settings.revision)fail('CONFLICT');
          const next=structuredClone(settings);
          next.revision++;next.lastMutationId=input.idempotencyKey;next.lastLocationId=null;
          if(input.action==='identity'){
            if(input.timezone!==settings.timezone&&(settings.timezoneLocked||!input.acknowledgeTimezone))fail('CONFLICT');
            Object.assign(next,{name:input.name,email:input.email,phone:input.phone,websiteUrl:input.websiteUrl,locale:input.locale,timezone:input.timezone});
          }else if(input.action==='defaults')next.defaults=input.defaults;
          else{
            const id=input.location.id??this.id(),location={...input.location,id};
            if(input.location.id&&!next.locations.some(l=>l.id===id))fail('NOT_AVAILABLE');
            next.locations=input.location.id?next.locations.map(l=>l.id===id?location:l):[...next.locations,location];
            next.lastLocationId=id;
            this.state.inventory.locations=next.locations.map(({id:key,name,active})=>({id:key,name,active}));
          }
          this.state.settings=OperatingSettings.parse(next);
          return structuredClone(this.state.settings);
        },
      },
      inventory:{
        read:async()=>OwnerInventory.parse(structuredClone(this.state.inventory)),
        write:async request=>{
          refuse('inventory');
          const input=parse<SaveOwnerInventory>(SaveOwnerInventory,request),current=this.state.inventory;
          if(input.revision!==current.revision)fail('CONFLICT');
          if(inventoryScopeError(current,input))fail('INVALID_REQUEST');
          const next=structuredClone(current),upcoming=(serviceId:string)=>this.state.bookings.some(b=>b.serviceId===serviceId&&b.state==='confirmed'&&b.end>this.now);
          const put=<T extends {id:string}>(list:T[],value:Omit<T,'id'>&{id:string|null}):T[]=>{
            const id=value.id??this.id();
            next.lastObjectId=id;
            return value.id?list.map(item=>item.id===id?{...value,id} as T:item):[...list,{...value,id} as T];
          };
          if(input.action==='service'){
            const old=current.services.find(s=>s.id===input.service.id);
            const fixed=(s:Omit<InventoryService,'id'>)=>canonical([s.mode,s.active,s.locationId,s.categoryId,s.resourceId,s.capacity,s.turnaroundMinutes,s.detailing,s.durationMinutes]);
            if(old&&upcoming(old.id)&&fixed(old)!==fixed(input.service))fail('CONFLICT');
            next.services=put<InventoryService>(next.services,input.service);
            toInventoryService(next.services.find(s=>s.id===next.lastObjectId)!,next.tenantId,next.currency);
          }else if(input.action==='resource'){
            const old=current.resources.find(r=>r.id===input.resource.id);
            if(old&&this.state.bookings.some(b=>b.resourceId===old.id&&b.state==='confirmed'&&b.end>this.now)&&
              canonical({...old,name:''})!==canonical({...input.resource,name:''}))fail('CONFLICT');
            next.resources=put<InventoryResource>(next.resources,input.resource);
          }else next.categories=put(next.categories,input.category);
          next.revision++;next.lastMutationId=input.idempotencyKey;
          const saved=OwnerInventory.parse(next);
          if(!inventoryMatches(saved,input))fail('INTERNAL_ERROR');
          this.state.inventory=saved;
          this.state.settings.timezoneLocked=true;
          return structuredClone(saved);
        },
      },
      calendar:{
        read:async(date,days)=>this.calendarAt(date,days),
        check:async query=>this.proof(query.serviceId,query.start,query.quantity,query.periods),
        departures:(calendar,input)=>this.starts(calendar,input.serviceId,input.date).map(start=>this.proof(input.serviceId,start,input.quantity,input.periods)),
        obstacle:(calendar,query)=>this.starts(calendar,query.serviceId,toLocal(query.start,calendar.timezone).slice(0,10)).includes(query.start)?null
          :'The business or this service is not open then.',
        write:async request=>{
          refuse('calendar');
          const input=parse<SaveOwnerCalendar>(SaveOwnerCalendar,request),current=this.calendarAt(null,1),state=this.state.calendar;
          if(input.revision!==current.revision||input.inventoryRevision!==current.inventory.revision||input.timezone!==current.timezone)fail('CONFLICT');
          if(input.action==='schedule')state.schedules=[...state.schedules.filter(s=>s.scope!==input.schedule.scope||s.targetId!==input.schedule.targetId),input.schedule];
          else if(input.action==='block'){
            const hit=this.state.bookings.some(b=>b.state==='confirmed'&&b.start<input.block.end&&b.end>input.block.start&&
              (input.block.scope==='business'||input.block.targetId===b.serviceId||input.block.targetId===b.resourceId));
            if(hit)fail('CONFLICT');
            state.blocks=[...state.blocks,{...input.block,id:this.id()}];
          }else{
            if(!state.blocks.some(b=>b.id===input.blockId))fail('NOT_AVAILABLE');
            state.blocks=state.blocks.filter(b=>b.id!==input.blockId);
          }
          state.revision++;state.lastMutationId=input.idempotencyKey;
          const saved=this.calendarAt(null,1);
          if(!calendarMatches(saved,input))fail('INTERNAL_ERROR');
          return saved;
        },
      },
      operations:{
        read:async()=>this.operations(),
        preview:async input=>{
          const b=this.state.bookings.find(item=>item.id===input.bookingId);
          if(!b||b.revision!==input.revision||!b.actions.includes(input.action))return fail('CONFLICT');
          const zone=this.state.settings.timezone,length=Date.parse(b.end)-Date.parse(b.start);
          const start=input.date?toInstant(input.date+toLocal(b.start,zone).slice(10),zone)!:b.start;
          const end=new Date(Date.parse(start)+(input.periods?length/b.periods*input.periods:length)).toISOString();
          const option={start,end,resourceId:b.resourceId,resourceName:b.resourceName,occupiedStart:start,occupiedEnd:end};
          const taken=this.state.bookings.some(o=>o.id!==b.id&&o.state==='confirmed'&&o.resourceId!==null&&o.resourceId===b.resourceId&&o.start<end&&o.end>start);
          return {tenantId:this.state.settings.tenantId,bookingId:b.id,revision:b.revision,currency:b.pricing.total.currency,due:0,
            options:taken?[]:[option],issue:taken?'CONFLICT':null};
        },
        write:async request=>{
          refuse('operations');
          const input=parse<SaveOwnerOperation>(SaveOwnerOperation,request);
          if(input.action==='createLead'){
            this.state.leads=[{id:this.id(),revision:0,name:input.name,email:input.email.toLowerCase(),phone:input.phone??null,serviceId:input.serviceId,
              requestedDate:input.requestedDate??null,notes:input.notes??null,state:'NEW',createdAt:this.now,bookingId:null,customerId:null},...this.state.leads];
            return this.operations();
          }
          if('leadId' in input){
            const lead=this.state.leads.find(l=>l.id===input.leadId);
            if(!lead||lead.revision!==input.revision||!['NEW','CONTACTED'].includes(lead.state))return fail('CONFLICT');
            lead.revision++;
            lead.state=input.action==='contactLead'?'CONTACTED':input.action==='closeLead'?'CLOSED':'CONVERTED';
            if(input.action==='convertLead'){lead.bookingId=input.bookingId;lead.customerId=this.state.bookings.find(b=>b.id===input.bookingId)!.customerId;}
            return this.operations();
          }
          const b=this.state.bookings.find(item=>item.id===input.bookingId);
          if(!b||b.revision!==input.revision||!b.actions.includes(input.action))return fail('CONFLICT');
          b.revision++;
          b.history=[...b.history,{at:this.now,action:input.action,note:'note' in input?input.note??null:null}];
          if('option' in input)Object.assign(b,{start:input.option.start,end:input.option.end,resourceId:input.option.resourceId,resourceName:input.option.resourceName});
          const phase={cancel:'CANCELLED',arrive:'ARRIVED',dispatch:'DISPATCHED',start:'IN_SERVICE',checkIn:'CHECKED_IN',complete:'COMPLETED',pickup:'IN_USE',return:'RETURNED'} as const;
          if(input.action in phase)b.phase=phase[input.action as keyof typeof phase];
          if(input.action==='cancel'){b.state='cancelled';b.actions=['note'];}
          if(input.action==='complete'||input.action==='return'){b.state='completed';b.actions=['note'];}
          return this.operations();
        },
      },
      snapshot:{read:async():Promise<BusinessSnapshot>=>({answers:{...this.answers},facts:structuredClone(this.facts),
        forms:Object.entries(this.state.forms).map(([serviceId,form])=>{
          const active=form.versions.find(v=>v.versionId===form.active),site=this.state.sites[serviceId];
          return {serviceId,versionId:form.active,draftIsLive:!!active&&canonical(active.document)===canonical(form.draft),
            current:!!active&&active.binding===this.binding(serviceId),origin:site?.profile?.origin??null,
            site:site?.site?{id:site.site.id,origin:site.site.origin,current:site.site.versionId===form.active,lastLoadedAt:site.site.loaded}:null};
        })})},
      journey:{
        read:async serviceId=>this.journey(serviceId),
        write:async request=>{
          refuse('journey');
          const input=parse<SaveJourney>(SaveJourney,request),calendar=this.calendarAt(null,1),form=this.form(input.serviceId);
          if(input.revision!==form.revision||input.inventoryRevision!==calendar.inventory.revision||input.calendarRevision!==calendar.revision)fail('CONFLICT');
          const next=structuredClone(form),active=form.versions.find(v=>v.versionId===form.active);
          if(input.action==='save'){
            if(inspectJourneyStructure(calendar,input.document).length)fail('INVALID_REQUEST');
            next.draft=input.document;
          }else if(input.action==='publish'){
            const unchanged=active&&canonical(active.document)===canonical(form.draft)&&active.binding===this.binding(input.serviceId);
            if(!form.draft||inspectJourney(calendar,form.draft).length||unchanged)fail('CONFLICT');
            const contract=compileJourney(calendar,form.draft!),pickup=contract.steps.find(step=>step.kind==='pickup_location')?.choices[0];
            if(contract.mode==='DATE_RANGE_RESOURCE'?!pickup||input.reviewedPickup?.id!==pickup.id||input.reviewedPickup.name!==pickup.label:!!input.reviewedPickup)fail('CONFLICT');
            const versionId=this.id();
            next.versions=[{versionId,revision:form.revision+1,publishedAt:this.now,contract,document:form.draft!,binding:this.binding(input.serviceId)},...form.versions];
            next.active=versionId;next.installation??=this.id();
          }else{
            const target=form.versions.find(v=>v.versionId===input.versionId);
            if(!target||target.versionId===form.active||target.binding!==this.binding(input.serviceId))fail('CONFLICT');
            next.active=input.versionId;
          }
          next.revision++;next.last=input.idempotencyKey;
          this.state.forms[input.serviceId]=next;
          return this.journey(input.serviceId);
        },
      },
      website:{
        read:async serviceId=>this.website(serviceId),
        facts:async url=>this.pages[url]??fail('NOT_AVAILABLE'),
        style:async()=>({primary:'#1a73e8',headingFont:'Inter'}),
        originEnabled:origin=>this.enabledOrigins?this.enabledOrigins.includes(origin):null,
        siteEnabled:()=>null,
        write:async request=>{
          refuse('website');
          const input=parse<ChangeWebsite>(ChangeWebsite,request),form=this.form(input.serviceId);
          const site=this.state.sites[input.serviceId]??{revision:0,profile:null,site:null,last:null};
          if(input.revision!==site.revision)fail('CONFLICT');
          if(input.action==='save')site.profile=input.profile;
          else{
            if(!site.profile||input.versionId!==form.active||input.installationId!==form.installation||this.journey(input.serviceId).publishedIssues.length||
              site.site?.versionId===form.active&&site.site.origin===site.profile.origin)fail('CONFLICT');
            site.site={id:this.id(),versionId:input.versionId,installationId:input.installationId,origin:site.profile!.origin,loaded:null};
          }
          site.revision++;site.last=input.idempotencyKey;
          this.state.sites[input.serviceId]=site;
          return this.website(input.serviceId);
        },
      },
      notifications:{
        read:async()=>structuredClone(this.state.planner),
        save:async request=>{
          refuse('notifications');
          const input=parse<SaveNotificationPlannerConfig>(SaveNotificationPlannerConfig,request);
          if(input.expectedRevision!==(this.state.planner?.revision??0))fail('CONFLICT');
          this.state.planner={schemaVersion:1,tenantId:input.config.tenantId,revision:input.expectedRevision+1,config:input.config};
          return structuredClone(this.state.planner);
        },
      },
      messages:{
        status:()=>({email:this.connection,sms:this.connection}),
        sender:()=>({email:'bookings@platform.example',sms:'+15005550006'}),
        smsAllowed:number=>number.startsWith('+1')||number.startsWith('+297')||number.startsWith('+31'),
        suppressed:async(_channel,addresses)=>addresses.filter(address=>this.suppressed.has(address)),
        list:async():Promise<OutboundMessage[]>=>[],
        queue:async(messages,from,replyTo)=>{refuse('messages');this.state.outbox.push(...messages.map(message=>({...structuredClone(message),from,replyTo})));},
      },
      notes:{
        list:async()=>structuredClone(this.state.notes),
        save:async note=>{
          const current=this.state.notes.find(n=>n.id===note.id);
          if((current?.revision??0)!==note.revision)fail('CONFLICT');
          const saved:AssistantNote={...note,revision:note.revision+1,source:'assistant',updatedAt:this.now};
          this.state.notes=current?this.state.notes.map(n=>n.id===note.id?saved:n):[...this.state.notes,saved];
          return structuredClone(saved);
        },
        remove:async note=>{
          if(!this.state.notes.some(n=>n.id===note.id&&n.revision===note.revision))fail('CONFLICT');
          this.state.notes=this.state.notes.filter(n=>n.id!==note.id);
        },
      },
    };
  }
  private proof(serviceId:string,start:string,quantity:number,periods:number):CalendarProof{
    const calendar=this.calendarAt(toLocal(start,this.state.settings.timezone).slice(0,10),1),service=calendar.inventory.services.find(s=>s.id===serviceId)??fail('NOT_AVAILABLE');
    const end=new Date(Date.parse(start)+(service.rental?service.rental.periodMinutes*periods:service.durationMinutes)*60000).toISOString();
    const open=this.starts(calendar,serviceId,toLocal(start,calendar.timezone).slice(0,10)).includes(start);
    return {tenantId:calendar.tenantId,serviceId,start,end,quantity,periods,revision:calendar.revision,inventoryRevision:calendar.inventory.revision,timezone:calendar.timezone,
      options:open?[{resourceId:service.resourceId,remaining:service.capacity,occupiedStart:start,occupiedEnd:end}]:[]};
  }

  // ---- Quick ways to fill it in a test ---------------------------------------

  addLocation(name='Main shop',address='1 Main Street'){
    const id=this.id();
    this.state.settings.locations.push({id,name,address,type:'shop',active:true});
    this.state.inventory.locations.push({id,name,active:true});
    return id;
  }
  addCategory(name:string){const id=this.id();this.state.inventory.categories.push({id,name,description:'',active:true});return id;}
  addUnit(over:Partial<InventoryResource>={}){
    const id=this.id();
    this.state.inventory.resources.push({id,name:'Crew 1',active:true,maintenance:false,locationId:null,categoryId:null,kind:'crew',mode:'exclusive',
      capacity:1,turnaroundMinutes:0,vehicle:null,...over});
    return id;
  }
  addService(over:Partial<InventoryService>={}){
    const id=this.id();
    this.state.inventory.services.push({id,name:'Standard clean',description:'',mode:'TIME_SLOT_SERVICE',active:true,price:12000,taxRateBp:0,durationMinutes:120,
      locationId:null,resourceId:null,categoryId:null,capacity:1,turnaroundMinutes:0,addons:[],questions:[],detailing:null,rental:null,...over});
    this.state.inventory=OwnerInventory.parse(this.state.inventory);
    this.state.settings.timezoneLocked=true;
    return id;
  }
  /** Monday to Friday, nine to five, for the business and the given services. */
  openWeekdays(...services:string[]){
    const windows=[1,2,3,4,5].map(weekday=>({weekday,startMinute:toMinute('09:00'),endMinute:toMinute('17:00')}));
    const policy={leadTimeMinutes:60,horizonDays:60,slotIntervalMinutes:60,capacity:1,prepMinutes:0,cleanupMinutes:0,travelMinutes:0};
    this.state.calendar.schedules=[{scope:'business',targetId:null,windows,special:[],policy:null},
      ...services.map(targetId=>({scope:'service' as const,targetId,windows:[],special:[],policy}))];
  }
  addBooking(serviceId:string,start:string,over:Partial<OperationBooking>={}){
    const service=this.state.inventory.services.find(s=>s.id===serviceId)!,id=this.id(),customerId=this.id(),currency=this.state.settings.currency;
    const money=(amount:number)=>({amount,currency});
    const booking:OperationBooking={
      id,reference:'LMN-'+id.slice(-6),revision:0,state:'confirmed',phase:'UPCOMING',actions:start>this.now?['note','cancel','reschedule']:['note'],
      customerId,customer:{name:'Maria Lopez',email:'maria@guest.example',phone:'+13055550111'},serviceId,serviceName:service.name,mode:service.mode,start,
      end:new Date(Date.parse(start)+Math.max(service.durationMinutes,30)*60000).toISOString(),location:'',resourceId:service.resourceId,resourceName:null,category:null,
      quantity:1,answers:[],pricing:{lines:[{label:service.name,amount:service.price,quantity:1,kind:'base'}],subtotal:money(service.price),tax:money(0),
        deposit:money(0),total:money(service.price)} as unknown as OperationBooking['pricing'],
      paymentState:'succeeded',paymentId:this.id(),provider:'staging_mock',paid:service.price,quoteId:this.id(),versionId:this.id(),
      pickupAt:null,returnAt:null,startOdometer:null,endOdometer:null,odometer:null,maintenanceAt:null,maintenanceDue:false,turnaroundUntil:null,
      periods:1,periodMinutes:null,maxPeriods:1,history:[],...over,
    };
    this.state.bookings.push(booking);
    this.state.customers.push({id:booking.customerId,...booking.customer});
    this.operations();
    return booking;
  }
}
