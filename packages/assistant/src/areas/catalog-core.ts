import {z} from 'zod';
import {
  InventoryAddon,InventoryCategory,InventoryChoice,InventoryDetailing,InventoryQuestion,InventoryRental,InventoryResource,inventoryScopeError,
  InventoryService,InventoryVehicle,SaveOwnerInventory,
  type AssistantChange,type InventoryResourceKind,type InventoryServiceMode,type OperationBooking,type OwnerInventory,
} from '@lumin/contracts';
import {describeChanges,same,type Description} from '../changes';
import {alike} from '../names';
import {namedBookings,openBookings} from '../impact';
import {defineKind,type Kind} from '../kinds';
import {percentLabel,priceLabel} from '../money';
import type {BusinessView} from '../state';
import {durationLabel,instantLabel,pause} from '../time';
import {StaleProposal,type Json} from '../types';
import {startsLost,startsTold,stillSo,unitStillSo,unitTold,type StartsTold} from './schedule';

/** Services, units (cars, boats, crews, bays, equipment) and categories: how they read, what the server allows, and their commands. */

type Draft<T>=Omit<T,'id'>&{id:string|null};
export type Service=Draft<InventoryService>;
export type Unit=Draft<InventoryResource>;
export type Category=Draft<InventoryCategory>;

export const quoted=(name:string)=>'"'+name+'"';
/** `"SUV", "Van" and "Truck"`, and only the first ones of many. */
export function listed(items:readonly {name:string}[],max=6):string{
  const names=items.slice(0,max).map(item=>quoted(item.name)),last=items.length>max?items.length-max+' more':names.pop()??'';
  return names.length?names.join(', ')+' and '+last:last;
}
export const counted=(count:number,what:string)=>count+' '+what+(count===1?'':'s');
/** Names are compared the way the product does it. */
export const fold=(name:string)=>name.normalize('NFKC').toLowerCase().trim();
/** The name of something that is linked. Two with the same name have their plate or a number, so that a change from one to the other can be seen. */
export function nameIn(list:readonly {id:string;name:string;vehicle?:InventoryVehicle|null}[],id:string|null|undefined):string|null{
  if(!id)return null;
  const item=list.find(entry=>entry.id===id),twins=list.filter(entry=>entry.name===item?.name);
  return !item?'Unknown':twins.length>1?item.name+' ('+(item.vehicle?.plate??twins.indexOf(item)+1)+')':item.name;
}
type Named={name:string}&Partial<Pick<Unit,'kind'|'vehicle'|'locationId'|'categoryId'>&Pick<Service,'rental'|'resourceId'>>;
/** A name on a card. If another service or unit has the same, with what tells them apart: the plate, or else the location, the category or the unit. */
export function nameOnCard(inventory:OwnerInventory,item:Named&{id:string|null}):string{
  const list:readonly (Named&{id:string})[]='kind' in item?inventory.resources:'rental' in item?inventory.services:inventory.categories;
  const own=fold(item.name),twins=list.filter(other=>other.id!==item.id&&fold(other.name)===own);
  const marks=(one:Named)=>[one.vehicle?.plate,nameIn(inventory.locations,one.locationId),nameIn(inventory.categories,one.categoryId),
    nameIn(inventory.resources,one.resourceId)];
  const mark=twins.length?marks(item).find((text,index)=>text&&twins.every(twin=>marks(twin)[index]!==text)):null;
  return mark?item.name+' ('+mark+')':nameIn(list,item.id)??item.name;
}

/** What a service uses: one unit, or any unit of a category. */
export const unitsOf=(inventory:OwnerInventory,service:Pick<Service,'resourceId'|'categoryId'>)=>inventory.resources.filter(unit=>
  service.resourceId?unit.id===service.resourceId:service.categoryId!==null&&unit.categoryId===service.categoryId);
export const servicesOf=(inventory:OwnerInventory,unit:Pick<Unit,'id'|'categoryId'>)=>inventory.services.filter(service=>
  service.resourceId?service.resourceId===unit.id:service.categoryId!==null&&service.categoryId===unit.categoryId);
/** Why a unit cannot be booked at all, or null when it can. */
export const unusable=(inventory:OwnerInventory,unit:Unit)=>!unit.active?'switched off':unit.maintenance?'out of service'
  :unit.locationId&&!inventory.locations.some(place=>place.id===unit.locationId&&place.active)?'at a closed location':null;

// ---- In words -----------------------------------------------------------------

export const SERVICE_TYPES:Record<InventoryServiceMode,string>={
  TIME_SLOT_SERVICE:'Appointment',CONFIGURABLE_PACKAGE:'Detailing package',DATE_RANGE_RESOURCE:'Rental',
  SCHEDULED_CAPACITY:'Shared tour, sold by the seat',EXCLUSIVE_RESOURCE_SLOT:'Private tour, one group at a time',RESERVATION_GROUP:'Outline of a combined trip',
};
export const UNIT_TYPES:Record<InventoryResourceKind,string>={
  vehicle:'Vehicle',atv:'ATV',motorcycle:'Motorcycle',vessel:'Boat',table:'Table',bay:'Bay',crew:'Crew',technician:'Technician',equipment:'Equipment',other:'Other',
};
/** Units that do the work of a service, with the name of the category they are in. */
export const TEAMS:Partial<Record<InventoryResourceKind,string>>={crew:'Crews',technician:'Technicians',bay:'Bays'};
const WHERE={Mobile:'at the customer',Shop:'in the shop',Both:'at the customer or in the shop'};
const status=(active:boolean)=>active?'switched on':'switched off';
const period=(minutes:number)=>({60:'hour',1440:'day',10080:'week'} as Record<number,string>)[minutes]??durationLabel(minutes);
/** What the price is for depends on the type of service: a visit, a guest, a whole group, or a day. */
export const pricePer=(service:Pick<Service,'mode'|'rental'>)=>service.rental?period(service.rental.periodMinutes)
  :service.mode==='SCHEDULED_CAPACITY'?'guest':service.mode==='EXCLUSIVE_RESOURCE_SLOT'?'group':null;
export const answerWords=(question:InventoryQuestion,currency:string,once='')=>
  ({quantity:'a number',multi_choice:'several answers possible',single_choice:'one answer'})[question.kind]+
  (question.kind==='quantity'||question.unitPrice||question.minQty||question.maxQty!==1
    ?' from '+question.minQty+' to '+question.maxQty+(question.unitPrice?', '+priceLabel(question.unitPrice,currency)+' each'+once:''):'')+
  (question.required?', required':', optional');

function describeService(service:Service,inventory:OwnerInventory):Description{
  const money=(amount:number)=>priceLabel(amount,inventory.currency),{rental,detailing}=service,per=pricePer(service);
  // Beside a price per day or guest it would look as if this were charged for each of them too.
  const once=per?', once per booking':'';
  const outline=service.mode==='RESERVATION_GROUP',guests=service.mode==='SCHEDULED_CAPACITY'||service.mode==='EXCLUSIVE_RESOURCE_SLOT';
  return [
    ['Name',service.name],['Type',SERVICE_TYPES[service.mode]],['Description',service.description||null],
    ['Price',outline&&!service.price?null:money(service.price)+(per?' per '+per:'')],
    // Customers pay it on top, so "no tax" has to be seen as well.
    ['Tax added on top',service.taxRateBp?percentLabel(service.taxRateBp):outline?null:'none'],
    ['Duration',outline&&!service.durationMinutes||rental?.periodMinutes===service.durationMinutes?null:durationLabel(service.durationMinutes)],
    ['Guests at most',guests||service.capacity!==1?String(service.capacity):null],
    ['Shortest rental',rental&&durationLabel(rental.minPeriods*rental.periodMinutes)],['Longest rental',rental&&durationLabel(rental.maxPeriods*rental.periodMinutes)],
    ['Deposit',rental?.depositAmount?money(rental.depositAmount)+', paid on top when booking, and you pay it back':null],
    ['Where',detailing&&WHERE[detailing.serviceMode]],['Service area',detailing?.serviceArea||null],
    ['Travel fee',detailing?.mobileSurcharge?money(detailing.mobileSurcharge):null],
    ...(detailing?.vehicles??[]).map(type=>['Vehicle type: '+type.label,percentLabel(type.multiplierBp)+' of the whole price, extras and travel fee included'] as const),
    ['Location',nameIn(inventory.locations,service.locationId)],
    ['Uses',nameIn(inventory.resources,service.resourceId)],['Uses one of',nameIn(inventory.categories,service.categoryId)],
    ['Time between bookings',service.turnaroundMinutes?durationLabel(service.turnaroundMinutes):null],
    ...service.addons.map(extra=>['Extra: '+extra.name,money(extra.price)+once] as const),
    ...service.questions.flatMap(question=>[['Question: '+question.prompt,answerWords(question,inventory.currency,once)] as const,
      ...question.choices.map(choice=>['Answer: '+question.prompt+' › '+choice.label,
        choice.priceDelta?'+ '+money(choice.priceDelta)+once:'no extra charge'] as const)]),
    ['Status',status(service.active)],
  ];
}
/** Whether things that are in both lists have changed places. */
const moved=(old:readonly string[],next:readonly string[])=>!same(old.filter(one=>next.includes(one)),next.filter(one=>old.includes(one)));
/** Every other row carries the name of its thing, so none of them shows that something only has another place. */
function movedIn(old:Service,next:Service):AssistantChange[]{
  type Listed=readonly {id:string;name?:string;prompt?:string;label?:string}[];
  const ids=(list:Listed)=>list.map(item=>item.id),words=(list:Listed)=>list.map(item=>item.name??item.prompt??item.label).join(' › ');
  const row=(field:string,from:Listed=[],to:Listed=[])=>moved(ids(from),ids(to))?describeChanges([[field,words(from)]],[[field,words(to)]]):[];
  return [...row('Order of extras',old.addons,next.addons),...row('Order of questions',old.questions,next.questions),
    ...next.questions.flatMap(question=>row('Order of answers: '+question.prompt,old.questions.find(item=>item.id===question.id)?.choices,question.choices)),
    ...row('Order of vehicle types',old.detailing?.vehicles,next.detailing?.vehicles)];
}
export function bookedAs(unit:Unit):string{
  const what=TEAMS[unit.kind]?'job':'place';
  return {exclusive:'one booking at a time'+(unit.capacity===1?'':' ('+unit.capacity+')'),
    pooled:unit.capacity===1?'one '+what+' at a time':'up to '+unit.capacity+' '+what+'s at the same time'}[unit.mode];
}
function describeUnit(unit:Unit,inventory:OwnerInventory):Description{
  const car=unit.vehicle;
  return [
    ['Name',unit.name],['Type',UNIT_TYPES[unit.kind]],['Booked as',bookedAs(unit)],
    ['Make',car&&car.make],['Model',car&&car.model],['Year',car&&String(car.year)],['Plate',car&&car.plate],
    ['Odometer',car&&car.odometer.toLocaleString('en-US')+' km'],
    ['Notes',car?.maintenanceNote||null],
    ['Category',nameIn(inventory.categories,unit.categoryId)],['Location',nameIn(inventory.locations,unit.locationId)],
    ['Time between bookings',unit.turnaroundMinutes?durationLabel(unit.turnaroundMinutes):null],
    ['Out of service',unit.maintenance?'yes':null],['Status',status(unit.active)],
  ];
}
const describeCategory=(category:Category):Description=>
  [['Name',category.name],['Description',category.description||null],['Status',status(category.active)]];

// ---- What the server would refuse ----------------------------------------------

/** The contract's messages are written for the fields of the Portal. These say the same to an owner. */
const PLAIN:Record<string,string>={
  'Remove invalid characters.':'Line breaks and special characters are not possible in this text.',
  'Each choice needs a unique label and identifier.':'Two answers to one question are the same.',
  'Each add-on needs a unique name and identifier.':'Two extras have the same name.',
  'Each question needs a unique prompt and identifier.':'Two questions are the same.',
  'Each vehicle type needs a unique label and identifier.':'Two vehicle types have the same name.',
  'Remove choices and set a valid quantity range.':'A question for a number has no answers to choose from, and its lowest number cannot be above the highest.',
  'Add at least one choice and remove quantity pricing.':
    'A question with answers to choose from needs at least one, and has no lowest or highest number and no price per unit.',
  'Specify the mobile service area for mobile work. Shop-only packages have no travel surcharge or service area.':
    'Work at the customer needs a service area. Work only in the shop has neither a service area nor a travel fee.',
  'Minimum rental periods must not exceed the maximum.':'The shortest rental is longer than the longest.',
  'Choose a specific resource or a category.':'A service uses either one unit or one category, not both.',
  'Only detailing packages use vehicle and location options.':'Only a detailing package has vehicle types, a service area and a travel fee.',
  'A detailing package supports up to five add-ons.':'A detailing package can have at most 5 extras.',
  'Only date-range rentals use rental pricing.':'Only a rental has a rental period and a deposit.',
  'A reservation group is an inactive outline with no pricing, timing or resource requirements.':
    'An outline of a combined trip has only a name and a description. It is never switched on.',
  'Rental duration must match one pricing period.':'The duration of a rental is one period of its price.',
  'Choose the rental location.':'A rental needs the location where customers collect it.',
  'Use a duration of 5 to 1,440 minutes.':'The duration has to be between 5 minutes and 24 hours.',
  'Use a duration of 5 to 10,080 minutes.':'A shared or private trip has to last between 5 minutes and 7 days. Only a rental can be longer.',
  'Only experiences with guest counts accept a guest limit.':'Only tours have a guest limit.',
  'Only rentals and private experiences use turnaround time.':
    'Only rentals and private tours have a time between bookings of their own. For other services it is set on the unit they use.',
  'Choose one pooled resource for scheduled capacity.':'A shared tour needs one unit that is sold by the seat, for example a boat, and not a category.',
  'Choose an exclusive resource or category before activating.':
    'Nothing is linked that could be booked. It needs a unit that takes one booking at a time, or a category of such units.',
  'Exclusive resources have capacity one.':
    'A unit that takes one booking at a time has no number of places or jobs. How many guests a private tour takes is set on the service.',
  'Fleet units are exclusive resources.':'A vehicle takes one booking at a time. It cannot be sold by the seat.',
  'Provide the vehicle details.':'A vehicle needs its make, model, year and plate.',
  'Vehicle details are only for fleet units.':'Only vehicles, ATVs and motorcycles have a make, model, year, plate, odometer and notes.',
  'Choose an active location in this business.':'The location does not exist or is closed.',
  'Choose an active category in this business.':'The category does not exist or is switched off.',
  'This category name is already in use.':'There is already a category with this name. A category that is switched off keeps its name too.',
  'This resource type does not apply to the business.':'This business cannot have units of this type.',
  'This booking model does not apply to the business.':'This business cannot have services of this type.',
};
const plainly=(error:z.ZodError)=>[...new Set(error.issues.map(issue=>
  PLAIN[issue.message]??(issue.path.length>1?issue.path.slice(1).map(String).join('.')+': ':'')+issue.message))].join(' ');
type Request={service:Service}|{resource:Unit}|{category:Category};
/** Asks the contract the same two questions as the server: is it valid by itself, and does it fit the rest of the catalog. */
function objection(inventory:OwnerInventory,action:'service'|'resource'|'category',request:Request):{plain:string|null;scope:string|null}{
  const parsed=SaveOwnerInventory.safeParse({action,revision:inventory.revision,idempotencyKey:'asked-before-saving',...request});
  if(!parsed.success)return {plain:plainly(parsed.error),scope:null};
  const scope=inventoryScopeError(inventory,parsed.data);
  return {plain:scope&&PLAIN[scope]||null,scope};
}

/** What exactly does not fit between a service and units it uses. The contract only says that something does not. */
function misfit(inventory:OwnerInventory,service:Service,units:readonly Unit[]):string|null{
  for(const unit of units){
    if(service.locationId&&unit.locationId!==service.locationId)
      return quoted(unit.name)+' is '+(unit.locationId?'at '+nameIn(inventory.locations,unit.locationId):'at no location')+', and the service is at '+
        nameIn(inventory.locations,service.locationId)+'. Both have to be at the same one.';
    if(service.mode==='SCHEDULED_CAPACITY'){
      if(unit.mode!=='pooled')return quoted(unit.name)+' takes one booking at a time. A shared tour needs a unit that is sold by the seat.';
      if(unit.capacity<service.capacity)return quoted(unit.name)+' has '+counted(unit.capacity,'place')+', fewer than the guest limit of '+service.capacity+'.';
    }else if((service.rental||service.mode==='EXCLUSIVE_RESOURCE_SLOT')&&unit.mode!=='exclusive')
      return quoted(unit.name)+' is shared by several bookings. '+(service.rental?'A rental':'A private tour')+' needs a unit that takes one booking at a time.';
  }
  return null;
}
/** Why the server would not save this service, in words that say what is missing. `without`: how a service that is switched off can do without units. */
export function serviceProblem(inventory:OwnerInventory,service:Service,without='leave the unit and the category out for now: then the service stays switched off.'):string|null{
  const {plain,scope}=objection(inventory,'service',{service});
  if(plain)return plain;
  if(scope==='Choose a resource that matches this service location, allocation mode and capacity.')
    return misfit(inventory,service,unitsOf(inventory,service))??'The unit it should use does not exist.';
  if(scope==='No eligible resource is available for this service.'){
    const units=unitsOf(inventory,service);
    return (units.length?'Nothing it uses can be booked: '+units.slice(0,5).map(unit=>quoted(unit.name)+' is '+unusable(inventory,unit)).join(', ')+'.'
      :'There is no unit in the category '+quoted(nameIn(inventory.categories,service.categoryId)!)+' yet.')+
      // Not even a service that is switched off can get units that nobody can book. Work of a crew cannot do without one.
      (service.active?'':' Put that right first'+(service.mode==='TIME_SLOT_SERVICE'||service.detailing?'.'
        :', or '+without));
  }
  return scope;
}
function unitProblem(inventory:OwnerInventory,unit:Unit):string|null{
  const {plain,scope}=objection(inventory,'resource',{resource:unit}),users=servicesOf(inventory,unit),category=quoted(nameIn(inventory.categories,unit.categoryId)??'');
  const wayOut=(link:string)=>'. First switch that off and take the '+link+' out of it, then change the unit, and then put it back.';
  if(TEAMS[unit.kind]&&unit.mode==='exclusive'&&unit.capacity>1)
    return (unit.categoryId?'Everything in the category '+category+' takes':'It takes')+' one booking at a time, so it has no number of jobs. '+
      'To do more at the same time, add one '+UNIT_TYPES[unit.kind].toLowerCase()+' for each job.';
  if(plain)return plain;
  switch(scope){
    case 'Use a unique fleet identifier.':{
      const twin=inventory.resources.find(other=>other.id!==unit.id&&other.vehicle&&fold(other.vehicle.plate)===fold(unit.vehicle!.plate))!;
      return quoted(twin.name)+' already has the plate '+unit.vehicle!.plate+(twin.active?'.':'. It is switched off, but keeps its plate.');
    }
    case 'Resources in this category must share a type, allocation mode and location.':
      return 'Everything in the category '+category+' has to be of the same type, at the same location and booked in the same way.';
    case 'Remove existing service requirements before changing this resource type, allocation mode or location.':
      return 'It cannot get another location while it is used by '+listed(users)+wayOut('unit');
    case 'A linked category must retain at least one matching resource.':{
      const before=inventory.resources.find(other=>other.id===unit.id)!;
      return 'It is the last unit in '+quoted(nameIn(inventory.categories,before.categoryId)!)+', which is used by '+listed(servicesOf(inventory,before))+
        wayOut('category');
    }
    case 'This resource change conflicts with a service requirement.':
      for(const service of users){
        const problem=misfit(inventory,service,[unit]);
        if(problem)return 'It does not fit '+quoted(service.name)+'. '+problem;
      }
  }
  return scope;
}
function categoryProblem(inventory:OwnerInventory,category:Category):string|null{
  const {plain,scope}=objection(inventory,'category',{category});
  if(scope!=='Deactivate or move active services and resources before disabling this category.')return plain??scope;
  return 'It is still used by '+listed([...inventory.services,...inventory.resources].filter(item=>item.active&&item.categoryId===category.id))+
    '. Switch these off or take them out of the category first.';
}

/** Whether somebody can choose this without anything to pay. The checkout refuses that. */
export const costsNothing=(service:Service)=>service.mode!=='RESERVATION_GROUP'&&!service.price&&!service.rental?.depositAmount&&
  !(service.detailing?.serviceMode==='Mobile'&&service.detailing.mobileSurcharge)&&
  !service.questions.some(question=>question.required&&(question.kind==='quantity'
    ?question.minQty*question.unitPrice>0:question.choices.every(choice=>choice.priceDelta>0)));

// ---- Bookings that stand in the way ---------------------------------------------

/**
 * Which lines of a bill become different when a question changes. Null when that
 * could concern anybody, because an answer that costs nothing is on no bill.
 */
function changedLines(old:InventoryQuestion,next:InventoryQuestion|undefined):string[]|null{
  const code='question:'+old.id,number=(question:InventoryQuestion)=>question.kind==='quantity';
  if(!next||next.required&&!old.required||number(old)!==number(next)||old.kind==='multi_choice'&&next.kind==='single_choice'||
    next.minQty>old.minQty||next.maxQty<old.maxQty||!old.unitPrice&&next.unitPrice)return null;
  const choices=old.choices.map(choice=>({choice,now:next.choices.find(item=>item.id===choice.id)}));
  if(choices.some(({choice,now})=>!now||!choice.priceDelta&&now.priceDelta))return null;
  return old.prompt!==next.prompt||old.unitPrice!==next.unitPrice?[code]:choices.filter(({choice,now})=>!same(choice,now)).map(({choice})=>code+':'+choice.id);
}
/**
 * Upcoming bookings that can be moved now and not after this change. The server
 * moves a booking only if today's catalog gives exactly the bill that was paid,
 * the names on it included. What nobody has booked does not matter.
 */
export async function frozenBookings(view:BusinessView,before:InventoryService,after:Service):Promise<OperationBooking[]>{
  const terms=after.rental,questions=before.questions.map(question=>changedLines(question,after.questions.find(next=>next.id===question.id)));
  const all=before.price!==after.price||before.taxRateBp!==after.taxRateBp||before.rental?.depositAmount!==terms?.depositAmount||
    before.name!==after.name&&before.mode!=='SCHEDULED_CAPACITY'||questions.includes(null)||
    after.questions.some(question=>question.required&&!before.questions.some(old=>old.id===question.id));
  const codes=[...questions.flatMap(lines=>lines??[]),
    ...before.addons.filter(extra=>!same(extra,after.addons.find(next=>next.id===extra.id)??null)).map(extra=>'addon:'+extra.id)];
  // A bill has the answers in the order in which the service asks for them, and the extras in the order in which they were chosen.
  const asked=(service:Service)=>service.questions.flatMap(({id,choices})=>choices.length?choices.map(choice=>'question:'+id+':'+choice.id):['question:'+id]);
  const order=asked(after),swapped=moved(asked(before),order);
  if(!all&&!swapped&&!codes.length&&same(before.rental,terms))return [];
  return (await openBookings(view,{serviceId:before.id})).filter(booking=>booking.actions.includes('reschedule')&&(all||
    swapped&&moved(booking.pricing.lines.map(line=>line.code),order)||
    booking.pricing.lines.some(line=>codes.some(code=>line.code===code||line.code.startsWith(code+':')))||
    terms!==null&&(booking.periods<terms.minPeriods||booking.periods>terms.maxPeriods)));
}
/** What the database keeps as it is while a service has upcoming bookings. */
const FIXED:readonly (readonly [keyof InventoryService,string])[]=[
  ['durationMinutes','the duration'],['locationId','the location'],['resourceId','the unit it uses'],['categoryId','the category it uses'],
  ['capacity','the guest limit'],['turnaroundMinutes','the time between bookings'],['detailing','where the work is done, the travel fee and the vehicle types'],
  ['active','the status']];
async function serviceBlocked(view:BusinessView,before:InventoryService,after:Service):Promise<string|null>{
  const fixed=FIXED.filter(([key])=>!same(before[key],after[key]));
  const bookings=fixed.length?await openBookings(view,{serviceId:before.id}):[];
  if(!bookings.length)return null;
  const has=quoted(before.name)+' has '+counted(bookings.length,'upcoming booking')+': '+namedBookings(bookings,(await view.operations()).timezone)+'. ';
  return before.active&&!after.active?has+'It can only be switched off when no booking is left. Cancel what is left, or close it for the time after the '+
      'last booking, so that no new ones come in.'
    :has+'As long as there is one, this cannot change: '+fixed.map(([,words])=>words).join(', ')+'. Cancel what is left, or add a new service with the new '+
      'values and switch this one off later.';
}
interface Holders {out:OperationBooking[];reserved:OperationBooking[];/** Over, but the unit is still being made ready until then. */over:OperationBooking[];readyAt:number}
/** Bookings that hold a unit: it is out, reserved for them, or needs time after them, as in the database. */
export async function holdersOf(view:BusinessView,unit:InventoryResource):Promise<Holders>{
  if(!view.has('operations'))return {out:[],reserved:[],over:[],readyAt:0};
  const {bookings,now}=await view.operations(),{services}=await view.inventory(),schedules=view.has('calendar')?(await view.calendar()).schedules:[];
  const mine=bookings.filter(booking=>booking.resourceId===unit.id&&booking.state!=='cancelled').sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  const out=mine.filter(booking=>booking.state==='confirmed'&&(booking.phase==='IN_USE'||booking.phase==='CHECKED_IN'&&booking.mode==='DATE_RANGE_RESOURCE'));
  const held=mine.flatMap(booking=>{
    const policy=schedules.find(schedule=>schedule.scope==='service'&&schedule.targetId===booking.serviceId)?.policy;
    const pause=Math.max(unit.turnaroundMinutes,services.find(service=>service.id===booking.serviceId)?.turnaroundMinutes??0);
    const minutes=pause+(policy?policy.cleanupMinutes+policy.travelMinutes:0),{turnaroundUntil,end,phase}=booking;
    const until=turnaroundUntil?Date.parse(turnaroundUntil):Date.parse(end)+minutes*60000;
    return out.includes(booking)||until<=Date.parse(now)?[]:[{booking,until,isOver:phase==='RETURNED'||phase==='COMPLETED'||Date.parse(end)<=Date.parse(now)}];
  }),over=held.filter(({isOver})=>isOver);
  return {out,reserved:held.filter(({isOver})=>!isOver).map(({booking})=>booking),over:over.map(({booking})=>booking),readyAt:Math.max(0,...over.map(({until})=>until))};
}
async function unitBlocked(view:BusinessView,before:InventoryResource,after:Unit):Promise<string|null>{
  if(same({...before,name:''},{...after,name:''}))return null;
  const {out,reserved,over,readyAt}=await holdersOf(view,before);
  if(![out,reserved,over].some(list=>list.length))return null;
  const {timezone}=await view.operations(),name=quoted(before.name);
  if(out.length)return name+' is out with a customer: '+namedBookings(out,timezone)+'. Until it is back, only its name can change.';
  if(!reserved.length)return name+' is still being made ready after '+namedBookings(over,timezone)+'. This is possible from '+instantLabel(readyAt,timezone)+' on.';
  // A second crew does more. A boat with more seats is still one boat.
  const more=TEAMS[before.kind]&&before.capacity<after.capacity;
  return name+' is reserved: '+namedBookings(reserved,timezone)+'. As long as that is so, only its name can change. '+(more
    ?'To do more at the same time, add another '+UNIT_TYPES[before.kind].toLowerCase()+(before.categoryId?' to its category. That is possible at any time.'
      :' and a copy of each service that uses this one.')
    :(before.categoryId?'Give these bookings another unit of the same category, or cancel them first.':'Wait until they are over, or cancel them first.')+
      ' If it cannot be used on certain days, close it on those days instead.');
}

// ---- The commands -----------------------------------------------------------------

type Item=InventoryService|InventoryResource|InventoryCategory;
/** What a change holds: fields, fields of nested terms, and entries of a list by their id. Everything else stays as it is at that moment. */
export type Change<T>=T extends readonly (infer Entry)[]?(Change<Entry>&{id:string;remove?:true})[]:T extends object?{[Key in keyof T]?:Change<T[Key]>}:T;
type Command<T>={id:null;value:Omit<T,'id'>}|{id:string;patch:Change<Omit<T,'id'>>};
type Entry={id:string;remove?:true};
export function merged<T>(old:T,patch:Change<T>):T{
  if(Array.isArray(patch)){
    const changes=patch as Entry[],gone=new Set(changes.flatMap(entry=>entry.remove?[entry.id]:[])),list=(old as Entry[]).filter(item=>!gone.has(item.id));
    // One that is taken out and also there as a whole comes back at the end.
    return [...list.map(item=>changes.filter(entry=>entry.id===item.id).reduce((now,entry)=>merged(now,entry),item)),
      ...changes.filter(entry=>!entry.remove&&!list.some(item=>item.id===entry.id))] as T;
  }
  return old&&patch&&typeof patch==='object'
    ?{...old,...Object.fromEntries(Object.entries(patch).map(([key,value])=>[key,merged(old[key as keyof T],value)]))}:patch as T;
}

type Links=Partial<Pick<InventoryService,'locationId'|'resourceId'|'categoryId'>>;
type Fields=Links&Partial<Pick<InventoryService,'mode'|'active'|'capacity'|'durationMinutes'|'turnaroundMinutes'>>&{rental?:object|null};
/** What decides at which times a service can start. */
const TIMING=['durationMinutes','turnaroundMinutes','rental','active','resourceId','categoryId'] as const;
/** The same for a unit: whether, where and how soon again it can be used. */
const USED=['turnaroundMinutes','active','maintenance','locationId','categoryId'] as const;
type Parts={twins?:number;frozen?:boolean;starts?:StartsTold;services:Record<string,StartsTold>;rest:object};
/** The three kinds differ in their words and rules. How they are shown, compared, foreseen and saved is the same. */
function catalogKind<T extends Item>(spec:{
  action:'service'|'resource'|'category';object:'service'|'unit'|'category';list:'services'|'resources'|'categories';command:z.ZodType;
  /** The contract for the thing as a whole. */
  whole:z.ZodType;
  describe(item:Draft<T>,inventory:OwnerInventory):Description;
  /** Rows for what only changed places in one of its lists. */
  moved?(before:T,after:Draft<T>):AssistantChange[];
  /** Whether one is most likely the other, so that a second one would be a mistake. */
  twin?(one:T,other:Draft<T>):boolean;
  /** What has to be settled before these fields can be set. */
  reads(fields:Fields):string[];
  touches?(fields:Fields):string[];
  /** What this change takes along, besides the thing itself. */
  writes?(id:string,fields:Fields):string[];
  problem(inventory:OwnerInventory,item:Draft<T>,before:T|null):string|null;
  /** Bookings the server protects from this change. */
  blocked?(view:BusinessView,before:T,after:Draft<T>):Promise<string|null>;
  /** What the owner is told besides the changed values. */
  told?(view:BusinessView,before:T,after:Draft<T>):Promise<Json>;
  held?(id:string|null):{serviceId:string|null;resourceId:string|null};
}):Kind{
  /** The first service or unit fixes the time zone for good, a category does not. */
  const fixes=(command:Command<T>)=>command.id===null&&spec.action!=='category';
  const items=(inventory:OwnerInventory)=>inventory[spec.list] as unknown as T[];
  const fields=(command:Command<T>)=>(command.id===null?command.value:command.patch) as Fields;
  function outcome(inventory:OwnerInventory,command:Command<T>):{before:T|null;after:Draft<T>}{
    if(command.id===null)return {before:null,after:{...command.value,id:null}};
    const before=items(inventory).find(item=>item.id===command.id);
    if(!before)throw Object.assign(new Error('NOT_AVAILABLE'),{code:'NOT_AVAILABLE'});
    return {before,after:merged(before,command.patch as Change<T>)};
  }
  /** Not when an extra, a question, an answer or a vehicle type that it changes has been removed elsewhere since, because only the changed half of it would come back, or when one with the same name was added. */
  const whole=(item:unknown)=>spec.whole.safeParse(item).success;
  const rows=(inventory:OwnerInventory,before:T|null,after:Draft<T>)=>
    [...describeChanges(before&&spec.describe(before,inventory),spec.describe(after,inventory)),...before&&spec.moved?.(before,after)||[]];
  return defineKind<Command<T>,Json>({
    kind:`inventory.${spec.action}`,area:'catalog',object:spec.object,command:spec.command as z.ZodType<Command<T>>,
    creates:command=>command.id===null,
    writes:command=>command.id===null?[]:[spec.object+':'+command.id,...spec.writes?.(command.id,fields(command))??[]],
    touches:command=>['catalog',...spec.touches?.(fields(command))??[]],
    reads:command=>[...spec.reads(fields(command)),...(fixes(command)?['business']:command.id!==null&&spec.blocked?['bookings']:[])],
    async loses(view,command){
      if(command.id===null||!view.has('calendar'))return [];
      const calendar=await view.calendar(),{inventory}=calendar,{before,after}=outcome(inventory,command);
      if(!before||[...TIMING,...USED].every(key=>same((before as Fields)[key as keyof Fields],(after as Fields)[key as keyof Fields])))return [];
      const list=items(inventory).map(item=>item===before?{...after,id:before.id}:item);
      return startsLost(calendar,{...calendar,inventory:{...inventory,[spec.list]:list}},spec.object==='unit'?{unit:command.id}:{service:command.id});
    },
    // Of a change exactly what the card says, so whatever somebody else does in between either shows or does not matter.
    async facts(view,command):Promise<Json>{
      const inventory=await view.inventory(),{before,after}=outcome(inventory,command),uses=after as Links;
      if(before&&!whole(after))throw new StaleProposal('What this proposal changes has been edited since it was written, and the two do not fit together any more.');
      if(before)return {changes:rows(inventory,before,after) as unknown as Json,...(spec.told?{told:await spec.told(view,before,after)}:{})};
      const {twin}=spec;
      return {...(twin?{twins:items(inventory).filter(item=>twin(item,after)).length}:{}),location:nameIn(inventory.locations,uses.locationId),unit:nameIn(inventory.resources,uses.resourceId),
        category:nameIn(inventory.categories,uses.categoryId),timezone:fixes(command)&&view.has('settings')?(await view.settings()).timezone:null};
    },
    // The bookings that a warning was about may be over by now. One that has come in since has to be on the card. And one more of
    // the same thing means that somebody has added it by hand meanwhile, or that it was on another card.
    holds(before,after){
      const [then,now]=([before,after] as {twins?:number;told?:{frozen?:boolean;starts?:StartsTold;services?:Record<string,StartsTold>}}[])
        .map(({twins,told:{frozen,starts,services={},...told}={},...rest})=>({twins,frozen,starts,services,rest:{...rest,told}})) as [Parts,Parts];
      if((now.twins??0)>(then.twins??Infinity))return 'There is a '+spec.object+' like this now that was not there when the proposal was written.';
      return same(then.rest,now.rest)&&(then.frozen===now.frozen||!now.frozen)&&(then.starts&&now.starts?stillSo(then.starts,now.starts):!then.starts===!now.starts)&&
        unitStillSo(then.services,now.services);
    },
    async show(command,_facts,view){
      const inventory=await view.inventory(),{before,after}=outcome(inventory,command);
      return {target:{id:command.id,name:nameOnCard(inventory,before??after)},changes:rows(inventory,before,after)};
    },
    async refusal(view,command){
      const inventory=await view.inventory(),{before,after}=outcome(inventory,command),problem=spec.problem(inventory,after,before);
      const name=quoted(nameOnCard(inventory,before??after)),labels=spec.describe(after,inventory).map(([field])=>field);
      if(new Set(labels).size!==labels.length)return name+': '+(problem??'Two questions or answers could not be told apart. Word them differently.');
      return problem?name+': '+problem:before&&spec.blocked?await spec.blocked(view,before,after):null;
    },
    project:{
      settings:(settings,command)=>fixes(command)?{...settings,timezoneLocked:true}:settings,
      inventory:(inventory,command,created)=>({...inventory,[spec.list]:command.id===null?[...items(inventory),{...command.value,id:created}]
        :items(inventory).map(item=>{
          // Only the one that changes is checked. All of them, for every step of every card that waits, would take seconds.
          const next=item.id===command.id?merged(item,command.patch as Change<T>):item;
          return next===item||whole(next)?next:item;
        })}),
    },
    ...(spec.held?{contended:command=>spec.held!(command.id)}:{}),
    async apply({port,view,command,key}){
      const inventory=await view.inventory(),{before,after}=outcome(inventory,command);
      const saved=await port.inventory!.write({action:spec.action,revision:inventory.revision,idempotencyKey:key,[spec.action]:after} as unknown as SaveOwnerInventory);
      const item=items(saved).find(entry=>entry.id===saved.lastObjectId)!,name=quoted(nameOnCard(saved,item));
      return {object:{type:spec.object,id:item.id,name:item.name},lines:[before
        ?'Changed '+name+'. '+rows(saved,before,item as Draft<T>).map(change=>change.field+': '+(change.after??'removed')).join('. ')+'.'
        :'Added the '+spec.object+' '+name+'.']};
    },
  });
}

const id=z.guid(),{id:_service,mode:serviceMode,...serviceFields}=InventoryService.shape,{id:_category,...categoryFields}=InventoryCategory.shape;
const {id:_unit,kind:unitKind,mode:unitMode,vehicle,...unitFields}=InventoryResource.shape;
const some=(shape:z.ZodRawShape)=>z.strictObject(shape).partial();
const entries=(shape:z.ZodRawShape&{id:z.ZodType})=>z.array(some({...shape,remove:z.literal(true)}).extend({id:shape.id}));
/** The type of something is chosen once. The server refuses to change it as soon as hours or bookings depend on it. */
const commandOf=(whole:z.ZodRawShape,changing:z.ZodRawShape)=>
  z.union([z.strictObject({id:z.null(),value:z.strictObject(whole)}),z.strictObject({id,patch:some(changing)})]);
const links=(fields:Links)=>[...(fields.locationId?['location:'+fields.locationId]:[]),...(fields.resourceId?['unit:'+fields.resourceId]:[]),
  ...(fields.categoryId?['category:'+fields.categoryId]:[])];

export const services=catalogKind<InventoryService>({
  action:'service',object:'service',list:'services',
  command:commandOf({mode:serviceMode,...serviceFields},{...serviceFields,rental:some(InventoryRental.shape),addons:entries(InventoryAddon.shape),
    questions:entries({...InventoryQuestion.shape,choices:entries(InventoryChoice.shape)}),
    detailing:some({...InventoryDetailing.shape,vehicles:entries(InventoryDetailing.shape.vehicles.element.shape)})}),
  whole:InventoryService,describe:describeService,moved:movedIn,blocked:serviceBlocked,held:serviceId=>({serviceId,resourceId:null}),
  twin:(one,other)=>alike(one.name,other.name),
  // The server checks an active service as a whole, so even its price is stuck while its only car is out of service.
  problem(inventory,service,before){
    const problem=serviceProblem(inventory,service);
    return problem&&before?.active&&service.active&&serviceProblem(inventory,before)
      ?problem+' Put that right first, or switch the service off in the same change.':problem;
  },
  // The form and the website stop with it. A card that brings them online and was written before has to be decided first.
  writes:(service,fields)=>fields.active===false?['form:'+service,'website:'+service]:[],
  // Switching on and a new guest limit depend on units that the command does not name, and what a card says about start times on the hours.
  reads:fields=>[...links(fields),...(!fields.mode&&(fields.active||fields.capacity)?['catalog']:[]),...(!fields.mode&&TIMING.some(key=>fields[key])?['hours']:[])],
  async told(view,before,after):Promise<Json>{
    const frozen=(await frozenBookings(view,before,after)).length>0;
    if(!after.active||!view.has('calendar')||TIMING.every(key=>same(before[key],after[key])))return {frozen};
    // The card says which start times are lost on which days, or that nobody can book it any more. Without hours there is nothing to say yet.
    const calendar=await view.calendar(),{services}=calendar.inventory,old=services.find(item=>item.id===before.id);
    if(!old||[null,before.id].some(target=>!calendar.schedules.some(item=>item.targetId===target)))return {frozen};
    await pause();
    const now={...after,id:before.id};
    return {frozen,starts:await startsTold(calendar,{...calendar,inventory:{...calendar.inventory,services:services.map(item=>item===old?now:item)}},now,old)};
  },
});
export const units=catalogKind<InventoryResource>({
  action:'resource',object:'unit',list:'resources',
  command:commandOf({kind:unitKind,mode:unitMode,vehicle,...unitFields},{...unitFields,vehicle:some(InventoryVehicle.shape)}),
  whole:InventoryResource,describe:describeUnit,problem:unitProblem,blocked:unitBlocked,held:resourceId=>({serviceId:null,resourceId}),
  // Many cars of one model are normal. Their plates tell them apart.
  twin:(one,other)=>fold(one.name)===fold(other.name)&&one.vehicle?.plate===other.vehicle?.plate,
  // A service that uses a category waits for the units that are added to it.
  touches:fields=>fields.categoryId?['category:'+fields.categoryId]:[],
  // The card names the services that lose start times with it, or that nobody can book any more.
  async told(view,before,after):Promise<Json>{
    if(!view.has('calendar')||USED.every(key=>same(before[key],after[key])))return {};
    const calendar=await view.calendar(),{resources}=calendar.inventory,now={...after,id:before.id};
    return {services:await unitTold(calendar,{...calendar,inventory:{...calendar.inventory,resources:resources.map(item=>item.id===before.id?now:item)}},before.id)};
  },
  reads:fields=>[...links(fields),...(!fields.mode&&(fields.locationId!==undefined||fields.categoryId!==undefined||fields.capacity)?['catalog']:[])],
});
export const categories=catalogKind<InventoryCategory>({
  action:'category',object:'category',list:'categories',command:commandOf(categoryFields,categoryFields),
  whole:InventoryCategory,describe:describeCategory,problem:categoryProblem,
  reads:fields=>fields.active===false?['catalog']:[],
});
