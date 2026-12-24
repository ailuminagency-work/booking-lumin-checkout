import {z} from 'zod';
import {
  inventoryResourceKinds,type BusinessType,type InventoryAddon,type InventoryCategory,type InventoryChoice,type InventoryDetailing,type InventoryQuestion,
  type InventoryRental,type InventoryResource,type InventoryResourceKind,type InventoryService,type InventoryServiceMode,type InventoryVehicle,
  type OperationBooking,type OwnerInventory,
} from '@lumin/contracts';
import {same} from '../changes';
import {namedBookings,openBookings} from '../impact';
import type {AreaModule} from '../kinds';
import {fromMinor,percentLabel,PERCENT_PATTERN,toBasisPoints,toMinor} from '../money';
import {CURSOR,pageOf,waitingFor} from '../results';
import {durationLabel} from '../time';
import {CannotPropose,defineTool,type Json,type ReadPort,type StepDraft,type ToolContext,type ToolOutcome} from '../types';
import {
  answerWords,bookedAs,categories,counted,fold,frozenBookings,holdersOf,listed,merged,nameIn,pricePer,quoted,SERVICE_TYPES,serviceProblem,
  services,servicesOf,unitsOf,units,UNIT_TYPES,unusable,WORK,type Change,type Service,type Unit,
} from './catalog-core';
import {backOnline} from './forms-core';

/** The skill for services, prices, extras and questions, for the units they use, and for categories of units. */

const refuse=(message:string):never=>{throw new CannotPropose(message);};
/** Only the fields that were given. A missing one must not look like a change to nothing. */
const given=<T extends object>(fields:T):T=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==undefined)) as T;
/** Reads a value if there is one. */
const maybe=<In,Out>(value:In|undefined,read:(value:In)=>Out)=>value===undefined?undefined:read(value);
const byId=<T extends {id:string}>(list:readonly T[],id:string,what:string):T=>
  list.find(item=>item.id===id)??refuse('There is no '+what+' with the id '+id+'. Look it up with get_catalog.');

// ---- Values as the model writes them ------------------------------------------------

const PRICE='Plain amount, e.g. "49.50".';
/** Line breaks are not possible in any text of the catalog. */
const line=(text:string)=>text.replace(/\s+/g,' ').trim();
const amount=(value:string,currency:string,what:string)=>toMinor(value.trim(),currency)??
  refuse('Write '+what+' as a plain amount in '+currency+' such as "'+fromMinor(4950,currency)+'". "'+value+'" is not one.');
const taxOf=(value:string)=>toBasisPoints(value.trim())??refuse('Write the tax as a percentage from 0 to 100 such as "7.25". "'+value+'" is not one.');
function shareOf(value:string):number{
  const [whole,part='']=value.trim().split('.');
  return PERCENT_PATTERN.test(value.trim())?Number(whole+part.padEnd(2,'0'))
    :refuse('Write what a vehicle type costs in percent of the price such as "100" or "125". "'+value+'" is not one.');
}
const MINUTES={minute:1,hour:60,day:1440,week:10080};
function periodOf(value:string):number{
  const found=/^(?:(?:per|each|a|an|one) )?(?:(\d{1,4}) )?(minute|hour|day|week)s?$/.exec(line(value).toLowerCase());
  return found?Number(found[1]??1)*MINUTES[found[2] as keyof typeof MINUTES]
    :refuse('Write the rental period as "hour", "day", "week", or for example "30 minutes". "'+value+'" is not one. '+
      'A month has no fixed length, so use "30 days".');
}

// ---- What the model can say about a service ------------------------------------------

/** The schema does not ask for a uuid, because the model may write `ref:boat` wherever an id is wanted. */
const id=z.string().refine(value=>z.guid().safeParse(value).success,'Use an id from a look-up, or the ref of a waiting proposal.');
const NewExtra=z.strictObject({
  name:z.string().describe('As customers read it, e.g. "Inside windows".'),price:z.string().describe('Added once to a booking, "0" for free. '+PRICE),
});
const NewChoice=z.strictObject({
  label:z.string().describe('e.g. "3 or more"'),extra_price:z.string().optional().describe('Added when it is chosen. Leave out for no charge.'),
});
const NewQuestion=z.strictObject({
  text:z.string().describe('e.g. "How many bedrooms?"'),
  kind:z.enum(['choose_one','choose_several','number']).describe('How customers answer. A question with a free text belongs in the booking form instead.'),
  required:z.boolean().optional().describe('Whether it has to be answered. Leave out for true.'),
  choices:z.array(NewChoice).max(20).optional().describe('The answers of choose_one and choose_several.'),
  unit_price:z.string().optional().describe('Only for number: added for each one, e.g. "15" per bedroom.'),
  min:z.number().int().optional().describe('Only for number. Leave out for 0.'),max:z.number().int().optional().describe('Only for number. Leave out for 100.'),
});
const NewVehicleType=z.strictObject({
  name:z.string().describe('e.g. "SUV"'),
  price_percent:z.string().describe('What it costs in percent of the whole price, extras included: "100" for the normal price, "125" for a quarter more.'),
});
const WHERE={shop:'Shop',mobile:'Mobile',both:'Both'} as const;
const area=z.string().optional().describe('For work at the customer: exactly how every address there ends, e.g. "Miami, FL". '+
  'Only one place is possible, because customers can book only when their address ends with these words.');
const NewService=z.strictObject({
  name:z.string().describe('As customers read it, e.g. "Deep clean".'),
  description:z.string().optional().describe('For the owner\'s own overview. Customers do not see it on the booking form, so what they must know belongs in the name.'),
  kind:z.enum(['shared_tour','private_tour','rental','combined_outline']).optional().describe('Only for tours businesses, and required there. '+
    'shared_tour: guests buy seats. private_tour: one group books the whole boat. rental: customers take something for a while. '+
    'combined_outline: only the name of a combined trip, which cannot be booked.'),
  price:z.string().optional()
    .describe('For a visit, for one guest of a shared tour, for the whole group of a private tour, or for one rental period. '+PRICE),
  tax_percent:z.string().optional().describe('Added on top of the price, e.g. "7.25". Leave out for none.'),
  duration_minutes:z.number().int().optional().describe('How long it takes, e.g. 150. Not for rentals.'),
  guest_limit:z.number().int().optional()
    .describe('Tours: the most guests in one private group, or on one departure of a shared tour. Left out for a shared tour: all places of its unit.'),
  turnaround_minutes:z.number().int().optional().describe('Rentals and private tours: time between two bookings, e.g. for cleaning.'),
  location_id:id.optional().describe('Where it takes place or is collected. Rentals need one, and left out it is the location of their units.'),
  unit_id:id.optional().describe('The one boat, car, crew or bay it uses. Cleaning, junk removal and detailing find their crew or bay by themselves.'),
  category_id:id.optional().describe('Instead of unit_id: any free unit of this category. Not for shared tours.'),
  rental:z.strictObject({
    period:z.string().describe('What one price is for: "hour", "day", "week", "30 minutes" or "4 hours".'),
    minimum:z.number().int().min(1).optional().describe('Shortest rental, in periods. Leave out for 1.'),
    maximum:z.number().int().min(1).optional().describe('Longest rental, in periods, e.g. 30.'),
    deposit:z.string().optional().describe('Paid on top and not taxed. '+PRICE),
  }).optional().describe('Required for every rental.'),
  detailing:z.strictObject({
    where:z.enum(['shop','mobile','both']).describe('mobile: at the customer. both: the customer chooses.'),service_area:area,
    travel_fee:z.string().optional().describe('Added for work at the customer. '+PRICE),
    vehicle_types:z.array(NewVehicleType).max(5).optional().describe('Leave out when every vehicle costs the same.'),
  }).optional().describe('Car detailing: needed for work at the customer, because only then customers are asked for the address, and for prices by vehicle type.'),
  extras:z.array(NewExtra).max(20).optional().describe('What customers can add. At most 5 together with `detailing`.'),
  questions:z.array(NewQuestion).max(20).optional().describe('What customers are asked because it changes the price.'),
  active:z.boolean().optional().describe('Leave out: it is switched on if everything it needs is there. false keeps it off.'),
});
type NewService=z.output<typeof NewService>;

const renamed=z.string().optional().describe('Only for another name or text.');
const ChangedExtra=z.strictObject({name:z.string().describe('Its present name.'),new_name:renamed,price:z.string().optional().describe(PRICE)});
const ChangedChoice=z.strictObject({
  label:z.string().describe('Its present text.'),new_label:renamed,extra_price:z.string().optional().describe('Added when it is chosen. '+PRICE),
});
const ChangedQuestion=z.strictObject({
  text:z.string().describe('Its present text.'),new_text:renamed,required:z.boolean().optional().describe('Whether it has to be answered.'),
  kind:z.enum(['choose_one','choose_several']).optional().describe('To ask for a number instead, remove the question and add a new one.'),
  unit_price:z.string().optional().describe('Only for number. '+PRICE),min:z.number().int().optional().describe('Only for number.'),
  max:z.number().int().optional().describe('Only for number.'),
  add_choices:z.array(NewChoice).max(20).optional().describe('More answers.'),
  change_choices:z.array(ChangedChoice).max(20).optional().describe('Answers that stay, but change.'),
  remove_choices:z.array(z.string()).max(20).optional().describe('Texts of the answers that go.'),
});
const ChangedVehicleType=z.strictObject({
  name:z.string().describe('Its present name.'),new_name:renamed,price_percent:z.string().optional().describe('In percent of the price, e.g. "125".'),
});
const {description,price,duration_minutes,turnaround_minutes}=NewService.shape;
const ServiceChange=z.strictObject({
  service_id:id.describe('From get_catalog.'),name:z.string().optional().describe('The new name.'),
  description,price,tax_percent:z.string().optional().describe('Added on top of the price, e.g. "7.25", or "0" for none.'),duration_minutes,
  guest_limit:z.number().int().optional().describe('Only for tours: the most guests in one group or on one departure.'),turnaround_minutes,
  active:z.boolean().optional().describe('true switches it on, false switches it off. Nothing can be deleted.'),
  location_id:id.nullable().optional().describe('null for none.'),unit_id:id.nullable().optional().describe('The one unit it uses. null for none.'),
  category_id:id.nullable().optional().describe('Any free unit of this category. null for none.'),
  rental:z.strictObject({
    period:z.string().optional().describe('What one price is for, e.g. "day".'),minimum:z.number().int().min(1).optional().describe('In periods.'),
    maximum:z.number().int().min(1).optional().describe('In periods.'),deposit:z.string().optional().describe(PRICE),
  }).optional().describe('Only for rentals.'),
  detailing:z.strictObject({
    where:z.enum(['shop','mobile','both']).optional().describe('mobile: at the customer. both: the customer chooses.'),service_area:area,
    travel_fee:z.string().optional().describe('Added for work at the customer. '+PRICE),
    add_vehicle_types:z.array(NewVehicleType).max(5).optional().describe('At most 5 in all.'),
    change_vehicle_types:z.array(ChangedVehicleType).max(5).optional().describe('Vehicle types that stay, but change.'),
    remove_vehicle_types:z.array(z.string()).max(5).optional().describe('Names of the vehicle types that go.'),
  }).optional().describe('Only for detailing packages.'),
  add_extras:z.array(NewExtra).max(20).optional().describe('More extras.'),
  change_extras:z.array(ChangedExtra).max(20).optional().describe('Extras that stay, but change.'),
  remove_extras:z.array(z.string()).max(20).optional().describe('Names of the extras that go.'),
  add_questions:z.array(NewQuestion).max(20).optional().describe('More questions.'),
  change_questions:z.array(ChangedQuestion).max(20).optional().describe('Questions that stay, but change.'),
  remove_questions:z.array(z.string()).max(20).optional().describe('Texts of the questions that go.'),
});
type ServiceChange=z.output<typeof ServiceChange>;

// ---- Extras, questions, answers and vehicle types ----------------------------------------

/** Ids the contract keeps for itself. */
const TAKEN=['constructor','prototype','tenant','role','provider','total','price','amount','package','vehicle','location','guests'];
/** The internal id of an extra, question or answer, made from its name. Bookings refer to it, so it stays when the name changes. */
export function localId(name:string,others:readonly {id:string}[]):string{
  const letters=name.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^[^a-z]+/,'');
  const base=letters.slice(0,34).replace(/_+$/,'')||'option';
  for(let n=1;;n++){
    const next=n===1?base:base+'_'+n;
    if(!TAKEN.includes(next)&&!others.some(other=>other.id===next))return next;
  }
}
const all=<Input,T extends {id:string}>(inputs:readonly Input[]|undefined,name:(input:Input)=>string,make:(input:Input,key:string)=>T)=>
  (inputs??[]).reduce<T[]>((made,input)=>[...made,make(input,localId(name(input),made))],[]);
type VehicleType=InventoryDetailing['vehicles'][number];
const vehicleType=(input:z.output<typeof NewVehicleType>,key:string):VehicleType=>
  ({id:key,label:line(input.name),multiplierBp:shareOf(input.price_percent)});
const extra=(currency:string)=>(input:z.output<typeof NewExtra>,key:string):InventoryAddon=>
  ({id:key,name:line(input.name),price:amount(input.price,currency,'the price of '+quoted(input.name))});
const choice=(currency:string)=>(input:z.output<typeof NewChoice>,key:string):InventoryChoice=>
  ({id:key,label:line(input.label),priceDelta:amount(input.extra_price??'0',currency,'the extra price of '+quoted(input.label))});
const question=(currency:string)=>(input:z.output<typeof NewQuestion>,key:string):InventoryQuestion=>({
  id:key,prompt:line(input.text),required:input.required??true,
  kind:input.kind==='number'?'quantity':input.kind==='choose_one'?'single_choice':'multi_choice',choices:all(input.choices,item=>item.label,choice(currency)),
  unitPrice:amount(input.unit_price??'0',currency,'the price for each one of '+quoted(input.text)),
  minQty:input.min??0,maxQty:input.max??(input.kind==='number'?100:1),
});

type Entry<T>=Change<T>&{id:string;remove?:true};
/** Turns edits by name into entries by id, so that nothing unnamed is ever touched. */
function edited<T extends {id:string},Key extends string,New extends Record<Key,string>,Edit extends Record<Key,string>>(
  what:string,key:Key,nameOf:(item:T)=>string,list:readonly T[],
  input:{add:readonly New[]|undefined;change:readonly Edit[]|undefined;remove:readonly string[]|undefined},
  make:(input:New,key:string)=>T,alter:(input:Edit,old:T)=>object,
):Entry<T>[]|undefined{
  const named=(name:string)=>list.find(item=>fold(nameOf(item))===fold(name));
  const find=(name:string)=>named(name)??refuse('There is no '+what+' '+quoted(name)+'. '+
    (list.length?'There is: '+list.map(item=>quoted(nameOf(item))).join(', ')+'.':'There is none at all.'));
  const entries=[...(input.remove??[]).map(name=>({id:find(name).id,remove:true})),
    ...(input.change??[]).map(item=>{const old=find(item[key]);return {...alter(item,old),id:old.id};})] as Entry<T>[];
  for(const item of input.add??[]){
    const twin=named(item[key]);
    if(twin&&!entries.some(entry=>entry.id===twin.id))refuse(quoted(nameOf(twin))+' is already there. Change this '+what+' instead of adding it.');
    entries.push(make(item,localId(item[key],[...list,...entries])) as Entry<T>);
  }
  return entries.length?entries:undefined;
}

// ---- A new service -------------------------------------------------------------------------

type Uses=Pick<Service,'resourceId'|'categoryId'>;
const TOURS:Record<NonNullable<NewService['kind']>,InventoryServiceMode>=
  {shared_tour:'SCHEDULED_CAPACITY',private_tour:'EXCLUSIVE_RESOURCE_SLOT',rental:'DATE_RANGE_RESOURCE',combined_outline:'RESERVATION_GROUP'};
const RENTALS:readonly BusinessType[]=['VEHICLE_RENTAL','EQUIPMENT_RENTAL','EVENT_RENTAL'];
/** Businesses that sell the work of people, so that everything they sell needs the same crew or bay. */
const CREWS:readonly BusinessType[]=['HOUSEKEEPING','JUNK_REMOVAL','AUTO_DETAILING'];
/** How something is booked follows from the business. Only a tours business has a choice. */
function modeOf(input:NewService,type:BusinessType):InventoryServiceMode{
  const name=quoted(line(input.name)),mode=type==='TOURS_EXPERIENCES'
    ?TOURS[input.kind??refuse('Say what kind of service '+name+' is: shared_tour (guests buy seats), private_tour (one group books the whole boat), '+
      'rental or combined_outline.')]
    :RENTALS.includes(type)?'DATE_RANGE_RESOURCE':type==='AUTO_DETAILING'&&input.detailing?'CONFIGURABLE_PACKAGE':'TIME_SLOT_SERVICE';
  if(input.kind&&TOURS[input.kind]!==mode)refuse('Leave out `kind` for '+name+'. Only a tours business has kinds of services.');
  if(input.rental&&mode!=='DATE_RANGE_RESOURCE')refuse('Leave out `rental` for '+name+'. It is not something customers rent.');
  if(input.detailing&&mode!=='CONFIGURABLE_PACKAGE')refuse('Leave out `detailing` for '+name+'. It is only for car detailing.');
  return mode;
}
/** What the owner still has to say about it. */
function lacksOf(input:NewService,inventory:OwnerInventory):string[]{
  const mode=modeOf(input,inventory.businessType),{detailing}=input,rental=mode==='DATE_RANGE_RESOURCE';
  const seats=mode==='SCHEDULED_CAPACITY'&&!inventory.resources.some(unit=>unit.id===input.unit_id);
  const open:[string,boolean][]=[
    ['price',input.price===undefined],['rental (at least the period)',rental&&!input.rental],['duration_minutes',!rental&&input.duration_minutes===undefined],
    ['guest_limit',(seats||mode==='EXCLUSIVE_RESOURCE_SLOT')&&input.guest_limit===undefined],
    ['service_area',!!detailing&&detailing.where!=='shop'&&!detailing.service_area]];
  return mode==='RESERVATION_GROUP'?[]:open.filter(([,missing])=>missing).map(([field])=>field);
}
function askFor(items:readonly {name:string;lacks:readonly string[]}[]):void{
  const open=items.filter(item=>item.lacks.length).map(item=>quoted(item.name)+' needs '+item.lacks.join(', '));
  if(open.length)refuse('Something is still missing: '+open.join('; ')+'. Ask the owner for all of it at once, and do not invent it.');
}
/** Where the units of a service are. Those of one category are always at the same place. */
const placeOf=(inventory:OwnerInventory,uses:Uses)=>unitsOf(inventory,uses)[0]?.locationId??null;
function rentalOf(input:NonNullable<NewService['rental']>,currency:string,name:string):InventoryRental{
  const periodMinutes=periodOf(input.period),minPeriods=input.minimum??1;
  // A day for short periods, otherwise 30 days. The card says that this was not the owner's number.
  const usual=Math.floor((periodMinutes<1440?1440:43200)/periodMinutes),maxPeriods=input.maximum??Math.max(usual,minPeriods);
  if(periodMinutes*maxPeriods>525600)refuse('Nothing can be rented for more than 365 days at once. Give '+quoted(name)+' a lower maximum.');
  return {periodMinutes,minPeriods,maxPeriods,depositAmount:amount(input.deposit??'0',currency,'the deposit of '+quoted(name))};
}
/** Everything the owner said about one new service, with what follows from it. Whether it is on is decided later. */
function draftService(input:NewService,inventory:OwnerInventory):Service{
  const {currency}=inventory,name=line(input.name),mode=modeOf(input,inventory.businessType),{detailing}=input;
  const uses={resourceId:input.unit_id??null,categoryId:input.category_id??null};
  const rental=input.rental?rentalOf(input.rental,currency,name):null;
  return {
    id:null,name,description:line(input.description??''),mode,active:false,...uses,locationId:input.location_id??(rental?placeOf(inventory,uses):null),
    price:amount(input.price??'0',currency,'the price of '+quoted(name)),taxRateBp:taxOf(input.tax_percent??'0'),
    durationMinutes:rental?.periodMinutes??input.duration_minutes??0,turnaroundMinutes:input.turnaround_minutes??0,
    // Without a guest limit there is a unit, see lacksOf.
    capacity:input.guest_limit??(mode==='SCHEDULED_CAPACITY'?unitsOf(inventory,uses)[0]!.capacity:1),
    addons:all(input.extras,item=>item.name,extra(currency)),questions:all(input.questions,item=>item.text,question(currency)),rental,
    detailing:detailing?{serviceMode:WHERE[detailing.where],serviceArea:line(detailing.service_area??''),
      mobileSurcharge:amount(detailing.travel_fee??'0',currency,'the travel fee of '+quoted(name)),
      vehicles:all(detailing.vehicle_types?.length?detailing.vehicle_types:[{name:'Any vehicle',price_percent:'100'}],item=>item.name,vehicleType)}:null,
  };
}

const inShop=(service:Service)=>(service.detailing?.serviceMode??'Shop')==='Shop';
const PEOPLE:readonly InventoryResourceKind[]=['crew','technician'],BAY:readonly InventoryResourceKind[]=['bay'];
/**
 * Where to look for the unit that does the work, the best one first. A shop needs
 * its bays, work at the customer needs people. A detailer who said at sign-up that
 * technicians are the limit has the same people for both.
 */
const sharers=(service:Service,type:BusinessType,people:boolean):readonly (readonly InventoryResourceKind[])[]=>type!=='AUTO_DETAILING'?[['crew']]
  :people||service.detailing?.serviceMode==='Both'?[PEOPLE,BAY]:inShop(service)?[BAY,PEOPLE]:[PEOPLE];
/**
 * What the work of a business with crews or bays shares. Bookings are only
 * counted per service and per unit, so without it "Standard clean" and "Deep
 * clean" can both be sold for the same crew and the same hour.
 */
function sharedUnit(inventory:OwnerInventory,kinds:readonly InventoryResourceKind[]):Uses|null{
  // One that is only out of service still does the work, so it is not replaced by a second one.
  const working=inventory.resources.filter(unit=>kinds.includes(unit.kind)&&unit.active),pooled=working.filter(unit=>unit.mode==='pooled');
  const [first,...others]=pooled.length?pooled:working;
  if(!first)return null;
  // More units can join a category at any time, so it is better than its only unit.
  if(first.categoryId&&others.every(unit=>unit.categoryId===first.categoryId))return {resourceId:null,categoryId:first.categoryId};
  return others.length?refuse('This business has several of them: '+[first,...others].map(unit=>quoted(unit.name)+' ('+unit.id+')').join(', ')+
    '. Say which one does the work with unit_id, or with category_id if they are in one category.'):{resourceId:first.id,categoryId:null};
}
/** The crew or bay that a business without one gets together with its first services. */
function firstCrew(drafts:readonly Service[],inventory:OwnerInventory,people:boolean,jobs:number|undefined,signUp=''):Unit{
  const capacity=jobs??(/^[1-9]\d{0,4}$/.test(signUp)?Number(signUp):refuse('Ask the owner how many jobs can run at the same time, usually the number '+
    'of crews or bays, and pass it as jobs_at_the_same_time. Without it the same people could be booked twice for one hour. '+
    'Ask as well whether more crews may join later. Then each of them is better a unit of its own in one category (how_to, topic crews).'));
  const places=[...new Set(drafts.flatMap(service=>service.locationId??[]))],open=inventory.locations.filter(place=>place.active);
  if(places.length>1)refuse('These services are at different locations, so they cannot share one bay. '+
    'Add a bay for each location with propose_new_units and give every service its unit_id.');
  const shop=inventory.businessType==='AUTO_DETAILING'&&!people&&drafts.every(inShop);
  return {
    id:null,name:shop?'Our shop':'Our team',kind:shop?'bay':'crew',mode:'pooled',capacity,active:true,maintenance:false,
    locationId:places[0]??(shop&&open.length===1?open[0]!.id:null),categoryId:null,turnaroundMinutes:0,vehicle:null,
  };
}

// ---- What the owner should know ---------------------------------------------------------------

const freeOnes=(list:readonly Service[])=>list
  .filter(service=>service.mode!=='RESERVATION_GROUP'&&!service.price&&!service.rental?.depositAmount)
  .map(service=>quoted(service.name)+' costs nothing. A booking with a total of 0 cannot be completed online.');
const addressRules=(list:readonly Service[])=>[...new Set(list.flatMap(service=>service.detailing?.serviceArea||[]))]
  .map(place=>'Work at the customer can only be booked when the address ends with "'+place+'", for example "12 Main Street, '+place+'".');
/** A boat's name without the words that only say how it is sold. */
const hull=(name:string)=>fold(name).replace(/\b\d+[ -]?(?:seats?|places?|guests?|persons?|people|pax)\b/g,' ')
  .replace(/\b(?:shared|private|seats?|places?|charters?|tours?|trips?|cruises?|whole|full|group|exclusive|pooled|public|open|per|by|for|the|boat)\b/g,' ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
/** One boat that is sold by the seat and as a whole is two units that do not know of each other. Said when one of them or of their services is new. */
function soldTwice(inventory:OwnerInventory,fresh:ReadonlySet<string>):string[]{
  const known=inventory.resources.filter(unit=>unit.active&&!WORK.includes(unit.kind)),shared=known.filter(unit=>unit.mode==='pooled');
  const pairs=shared.flatMap(seats=>known.filter(whole=>whole.mode==='exclusive'&&whole.kind===seats.kind&&hull(whole.name)===hull(seats.name))
    .map(whole=>({seats,whole})));
  return pairs.filter(({seats,whole})=>{
    const tours=servicesOf(inventory,seats),charters=servicesOf(inventory,whole);
    return fresh.has(seats.id)||fresh.has(whole.id)||tours.length>0&&charters.length>0&&[...tours,...charters].some(service=>fresh.has(service.id));
  }).map(({seats,whole})=>quoted(seats.name)+' (by the seat) and '+quoted(whole.name)+' (as a whole) look like the same '+
    UNIT_TYPES[seats.kind].toLowerCase()+'. Booking Lumin treats them as two, so both can be sold for the same time unless the hours of their services never overlap.');
}
/** The first service or unit fixes the time zone for good. Said once, on the card that does it. */
async function timeZone(context:ToolContext,inventory:OwnerInventory):Promise<string[]>{
  const {timezone,timezoneLocked}=await context.planned.settings();
  return timezoneLocked||inventory.services.length||inventory.resources.length?[]
    :['This fixes the time zone of your business for good: '+timezone+'. Check that it is right before you approve.'];
}
/** Names are not unique in the product, so only a warning keeps the owner from having two of the same. */
function sameNames(context:ToolContext,what:'service'|'unit',names:readonly string[],list:readonly {id:string;name:string;active:boolean}[]):string[]{
  return names.flatMap((name,index)=>{
    const twin=list.find(item=>fold(item.name)===fold(name)),waiting=twin&&context.waiting.find(proposal=>proposal.creates.includes(twin.id));
    return twin?['There is already a '+what+' called '+quoted(twin.name)+
        (waiting?' in proposal #'+waiting.number+', which waits for you':twin.active?'':', which is switched off')+'.']
      :names.slice(0,index).some(other=>fold(other)===fold(name))?['Two of these are called '+quoted(name)+'.']:[];
  });
}

// ---- Changing something ---------------------------------------------------------------------------

function servicePatch(change:ServiceChange,old:InventoryService,inventory:OwnerInventory){
  const {currency}=inventory,{rental,detailing}=change,own=quoted(old.name);
  const money=(value:string|undefined,what:string)=>maybe(value,text=>amount(text,currency,what));
  if(change.unit_id&&change.category_id)refuse('Give unit_id or category_id for '+own+', not both.');
  if(rental&&!old.rental)refuse(own+' is not a rental. What it is cannot be changed: add a new service and switch this one off.');
  if(detailing&&!old.detailing)refuse(own+' is a simple appointment without vehicle types and service area. '+
    'That cannot be changed: add a new service with `detailing` and switch this one off.');
  // A service uses a unit or a category, so naming one lets go of the other. A rental is collected where its units are.
  const resourceId=change.category_id?null:change.unit_id,categoryId=change.unit_id?null:change.category_id,periodMinutes=maybe(rental?.period,periodOf);
  const place=old.rental&&(change.unit_id||change.category_id)
    ?placeOf(inventory,{resourceId:change.unit_id??null,categoryId:change.category_id??null}):undefined;
  return given({
    name:maybe(change.name,line),description:maybe(change.description,line),price:money(change.price,'the price of '+own),
    taxRateBp:maybe(change.tax_percent,taxOf),durationMinutes:periodMinutes??change.duration_minutes,capacity:change.guest_limit,
    turnaroundMinutes:change.turnaround_minutes,active:change.active,resourceId,categoryId,locationId:change.location_id===undefined?place:change.location_id,
    addons:edited('extra','name',item=>item.name,old.addons,
      {add:change.add_extras,change:change.change_extras,remove:change.remove_extras},extra(currency),
      item=>given({name:maybe(item.new_name,line),price:money(item.price,'the price of '+quoted(item.name))})),
    questions:edited('question','text',item=>item.prompt,old.questions,
      {add:change.add_questions,change:change.change_questions,remove:change.remove_questions},question(currency),(item,asked)=>given({
        prompt:maybe(item.new_text,line),kind:maybe(item.kind,kind=>kind==='choose_one'?'single_choice':'multi_choice'),required:item.required,
        unitPrice:money(item.unit_price,'the price for each one of '+quoted(item.text)),minQty:item.min,maxQty:item.max,
        choices:edited('answer','label',answer=>answer.label,asked.choices,
          {add:item.add_choices,change:item.change_choices,remove:item.remove_choices},choice(currency),
          answer=>given({label:maybe(answer.new_label,line),priceDelta:money(answer.extra_price,'the extra price of '+quoted(answer.label))})),
      })),
    rental:rental&&given({periodMinutes,minPeriods:rental.minimum,maxPeriods:rental.maximum,depositAmount:money(rental.deposit,'the deposit of '+own)}),
    detailing:detailing&&given({
      serviceMode:maybe(detailing.where,where=>WHERE[where]),
      // Work only in the shop has neither.
      serviceArea:maybe(detailing.service_area??(detailing.where==='shop'?'':undefined),line),
      mobileSurcharge:money(detailing.travel_fee??(detailing.where==='shop'?'0':undefined),'the travel fee of '+own),
      vehicles:edited('vehicle type','name',item=>item.label,old.detailing!.vehicles,
        {add:detailing.add_vehicle_types,change:detailing.change_vehicle_types,remove:detailing.remove_vehicle_types},vehicleType,
        item=>given({label:maybe(item.new_name,line),multiplierBp:maybe(item.price_percent,shareOf)})),
    }),
  });
}
/** One changed thing, and the names of the fields that are set. */
interface Done<T>{before:T;after:T;sets:ReadonlySet<string>}
/** What is really new in a change. */
function news<T extends {id:string;name:string}>(context:ToolContext,fields:object,before:T):Done<T>&{patch:Json}{
  const patch=Object.fromEntries(Object.entries(fields).filter(([key,value])=>{const old:unknown=before[key as keyof T];return !same(merged(old,value),old);}));
  const waiting=context.waiting.find(proposal=>proposal.steps.some(step=>(step.command as {id?:unknown}).id===before.id));
  if(!Object.keys(patch).length)refuse(quoted(before.name)+' already is like this'+
    (waiting?', counting proposal #'+waiting.number+' that still waits':'')+', so nothing would change.');
  return {patch:patch as Json,before,after:merged(before,patch as Change<T>),sets:new Set(Object.keys(patch))};
}
/** `Switch off "SUV rental"`, `Change the price of "Deep clean"`, `Change "Tent 1" and 4 more`. */
function titleOf(done:readonly Done<{id:string;name:string;active:boolean}>[]):string{
  const {before,sets,after}=done[0]!,name=quoted(before.name),more=new Set(done.map(item=>item.after.id)).size-1;
  const only=(key:string)=>done.length===1&&sets.size===1&&sets.has(key);
  return more?'Change '+name+' and '+more+' more':only('active')?'Switch '+(after.active?'on ':'off ')+name:only('price')?'Change the price of '+name
    :only('name')?'Rename '+name+' to '+quoted(after.name):'Change '+name;
}
/**
 * Services that could take more bookings at once than before if their booking
 * rules did not hold them back. Each has a limit of its own there, and the
 * smaller number counts.
 */
async function heldBack(context:ToolContext,steps:readonly StepDraft[]):Promise<InventoryService[]>{
  if(!context.planned.has('calendar'))return [];
  const {schedules}=await context.planned.calendar(),before=await context.planned.inventory(),after=await context.after(steps).inventory();
  const most=(inventory:OwnerInventory,service:InventoryService)=>{
    const room=unitsOf(inventory,service).filter(unit=>!unusable(inventory,unit)).reduce((sum,unit)=>sum+unit.capacity,0);
    return service.mode==='SCHEDULED_CAPACITY'?Math.min(room,service.capacity):room;
  };
  return after.services.filter(service=>{
    const old=before.services.find(item=>item.id===service.id),now=most(after,service);
    const limit=schedules.find(schedule=>schedule.scope==='service'&&schedule.targetId===service.id)?.policy?.capacity??now;
    return old&&service.active&&!service.rental&&now>most(before,old)&&limit<now;
  });
}
/** The changes, and the steps that put the affected booking forms back online. */
async function changeOf(context:ToolContext,steps:StepDraft[],
  card:{title:string;consequences:string[];warnings:string[];next?:string[];/** Bookings that can then no longer be moved. */frozen?:number}):Promise<ToolOutcome>{
  const held=await heldBack(context,steps),back=await backOnline(context,steps),{frozen=0}=card;
  const next=[...card.next??[],...(held.length?['Offer to raise at_the_same_time for '+listed(held)+' with propose_hours as well.']:[])];
  const limits=held.length?['The booking rules of '+listed(held)+' still allow fewer bookings at the same time. That limit has to be raised as well.']:[];
  return {kind:'proposal',...(next.length?{next:next.join(' ')}:{}),draft:{
    area:'catalog',title:card.title,steps:[...steps,...back.steps],
    consequences:[...new Set([...card.consequences,...limits,...back.consequences])],warnings:[...new Set([...card.warnings,...back.warnings])],
    // Customers only see what a published form shows them.
    risk:back.steps.length||back.warnings.length||frozen?'medium':'low',...(frozen?{evidence:[counted(frozen,'upcoming booking')]}:{}),
  }};
}

// ---- What the model can say about a unit -----------------------------------------------------------

const NAMES={vehicle:'vehicle',atv:'atv',motorcycle:'motorcycle',boat:'vessel',table:'table',bay:'bay',crew:'crew',technician:'technician',
  equipment:'equipment',other:'other'} as const satisfies Record<string,InventoryResourceKind>;
type TypeName=keyof typeof NAMES;
const USUAL:Record<BusinessType,TypeName>={HOUSEKEEPING:'crew',JUNK_REMOVAL:'crew',AUTO_DETAILING:'bay',VEHICLE_RENTAL:'vehicle',
  EQUIPMENT_RENTAL:'equipment',EVENT_RENTAL:'equipment',TOURS_EXPERIENCES:'boat'};
const car={
  make:z.string().optional().describe('e.g. "Toyota"'),model:z.string().optional().describe('e.g. "Corolla"'),
  year:z.number().int().optional().describe('e.g. 2023'),
  plate:z.string().optional().describe('Licence plate, e.g. "ABC 1234". Every vehicle needs its own.'),
  odometer:z.number().int().optional().describe('Last reading in kilometres.'),
  notes:z.string().optional().describe('Only for vehicles: the owner\'s notes about maintenance. Customers do not see them.'),
};
const NewUnit=z.strictObject({
  name:z.string().describe('Customers see it when they choose a time, so "Toyota Corolla" or "Catamaran", not a plate.'),
  type:z.enum(Object.keys(NAMES) as [TypeName,...TypeName[]]).optional()
    .describe('vehicle is a car, van, truck or bus. Leave out for the usual type of the business.'),
  count:z.number().int().min(1).max(200).optional()
    .describe('So many equal ones, numbered: "Tent" with 10 gives "Tent 1" to "Tent 10". Not for vehicles, which each need their own plate.'),
  shared:z.boolean().optional().describe('true: several bookings at the same time, up to `capacity`, such as a boat sold by the seat or a team that does '+
    'several jobs at once. false: one booking takes the whole unit, as in every rental and private tour. Leave out for the usual: true for crews, '+
    'technicians and bays, otherwise false.'),
  capacity:z.number().int().min(1).optional().describe('Only with shared: seats, or jobs at the same time.'),
  category_id:id.optional().describe('Put equal units into one category, so that one service can use any of them.'),
  location_id:id.optional().describe('Where it stands. Rentals need one.'),
  turnaround_minutes:z.number().int().optional().describe('Time to get it ready between two bookings.'),...car,
});
type NewUnit=z.output<typeof NewUnit>;
const UnitChange=z.strictObject({
  unit_id:id.describe('From get_catalog.'),name:z.string().optional().describe('The new name.'),
  active:z.boolean().optional().describe('false switches it off, e.g. when it is sold. Nothing can be deleted.'),
  maintenance:z.boolean().optional().describe('true: out of service until it is set to false again. For certain days use propose_closure instead.'),
  capacity:NewUnit.shape.capacity.describe('Only for shared units: seats, or jobs at the same time.'),
  category_id:id.nullable().optional().describe('null for none.'),location_id:id.nullable().optional().describe('null for none.'),
  turnaround_minutes:NewUnit.shape.turnaround_minutes,...car,
});

const FLEET:readonly InventoryResourceKind[]=['vehicle','atv','motorcycle'];
type Car=Pick<NewUnit,keyof typeof car>;
const carDetails=(input:Car):Partial<InventoryVehicle>=>given({make:maybe(input.make,line),model:maybe(input.model,line),year:input.year,
  plate:maybe(input.plate,line),odometer:input.odometer,maintenanceNote:maybe(input.notes,line)});
/** The details of a new vehicle and those the owner still has to give, or null for a unit that needs none. */
function vehicleOf(input:Car,kind:InventoryResourceKind,name:string):{vehicle:InventoryVehicle;lacks:string[]}|null{
  const details=carDetails(input);
  if(!Object.keys(details).length&&kind!=='vehicle')return null;
  if(!FLEET.includes(kind))refuse('Only vehicles, ATVs and motorcycles have a make, model, year, plate, odometer and notes. Leave them out for '+
    quoted(name)+', and keep anything worth remembering with propose_note.');
  return {vehicle:{odometer:0,maintenanceNote:'',...details} as InventoryVehicle,
    lacks:(['make','model','year','plate'] as const).filter(key=>details[key]===undefined)};
}
/** `Tent 4` and `Tent 5` when there are three already. */
function numbered(name:string,count:number,taken:readonly string[]):string[]{
  const start=fold(name)+' ',ends=taken.map(fold).filter(other=>other.startsWith(start)).map(other=>other.slice(start.length));
  const last=Math.max(0,...ends.filter(end=>/^\d{1,6}$/.test(end)).map(Number));
  return count===1?[name]:Array.from({length:count},(_,index)=>name+' '+(last+index+1));
}

// ---- Looking things up ---------------------------------------------------------------------------------

const percent=(points:number)=>percentLabel(points).slice(0,-1);
/** Leaves out what is not set, to keep the answers short. */
const filled=(row:Record<string,unknown>)=>Object.fromEntries(Object.entries(row).filter(([,value])=>
  value!==null&&value!==undefined&&value!==''&&!(Array.isArray(value)&&!value.length)));
const serviceRow=(service:InventoryService,inventory:OwnerInventory)=>filled({
  id:service.id,name:service.name,type:SERVICE_TYPES[service.mode],active:service.active,
  ...(service.mode==='RESERVATION_GROUP'?{}:{price:fromMinor(service.price,inventory.currency),per:pricePer(service),
    duration:service.rental?null:durationLabel(service.durationMinutes)}),
  unit:nameIn(inventory.resources,service.resourceId),category:nameIn(inventory.categories,service.categoryId),
  location:nameIn(inventory.locations,service.locationId),
});
const unitRow=(unit:InventoryResource,inventory:OwnerInventory)=>filled({
  id:unit.id,name:unit.name,type:UNIT_TYPES[unit.kind],active:unit.active,maintenance:unit.maintenance||null,booked:bookedAs(unit),
  category:nameIn(inventory.categories,unit.categoryId),location:nameIn(inventory.locations,unit.locationId),
});
async function serviceDetails(service:InventoryService,inventory:OwnerInventory,context:ToolContext){
  const {rental,detailing,mode}=service,money=(value:number)=>fromMinor(value,inventory.currency);
  const problem=mode==='RESERVATION_GROUP'?'It is only an outline and can never be booked.':serviceProblem(inventory,{...service,active:true});
  const questions=service.questions.map(asked=>filled({text:asked.prompt,answer:answerWords(asked,inventory.currency),
    choices:asked.choices.map(answer=>({label:answer.label,extra_price:money(answer.priceDelta)}))}));
  return filled({
    ...serviceRow(service,inventory),description:service.description,tax_percent:percent(service.taxRateBp),
    guest_limit:mode==='SCHEDULED_CAPACITY'||mode==='EXCLUSIVE_RESOURCE_SLOT'?service.capacity:null,
    time_between_bookings:service.turnaroundMinutes?durationLabel(service.turnaroundMinutes):null,
    ...(rental?{shortest_rental:durationLabel(rental.minPeriods*rental.periodMinutes),longest_rental:durationLabel(rental.maxPeriods*rental.periodMinutes),
      deposit:money(rental.depositAmount)}:{}),
    ...(detailing?{where:detailing.serviceMode.toLowerCase(),service_area:detailing.serviceArea,
      travel_fee:detailing.serviceMode==='Shop'?null:money(detailing.mobileSurcharge),
      vehicle_types:detailing.vehicles.map(type=>({name:type.label,price_percent:percent(type.multiplierBp)}))}:{}),
    extras:service.addons.map(item=>({name:item.name,price:money(item.price)})),
    // Twenty questions with twenty answers each would not fit into one result.
    questions:JSON.stringify(questions).length<12000?questions:questions.map(({text,answer})=>({text,answer,choices:'too many to list here'})),
    ...(problem?{[service.active?'problem':'missing_to_switch_on']:problem}:service.active?{}:{can_be_switched_on:true}),
    upcoming_bookings:(await openBookings(context.business,{serviceId:service.id})).length,
  });
}
async function unitDetails(unit:InventoryResource,inventory:OwnerInventory,context:ToolContext){
  const {out,reserved}=await holdersOf(context.business,unit),{vehicle}=unit;
  const zone=out.length||reserved.length?(await context.business.operations()).timezone:'UTC';
  return filled({
    ...unitRow(unit,inventory),time_between_bookings:unit.turnaroundMinutes?durationLabel(unit.turnaroundMinutes):null,
    ...(vehicle?{make:vehicle.make,model:vehicle.model,year:vehicle.year,plate:vehicle.plate,odometer_km:vehicle.odometer,notes:vehicle.maintenanceNote}:{}),
    used_by:servicesOf(inventory,unit).map(service=>service.name),
    out_with_a_customer:out.length?namedBookings(out,zone):null,reserved_for:reserved.length?namedBookings(reserved,zone):null,
  });
}

// ---- The tools ---------------------------------------------------------------------------------------------

const creation=(context:ToolContext,kind:'inventory.service'|'inventory.resource',{id:_,...value}:Service|Unit)=>
  ({id:context.newId(),kind,command:{id:null,value} as unknown as Json});
const canPropose=(port:ReadPort)=>!!port.inventory&&!!port.settings;

export const catalog:AreaModule={
  kinds:[services,units,categories],
  tools:[
    defineTool({
      name:'get_catalog',area:'catalog',access:'read',available:port=>!!port.inventory,
      description:'Shows what the business sells: services with price, duration and what they use, units (cars, boats, crews, bays, equipment) and categories '+
        'of units. Without arguments it is a short list of everything. With ids it gives all details: extras, questions, vehicle types, rental terms, tax, '+
        'plates and odometers, what is missing to switch a service on, and the upcoming bookings that protect it from changes. '+
        'Opening hours are in get_schedule, the steps of a booking in get_booking_form.',
      input:z.strictObject({
        kind:z.enum(['services','units','categories']).optional().describe('Leave out for all three.'),
        search:z.string().optional().describe('Words in a name or description, or a make, model or plate.'),
        ids:z.array(id).min(1).max(20).optional().describe('All details of these.'),
        only_active:z.boolean().optional().describe('true leaves out what is switched off.'),cursor:CURSOR,
      }),
      label:input=>input.ids?'Reading the details':'Looking at services and units',
      async run(input,context){
        const inventory=await context.business.inventory(),words=fold(input.search??''),rows:{kind:string;id:string;row:Record<string,unknown>}[]=[];
        const wanted=<T extends {id:string;active:boolean}>(kind:string,list:readonly T[],texts:(item:T)=>(string|undefined)[])=>list.filter(item=>
          (input.kind??kind)===kind&&(!input.ids||input.ids.includes(item.id))&&(!input.only_active||item.active)&&
          texts(item).some(text=>fold(text??'').includes(words)))
          // What is in use comes first.
          .sort((a,b)=>Number(b.active)-Number(a.active));
        for(const item of wanted('services',inventory.services,service=>[service.name,service.description]))
          rows.push({kind:'services',id:item.id,row:input.ids?await serviceDetails(item,inventory,context):serviceRow(item,inventory)});
        for(const item of wanted('units',inventory.resources,unit=>[unit.name,unit.vehicle?.make,unit.vehicle?.model,unit.vehicle?.plate]))
          rows.push({kind:'units',id:item.id,row:input.ids?await unitDetails(item,inventory,context):unitRow(item,inventory)});
        for(const item of wanted('categories',inventory.categories,category=>[category.name,category.description]))
          rows.push({kind:'categories',id:item.id,row:filled({...item,units:inventory.resources.filter(unit=>unit.categoryId===item.id).length})});
        const {rows:page,...counts}=pageOf(rows,{cursor:input.cursor,size:100}),missing=(input.ids??[]).filter(one=>!rows.some(item=>item.id===one));
        const grouped=['services','units','categories'].map(kind=>[kind,page.filter(item=>item.kind===kind).map(item=>item.row)] as const);
        return {kind:'result',data:{currency:inventory.currency,...Object.fromEntries(grouped.filter(([,list])=>list.length)),...counts,
          ...(missing.length?{not_found:missing}:{}),...waitingFor(context,'inventory.')}};
      },
    }),

    defineTool({
      name:'propose_new_services',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes 1 to 10 new services with prices, extras and questions on one card. Give only what the owner said: how a service is booked follows '+
        'from the business, and it is switched on if all it needs is there. Rentals and tours need their units first (propose_new_units), so use that ref here. '+
        'Cleaning, junk removal and detailing services share one crew or bay, which this creates on the same card if there is none, so that two services are '+
        'never sold for the same people at the same time. Hours (propose_hours) and a booking form (propose_booking_form) come afterwards.',
      input:z.strictObject({
        services:z.array(NewService).min(1).max(10).describe('Everything the owner has said about each of them.'),
        jobs_at_the_same_time:z.number().int().min(1).max(100000).optional()
          .describe('Cleaning, junk removal and detailing: how many jobs can run side by side, usually the number of crews or bays. '+
            'Only needed once, with the first services, and only if the owner did not say it at sign-up. Ask, never guess.'),
      }),
      label:input=>input.services.length===1?'Drafting a new service':'Drafting '+input.services.length+' new services',
      async run(input,context){
        const current=await context.planned.inventory(),type=current.businessType,names=input.services.map(item=>line(item.name));
        askFor(input.services.map((item,index)=>({name:names[index]!,lacks:lacksOf(item,current)})));
        const drafts=input.services.map(item=>draftService(item,current)),steps:StepDraft[]=[],next:string[]=[];
        const consequences=await timeZone(context,current),warnings=sameNames(context,'service',names,current.services);

        // Whatever does not name its own unit is done by the same crew or bay.
        const answers=context.planned.has('snapshot')?(await context.planned.snapshot()).answers:{},people=answers.capacityModel==='Technicians';
        const jobs=input.jobs_at_the_same_time,loose=CREWS.includes(type)?drafts.filter(item=>!item.resourceId&&!item.categoryId):[];
        if(jobs!==undefined&&!loose.length)refuse('Leave out jobs_at_the_same_time. '+
          'It is only for cleaning, junk removal and detailing services without a unit of their own.');
        for(const item of loose)Object.assign(item,sharers(item,type,people).reduce<Uses|null>((found,kinds)=>found??sharedUnit(current,kinds),null));
        const alone=loose.filter(item=>!item.resourceId&&!item.categoryId),linked=loose.filter(item=>!alone.includes(item));
        for(const team of new Map(linked.map(item=>[item.resourceId??item.categoryId,unitsOf(current,item)])).values()){
          const most=team.reduce((sum,unit)=>sum+unit.capacity,0),who=listed(team);
          if(jobs!==undefined&&jobs!==most)refuse('For '+who+' the number of jobs at the same time already is '+most+'. '+
            'Leave out jobs_at_the_same_time, or change that number first with propose_unit_changes.');
          consequences.push('Done by '+who+': '+(most===1?'one job at a time':'up to '+most+' jobs at the same time')+', all services together.');
        }
        if(alone.length){
          const unit=firstCrew(alone,current,people,jobs,answers.crewCapacity),step=creation(context,'inventory.resource',unit),what=UNIT_TYPES[unit.kind].toLowerCase();
          steps.push(step);
          alone.forEach(item=>{item.resourceId=step.id;});
          consequences.push('All of this is done by one shared '+what+', '+quoted(unit.name)+': '+bookedAs(unit)+', whatever the service.'+
            (jobs===undefined?' You gave this number when you signed up.':'')+' Customers see this name next to the times they choose from.',
            'The number of jobs can only be changed while no booking is waiting. If it may grow soon, say so before you approve.');
          next.push('If the number of jobs may grow, a unit for each '+what+' in one category is better (how_to, topic crews).');
        }

        const ready=await context.after(steps).inventory();
        drafts.forEach((item,index)=>{
          const name=quoted(item.name),wish=input.services[index]!,wrong=serviceProblem(ready,item),problem=serviceProblem(ready,{...item,active:true});
          if(wrong)refuse(name+': '+wrong);
          if(wish.active&&problem)refuse(name+' cannot be switched on yet. '+problem+' Leave out `active` to add it switched off.');
          item.active=wish.active??!problem;
          if(item.mode==='RESERVATION_GROUP')consequences.push(name+' is only an outline for yourself. Customers neither see it nor book it.');
          else if(problem&&wish.active===undefined)consequences.push(name+' stays switched off for now. '+problem);
          if(item.rental&&!wish.rental!.maximum)consequences.push('You gave no longest rental for '+name+', so it is '+
            durationLabel(item.rental.maxPeriods*item.rental.periodMinutes)+'.');
          steps.push(creation(context,'inventory.service',item));
        });
        if(drafts.some(item=>item.active)){
          consequences.push('Customers can book once there are opening hours and a published booking form.');
          next.push('Hours come next with propose_hours, then the booking form with propose_booking_form.');
        }
        const after=await context.after(steps).inventory();
        const apart=loose.length?current.services.filter(item=>item.active&&!item.resourceId&&!item.categoryId):[];
        if(apart.length){
          warnings.push('Not yet part of this shared work: '+listed(apart)+'. '+(apart.length===1?'It':'They')+' can still be booked on top of everything else.');
          next.push('Offer to give '+listed(apart)+' the same unit with propose_service_changes.');
        }
        return {kind:'proposal',...(next.length?{next:next.join(' ')}:{}),draft:{
          area:'catalog',title:drafts.length===1?'Add the service '+quoted(names[0]!):'Add '+drafts.length+' services',risk:'low',
          steps,consequences:[...consequences,...addressRules(drafts)],
          warnings:[...warnings,...freeOnes(drafts),...soldTwice(after,new Set(steps.map(step=>step.id!)))],
        }};
      },
    }),

    defineTool({
      name:'propose_service_changes',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes changes to 1 to 10 existing services on one card: price, name, duration, extras, questions, what they use, or switching them on '+
        'and off. Give only what changes. Extras, questions, answers and vehicle types are added, changed and removed by name, and everything unnamed stays. '+
        'What kind of service it is cannot be changed. '+
        'While a service has upcoming bookings, its duration, unit, location, limits and status are fixed. Price, name, extras and questions can change, but '+
        'those bookings can then no longer be moved. A published booking form goes back online in the same proposal.',
      input:z.strictObject({changes:z.array(ServiceChange).min(1).max(10).describe('One entry for each service.')}),
      label:input=>input.changes.length===1?'Drafting a change to a service':'Drafting changes to '+input.changes.length+' services',
      async run(input,context){
        const steps:StepDraft[]=[],done:Done<InventoryService>[]=[],consequences:string[]=[],warnings:string[]=[],frozen=new Set<string>();
        let inventory=await context.planned.inventory();
        for(const change of input.changes){
          const old=byId(inventory.services,change.service_id,'service'),{patch,...made}=news(context,servicePatch(change,old,inventory),old);
          const {before,after,sets}=made,name=quoted(after.name),stuck=await frozenBookings(context.planned,before,after);
          if(stuck.length)warnings.push(counted(stuck.length,'upcoming booking')+' of '+quoted(before.name)+
            ' can then no longer be moved to another day, only cancelled: '+namedBookings(stuck,(await context.planned.operations()).timezone)+
            '. Move a booking that has to change before you approve this.');
          stuck.forEach(booking=>frozen.add(booking.id));
          if(sets.has('name'))warnings.push(...sameNames(context,'service',[after.name],inventory.services.filter(item=>item.id!==before.id)));
          if(sets.has('price')&&!after.price)warnings.push(...freeOnes([after]));
          if(sets.has('active'))consequences.push(after.active?'Customers can book '+name+' once it has opening hours and a published booking form.'
            :'Customers can no longer book '+name+'. Everything about it stays saved, so it can be switched on again.');
          if([...sets].some(key=>key!=='active'&&key!=='description'))
            consequences.push('This counts for new bookings. Bookings that already exist stay as they were made, with the same price.');
          if(sets.has('description'))consequences.push('Customers do not see the description on the booking form.');
          if(change.detailing?.service_area)consequences.push(...addressRules([after]));
          steps.push({kind:'inventory.service',command:{id:before.id,patch}});
          done.push(made);
          inventory={...inventory,services:inventory.services.map(item=>item.id===before.id?after:item)};
        }
        const relinked=done.filter(({sets,after})=>after.active&&['active','resourceId','categoryId'].some(key=>sets.has(key)));
        warnings.push(...soldTwice(inventory,new Set(relinked.map(({after})=>after.id))));
        return changeOf(context,steps,{title:titleOf(done),consequences,warnings,frozen:frozen.size});
      },
    }),

    defineTool({
      name:'propose_new_units',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes 1 to 20 new units on one card: cars, boats, crews, bays, tables or equipment that services use. For rentals and private tours every '+
        'item is one unit and one booking takes exactly one: ten tents are ten units (use `count`). A shared tour needs one unit that is sold by the seat. '+
        'Put equal units into one category (propose_category first), so that one service can use any free one. '+
        'Crews and bays: either one shared unit with a number of jobs, which propose_new_services creates, or one unit for each in a category, which is '+
        'better for a team that may grow (how_to, topic crews).',
      input:z.strictObject({units:z.array(NewUnit).min(1).max(20).describe('One entry for each unit, or for several equal ones.')}),
      label:input=>input.units.length===1&&!input.units[0]!.count?'Drafting a new unit':'Drafting new units',
      async run(input,context){
        const current=await context.planned.inventory(),type=current.businessType,kinds=inventoryResourceKinds(type),open=current.locations.filter(place=>place.active);
        const drafts:Unit[]=[],left:string[]=[],missing:{name:string;lacks:string[]}[]=[],unread:{name:string}[]=[];
        for(const item of input.units){
          const name=line(item.name),peers=item.category_id?[...current.resources,...drafts].filter(unit=>unit.categoryId===item.category_id):[];
          const kind=item.type?NAMES[item.type]:peers[0]?.kind??NAMES[USUAL[type]],work=WORK.includes(kind),count=item.count??1;
          if(!kinds.includes(kind))refuse('This business can only have these types of units: '+
            (Object.keys(NAMES) as TypeName[]).filter(one=>kinds.includes(NAMES[one])).join(', ')+'.');
          if(kind==='vehicle'&&count>1)refuse('Every vehicle needs its own plate, so list them one by one instead of using `count` for '+quoted(name)+'.');
          if(RENTALS.includes(type)&&(item.shared||item.capacity))refuse('A rental always takes one whole unit, so leave out shared and capacity for '+
            quoted(name)+'. Ten equal ones are ten units: use count.');
          if(item.shared===undefined&&!peers.length&&!work&&item.capacity)refuse('Say whether '+quoted(name)+' is sold by the seat (shared: true) or booked as a '+
            'whole (shared: false). For a private tour leave out capacity: how many guests it takes is the guest_limit of the service.');
          const shared=item.shared??(peers.length?peers[0]!.mode==='pooled':work),details=vehicleOf(item,kind,name);
          missing.push({name,lacks:[...details?.lacks??[],...(shared&&!work&&!item.capacity?['capacity (how many places)']:[])]});
          if(details&&item.odometer===undefined)unread.push({name});
          // Every rental is collected somewhere, and only units at that same place can be rented.
          const place=item.location_id??(peers.length?peers[0]!.locationId:!RENTALS.includes(type)?null:open.length===1?open[0]!.id:refuse(open.length
            ?'Say at which location '+quoted(name)+' is: '+open.map(location=>quoted(location.name)+' ('+location.id+')').join(', ')+'.'
            :'Customers collect a rental somewhere, so the location comes first: propose_location with a ref, then use that ref as location_id here.'));
          const names=numbered(name,count,[...current.resources,...drafts].map(unit=>unit.name)),rest=names.splice(20-drafts.length);
          if(rest.length)left.push(rest.length===1?quoted(rest[0]!):quoted(name)+' with count '+rest.length);
          for(const each of names)drafts.push({
            id:null,name:each,kind,mode:shared?'pooled':'exclusive',capacity:item.capacity??1,active:true,maintenance:false,
            locationId:place,categoryId:item.category_id??null,turnaroundMinutes:item.turnaround_minutes??0,vehicle:details?.vehicle??null,
          });
        }
        askFor(missing);
        const names=drafts.map(unit=>unit.name),one=drafts.length===1,them=one?'it':'them',crews=drafts.filter(unit=>WORK.includes(unit.kind)&&!unit.categoryId);
        const equal=WORK.map(kind=>crews.filter(unit=>unit.kind===kind)).find(list=>list.length>1);
        if(equal)refuse('A service uses one unit or one category, so '+listed(equal)+' could not share its jobs. If they do the same jobs, put them into one '+
          'category first (propose_category), or make one unit with shared: true and capacity: '+equal.length+'. If each does jobs of its own, propose them one by one.');
        const steps:StepDraft[]=drafts.map(unit=>creation(context,'inventory.resource',unit)),fresh=new Set(steps.map(step=>step.id!));
        const after=await context.after(steps).inventory(),users=after.services.filter(service=>unitsOf(after,service).some(unit=>fresh.has(unit.id)));
        const warnings=sameNames(context,'unit',names,current.resources),next:string[]=[];
        const busy=current.resources.find(unit=>unit.mode==='pooled'&&!unusable(current,unit)&&servicesOf(current,unit).length>0&&
          crews.some(crew=>crew.kind===unit.kind&&crew.mode==='pooled'));
        if(busy)warnings.push('Your services keep using '+quoted(busy.name)+' ('+bookedAs(busy)+'). To do more jobs at the same time, raise that number '+
          'once no booking is waiting, instead of adding another '+UNIT_TYPES[busy.kind].toLowerCase()+'.');
        if(left.length)next.push('Only the first 20 fit on one card. Call this again for the rest: '+left.join(', ')+'.');
        if(!users.length)next.push(drafts.filter(unit=>unit.mode==='exclusive'&&!unit.categoryId).length>1
          ?'Without a category each of them needs its own service. If they are equal, put them into one category.'
          :'A service that uses '+them+' comes next (propose_new_services).');
        return changeOf(context,steps,{title:'Add '+quoted(names[0]!)+(one?'':' and '+(drafts.length-1)+' more'),next,
          warnings:[...warnings,...soldTwice(after,fresh)],consequences:[
            ...await timeZone(context,current),
            users.length?listed(users)+' can use '+them+' right away.':(one?'It':'They')+' cannot be booked yet. A service has to use '+them+' first.',
            ...(unread.length?['No odometer reading was given for '+listed(unread)+', so it starts at 0 km. The next return of the vehicle corrects it.']:[]),
          ]});
      },
    }),

    defineTool({
      name:'propose_unit_changes',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes changes to 1 to 20 existing units on one card: name, places or jobs at the same time, category, location, plate, odometer, notes, '+
        'switching off, or taking out of service. Give only what changes. `maintenance` has no dates: for "in the garage on Tuesday" use propose_closure, '+
        'which keeps the unit bookable on all other days. While a unit is reserved or out with a customer, only its name can change. '+
        'Its type and whether it is shared are fixed for good.',
      input:z.strictObject({changes:z.array(UnitChange).min(1).max(20).describe('One entry for each unit.')}),
      label:input=>input.changes.length===1?'Drafting a change to a unit':'Drafting changes to '+input.changes.length+' units',
      async run(input,context){
        const steps:StepDraft[]=[],done:Done<InventoryResource>[]=[],consequences:string[]=[],warnings:string[]=[];
        let inventory=await context.planned.inventory();
        for(const change of input.changes){
          const old=byId(inventory.resources,change.unit_id,'unit'),details=carDetails(change);
          const whole=old.vehicle||!Object.keys(details).length?null:vehicleOf(change,old.kind,old.name);
          if(whole?.lacks.length)refuse(quoted(old.name)+' has no vehicle details yet, so give all of them. Missing: '+whole.lacks.join(', ')+'.');
          const {patch,...made}=news(context,given({
            name:maybe(change.name,line),active:change.active,maintenance:change.maintenance,capacity:change.capacity,turnaroundMinutes:change.turnaround_minutes,
            locationId:change.location_id,categoryId:change.category_id,vehicle:whole?.vehicle??(Object.keys(details).length?details:undefined),
          }),old),{before,after,sets}=made,name=quoted(after.name);
          steps.push({kind:'inventory.resource',command:{id:before.id,patch}});
          done.push(made);
          inventory={...inventory,resources:inventory.resources.map(item=>item.id===before.id?after:item)};
          if(sets.has('name'))warnings.push(...sameNames(context,'unit',[after.name],inventory.resources.filter(item=>item.id!==before.id)));
          if(!unusable(inventory,before)&&unusable(inventory,after))consequences.push(name+' cannot be booked any more until you change this back.'+
            (change.maintenance?' If it is only for certain days, a closure for those days is better.':''));
          if(unusable(inventory,before)&&!unusable(inventory,after))consequences.push(name+' can be booked again.');
          if(sets.has('capacity'))consequences.push(name+' takes '+bookedAs(after)+' from now on.');
        }
        // Whatever used one of them until now and has nothing left.
        const lost=done.filter(({sets})=>['active','maintenance','categoryId'].some(key=>sets.has(key))).flatMap(({before})=>servicesOf(inventory,before));
        const empty=inventory.services.filter(service=>service.active&&lost.includes(service)&&unitsOf(inventory,service).every(unit=>unusable(inventory,unit)));
        if(empty.length)warnings.push('Nothing is left to book for '+listed(empty)+' then.');
        const renamed=done.filter(({sets})=>sets.has('name')||sets.has('active')).map(({after})=>after.id);
        return changeOf(context,steps,{title:titleOf(done),warnings:[...warnings,...soldTwice(inventory,new Set(renamed))],
          consequences:consequences.length?consequences:['Bookings that already exist stay as they are.']});
      },
    }),

    defineTool({
      name:'propose_category',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes a new category of units, or a change to one. A category holds equal units, for example "SUV" or "Party tents", so that one service '+
        'can use whichever is free. All units in it have the same type and location. It is not a menu for customers. '+
        'Units get into it with category_id in propose_new_units or propose_unit_changes.',
      input:z.strictObject({
        category_id:id.optional().describe('The category to change. Leave out for a new one.'),
        name:z.string().optional().describe('Customers of a rental see it. Required for a new one.'),
        description:z.string().optional().describe('For the owner\'s own overview.'),
        active:z.boolean().optional().describe('false switches it off. Only possible once nothing active uses it.'),
      }),
      label:input=>input.category_id?'Drafting a change to a category':'Drafting a new category',
      async run(input,context){
        const name=maybe(input.name,line),description=maybe(input.description,line);
        if(!input.category_id){
          const value={name:name||refuse('Give the new category a name.'),description:description??'',active:input.active??true};
          return {kind:'proposal',next:'Units get into it with category_id in propose_new_units or propose_unit_changes.',draft:{
            area:'catalog',title:'Add the category '+quoted(value.name),risk:'low',consequences:['It is empty until you put units into it.'],
            steps:[{id:context.newId(),kind:'inventory.category',command:{id:null,value}}],
          }};
        }
        const before=byId((await context.planned.inventory()).categories,input.category_id,'category');
        const {patch,...made}=news<InventoryCategory>(context,given({name,description,active:input.active}),before);
        return changeOf(context,[{kind:'inventory.category',command:{id:before.id,patch}}],{title:titleOf([made]),warnings:[],
          consequences:[made.sets.has('name')?'Customers of rentals see the new name.':'The units in it and their bookings stay as they are.']});
      },
    }),
  ],
};
