import {z} from 'zod';
import {
  BusinessTimezone,BusinessType,CurrencyCode,InventoryService,InventoryServiceMode,OwnerCalendar,TenantId,
  SeasonalPromotion,canPromotePrice,inventoryScopeError,toInventoryService,type CalendarSchedule,type InventoryResource,type Service,
} from '@lumin/contracts';
import {WorkflowConfig,type Answers} from './types';
import {evaluate} from './conditions';
import {createWorkflowEngine} from './engine';
import {validCustomerFieldText} from './paidCustomerFieldPublication';

const uuid=TenantId.transform(value=>value.toLowerCase());
const text=z.string().trim().min(1).max(200).refine(validCustomerFieldText);
const kind=z.enum([
  'service','package','vehicle','location','mobile_address','pickup_location','pickup_date','pickup_time',
  'return_date','return_time','category','date','time','guests','catalog','availability','resource',
  'addons','driver','quote','hold','name','email','phone','question','note','review','payment','confirmation',
]);
const condition=z.discriminatedUnion('field',[
  z.object({field:z.literal('location'),op:z.literal('eq'),value:z.enum(['mobile','shop'])}).strict(),
  z.object({field:z.literal('category'),op:z.literal('eq'),value:uuid}).strict(),
  z.object({field:z.literal('guests'),op:z.literal('gt'),value:z.number().int().min(1).max(99999)}).strict(),
]);
const row=z.object({
  id:z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),kind,label:text,required:z.boolean(),condition:condition.nullable(),
}).strict();
type Kind=z.infer<typeof kind>;
const custom=(s:{kind:string})=>s.kind==='question'||s.kind==='note';
function identified(s:z.infer<typeof row>){
  if(custom(s))return /^custom_[0-9a-f]{12}$/.test(s.id)&&(s.kind!=='note'||!s.required);
  return s.kind==='catalog'?/^catalog_[a-z][a-z0-9_-]{0,39}$/.test(s.id):s.id===s.kind;
}

export const JourneyStep=row.refine(identified,'Check the step identifier and required setting.');
export type JourneyStep=z.infer<typeof JourneyStep>;
// Presentation only. A proposal can choose how to display the existing rows,
// never supply fields, transitions, prices or an alternative execution order.
export const JourneyArrangement=z.strictObject({
  layout:z.enum(['single','guided','compact']),
  hideAddons:z.boolean().optional(),
  splitCheckout:z.boolean().optional(),
  separateQuestions:z.boolean().optional(),
}).refine(a=>a.layout!=='single'||(!a.splitCheckout&&!a.separateQuestions),
  'A single card cannot also split out a separate screen.');
export type JourneyArrangement=z.infer<typeof JourneyArrangement>;

/** Group a visible path, preserving order and every operation. Confirmation
 * belongs to the verified outcome. A missing layout keeps the legacy path. */
export function journeyScreens<T extends Pick<JourneyStep,'kind'|'required'>>(steps:readonly T[],a?:JourneyArrangement):T[][]{
  if(!a)return steps.map(s=>[s]);
  const groups:T[][]=[];
  let previous='';
  for(const step of steps){
    const k=step.kind;
    if(k==='confirmation'||(a.hideAddons&&k==='addons'&&!step.required))continue;
    let group='card';
    if(a.layout!=='single'){
      if(k==='payment'||k==='review')group=a.splitCheckout||a.layout==='guided'?'checkout':'details';
      else if(k==='note'||k==='question')group=a.separateQuestions?'questions':'details';
      else if(k==='name'||k==='email'||k==='phone')group='details';
      else if(a.layout==='compact')group='selection';
      else if(['availability','date','time','pickup_date','pickup_time','return_date','return_time','resource','guests'].includes(k))group='schedule';
      else if(k==='quote'||k==='hold')group=previous||'selection';
      else group='selection';
    }
    if(group!==previous)groups.push([]);
    groups[groups.length-1]!.push(step);
    previous=group;
  }
  // The service already appears in the card heading. When nothing needs
  // selecting, show the first actionable group on that same screen.
  if(groups[0]?.length===1&&groups[0][0]?.kind==='service'&&groups[1]){
    groups[1].unshift(groups[0][0]);
    groups.shift();
  }
  return groups;
}

export const JourneyDocument=z.object({
  serviceId:uuid,steps:z.array(JourneyStep).min(1).max(56),
  arrangement:JourneyArrangement.optional(),
  promotion:SeasonalPromotion.optional(),
  inquiryOnly:z.literal(true).optional(),
}).strict().refine(d=>new Set(d.steps.map(s=>s.id)).size===d.steps.length,'Step identifiers must be unique.')
  .refine(d=>!(d.inquiryOnly&&d.promotion),'Remove the promotion before switching to quote requests.')
  .refine(d=>!d.promotion||d.promotion.serviceId===d.serviceId,'Choose a promotion for this offering.')
  .refine(d=>d.steps.filter(custom).length<=10,'Use at most ten custom steps.');
export type JourneyDocument=z.infer<typeof JourneyDocument>;

/** These defaults contain no availability, price, payment token or user data.
 * Authoritative IDs are taken from a single existing inventory offering. */
export function defaultJourney(input:InventoryService):JourneyDocument{
  const s=InventoryService.parse(input);
  if(s.mode==='RESERVATION_GROUP')throw new Error('CAPABILITY_UNSUPPORTED');
  const steps:JourneyStep[]=[];
  function add(kind:Kind,label:string,required=true,condition:JourneyStep['condition']=null,id:string=kind){
    steps.push({id,kind,label,required,condition});
  }
  function catalog(){
    for(const q of s.questions)add('catalog',q.prompt,q.required,null,'catalog_'+q.id);
  }
  function addons(){if(s.addons.length)add('addons','Add-ons',false);}
  const availability=()=>add('availability','Check availability');
  add('service',s.name);
  switch(s.mode){
    case 'CONFIGURABLE_PACKAGE':
      add('package','Package');add('vehicle','Vehicle type');addons();add('location','Service location');
      if(s.detailing!.serviceMode!=='Shop')add('mobile_address','Service address',true,{field:'location',op:'eq',value:'mobile'});
      catalog();availability();
      break;
    case 'DATE_RANGE_RESOURCE':
      add('pickup_location','Pickup location');
      add('pickup_date','Pickup date');
      if(s.rental!.periodMinutes%1440)add('pickup_time','Pickup time');
      add('return_date','Return date');
      if(s.rental!.periodMinutes%1440)add('return_time','Return time');
      if(s.categoryId)add('category','Category');
      catalog();availability();add('resource','Choose an available unit');addons();add('driver','Driver or renter name');
      break;
    case 'SCHEDULED_CAPACITY':
      add('date','Departure date');add('time','Departure time');add('guests','Guests');
      catalog();availability();addons();
      break;
    case 'EXCLUSIVE_RESOURCE_SLOT':
      add('date','Departure date');add('time','Departure time');
      catalog();availability();add('guests','Guests');addons();
      break;
    case 'TIME_SLOT_SERVICE':
      catalog();addons();availability();
      break;
  }
  add('quote','Review your quote');add('hold','Reserve your selection');
  add('name','Full name');add('email','Email address');add('phone','Phone number',false);
  add('review','Review booking');add('payment','Test payment');add('confirmation','Confirmation');
  return JourneyDocument.parse({serviceId:s.id,steps});
}

export function journeyVisible(step:JourneyStep,answers:Answers):boolean{
  return !step.condition||evaluate(step.condition,answers);
}

const operations=new Set<Kind>(['service','quote','hold','review','payment','confirmation','note']);
export function journeyWorkflow(input:JourneyDocument):WorkflowConfig{
  const doc=JourneyDocument.parse(input);
  return WorkflowConfig.parse({key:doc.serviceId,steps:doc.steps.map(step=>({
    key:step.id,title:step.label,required:step.required,
    ...(operations.has(step.kind)?{kind:'info'}:{kind:'question',questionKey:step.id}),
    ...(step.condition?{visibleWhen:step.condition}:{}),
  }))});
}

const inputType=z.enum(['none','text','email','phone','number','select','multi','date','time','address']);
const choice=z.object({id:z.string().min(1).max(64),label:text}).strict();
const publicStep=row.extend({
  inputType,choices:z.array(choice).max(20),min:z.number().int().nullable(),max:z.number().int().nullable(),
  binding:z.string().min(1).nullable(),operation:z.string().min(1),
  inputs:z.array(z.string().min(1)),validation:z.array(z.string().min(1)).min(1),
  failure:z.array(z.string().min(1)).min(1),recovery:z.string().min(1),next:z.string().min(1).nullable(),
}).refine(identified);
type PublicStep=z.infer<typeof publicStep>;

// Website implementation requirements only. This version permits previews.
// It grants no resource, transaction or payment capability to the browser.
const forbidden=['availability','capacity','resources','eligibility','pricing','quote','hold','payment','confirmation'];
function requirements(steps:PublicStep[]){
  return {
    requiredOperations:[...new Set([...steps.map(s=>s.operation),'getHold','getPaymentStatus','getBookingStatus'])],
    requiredStates:[...new Set(['LOADING','AVAILABLE','NOT_AVAILABLE','HOLD_ACTIVE','HOLD_EXPIRED','PRICE_CHANGED',
      'PAYMENT_PROCESSING','PAYMENT_FAILED','PAYMENT_UNKNOWN','CONFIRMED',...steps.flatMap(s=>s.failure)])],
    forbiddenLocalAuthority:[...forbidden],
  };
}
const terms=z.array(z.string().min(1)).min(1);
export const JourneyContract=z.object({
  schemaVersion:z.literal(1),tenantId:uuid,serviceId:uuid,serviceName:text,businessType:BusinessType,
  mode:InventoryServiceMode.exclude(['RESERVATION_GROUP']),timezone:BusinessTimezone,currency:CurrencyCode,
  inventoryRevision:z.number().int().nonnegative(),calendarRevision:z.number().int().nonnegative(),
  categoryId:uuid.nullable(),fulfillment:z.enum(['Mobile','Shop','Both']).nullable(),guestLimit:z.number().int().positive(),
  serviceArea:z.string().max(300).refine(validCustomerFieldText).nullable(),durationMinutes:z.number().int().positive(),
  periodMinutes:z.number().int().positive().nullable(),minPeriods:z.number().int().positive().nullable(),maxPeriods:z.number().int().positive().nullable(),
  paymentMode:z.literal('staging_mock'),runtimeScope:z.literal('preview_only'),
  arrangement:JourneyArrangement.optional(),
  promotion:SeasonalPromotion.optional(),
  inquiryOnly:z.literal(true).optional(),
  requiredOperations:terms,requiredStates:terms,forbiddenLocalAuthority:terms,
  steps:z.array(publicStep).min(1).max(56),workflow:WorkflowConfig,
}).strict().superRefine((contract,ctx)=>{
  const required=requirements(contract.steps);
  const mismatch=(field:string)=>ctx.addIssue({code:'custom',message:'Inconsistent journey '+field+'.'});
  if(contract.promotion&&contract.inquiryOnly)mismatch('inquiry outcome');
  if(contract.promotion&&(contract.promotion.serviceId!==contract.serviceId||
    contract.promotion.currency!==contract.currency||contract.businessType!=='TOURS_EXPERIENCES'||
    !['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(contract.mode)))mismatch('promotion');
  for(const key of ['requiredOperations','requiredStates','forbiddenLocalAuthority'] as const){
    if(JSON.stringify(contract[key])!==JSON.stringify(required[key]))mismatch(key);
  }
  if(contract.steps.some((step,i)=>step.next!==(contract.steps[i+1]?.id??null)))mismatch('transitions');
  // A schema-valid workflow could still make a protected step optional, or
  // skip payment. Independently check the operational spine on public reads.
  const ordered=['service','availability','quote','hold','name','email','phone','review','payment','confirmation'];
  const spine=contract.steps.filter(step=>ordered.includes(step.kind));
  if(spine.length!==ordered.length||spine.some((step,i)=>step.kind!==ordered[i]||
    step.condition!==null||(!step.required&&step.kind!=='phone')))mismatch('required steps');
  const customerStart=contract.steps.findIndex(step=>step.kind==='phone');
  const review=contract.steps.findIndex(step=>step.kind==='review');
  if(contract.steps.some((step,i)=>custom(step)&&(i<=customerStart||i>=review)))mismatch('customer section');
  const doc=JourneyDocument.safeParse({serviceId:contract.serviceId,steps:contract.steps.map(
    ({id,kind,label,required,condition})=>({id,kind,label,required,condition}))});
  if(!doc.success||JSON.stringify(journeyWorkflow(doc.data))!==JSON.stringify(contract.workflow))mismatch('workflow');
});
export type JourneyContract=z.infer<typeof JourneyContract>;

function sameCondition(a:JourneyStep['condition'],b:JourneyStep['condition']){
  return a?.field===b?.field&&a?.op===b?.op&&a?.value===b?.value;
}
function guestLimit(service:InventoryService,calendar:OwnerCalendar){
  const policy=calendar.schedules.find(s=>s.scope==='service'&&s.targetId===service.id)?.policy;
  return service.mode==='SCHEDULED_CAPACITY'&&policy?Math.min(service.capacity,policy.capacity):service.capacity;
}

// Only prove there is an operating-hours intersection. A published journey
// cannot promise any particular date, capacity or unit. Those are rechecked
// at availability and hold time against fresh calendar and reservation data.
function sharedHours(schedules:CalendarSchedule[],today:string,minimum:number){
  const special=new Set(schedules.flatMap(s=>s.special.map(w=>w.date)).filter(d=>d>=today));
  function compatible(weekday:number,date?:string){
    let start=0,end=1440;
    for(const schedule of schedules){
      const w=(date?schedule.special.find(v=>v.date===date):null)??schedule.windows.find(v=>v.weekday===weekday);
      if(!w){
        if(schedule.scope==='business'||schedule.windows.length)return false;
      }else{
        start=Math.max(start,w.startMinute);end=Math.min(end,w.endMinute);
      }
    }
    return start<end?{start,end}:null;
  }
  // Check nominal business hours, including spans which carry through
  // midnight. This is a structural precondition, never a slot guarantee.
  const days=Math.ceil(minimum/1440)+1;
  function fits(weekday:number,startDate?:number){
    let minutes=0;
    for(let offset=0;offset<days;offset++){
      const date=startDate===undefined?undefined:new Date(startDate+offset*86400000).toISOString().slice(0,10);
      const span=compatible((weekday+offset)%7,date);
      if(!span||(offset>0&&span.start!==0))return false;
      minutes+=span.end-span.start;
      if(minutes>=minimum)return true;
      if(span.end!==1440)return false;
    }
    return false;
  }
  for(let weekday=0;weekday<7;weekday++)if(fits(weekday))return true;
  for(const date of special){
    const day=Date.parse(date+'T00:00:00Z');
    for(let i=0;i<days;i++){
      const start=day-i*86400000;
      if(start<Date.parse(today+'T00:00:00Z'))break;
      if(fits(new Date(start).getUTCDay(),start))return true;
    }
  }
  return false;
}

function checkHours(calendar:OwnerCalendar,s:InventoryService):boolean{
  const biz=calendar.schedules.find(row=>row.scope==='business');
  const offering=calendar.schedules.find(row=>row.scope==='service'&&row.targetId===s.id);
  if(!biz||!offering?.policy)return false;
  const clock=new Intl.DateTimeFormat('en-CA',{timeZone:calendar.timezone,year:'numeric',month:'2-digit',day:'2-digit'});
  const parts=Object.fromEntries(clock.formatToParts(new Date(calendar.now)).map(part=>[part.type,part.value]));
  const today=parts.year+'-'+parts.month+'-'+parts.day;
  const policy=offering.policy;
  // Rentals need handover windows, not continuously open rental days.
  const minimum=(r?:InventoryResource)=>s.rental?1:s.durationMinutes+policy.prepMinutes+
    policy.cleanupMinutes+2*policy.travelMinutes+Math.max(s.turnaroundMinutes,r?.turnaroundMinutes??0);
  if(!s.resourceId&&!s.categoryId)return sharedHours([biz,offering],today,minimum());
  return calendar.inventory.resources.some((r:InventoryResource)=>{
    if(!r.active||r.maintenance||(s.resourceId?s.resourceId!==r.id:s.categoryId!==r.categoryId))return false;
    if(r.locationId&&!calendar.inventory.locations.some(l=>l.id===r.locationId&&l.active))return false;
    const unit=calendar.schedules.find(row=>row.scope==='resource'&&row.targetId===r.id);
    return sharedHours(unit?[biz,offering,unit]:[biz,offering],today,minimum(r));
  });
}

function inspect(calendar:OwnerCalendar,doc:JourneyDocument,structureOnly=false):string[]{
  const s=calendar.inventory.services.find(v=>v.id===doc.serviceId);
  if(!s)return ['Select an offering from this business.'];
  if(s.mode==='RESERVATION_GROUP')return ['Reservation groups cannot be published.'];
  const issues:string[]=[];
  if(doc.promotion&&(calendar.inventory.businessType!=='TOURS_EXPERIENCES'||doc.promotion.currency!==calendar.inventory.currency))
    issues.push('Check the business type and currency for this promotion.');
  if(!structureOnly){
    if(!s.active)issues.push('Activate this offering before publishing.');
    const resourceIssue=inventoryScopeError(calendar.inventory,{
      action:'service',service:s,revision:calendar.inventory.revision,idempotencyKey:s.id,
    });
    if(resourceIssue)issues.push(resourceIssue);
    if(!checkHours(calendar,s))issues.push('Set business hours and a service policy with enough overlapping hours for the service and its buffers.');
  }
  return [...new Set([...issues,...journeyStructureIssues(s,doc,structureOnly?s.capacity:guestLimit(s,calendar))])];
}

/** The editor and the authoritative calendar check share the same offering
 * rules. Only the latter can verify schedule, allocation and publication. */
export function journeyStructureIssues(s:InventoryService,doc:JourneyDocument,capacity=s.capacity):string[]{
  if(s.id!==doc.serviceId||s.mode==='RESERVATION_GROUP')return ['Choose a supported service in this business.'];
  const issues:string[]=[];
  if(doc.promotion&&(!['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(s.mode)||
    doc.promotion.serviceId!==s.id||!canPromotePrice(s.price,doc.promotion)))
    issues.push('Use a discount that reduces the tour price and leaves a positive charge for one guest.');
  const expected=defaultJourney(s);
  const core=doc.steps.filter(v=>!custom(v));
  if(core.length!==expected.steps.length||expected.steps.some((required,i)=>{
    const current=core[i];
    return !current||current.id!==required.id||current.kind!==required.kind||
      (current.kind!=='phone'&&current.required!==required.required)||!sameCondition(current.condition,required.condition);
  }))issues.push('Restore the required steps, order and catalog fields for this offering.');
  const phone=doc.steps.findIndex(v=>v.kind==='phone'),review=doc.steps.findIndex(v=>v.kind==='review');
  for(const [i,step] of doc.steps.entries()){
    if(!custom(step))continue;
    if(phone<0||i<=phone||i>=review)issues.push('Place custom steps between phone and review.');
    const c=step.condition;
    if(!c)continue;
    if(c.field==='location'&&(!s.detailing||
      (s.detailing.serviceMode!=='Both'&&c.value!==s.detailing.serviceMode.toLowerCase())))
      issues.push('Choose a service location supported by this offering.');
    if(c.field==='category'&&(!s.rental||c.value!==s.categoryId))issues.push('Choose the current rental category.');
    if(c.field==='guests'&&(!['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT'].includes(s.mode)||
      c.value>=capacity))
      issues.push('Choose a guest threshold below the available guest limit.');
  }
  if(createWorkflowEngine().validate(journeyWorkflow(doc)).length)issues.push('Review the conditions and their source steps.');
  return [...new Set(issues)];
}

function inspectInput(calendar:OwnerCalendar,doc:JourneyDocument,structureOnly:boolean):string[]{
  const state=OwnerCalendar.safeParse(calendar),input=JourneyDocument.safeParse(doc);
  if(!state.success)return ['Reload the current business, catalog and calendar.'];
  if(!input.success)return ['Check the step identifiers, field types, conditions and labels.'];
  return inspect(state.data,input.data,structureOnly);
}

/** Saving may precede schedule configuration. It can never weaken the
 * service's required steps, catalog bindings, or conditional questions. */
export function inspectJourneyStructure(calendar:OwnerCalendar,doc:JourneyDocument):string[]{
  return inspectInput(calendar,doc,true);
}

export function inspectJourney(calendar:OwnerCalendar,doc:JourneyDocument):string[]{
  return inspectInput(calendar,doc,false);
}

type Semantics=Omit<PublicStep,keyof JourneyStep|'next'>;
type Selection=Pick<Semantics,'choices'|'min'|'max'>;
type CatalogScope=Pick<OwnerCalendar['inventory'],'locations'|'categories'>;
function describe(step:JourneyStep,s:InventoryService,catalog:Service,scope:CatalogScope,maxGuests:number):Semantics{
  function rule(inputType:PublicStep['inputType'],binding:string|null,operation:string,inputs:string[],
    validation:string[],failure:string[],recovery:string,source:Partial<Selection>={}):Semantics{
    return {inputType,binding,operation,inputs,validation,failure,recovery,choices:[],min:null,max:null,...source};
  }
  const current=['serviceId','versionId'];
  const configured=[...current,'selection'];
  switch(step.kind){
    case 'service':
      return rule('none',s.id,'readOffering',current,['published_version','active_service'],
        ['OFFERING_UNAVAILABLE','VERSION_CHANGED'],'reloadOffering');
    case 'package':case 'vehicle':case 'location':case 'guests':case 'catalog':{
      const id=step.kind==='catalog'?step.id.slice('catalog_'.length):step.id;
      const q=catalog.questions.find(v=>v.id===id);
      if(!q)throw new Error('MISSING_CATALOG_BINDING');
      return rule(q.kind==='quantity'?'number':q.kind==='multi_choice'?'multi':'select',step.kind==='catalog'?'selection.answers.'+q.id:q.id,'configureSelection',
        [...current,step.id],[q.kind,'current_catalog','server_pricing'],['INVALID_CHOICE','CATALOG_CHANGED'],'reviewSelection',{
          choices:q.choices.map(({id,label})=>({id,label})),min:q.minQty??null,
          max:step.kind==='guests'?maxGuests:q.maxQty??null,
        });
    }
    case 'addons':
      return rule('multi','addonIds','configureSelection',[...current,step.id],['unique_active_addons','server_pricing'],
        ['INVALID_ADDON','CATALOG_CHANGED'],'reviewSelection',{choices:s.addons.map(({id,name})=>({id,label:name}))});
    case 'mobile_address':
      return rule('address','mobile_address','validateServiceArea',[...configured,'mobile_address'],
        ['mobile_only','server_service_area_required'],['INVALID_ADDRESS','OUTSIDE_SERVICE_AREA','SERVICE_AREA_UNVERIFIED'],'correctAddress');
    case 'pickup_location':case 'category':{
      const source=step.kind==='category'?scope.categories.find(c=>c.id===s.categoryId):
        scope.locations.find(l=>l.id===s.locationId);
      if(!source?.active)throw new Error('MISSING_CATALOG_BINDING');
      return rule('select',source.id,'validateRentalScope',[...current,step.id],['current_location_and_category'],
        ['RENTAL_SCOPE_CHANGED'],'reloadOffering',{choices:[{id:source.id,label:source.name}]});
    }
    case 'pickup_date':case 'return_date':case 'pickup_time':case 'return_time':
      return rule(step.kind.endsWith('date')?'date':'time',step.id,'configureRentalInterval',[...current,step.id],
        ['tenant_local_time','ordered_interval','server_period_limits'],['INVALID_RANGE','AMBIGUOUS_LOCAL_TIME'],'chooseRentalInterval');
    case 'date':case 'time':
      return rule(step.kind,step.id,'chooseDeparture',[...current,step.id],['tenant_local_time','server_departure'],
        ['DEPARTURE_UNAVAILABLE','AMBIGUOUS_LOCAL_TIME'],'chooseAnotherDeparture');
    case 'availability':
      return rule('select','availability','getAvailability',configured,['server_slots_only','full_occupied_interval','capacity_and_resources'],
        ['NOT_AVAILABLE','AVAILABILITY_UNKNOWN'],'refreshAvailability');
    case 'resource':
      return rule('select','resourceId','chooseAvailableResource',[...configured,'availability','resourceId'],
        ['active_eligible_unit','server_availability_only'],['RESOURCE_CHANGED','NOT_AVAILABLE'],'refreshAvailability');
    case 'driver':
      return rule('text','driver','validateDriver',[...configured,'driver'],
        ['required_identity','server_eligibility'],['DRIVER_INVALID','ELIGIBILITY_UNVERIFIED'],'correctDriver');
    case 'quote':
      return rule('none','quoteId','getQuote',[...configured,'availability'],
        ['authoritative_price','current_inputs','current_currency'],['PRICE_CHANGED','QUOTE_EXPIRED'],'refreshQuote');
    case 'hold':
      return rule('none','holdId','createHold',[...configured,'availability','quoteId','idempotencyKey'],
        ['atomic_allocation','server_expiry','current_quote'],['BOOKING_CONFLICT','HOLD_EXPIRED','RESULT_UNKNOWN'],'reconcileHold');
    case 'name':case 'email':case 'phone':case 'question':
      return rule(step.kind==='email'||step.kind==='phone'?step.kind:'text',step.id,'validateCustomer',
        ['holdId',step.id],[step.kind,'visible_fields_only','server_validation'],['CUSTOMER_INVALID','HOLD_EXPIRED'],'reviewCustomer');
    case 'note':
      return rule('none',null,'showInformation',['versionId'],['visibility_condition'],['VERSION_CHANGED'],'reloadOffering');
    case 'review':
      return rule('none',null,'reviewBooking',[...configured,'holdId','quoteId','customer'],
        ['server_revalidation','visible_answers_only','active_hold','current_quote'],
        ['CUSTOMER_INVALID','HOLD_EXPIRED','PRICE_CHANGED','VERSION_CHANGED'],'reviewChanges');
    case 'payment':
      return rule('none','paymentId','startTestPayment',['holdId','quoteId','bookingId','idempotencyKey'],
        ['server_payment_policy','active_hold','server_amount','simulation_only','single_payment_identity'],
        ['PAYMENT_PROCESSING','PAYMENT_FAILED','PAYMENT_UNKNOWN','HOLD_EXPIRED'],'getPaymentStatus');
    case 'confirmation':
      return rule('none','bookingId','getBookingStatus',['bookingId','paymentId'],
        ['server_confirmed_only','payment_reconciled','reservation_committed'],
        ['BOOKING_CONFLICT','PAYMENT_REVIEW','CONFIRMATION_UNKNOWN'],'reconcileBooking');
  }
}

// Only what JourneySurface can display. No tenant, binding, workflow, price,
// calendar revision or session data. A draft cannot stand in for a server contract.
export type JourneyDisplay=Pick<JourneyContract,'serviceName'|'currency'|'serviceArea'|'durationMinutes'|
  'periodMinutes'|'minPeriods'|'maxPeriods'|'arrangement'|'inquiryOnly'>&{
  timezone?:string;
  steps:(JourneyStep&Pick<PublicStep,'inputType'|'choices'|'min'|'max'>)[];
};

export function journeyDraftDisplay({document,service,inventory,demoService,timezone}:{
  document:JourneyDocument;service:InventoryService;inventory?:OwnerCalendar['inventory'];demoService?:Service;timezone?:string;
}):JourneyDisplay{
  const doc=JourneyDocument.parse(document);
  const source=inventory??demoService;
  const s=inventory?inventory.services.find(item=>item.id===service.id):service;
  if(!source||!s||s.id!==doc.serviceId||(demoService&&(inventory||demoService.id!==s.id)))throw new Error('INVALID_PREVIEW_SCOPE');
  if(journeyStructureIssues(s,doc).length)throw new Error('JOURNEY_INVALID');
  const catalog=toInventoryService(s,source.tenantId,source.currency);
  if(!catalog)throw new Error('CAPABILITY_UNSUPPORTED');
  return {
    serviceName:s.name,currency:source.currency,timezone:timezone?BusinessTimezone.parse(timezone):undefined,
    serviceArea:s.detailing?.serviceArea||null,durationMinutes:s.durationMinutes,periodMinutes:s.rental?.periodMinutes??null,
    minPeriods:s.rental?.minPeriods??null,maxPeriods:s.rental?.maxPeriods??null,arrangement:doc.arrangement,
    ...(doc.inquiryOnly?{inquiryOnly:true}:{}),
    steps:doc.steps.map(step=>{
      // Local item choices belong to the existing service row in the walkthrough.
      if(demoService?.items.length&&step.kind==='service')return {...step,inputType:'multi',min:1,max:null,
        choices:demoService.items.map(({id,name})=>({id,label:name}))};
      // The browser walkthrough accepts free text for pickup. Never invent a linked location.
      if(demoService&&step.kind==='pickup_location')return {...step,inputType:'text',min:null,max:null,choices:[]};
      const {inputType,choices,min,max}=describe(step,s,catalog,inventory??{locations:[],categories:[]},s.capacity);
      return {...step,inputType,choices,min,max};
    }),
  };
}

/** Public, versionable implementation requirements. Never serialize the owner
 * snapshot, maintenance notes, inventory costs, or a locally computed price.
 * The next pointer follows document order. Skip steps whose condition is false.
 * The server must revalidate the published contract and all runtime authority. */
export function compileJourney(input:OwnerCalendar,document:JourneyDocument):JourneyContract{
  const calendar=OwnerCalendar.parse(input),doc=JourneyDocument.parse(document);
  if(inspect(calendar,doc).length)throw new Error('JOURNEY_INVALID');
  const inventory=calendar.inventory;
  const s=inventory.services.find(item=>item.id===doc.serviceId)!;
  const catalog=toInventoryService(s,calendar.tenantId,inventory.currency);
  if(!catalog)throw new Error('CAPABILITY_UNSUPPORTED');
  const maxGuests=guestLimit(s,calendar);
  const steps=doc.steps.map((step,index)=>({...step,...describe(step,s,catalog,inventory,maxGuests),next:doc.steps[index+1]?.id??null}));
  return JourneyContract.parse({
    ...(doc.arrangement?{arrangement:doc.arrangement}:{}),
    ...(doc.promotion?{promotion:doc.promotion}:{}),
    ...(doc.inquiryOnly?{inquiryOnly:true}:{}),
    schemaVersion:1,tenantId:calendar.tenantId,serviceId:s.id,serviceName:s.name,businessType:inventory.businessType,
    mode:s.mode,timezone:calendar.timezone,currency:inventory.currency,inventoryRevision:inventory.revision,calendarRevision:calendar.revision,
    categoryId:s.categoryId,fulfillment:s.detailing?.serviceMode??null,guestLimit:maxGuests,
    serviceArea:s.detailing?.serviceArea||null,durationMinutes:s.durationMinutes,periodMinutes:s.rental?.periodMinutes??null,
    minPeriods:s.rental?.minPeriods??null,maxPeriods:s.rental?.maxPeriods??null,paymentMode:'staging_mock',
    steps,...requirements(steps),runtimeScope:'preview_only',
    workflow:journeyWorkflow(doc),
  });
}
