import {z} from 'zod';
import {BusinessType,CreateBusiness} from './business-profile';
import {buildDetailingService} from './detailing-catalog';
import {CurrencyCode,hasDefinedMinorUnits,MinorUnits} from './money';
import {ownerSetupCapabilities} from './owner-setup';
import {Service,type ServiceQuestion} from './service';
import {TenantId} from './tenant';

const id=TenantId.transform(value=>value.toLowerCase());
const reference=id.nullable();
const key=CreateBusiness.shape.idempotencyKey;
const version=z.number().int().min(0).max(2147483647);
const currency=CurrencyCode.refine(hasDefinedMinorUnits,'Use a currency with a defined minor unit.');
const text=(max:number,min=0)=>z.string().max(max).refine(v=>!/[\p{Cc}\p{Cs}]/u.test(v),'Remove invalid characters.')
  .transform(v=>v.trim()).pipe(z.string().min(min));
const label=text(100,1);
const description=text(2000);
const amount=MinorUnits.min(0).max(1_000_000_000);
const capacity=z.number().int().min(1).max(100_000);
const turnaround=z.number().int().min(0).max(10080);
const localId=z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).refine(v=>
  !['constructor','prototype','tenant','role','provider','total','price','amount'].includes(v),'Use a different option identifier.');
const generated=new Set(['package','vehicle','location','guests']);
const unique=(values:readonly string[])=>new Set(values.map(v=>v.normalize('NFKC').toLowerCase())).size===values.length;
const uniqueLabels=(values:readonly {id:string;label:string}[])=>unique(values.map(v=>v.id))&&unique(values.map(v=>v.label));
const uniqueIds=(values:readonly {id:string}[])=>unique(values.map(v=>v.id));

export const InventoryServiceMode=z.enum(['TIME_SLOT_SERVICE','CONFIGURABLE_PACKAGE','DATE_RANGE_RESOURCE',
  'SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','RESERVATION_GROUP']);
export type InventoryServiceMode=z.infer<typeof InventoryServiceMode>;
/** Fixed trips reserve elapsed minutes, including every intervening night. Rentals use their own pricing period. */
export function fixedDurationLimit(mode:InventoryServiceMode){
  return mode==='SCHEDULED_CAPACITY'||mode==='EXCLUSIVE_RESOURCE_SLOT'?7*1440:1440;
}
export const InventoryResourceKind=z.enum(['vehicle','bay','crew','technician','equipment','vessel','atv','motorcycle','table','other']);
export type InventoryResourceKind=z.infer<typeof InventoryResourceKind>;
export const InventoryResourceMode=z.enum(['exclusive','pooled']);
export type InventoryResourceMode=z.infer<typeof InventoryResourceMode>;

export function inventoryModes(type:BusinessType):InventoryServiceMode[]{
  const capabilities=ownerSetupCapabilities(type);
  return InventoryServiceMode.options.filter(mode=>capabilities.includes(mode));
}

const fleet:InventoryResourceKind[]=['vehicle','atv','motorcycle'];
const resourceKinds:Record<BusinessType,InventoryResourceKind[]>={
  AUTO_DETAILING:['bay','technician','crew','equipment'],
  VEHICLE_RENTAL:fleet,
  TOURS_EXPERIENCES:['vessel','vehicle','atv','motorcycle','table','equipment','other'],
  HOUSEKEEPING:['crew','equipment'],
  JUNK_REMOVAL:['crew','equipment'],
  EQUIPMENT_RENTAL:['equipment','other'],
  EVENT_RENTAL:['equipment','other'],
};
export function inventoryResourceKinds(type:BusinessType):InventoryResourceKind[]{return [...resourceKinds[type]];}

export const InventoryAddon=z.object({id:localId,name:label,price:amount}).strict();
export type InventoryAddon=z.infer<typeof InventoryAddon>;
export const InventoryChoice=z.object({id:localId,label,priceDelta:amount}).strict();
export type InventoryChoice=z.infer<typeof InventoryChoice>;
export const InventoryQuestion=z.object({
  id:localId.refine(value=>!generated.has(value),'This question identifier belongs to the selected booking model.'),
  prompt:text(200,1),kind:z.enum(['single_choice','multi_choice','quantity']),required:z.boolean(),
  choices:z.array(InventoryChoice).max(20).refine(uniqueLabels,'Each choice needs a unique label and identifier.'),
  unitPrice:amount,minQty:z.number().int().min(0).max(10000),maxQty:z.number().int().min(1).max(10000),
}).strict().superRefine((q,ctx)=>{
  if(q.kind==='quantity'){
    if(q.choices.length||q.maxQty<q.minQty)
      ctx.addIssue({code:'custom',message:'Remove choices and set a valid quantity range.'});
  }else if(!q.choices.length||q.unitPrice!==0||q.minQty!==0||q.maxQty!==1){
    ctx.addIssue({code:'custom',message:'Add at least one choice and remove quantity pricing.'});
  }
});
export type InventoryQuestion=z.infer<typeof InventoryQuestion>;

export const InventoryDetailing=z.object({
  serviceMode:z.enum(['Mobile','Shop','Both']),serviceArea:text(300),mobileSurcharge:amount,
  vehicles:z.array(z.object({id:localId,label,multiplierBp:z.number().int().min(1).max(100000)}).strict())
    .min(1).max(5).refine(uniqueLabels,'Each vehicle type needs a unique label and identifier.'),
}).strict().refine(d=>d.serviceMode==='Shop'?!d.serviceArea&&d.mobileSurcharge===0:!!d.serviceArea,
  'Specify the mobile service area for mobile work. Shop-only packages have no travel surcharge or service area.');
export type InventoryDetailing=z.infer<typeof InventoryDetailing>;
export const InventoryRental=z.object({
  periodMinutes:z.number().int().min(5).max(525600),
  minPeriods:z.number().int().min(1).max(10000),maxPeriods:z.number().int().min(1).max(10000),depositAmount:amount,
}).strict().refine(r=>r.minPeriods<=r.maxPeriods,'Minimum rental periods must not exceed the maximum.');
export type InventoryRental=z.infer<typeof InventoryRental>;

const serviceFields=z.object({
  id:reference,name:label,description,mode:InventoryServiceMode,active:z.boolean(),
  price:amount,taxRateBp:z.number().int().min(0).max(10000),durationMinutes:z.number().int().min(0).max(525600),
  locationId:reference,resourceId:reference,categoryId:reference,capacity,turnaroundMinutes:turnaround,
  addons:z.array(InventoryAddon).max(20).refine(a=>uniqueIds(a)&&unique(a.map(x=>x.name)),'Each add-on needs a unique name and identifier.'),
  questions:z.array(InventoryQuestion).max(20).refine(a=>uniqueIds(a)&&unique(a.map(x=>x.prompt)),'Each question needs a unique prompt and identifier.'),
  detailing:InventoryDetailing.nullable(),rental:InventoryRental.nullable(),
}).strict();

function serviceRules(s:z.infer<typeof serviceFields>,ctx:z.RefinementCtx){
  const invalid=(message:string)=>ctx.addIssue({code:'custom',message});
  if(s.resourceId&&s.categoryId)invalid('Choose a specific resource or a category.');
  if((s.mode==='CONFIGURABLE_PACKAGE')!==!!s.detailing)invalid('Only detailing packages use vehicle and location options.');
  if(s.detailing&&s.addons.length>5)invalid('A detailing package supports up to five add-ons.');
  if((s.mode==='DATE_RANGE_RESOURCE')!==!!s.rental)invalid('Only date-range rentals use rental pricing.');
  if(s.mode==='RESERVATION_GROUP'){
    if(s.active||s.price||s.taxRateBp||s.locationId||s.categoryId||s.resourceId||s.questions.length||
      s.addons.length||s.durationMinutes||s.turnaroundMinutes||s.capacity!==1)
      invalid('A reservation group is an inactive outline with no pricing, timing or resource requirements.');
    return;
  }
  if(s.rental){
    if(s.durationMinutes!==s.rental.periodMinutes)invalid('Rental duration must match one pricing period.');
    if(s.active&&!s.locationId)invalid('Choose the rental location.');
  }else if(s.durationMinutes<5||s.durationMinutes>fixedDurationLimit(s.mode)){
    invalid('Use a duration of 5 to '+fixedDurationLimit(s.mode).toLocaleString('en-US')+' minutes.');
  }
  if(s.mode!=='SCHEDULED_CAPACITY'&&s.mode!=='EXCLUSIVE_RESOURCE_SLOT'&&s.capacity!==1)
    invalid('Only experiences with guest counts accept a guest limit.');
  if(s.mode!=='DATE_RANGE_RESOURCE'&&s.mode!=='EXCLUSIVE_RESOURCE_SLOT'&&s.turnaroundMinutes)
    invalid('Only rentals and private experiences use turnaround time.');
  if(s.mode==='SCHEDULED_CAPACITY'&&(s.categoryId||s.active&&!s.resourceId))
    invalid('Choose one pooled resource for scheduled capacity.');
  if(s.active&&(s.mode==='DATE_RANGE_RESOURCE'||s.mode==='EXCLUSIVE_RESOURCE_SLOT')&&!s.resourceId&&!s.categoryId)
    invalid('Choose an exclusive resource or category before activating.');
}

export const InventoryService=serviceFields.extend({id}).superRefine(serviceRules);
export type InventoryService=z.infer<typeof InventoryService>;
export const InventoryVehicle=z.object({
  make:label,model:label,year:z.number().int().min(1886).max(2200),plate:text(40,1),
  odometer:z.number().int().min(0).max(10000000),maintenanceNote:text(500),
}).strict();
export type InventoryVehicle=z.infer<typeof InventoryVehicle>;
const resourceFields=z.object({
  id:reference,name:label,active:z.boolean(),maintenance:z.boolean(),locationId:reference,categoryId:reference,
  kind:InventoryResourceKind,mode:InventoryResourceMode,capacity,turnaroundMinutes:turnaround,vehicle:InventoryVehicle.nullable(),
}).strict();
function resourceRules(r:z.infer<typeof resourceFields>,ctx:z.RefinementCtx){
  if(r.mode==='exclusive'&&r.capacity!==1)ctx.addIssue({code:'custom',message:'Exclusive resources have capacity one.'});
  if(fleet.includes(r.kind)&&r.mode!=='exclusive')ctx.addIssue({code:'custom',message:'Fleet units are exclusive resources.'});
  if(r.kind==='vehicle'&&!r.vehicle)ctx.addIssue({code:'custom',message:'Provide the vehicle details.'});
  if(r.vehicle&&!fleet.includes(r.kind))ctx.addIssue({code:'custom',message:'Vehicle details are only for fleet units.'});
}
export const InventoryResource=resourceFields.extend({id}).superRefine(resourceRules);
export type InventoryResource=z.infer<typeof InventoryResource>;
const categoryFields=z.object({id:reference,name:label,description,active:z.boolean()}).strict();
export const InventoryCategory=categoryFields.extend({id});
export type InventoryCategory=z.infer<typeof InventoryCategory>;

export const SaveOwnerInventory=z.discriminatedUnion('action',[
  z.object({action:z.literal('service'),revision:version,idempotencyKey:key,service:serviceFields.superRefine(serviceRules)}).strict(),
  z.object({action:z.literal('resource'),revision:version,idempotencyKey:key,resource:resourceFields.superRefine(resourceRules)}).strict(),
  z.object({action:z.literal('category'),revision:version,idempotencyKey:key,category:categoryFields}).strict(),
]);
export type SaveOwnerInventory=z.infer<typeof SaveOwnerInventory>;

const location=z.object({id,name:text(120,1),active:z.boolean()}).strict();
export const OwnerInventory=z.object({
  tenantId:id,businessType:BusinessType,currency,revision:version,lastMutationId:key.nullable(),lastObjectId:reference,
  locations:z.array(location).refine(uniqueIds),services:z.array(InventoryService).refine(uniqueIds),
  resources:z.array(InventoryResource).refine(uniqueIds),categories:z.array(InventoryCategory).refine(uniqueIds),
}).strict().superRefine((s,ctx)=>{
  const invalid=(message:string)=>ctx.addIssue({code:'custom',message});
  if((s.revision===0)!==(s.lastMutationId===null)||(s.lastMutationId===null)!==(s.lastObjectId===null)||
    (s.lastObjectId&&![...s.services,...s.resources,...s.categories].some(item=>item.id===s.lastObjectId)))
    invalid('Incomplete inventory receipt.');
  const locations=new Set(s.locations.map(r=>r.id)),categories=new Set(s.categories.map(r=>r.id));
  const resources=new Set(s.resources.map(r=>r.id));
  for(const r of [...s.services,...s.resources]){
    if(r.locationId&&!locations.has(r.locationId)||r.categoryId&&!categories.has(r.categoryId))
      invalid('Unknown location or category.');
  }
  if(s.services.some(v=>v.resourceId&&!resources.has(v.resourceId)||!inventoryModes(s.businessType).includes(v.mode)))
    invalid('Unsupported resource or booking model for this business.');
  if(s.resources.some(r=>!inventoryResourceKinds(s.businessType).includes(r.kind)))
    invalid('Unsupported resource type for this business.');
});
export type OwnerInventory=z.infer<typeof OwnerInventory>;

function compatible(service:Omit<InventoryService,'id'>,resource:Omit<InventoryResource,'id'>){
  if(service.locationId&&resource.locationId!==service.locationId)return false;
  if(service.mode==='SCHEDULED_CAPACITY')return resource.mode==='pooled'&&resource.capacity>=service.capacity;
  if(service.mode==='DATE_RANGE_RESOURCE'||service.mode==='EXCLUSIVE_RESOURCE_SLOT')return resource.mode==='exclusive';
  return true;
}

/** Run against an owner-scoped snapshot under the backend's tenant write lock.
 * Catalog enablement is distinct from scheduling, maintenance and availability. */
export function inventoryScopeError(current:OwnerInventory,request:SaveOwnerInventory):string|null{
  const {businessType,resources,services,categories,locations}=current;
  type Links={active:boolean;locationId:string|null;categoryId:string|null};
  const scope=(value:Links,before?:Links)=>{
    if(value.locationId&&!locations.some(l=>l.id===value.locationId&&
        (l.active||(!value.active&&value.locationId===before?.locationId))))
      return 'Choose an active location in this business.';
    if(value.categoryId&&!categories.some(c=>c.id===value.categoryId&&
        (c.active||(!value.active&&value.categoryId===before?.categoryId))))
      return 'Choose an active category in this business.';
    return null;
  };
  if(request.action==='category'){
    const category=request.category;
    if(category.id&&!categories.some(c=>c.id===category.id))return 'Choose a category in this business.';
    if(categories.some(c=>c.id!==category.id&&!unique([c.name,category.name])))return 'This category name is already in use.';
    if(category.id&&!category.active&&[...resources,...services].some(item=>item.active&&item.categoryId===category.id))
      return 'Deactivate or move active services and resources before disabling this category.';
    return null;
  }
  if(request.action==='resource'){
    const r=request.resource;
    const previous=resources.find(x=>x.id===r.id);
    if(r.id&&!previous)return 'Choose a resource in this business.';
    if(!inventoryResourceKinds(businessType).includes(r.kind))return 'This resource type does not apply to the business.';
    const error=scope(r,previous);
    if(error)return error;
    if(r.vehicle&&resources.some(x=>x.id!==r.id&&x.vehicle&&!unique([x.vehicle.plate,r.vehicle!.plate])))
      return 'Use a unique fleet identifier.';
    if(r.categoryId&&resources.some(x=>x.id!==r.id&&x.categoryId===r.categoryId&&
        (x.kind!==r.kind||x.mode!==r.mode||x.locationId!==r.locationId)))
      return 'Resources in this category must share a type, allocation mode and location.';
    if(previous){
      const repurposed=previous.mode!==r.mode||previous.kind!==r.kind||previous.locationId!==r.locationId;
      if(repurposed&&services.some(s=>s.resourceId===previous.id))
        return 'Remove existing service requirements before changing this resource type, allocation mode or location.';
      if(previous.categoryId&&services.some(s=>s.categoryId===previous.categoryId)&&
        !resources.some(x=>x.id!==previous.id&&x.categoryId===previous.categoryId)&&
        (repurposed||r.categoryId!==previous.categoryId))
        return 'A linked category must retain at least one matching resource.';
    }
    if(services.some(s=>((s.resourceId&&s.resourceId===r.id)||(s.categoryId&&s.categoryId===r.categoryId))&&!compatible(s,r)))
      return 'This resource change conflicts with a service requirement.';
    return null;
  }
  const s=request.service;
  const previous=services.find(x=>x.id===s.id);
  if(s.id&&!previous)return 'Choose a service in this business.';
  if(!inventoryModes(businessType).includes(s.mode))return 'This booking model does not apply to the business.';
  const error=scope(s,previous);
  if(error)return error;
  if(s.resourceId||s.categoryId){
    const members=resources.filter(r=>s.resourceId?r.id===s.resourceId:r.categoryId===s.categoryId);
    if((s.resourceId&&!members.length)||members.some(r=>!compatible(s,r)))
      return 'Choose a resource that matches this service location, allocation mode and capacity.';
    const bound=s.resourceId!==previous?.resourceId||s.categoryId!==previous?.categoryId;
    if((bound||s.active)&&!members.some(r=>r.active&&!r.maintenance&&(!r.locationId||locations.some(l=>l.id===r.locationId&&l.active))))
      return 'No eligible resource is available for this service.';
  }
  return null;
}

/** Reconcile the same server-assigned object and every normalized request field,
 * including the order of answered choices and add-ons. Bind tenant separately. */
export function inventoryMatches(current:OwnerInventory,request:SaveOwnerInventory):boolean{
  if(!current.lastObjectId||current.revision!==request.revision+1||current.lastMutationId!==request.idempotencyKey)return false;
  const same=(input:{id:string|null},items:{id:string}[],schema:z.ZodType)=>{
    const found=items.find(item=>item.id===current.lastObjectId);
    if(!found||(input.id&&input.id!==found.id))return false;
    // jsonb is free to reorder object properties. Strict schemas give both
    // sides the same key order without sorting user-ordered lists.
    const actual=schema.safeParse(found),expected=schema.safeParse({...input,id:found.id});
    return actual.success&&expected.success&&JSON.stringify(actual.data)===JSON.stringify(expected.data);
  };
  if(request.action==='category')return same(request.category,current.categories,InventoryCategory);
  if(request.action==='resource')return same(request.resource,current.resources,InventoryResource);
  return same(request.service,current.services,InventoryService);
}

/** Canonical price inputs for the existing booking engine. A group is metadata
 * only. Resource predicates and enablement are enforced separately by authority. */
export function toInventoryService(input:InventoryService,tenantId:string,code:string):Service|null{
  const s=InventoryService.parse(input),currencyCode=currency.parse(code);
  const tenant=id.parse(tenantId);
  if(s.mode==='RESERVATION_GROUP')return null;
  const questions:ServiceQuestion[]=[];
  if(s.detailing){
    const d=s.detailing;
    const generatedService=buildDetailingService(s.id,tenant,{
      idempotencyKey:s.id,name:s.name,description:s.description,currency:currencyCode,durationMinutes:s.durationMinutes,
      packages:[{id:'package',label:s.name,amount:s.price}],vehicles:d.vehicles,
      locations:[
        ...(d.serviceMode==='Shop'?[]:[{id:'mobile',label:'Mobile',amount:d.mobileSurcharge}]),
        ...(d.serviceMode==='Mobile'?[]:[{id:'shop',label:'Shop',amount:0}]),
      ],
      addons:s.addons.map(a=>({id:a.id,name:a.name,amount:a.price})),
    });
    questions.push(...generatedService.questions);
  }
  if(s.mode==='SCHEDULED_CAPACITY'||s.mode==='EXCLUSIVE_RESOURCE_SLOT'){
    questions.push({id:'guests',prompt:'Guests',kind:'quantity',required:true,choices:[],
      unitPrice:s.mode==='SCHEDULED_CAPACITY'?s.price:0,minQty:1,maxQty:s.capacity});
  }
  for(const q of s.questions){
    const {unitPrice,minQty,maxQty,...rest}=q;
    questions.push({...rest,choices:q.choices.map(c=>({...c,priceMultiplierBp:10000})),
      ...(q.kind==='quantity'?{unitPrice,minQty,maxQty}:{})});
  }
  return Service.parse({
    id:s.id,tenantId:tenant,name:s.name,description:s.description,currency:currencyCode,
    archetype:s.rental?'rental':questions.length?'configurable':'simple',
    basePrice:s.rental||s.detailing||s.mode==='SCHEDULED_CAPACITY'?0:s.price,
    durationMinutes:s.durationMinutes,addons:s.addons,questions,
    ...(s.rental?{rental:{...s.rental,pricePerPeriod:s.price}}:{}),
    taxRateBp:s.taxRateBp,active:s.active,
  });
}
