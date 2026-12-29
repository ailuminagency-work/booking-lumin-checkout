import {
  calendarMatches,CalendarDate,inventoryMatches,inventoryScopeError,isTourDateClosure,OperatingSettings,OwnerCalendar,OwnerInventory,OwnerOperations,
  SaveNotificationPlannerConfig,SaveOperatingSettings,SaveOwnerCalendar,SaveOwnerInventory,SaveOwnerOperation,toInventoryService,tourDateClosures,tourDateLimits,
  type AssistantNote,type BusinessType,type CalendarBlock,type CalendarCheck,type CalendarProof,type InventoryResource,type InventoryService,type NotificationPlannerReceipt,
  type OperationAction,type OperationBooking,type OperationLead,type OutboundMessage,
} from '@lumin/contracts';
import {
  ChangeWebsite,compileJourney,decodeAppearance,inspectJourney,inspectJourneyStructure,OwnerJourney,SaveJourney,WebsiteWorkspace,
  type JourneyDocument,type JourneyVersion,type SiteProfile,
} from '@lumin/workflow';
import {bindingOf} from '../binding';
import {canonical} from '../changes';
import {maskContact} from '../text';
import {addDays,dateLabel,durationLabel,instantLabel,localDate,timeLabel,toInstant,toLocal,toMinute,fromMinute} from '../time';
import type {BusinessSnapshot,FormLook,MediaLibrary,OutgoingMessage,PaymentAccount,WebsiteFacts,WritePort} from '../types';

/**
 * A business that lives in memory and follows the same contracts as the real
 * owner functions: revisions, scope rules, required form steps, publication that
 * breaks when prices or hours change. For tests, evaluations and the demo. It
 * is not a second implementation: what only the database enforces is covered by
 * the integration tests against the real modules.
 */
export const uuid=(n:number)=>'b0000000-0000-4000-8000-'+String(n).padStart(12,'0');
/** No two versions of a form have the same id, in whatever business. What is known about a version stays true. */
let published=0;
const fail=(code:string):never=>{throw Object.assign(new Error(code),{code});};
const CHECKOUT='https://checkout.example.test';

interface Form {revision:number;draft:JourneyDocument|null;versions:(JourneyVersion&{binding:string})[];active:string|null;installation:string|null;last:string|null}
interface Site {revision:number;profile:SiteProfile|null;site:{id:string;versionId:string;installationId:string;origin:string;loaded:string|null}|null;last:string|null}
interface State {
  settings:OperatingSettings;inventory:OwnerInventory;calendar:Pick<OwnerCalendar,'revision'|'lastMutationId'|'schedules'|'blocks'>;
  bookings:OperationBooking[];leads:OperationLead[];customers:OwnerOperations['customers'];
  forms:Record<string,Form>;sites:Record<string,Site>;media:MediaLibrary;look:FormLook;planner:NotificationPlannerReceipt|null;accounts:PaymentAccount[];
  notes:AssistantNote[];outbox:(OutgoingMessage&{from:string;replyTo:string|null})[];
  /** The record of all messages, the newest first. */
  sent:OutboundMessage[];
  /** Addresses on which a form has loaded with a connection that has been replaced since. */
  loaded:string[];
}

export class PracticeBusiness {
  state:State;
  /** Set to make every write of that part fail, as a running checkout or a changed revision would. */
  conflicts=new Set<string>();
  answers:Record<string,string>={};facts:{key:string;value:string}[]=[];
  /** Customers in the middle of a checkout. The calendar shows them, and nobody else can take their time. */
  holds:{serviceId:string;resourceId:string|null;start:string;end:string}[]=[];
  /** The proposal that is being applied, for the record of its messages. */
  approving:string|null=null;
  suppressed=new Set<string>();connection:'connected'|'simulated'|'not_connected'='connected';
  /** Set when emails and texts are not connected the same way. */
  connections:Partial<Record<'email'|'sms',PracticeBusiness['connection']>>={};
  pages:Record<string,WebsiteFacts>={};enabledOrigins:string[]|null=null;enabledSites:string[]|null=null;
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
      bookings:[],leads:[],customers:[],forms:{},sites:{},media:{assets:[],covers:[]},look:{tenantId,revision:0,design:null,themes:[]},planner:null,accounts:[],notes:[],outbox:[],sent:[],loaded:[],
    };
  }
  id(){return uuid(this.next++);}
  /** All or nothing, like the approval transaction. */
  async transaction<T>(work:(port:WritePort)=>Promise<T>):Promise<T>{
    const before=structuredClone(this.state);
    try{return await work(this.port());}catch(error){this.state=before;throw error;}
  }

  private loadedOrigins=():string[]=>[...new Set([...this.state.loaded,...Object.values(this.state.sites).flatMap(({site})=>site?.loaded?[site.origin]:[])])];
  private binding(serviceId:string):string{return bindingOf(this.calendarAt(null,1),serviceId);}
  private calendarAt(date:string|null,days:1|7):OwnerCalendar{
    const {inventory,calendar,settings}=this.state,day=date??localDate(this.now,settings.timezone);
    CalendarDate.parse(day);
    const from=toInstant(day+'T00:00',settings.timezone)??day+'T00:00:00.000Z',to=toInstant(addDays(day,days)+'T00:00',settings.timezone)??addDays(day,days)+'T00:00:00.000Z';
    return OwnerCalendar.parse(structuredClone({
      tenantId:settings.tenantId,timezone:settings.timezone,inventory,...calendar,defaults:settings.defaults&&{...settings.defaults},
      date:day,days,now:this.now,events:this.events().filter(event=>event.start<to&&event.end>from),
    }));
  }
  /** As the database shows them: a booking from its start to its end, and its unit for as long as it is taken. */
  private events():OwnerCalendar['events']{
    const {bookings,inventory,calendar}=this.state,at=(time:string,minutes:number)=>new Date(Date.parse(time)+minutes*60000).toISOString();
    return [...bookings.filter(b=>b.state==='confirmed').map(b=>({...b,kind:'confirmed' as const,prefix:'booking:'})),
      ...this.holds.map((hold,index)=>({...hold,id:uuid(900+index),quantity:1,mode:'',kind:'held' as const,prefix:'hold:'}))].flatMap(b=>{
      const service=inventory.services.find(s=>s.id===b.serviceId)!,unit=inventory.resources.find(r=>r.id===b.resourceId),policy=calendar.schedules.find(s=>s.targetId===b.serviceId)?.policy;
      const shared={serviceId:b.serviceId,bookingId:b.id,quantity:b.mode==='SCHEDULED_CAPACITY'?b.quantity:1},travel=policy?.travelMinutes??0;
      return [{...shared,id:b.prefix+b.id,kind:b.kind,start:b.start,end:b.end,resourceId:null,label:service.name},...(unit?[{...shared,id:'allocation:'+b.id,
        kind:b.kind==='held'?b.kind:'assignment' as const,resourceId:unit.id,label:unit.name,start:at(b.start,-(policy?.prepMinutes??0)-travel),
        end:at(b.end,(policy?.cleanupMinutes??0)+travel+Math.max(service.turnaroundMinutes,unit.turnaroundMinutes))}]:[])];
    });
  }
  /** Start times a customer would be offered on one day: the hours of the service or the business in steps, and `room` for each. */
  private departures(calendar:OwnerCalendar,{serviceId,date,quantity,periods}:Omit<CalendarCheck,'start'|'resourceId'>&{date:string}):CalendarProof[]{
    const own=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===serviceId),weekday=new Date(date+'T00:00:00Z').getUTCDay(),every=own?.policy?.slotIntervalMinutes;
    const grid=own?.windows.length||own?.special.some(w=>w.date===date)?own:calendar.schedules.find(s=>s.scope==='business');
    const span=grid?.special.find(w=>w.date===date)??grid?.windows.find(w=>w.weekday===weekday);
    return !span||!every?[]:Array.from({length:Math.ceil((span.endMinute-span.startMinute)/every)},(_,n)=>span.startMinute+n*every).flatMap(minute=>{
      const start=toInstant(date+'T'+fromMinute(minute),calendar.timezone),proof=start?this.room(calendar,{serviceId,start,quantity,periods,resourceId:null}).proof:null;
      return proof?.options.length?[proof]:[];
    });
  }
  /** Bookings whose actions a test has fixed, and what each customer was sold. */
  private fixed=new Set<string>();private sold=new Map<string,string>();
  private offer(serviceId:string){const s=this.state.inventory.services.find(item=>item.id===serviceId);return canonical([s?.name,s?.price,s?.taxRateBp,s?.addons]);}
  /** What a seasonal price takes off on a day, with the version of the form a customer has booked with. */
  private discount(serviceId:string,versionId:string|null|undefined,day:string):number{
    const price=this.state.inventory.services.find(item=>item.id===serviceId)?.price??0,season=this.state.forms[serviceId]?.versions.find(version=>version.versionId===versionId)?.document.promotion;
    return !season?.enabled||day<season.startsOn||day>season.endsOn?0:season.kind==='fixed'?season.value:Math.round(price*season.value/10000);
  }
  /** What can be done with a booking follows from its phase and the clock, as in owner-operations.ts. */
  private today():OperationBooking[]{
    const {inventory,bookings}=this.state,now=this.now,open=bookings.filter(b=>b.state==='confirmed'&&b.resourceId);
    const isOut=(b:OperationBooking)=>b.phase==='IN_USE'||b.phase==='CHECKED_IN'&&b.mode==='DATE_RANGE_RESOURCE';
    return bookings.map(b=>{
      const unit=inventory.resources.find(r=>r.id===b.resourceId),service=inventory.services.find(s=>s.id===b.serviceId),begun=b.start<=now,odometer=unit?.vehicle?.odometer??null;
      if(this.fixed.has(b.id))return {...b,odometer};
      const first:Partial<Record<string,OperationAction[]>>={TIME_SLOT_SERVICE:['dispatch','arrive'],SCHEDULED_CAPACITY:['checkIn'],EXCLUSIVE_RESOURCE_SLOT:['checkIn'],
        CONFIGURABLE_PACKAGE:[b.answers.some(a=>a.value==='Mobile')?'dispatch':'arrive'],DATE_RANGE_RESOURCE:now<b.end&&unit?.active&&!unit.maintenance?[unit.vehicle?'pickup':'checkIn']:[]};
      const later:Partial<Record<string,OperationAction[]>>={DISPATCHED:['arrive','start'],ARRIVED:['start'],IN_SERVICE:['complete'],CHECKED_IN:['complete'],IN_USE:['return']};
      const early:OperationAction[]=['cancel',...(service?.active&&service.mode===b.mode?['reschedule' as const,...(service.rental&&b.periods<service.rental.maxPeriods?['extend' as const]:[])]:[])];
      const upcoming=b.state==='confirmed'&&b.phase==='UPCOMING',blocker=upcoming&&begun?open.find(r=>r.resourceId===b.resourceId&&r.start<b.start&&isOut(r)):undefined;
      const next=isOut(b)?open.filter(o=>o.resourceId===b.resourceId&&o.phase==='UPCOMING'&&o.start>b.start).sort((x,y)=>x.start.localeCompare(y.start))[0]:undefined;
      return {...b,odometer,...(blocker?{blockedBy:blocker.reference}:{}),...(next?{nextReference:next.reference}:{}),
        actions:['note',...(b.state!=='confirmed'?[]:blocker?['cancel' as const,'reschedule' as const]:!upcoming?later[b.phase]??[]:begun?first[b.mode]??[]:early)]};
    });
  }
  private operations(receipt:{idempotencyKey:string;objectId:string;revision:number;action:string}|null=null):OwnerOperations{
    const {settings,inventory,leads,customers,sites}=this.state;
    return OwnerOperations.parse(structuredClone({tenantId:settings.tenantId,timezone:settings.timezone,now:this.now,bookings:this.today(),leads,customers,
      services:inventory.services.map(s=>({id:s.id,name:s.name,active:s.active,website:sites[s.id]?.site?.origin??null})),receipt:receipt&&{...receipt,digest:'0'.repeat(64)}}));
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
    const older=!!installed&&(installed.versionId!==form.active||installed.origin!==site?.profile?.origin),age=installed?.loaded?Date.parse(this.now)-Date.parse(installed.loaded):Infinity;
    const issues=journey.publishedIssues.length||!older?journey.publishedIssues:['Connect the published version again.'];
    return WebsiteWorkspace.parse(structuredClone({
      tenantId:journey.tenantId,serviceId,revision:site?.revision??0,lastMutationId:site?.last??null,profile:site?.profile??null,
      installation:installed&&{siteId:installed.id,installationId:installed.installationId,versionId:installed.versionId,origin:installed.origin,compatibility:1},
      // As the server judges it: a visit only counts for fifteen minutes, and only while nothing is wrong.
      health:!installed?'UNKNOWN':journey.publishedIssues.length?'BROKEN':older?'UPDATE_REQUIRED':age>=0&&age<=900000?'HEALTHY':'UNKNOWN',issues,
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
            const old=next.locations.find(l=>l.id===id),{services,resources}=this.state.inventory;
            if(input.location.id&&!old)fail('NOT_AVAILABLE');
            // Like the triggers on the table: not off while something active uses it, no new address while customers are expected there.
            if(old&&!location.active&&[...services,...resources].some(item=>item.active&&item.locationId===id))fail('CONFLICT');
            if(old&&(old.address!==location.address||old.type!==location.type)&&this.state.bookings.some(b=>b.state==='confirmed'&&b.end>this.now&&
              [...services.filter(s=>s.id===b.serviceId),...resources.filter(r=>r.id===b.resourceId)].some(item=>item.locationId===id)))fail('CONFLICT');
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
          if(input.action!=='category')this.state.settings.timezoneLocked=true;
          return structuredClone(saved);
        },
      },
      calendar:{
        read:async(date,days)=>this.calendarAt(date,days),
        check:async query=>this.room({...this.calendarAt(null,1),events:this.events()},query).proof,
        departures:(calendar,query)=>this.departures(calendar,query),
        obstacle:(calendar,query)=>this.room(calendar,query).why,
        write:async request=>{
          refuse('calendar');
          const input=parse<SaveOwnerCalendar>(SaveOwnerCalendar,request),current=this.calendarAt(null,1),state=this.state.calendar;
          if(input.revision!==current.revision||input.inventoryRevision!==current.inventory.revision||input.timezone!==current.timezone)fail('CONFLICT');
          const closed=(block:Omit<CalendarBlock,'id'>)=>{
            const hit=this.state.bookings.some(b=>b.state==='confirmed'&&b.start<block.end&&b.end>block.start&&
              (block.scope==='business'||block.targetId===b.serviceId||block.targetId===b.resourceId));
            return hit?fail('CONFLICT'):{...block,id:this.id()};
          };
          if(input.action==='schedule'){
            // Like the server: the two closures around the package dates are replaced together, or nothing is changed.
            const {previous,next}=input.tourDates??{previous:null,next:null},target=input.schedule.targetId!;
            if(input.tourDates){
              const service=current.inventory.services.find(s=>s.id===target),prior=tourDateLimits(state.blocks,target).map(b=>b.id);
              if(!service||next&&service.mode!=='SCHEDULED_CAPACITY'&&service.mode!=='EXCLUSIVE_RESOURCE_SLOT')fail('INVALID_REQUEST');
              if(prior.join()!==(previous??[]).join())fail('CONFLICT');
              if(next&&([next.start,next.end].some(time=>!toLocal(time,current.timezone).endsWith('T00:00'))||
                Date.parse(next.end)-Date.parse(next.start)<service!.durationMinutes*60000))fail('INVALID_REQUEST');
              const added=next?tourDateClosures(target,next).map(closed):[];
              state.blocks=[...state.blocks.filter(b=>!prior.includes(b.id)),...added];
              state.revision+=prior.length+added.length;
            }
            state.schedules=[...state.schedules.filter(s=>s.scope!==input.schedule.scope||s.targetId!==input.schedule.targetId),input.schedule];
          }else if(input.action==='block')state.blocks=[...state.blocks,closed(input.block)];
          else{
            const block=state.blocks.find(b=>b.id===input.blockId)??fail('NOT_AVAILABLE');
            if(isTourDateClosure(block))fail('INVALID_REQUEST');
            state.blocks=state.blocks.filter(b=>b!==block);
          }
          state.revision++;state.lastMutationId=input.idempotencyKey;
          this.state.settings.timezoneLocked=true;
          const saved=this.calendarAt(null,1);
          if(!calendarMatches(saved,input))fail('INTERNAL_ERROR');
          return saved;
        },
      },
      operations:{
        read:async()=>this.operations(),
        preview:async input=>{
          const b=this.today().find(item=>item.id===input.bookingId),{settings:{timezone,tenantId},inventory}=this.state;
          if(!b||b.revision!==input.revision||!b.actions.includes(input.action))return fail('CONFLICT');
          const service=inventory.services.find(s=>s.id===b.serviceId)!,periods=input.periods??b.periods,extending=input.action==='extend';
          if(extending&&(periods<=b.periods||periods>b.maxPeriods))return fail('INVALID_REQUEST');
          // Like the server: what a new customer could book on that day, without this booking. A longer rental keeps its start and its unit.
          const others={...this.calendarAt(null,1),events:this.events().filter(event=>event.bookingId!==b.id)};
          const options=this.departures(others,{serviceId:service.id,date:input.date??localDate(b.start,timezone),quantity:b.quantity,periods}).flatMap(({start,end,options:free})=>
            free.flatMap(({remaining:_,...place})=>(start===b.start&&place.resourceId===b.resourceId)!==extending?[]
              :[{start,end,...place,resourceName:inventory.resources.find(r=>r.id===place.resourceId)?.name??null}]));
          const due=extending?service.price*(periods-b.periods):0,off=(day:string)=>this.discount(b.serviceId,b.versionId,day);
          const issue=!options.length||b.paymentState!=='succeeded'?'CONFLICT' as const:due?'PAYMENT_REQUIRED' as const
            :this.sold.get(b.id)!==this.offer(service.id)||off(input.date??localDate(b.start,timezone))!==off(localDate(b.start,timezone))?'PRICE_CHANGED' as const:null;
          return {tenantId,bookingId:b.id,revision:b.revision,currency:b.pricing.total.currency,due:issue==='PAYMENT_REQUIRED'?due:0,options:issue?[]:options,issue};
        },
        write:async request=>{
          refuse('operations');
          const input=parse<SaveOwnerOperation>(SaveOwnerOperation,request);
          if(input.action==='createLead'){
            if(!this.state.inventory.services.some(s=>s.id===input.serviceId&&s.active))fail('INVALID_REQUEST');
            const id=this.id();
            this.state.leads=[{id,revision:0,name:input.name,email:input.email.toLowerCase(),phone:input.phone??null,serviceId:input.serviceId,
              requestedDate:input.requestedDate??null,notes:input.notes??null,state:'NEW',createdAt:this.now,bookingId:null,customerId:null},...this.state.leads];
            return this.operations({idempotencyKey:input.idempotencyKey,objectId:id,revision:0,action:input.action});
          }
          if('leadId' in input){
            const lead=this.state.leads.find(l=>l.id===input.leadId);
            if(!lead||lead.revision!==input.revision||!['NEW','CONTACTED'].includes(lead.state)||input.action==='contactLead'&&lead.state!=='NEW')return fail('CONFLICT');
            lead.revision++;
            lead.state=input.action==='contactLead'?'CONTACTED':input.action==='closeLead'?'CLOSED':'CONVERTED';
            if(input.action==='convertLead'){
              const booking=this.state.bookings.find(b=>b.id===input.bookingId&&['confirmed','completed'].includes(b.state)&&b.serviceId===lead.serviceId&&b.customer.email.toLowerCase()===lead.email);
              if(!booking||this.state.leads.some(l=>l.bookingId===input.bookingId))return fail('CONFLICT');
              lead.bookingId=booking.id;lead.customerId=booking.customerId;
            }
            return this.operations({idempotencyKey:input.idempotencyKey,objectId:lead.id,revision:lead.revision,action:input.action});
          }
          const b=this.state.bookings.find(item=>item.id===input.bookingId),shown=this.today().find(item=>item.id===input.bookingId),unit=this.state.inventory.resources.find(r=>r.id===b?.resourceId);
          if(!b||!shown||b.revision!==input.revision||!shown.actions.includes(input.action))return fail('CONFLICT');
          b.revision++;
          const place=(start:string,end:string,resource:string|null)=>({start,end,resource});
          b.history=[...b.history,{at:this.now,action:input.action,note:'note' in input?input.note??null:null,
            ...('option' in input?{previous:place(b.start,b.end,b.resourceName),next:place(input.option.start,input.option.end,input.option.resourceName)}:{})}];
          if(input.action!=='note')this.fixed.delete(b.id);
          if('option' in input)Object.assign(b,{start:input.option.start,end:input.option.end,resourceId:input.option.resourceId,resourceName:input.option.resourceName},
            input.action==='extend'?{periods:input.periods}:{});
          if(input.action==='pickup')Object.assign(b,{pickupAt:input.at,startOdometer:input.odometer,maintenanceAt:input.maintenanceAt??b.maintenanceAt});
          if(input.action==='return'){
            const maintenanceDue=b.maintenanceAt!==null&&input.odometer>=b.maintenanceAt;
            Object.assign(b,{returnAt:input.at,endOdometer:input.odometer,maintenanceDue});
            // A return is also a change of the unit: the reading, and out of service when its maintenance is due.
            if(unit?.vehicle){unit.vehicle.odometer=input.odometer;if(maintenanceDue)Object.assign(unit,{active:false,maintenance:true});}
            Object.assign(this.state.inventory,{revision:this.state.inventory.revision+1,lastMutationId:'vehicle-return-'+b.id,lastObjectId:b.resourceId});
          }
          const phase={cancel:'CANCELLED',arrive:'ARRIVED',dispatch:'DISPATCHED',start:'IN_SERVICE',checkIn:'CHECKED_IN',complete:'COMPLETED',pickup:'IN_USE',return:'RETURNED'} as const;
          if(input.action in phase)b.phase=phase[input.action as keyof typeof phase];
          if(input.action==='cancel'){b.state='cancelled';b.actions=['note'];}
          if(input.action==='complete'||input.action==='return'){b.state='completed';b.actions=['note'];}
          return this.operations({idempotencyKey:input.idempotencyKey,objectId:b.id,revision:b.revision,action:input.action});
        },
      },
      snapshot:{read:async():Promise<BusinessSnapshot>=>({answers:{...this.answers},facts:structuredClone(this.facts),
        forms:Object.entries(this.state.forms).map(([serviceId,form])=>{
          const active=form.versions.find(v=>v.versionId===form.active),site=this.state.sites[serviceId];
          return {serviceId,versionId:form.active,draftIsLive:!!active&&canonical(active.document)===canonical(form.draft),
            current:!!active&&active.binding===this.binding(serviceId),origin:site?.profile?.origin??null,
            site:site?.site?{id:site.site.id,origin:site.site.origin,current:site.site.versionId===form.active,lastLoadedAt:site.site.loaded}:null};
        }),loadedOrigins:this.loadedOrigins()})},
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
            const versionId=uuid(9e11+ ++published);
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
        siteEnabled:site=>this.enabledSites?this.enabledSites.includes(site):null,
        write:async request=>{
          refuse('website');
          const input=parse<ChangeWebsite>(ChangeWebsite,request),form=this.form(input.serviceId);
          const site=this.state.sites[input.serviceId]??{revision:0,profile:null,site:null,last:null};
          if(input.revision!==site.revision)fail('CONFLICT');
          if(input.action==='save')site.profile=input.profile;
          else{
            if(!site.profile||input.versionId!==form.active||input.installationId!==form.installation||this.journey(input.serviceId).publishedIssues.length||
              site.site?.versionId===form.active&&site.site.origin===site.profile.origin)fail('CONFLICT');
            this.state.loaded=this.loadedOrigins();
            site.site={id:this.id(),versionId:input.versionId,installationId:input.installationId,origin:site.profile!.origin,loaded:null};
          }
          site.revision++;site.last=input.idempotencyKey;
          this.state.sites[input.serviceId]=site;
          return this.website(input.serviceId);
        },
      },
      notifications:{
        // The database opens the settings only while they have the time zone of the business.
        read:async()=>this.state.planner&&this.state.planner.config.timezone!==this.state.settings.timezone?fail('NOT_AVAILABLE'):structuredClone(this.state.planner),
        save:async request=>{
          refuse('notifications');
          const input=parse<SaveNotificationPlannerConfig>(SaveNotificationPlannerConfig,request);
          if(input.config.tenantId!==this.state.settings.tenantId||input.config.timezone!==this.state.settings.timezone)fail('INVALID_REQUEST');
          if(input.expectedRevision!==(this.state.planner?.revision??0))fail('CONFLICT');
          this.state.planner={schemaVersion:1,tenantId:input.config.tenantId,revision:input.expectedRevision+1,config:input.config};
          return structuredClone(this.state.planner);
        },
      },
      messages:{
        status:()=>({email:this.connection,sms:this.connection,...this.connections}),
        sender:()=>({email:'bookings@platform.example',sms:'+15005550006'}),
        smsAllowed:number=>number.startsWith('+1')||number.startsWith('+297')||number.startsWith('+31'),
        suppressed:async(_channel,addresses)=>addresses.filter(address=>this.suppressed.has(address)),
        left:async(_channel,addresses)=>({business:200-this.state.outbox.length,people:addresses.map(address=>5-this.state.outbox.filter(message=>message.address===address).length)}),
        list:async({bookingId,limit})=>structuredClone(this.state.sent.filter(message=>!bookingId||message.bookingId===bookingId).slice(0,limit)),
        queue:async(messages,from,replyTo)=>{
          refuse('messages');
          this.state.outbox.push(...messages.map(message=>({...structuredClone(message),from,replyTo})));
          for(const {channel,name,address,bookingId,leadId,subject,body,sendBefore} of messages)this.state.sent.unshift({id:uuid(900000+this.state.sent.length),proposalId:this.approving,
            bookingId,leadId,automatic:null,channel,recipient:{name,addressHint:maskContact(address)},subject,body,status:'queued',problem:null,createdAt:this.now,sendBefore,sentAt:null});
        },
      },
      media:{
        read:async()=>structuredClone(this.state.media),
        // Like the server: compared once more under a lock, and an outline of a trip gets no cover.
        write:async({serviceId,assetId,expectedAssetId})=>{
          refuse('media');
          const {assets,covers}=this.state.media,service=this.state.inventory.services.find(s=>s.id===serviceId);
          if(!service||assetId&&(service.mode==='RESERVATION_GROUP'||!assets.some(a=>a.id===assetId)))fail('NOT_AVAILABLE');
          if((covers.find(c=>c.serviceId===serviceId)?.assetId??null)!==expectedAssetId)fail('CONFLICT');
          this.state.media.covers=[...covers.filter(c=>c.serviceId!==serviceId),...(assetId?[{serviceId,assetId}]:[])];
          return structuredClone(this.state.media);
        },
      },
      payments:{read:async()=>{refuse('payments');return structuredClone(this.state.accounts);}},
      appearance:{
        read:async()=>structuredClone(this.state.look),
        // Like the database: one number guards the look and the themes, and what the page could not read is never saved.
        write:async({revision,design,name})=>{
          refuse('appearance');
          const {look}=this.state,read=decodeAppearance(design);
          if(!read||name!==null&&read.logoId!==undefined||name!==null&&look.themes.filter(theme=>theme.name!==name).length>=24)fail('INVALID_REQUEST');
          if(revision!==look.revision)fail('CONFLICT');
          this.state.look={...look,revision:revision+1,...(name===null?{design}:{themes:[...look.themes.filter(theme=>theme.name!==name),{name,design}].sort((a,b)=>a.name<b.name?-1:1)})};
          return structuredClone(this.state.look);
        },
      },
      notes:{
        list:async()=>structuredClone(this.state.notes),
        save:async note=>{
          const current=this.state.notes.find(n=>n.id===note.id);
          if((current?.revision??0)!==note.revision)fail('CONFLICT');
          const saved:AssistantNote={...note,revision:note.revision+1,source:current?.source??'assistant',updatedAt:this.now};
          this.state.notes=[saved,...this.state.notes.filter(n=>n.id!==note.id)];
          return structuredClone(saved);
        },
        remove:async note=>{
          if(!this.state.notes.some(n=>n.id===note.id&&n.revision===note.revision))fail('CONFLICT');
          this.state.notes=this.state.notes.filter(n=>n.id!==note.id);
        },
      },
    };
  }
  private wholes=new Map<string,boolean>();
  /** Hours that begin or end at a time that the clock skips or shows twice on that day do not count. */
  private whole(date:string,{startMinute,endMinute}:{startMinute:number;endMinute:number},zone:string):boolean{
    const key=[date,startMinute,endMinute,zone].join(' '),known=this.wholes.get(key);
    if(known!==undefined)return known;
    const exact=[startMinute,endMinute].every(minute=>!!toInstant(minute===1440?addDays(date,1)+'T00:00':date+'T'+fromMinute(minute),zone));
    this.wholes.set(key,exact);
    return exact;
  }
  /**
   * Every rule of `prove` in calendar-allocation.ts for one moment, in fewer
   * words: who can still take it, or what is in the way.
   */
  private room(calendar:OwnerCalendar,{serviceId,start,quantity,periods,resourceId}:CalendarCheck):{proof:CalendarProof;why:string|null}{
    const {inventory,timezone,schedules,now}=calendar,service=inventory.services.find(s=>s.id===serviceId)??fail('NOT_AVAILABLE'),{rental}=service,name='"'+service.name+'"';
    const at=(time:string,minutes:number)=>new Date(Date.parse(time)+minutes*60000).toISOString(),end=at(start,rental?rental.periodMinutes*periods:service.durationMinutes);
    const proof:CalendarProof={tenantId:calendar.tenantId,serviceId,start,end,quantity,periods,revision:calendar.revision,inventoryRevision:inventory.revision,timezone,options:[]};
    const no=(why:string)=>({proof,why}),schedule=(scope:string,id:string|null)=>schedules.find(s=>s.scope===scope&&s.targetId===id);
    const shop=schedule('business',null),own=schedule('service',serviceId),policy=own?.policy;
    if(!shop)return no('The business has no opening hours yet.');
    if(!own||!policy)return no(name+' has no booking hours yet.');
    if(!service.active)return no(name+' is switched off.');
    if(rental&&(periods<rental.minPeriods||periods>rental.maxPeriods))return no('This is too short or too long for a rental.');
    if(quantity>service.capacity)return no('One booking can have at most '+service.capacity+' guests.');
    if(!toInstant(toLocal(end,timezone),timezone))return no('The clock changes then. Bookings cannot begin or end during the change.');
    // Null is closed, undefined follows the business.
    const hours=(s:typeof shop,date:string)=>s.special.find(w=>w.date===date)??s.windows.find(w=>w.weekday===new Date(date+'T00:00:00Z').getUTCDay())??
      (s.scope==='business'||s.windows.length?null:undefined);
    const local=toLocal(start,timezone),day=local.slice(0,10),minute=toMinute(local.slice(11)),grid=hours(own,day)===undefined?hours(shop,day):hours(own,day);
    if(!grid||minute<grid.startMinute||minute>=grid.endMinute)return no('The business or this service is not open then.');
    if((minute-grid.startMinute)%policy.slotIntervalMinutes)return no('Start times are every '+durationLabel(policy.slotIntervalMinutes)+' from '+timeLabel(grid.startMinute)+'.');
    if(start<at(now,policy.leadTimeMinutes))return no('Bookings need '+durationLabel(policy.leadTimeMinutes)+' notice.');
    if(start>at(now,policy.horizonDays*1440))return no('Bookings are possible up to '+policy.horizonDays+' days ahead.');
    const open=(s:typeof shop,from:string,to:string)=>{
      const [first,last]=[toLocal(from,timezone),toLocal(to,timezone)],a=toMinute(first.slice(11)),b=toMinute(last.slice(11)),until=last.slice(0,10);
      const within=(date:string,x:number,y:number)=>{const span=hours(s,date);return span===undefined||!!span&&x>=span.startMinute&&y<=span.endMinute&&this.whole(date,span,timezone);};
      if(rental)return within(first.slice(0,10),a,a+1)&&within(until,b,b);
      for(let date=first.slice(0,10);date<=until;date=addDays(date,1))
        if((date<until||b>0)&&!within(date,date===first.slice(0,10)?a:0,date===until?b:1440))return false;
      return true;
    };
    const linked=service.resourceId||service.categoryId,units=linked?inventory.resources.filter(r=>(r.id===service.resourceId||!!service.categoryId&&r.categoryId===service.categoryId)&&
      (!resourceId||r.id===resourceId)):[null];
    let why=name+' has no unit yet.';
    for(const unit of units){
      if(unit&&(!unit.active||unit.maintenance)){why='"'+unit.name+'" is '+(unit.active?'in maintenance.':'switched off.');continue;}
      const from=at(start,-policy.prepMinutes-policy.travelMinutes),to=at(end,policy.cleanupMinutes+policy.travelMinutes+Math.max(service.turnaroundMinutes,unit?.turnaroundMinutes??0));
      if(from<now){why='It is too late for this time. The time before it is needed for preparation and travel.';continue;}
      const shut=[shop,own,schedule('resource',unit?.id??'none')].find(s=>s&&!open(s,rental?start:from,rental?end:to));
      if(shut){
        const days=[toLocal(from,timezone),toLocal(to,timezone)].map(time=>time.slice(0,10)) as [string,string];
        why=Array.from({length:32},(_,index)=>addDays(days[0],index)).some(date=>date<=days[1]&&!!hours(shut,date)&&!this.whole(date,hours(shut,date)!,timezone))
          ?'The clock changes then. Opening hours cannot begin or end during the change.':!rental?'With the time around it, it does not fit into the opening hours.'
          :open(shut,start,start)?'It would come back on '+instantLabel(end,timezone)+'. It is closed then.':'The business or this service is not open then.';
        continue;
      }
      const block=calendar.blocks.find(b=>(b.scope==='business'||b.targetId===serviceId||b.targetId===unit?.id)&&b.start<to&&b.end>from);
      if(block){
        const [before,after]=isTourDateClosure(block)?tourDateLimits(calendar.blocks,serviceId):[];
        why=before&&after?name+' can only be booked for '+dateLabel(localDate(before.end,timezone))+' to '+dateLabel(addDays(localDate(after.start,timezone),-1))+
          '. The whole trip has to fit between these dates.':'Closed: '+block.label+'.';
        continue;
      }
      // A booking keeps the time around it. The event of its unit has it already.
      const busy=(id:string|null)=>calendar.events.filter(event=>{
        if(!['confirmed','held','assignment'].includes(event.kind)||event.resourceId!==id||!id&&event.serviceId!==serviceId)return false;
        const taken=id?event:calendar.events.find(other=>other.resourceId&&other.bookingId===event.bookingId)??{start:at(event.start,-policy.prepMinutes-policy.travelMinutes),
          end:at(event.end,policy.cleanupMinutes+policy.travelMinutes+Math.max(service.turnaroundMinutes,...units.map(r=>r?.turnaroundMinutes??0)))};
        return taken.start<to&&taken.end>from;
      }).reduce((sum,event)=>sum+event.quantity,0);
      const shared=service.mode==='SCHEDULED_CAPACITY',most=rental?Infinity:(shared?Math.min(policy.capacity,service.capacity):policy.capacity)-busy(null);
      const free=unit?unit.capacity-busy(unit.id):Infinity,left=Math.min(most,free);
      if(left<(shared?quantity:1)){why=left>0?'Only '+left+' places are left.':resourceId&&free<1?'"'+unit!.name+'" is busy then.':'It is fully booked then.';continue;}
      proof.options.push({resourceId:unit?.id??null,remaining:left,occupiedStart:from,occupiedEnd:to});
    }
    return proof.options.length?{proof,why:null}:no(why);
  }

  // ---- Quick ways to fill it in a test ---------------------------------------

  addLocation(name='Main shop',address='1 Main Street',type:OperatingSettings['locations'][number]['type']='shop'){
    const id=this.id();
    this.state.settings.locations.push({id,name,address,type,active:true});
    this.state.inventory.locations.push({id,name,active:true});
    return id;
  }
  /** Puts a picture into the media library, like the owner does it in the Portal. */
  addPicture(altText:string|null,over:Partial<MediaLibrary['assets'][number]>={}){
    const id=over.id??this.id();
    this.state.media.assets.unshift({mimeType:'image/webp',bytes:80000,altText,createdAt:this.now,updatedAt:this.now,...over,id});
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
    const money=(amount:number)=>({amount,currency}),live=this.state.forms[serviceId]?.active,off=this.discount(serviceId,live,localDate(start,this.state.settings.timezone)),cost=service.price-off;
    const booking:OperationBooking={
      id,reference:'LMN-'+id.slice(-6),revision:0,state:'confirmed',phase:'UPCOMING',actions:start>this.now?['note','cancel','reschedule']:['note'],
      customerId,customer:{name:'Maria Lopez',email:'maria@guest.example',phone:'+13055550111'},serviceId,serviceName:service.name,mode:service.mode,start,
      end:new Date(Date.parse(start)+Math.max(service.durationMinutes,30)*60000).toISOString(),location:'',resourceId:service.resourceId,resourceName:null,category:null,
      quantity:1,answers:[],pricing:{lines:[{code:'base',label:service.name,amount:money(service.price),quantity:1},...(off?[{code:'promotion',label:'Seasonal discount',amount:money(-off),quantity:1}]:[])],
        subtotal:money(cost),tax:money(0),deposit:money(0),total:money(cost)},
      paymentState:'succeeded',paymentId:this.id(),provider:'staging_mock',paid:cost,quoteId:this.id(),versionId:[this.id()].map(id=>live??id)[0]!,
      pickupAt:null,returnAt:null,startOdometer:null,endOdometer:null,odometer:null,maintenanceAt:null,maintenanceDue:false,turnaroundUntil:null,
      periods:1,periodMinutes:null,maxPeriods:1,history:[],...over,
    };
    this.state.bookings.push(booking);
    this.sold.set(id,this.offer(serviceId));
    if(over.actions)this.fixed.add(id);
    this.state.customers.push({id:booking.customerId,...booking.customer});
    this.operations();
    return booking;
  }
}
