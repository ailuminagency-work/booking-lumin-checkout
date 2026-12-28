import {z} from 'zod';
import {
  InventoryAddon,inventoryResourceKinds,InventoryRental,type BusinessType,type InventoryCategory,type InventoryChoice,type InventoryDetailing,type InventoryQuestion,
  type InventoryResource,type InventoryResourceKind,type InventoryService,type InventoryServiceMode,type InventoryVehicle,
  type OperationBooking,type OwnerInventory,
} from '@lumin/contracts';
import {same} from '../changes';
import {namedBookings,openBookings,whoseBooking} from '../impact';
import type {AreaModule} from '../kinds';
import {fromMinor,percentLabel,PERCENT_PATTERN,priceLabel,toBasisPoints,toMinor} from '../money';
import {alike} from '../names';
import {CURSOR,pageOf,waitingFor} from '../results';
import {durationLabel,instantLabel} from '../time';
import {CannotPropose,defineTool,type Json,type ReadPort,type StepDraft,type ToolContext,type ToolOutcome} from '../types';
import {neverOnWebsite} from './business';
import {
  answerWords,bookedAs,categories,costsNothing,counted,fold,frozenBookings,holdersOf,listed,merged,nameIn,nameOnCard,pricePer,quoted,SERVICE_TYPES,
  serviceProblem,services,servicesOf,TEAMS,unitsOf,units,UNIT_TYPES,unusable,type Category,type Change,type Service,type Unit,
} from './catalog-core';
import {ownContactsOnly} from './contacts';
import {backOnline,onlyRequests} from './forms-core';
import {isTour,timesAfter} from './schedule';

/** The skill for services, prices, extras and questions, for the units they use, and for categories of units. */

const refuse=(message:string):never=>{throw new CannotPropose(message);};
/** Only the fields that were given. A missing one must not look like a change to nothing. */
const given=<T extends object>(fields:T):T=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value!==undefined)) as T;
/** Reads a value if there is one. */
const maybe=<In,Out>(value:In|undefined,read:(value:In)=>Out)=>value===undefined?undefined:read(value);
/** Everything a customer could read. The notes about a car are not among it. */
const READ=['name','description','label','prompt','serviceArea'];
const wordsIn=(value:unknown):string[]=>!value||typeof value!=='object'?[]:Object.entries(value).flatMap(([key,item])=>
  typeof item==='string'?READ.includes(key)?[item]:[]:wordsIn(item));
const checkWords=(context:ToolContext,steps:readonly StepDraft[])=>ownContactsOnly(context,wordsIn(steps.map(step=>step.command)).join('\n'));
const byId=<T extends {id:string}>(list:readonly T[],id:string,what:string):T=>
  list.find(item=>item.id===id)??refuse('There is no '+what+' with the id '+id+'. Look it up with get_catalog.');

// ---- Values as the model writes them ------------------------------------------------

const PRICE='Plain amount, e.g. "49.50".';
/** Line breaks are not possible in any text of the catalog. */
const line=(text:string)=>text.replace(/\s+/g,' ').trim();
/** The most that can be saved, in the smallest unit of a currency. In some currencies ordinary prices come close. */
const MOST=InventoryAddon.shape.price.maxValue!;
function amount(value:string,currency:string,what:string):number{
  const minor=toMinor(value.trim(),currency);
  if(minor===null?/^\d{10,}(?:\.\d+)?$/.test(value.trim()):minor>MOST)
    refuse('No amount in Booking Lumin can be above '+priceLabel(MOST,currency)+', so '+what+' has to be lower.');
  return minor??refuse('Write '+what+' as a plain amount in '+currency+' such as "'+fromMinor(4950,currency)+'". "'+value+'" is not one.');
}
const taxOf=(value:string)=>toBasisPoints(value.trim())??refuse('Write the tax as a percentage from 0 to 100 such as "7.25". "'+value+'" is not one. '+
  'Only two decimals can be saved, so with more of them let the owner choose the next lower or higher one.');
function shareOf(value:string):number{
  const [whole,part='']=value.trim().split('.');
  return PERCENT_PATTERN.test(value.trim())?Number(whole+part.padEnd(2,'0'))
    :refuse('Write what a vehicle type costs in percent of the whole price such as "100" or "125". "'+value+'" is not one.');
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
  name:z.string().describe('As customers read it, e.g. "Inside windows".'),price:z.string().describe('Added once to a booking, "0" for free.'),
});
const NewChoice=z.strictObject({
  label:z.string().describe('e.g. "3 or more"'),extra_price:z.string().optional().describe('Added when it is chosen. Leave out for nothing.'),
});
const NewQuestion=z.strictObject({
  text:z.string().describe('e.g. "How many bedrooms?"'),kind:z.enum(['choose_one','choose_several','number']).describe('How customers answer.'),
  required:z.boolean().optional().describe('Leave out for true.'),
  choices:z.array(NewChoice).max(20).optional().describe('The answers to choose from.'),
  unit_price:z.string().optional().describe('For number: the price of each one, e.g. "15" per bedroom.'),
  min:z.number().int().optional().describe('For number. Leave out for 0.'),max:z.number().int().optional().describe('For number. Leave out for 100.'),
});
const NewVehicleType=z.strictObject({
  name:z.string().describe('e.g. "SUV"'),price_percent:z.string().describe('Of the whole price with extras: "100" as it is, "125" for a quarter more.'),
});
const WHERE={shop:'Shop',mobile:'Mobile',both:'Both'} as const;
const where=z.enum(['shop','mobile','both']).describe('mobile: at the customer. both: the customer chooses.');
const service_area=z.string().optional()
  .describe('For work at the customer, e.g. "Miami, FL". Only one place: an address has to end with exactly these words, or it cannot be booked.');
const travel_fee=z.string().optional().describe('Added for work at the customer.');
const NewService=z.strictObject({
  name:z.string().describe('As customers read it, e.g. "Deep clean".'),
  description:z.string().optional().describe('Customers do not see it on the booking form, so what they must know belongs in the name.'),
  kind:z.enum(['shared_tour','private_tour','rental','combined_outline']).optional().describe('Only for tours businesses, and required there. '+
    'shared_tour: guests buy seats. private_tour: one group takes the whole boat. rental: customers take something for a while. '+
    'combined_outline: only the name of a combined trip, which cannot be booked.'),
  price:z.string().optional().describe('For one visit, one guest of a shared tour, the whole group of a private tour, or one rental period. '+PRICE),
  tax_percent:z.string().optional().describe('On top of the price, e.g. "7.25". Leave out for none.'),
  duration_minutes:z.number().int().optional().describe('e.g. 150. Not for rentals.'),
  guest_limit:z.number().int().optional().describe('Tours: the most guests in a private group or on a shared departure. Leave out for all places of a shared unit.'),
  turnaround_minutes:z.number().int().optional().describe('Rentals and private tours: time between two bookings, e.g. for cleaning. '+
    'The unit can have such a time too, and the longer one counts.'),
  location_id:id.optional().describe('Where customers come to. Left out, it is where its unit is.'),
  unit_id:id.optional().describe('The one boat or car it uses. Leave out for cleaning, junk removal and detailing.'),
  category_id:id.optional().describe('Instead of unit_id: any free unit of this category. Leave it out until the category has units. Not for shared tours.'),
  rental:z.strictObject({
    period:z.string().describe('What one price is for: "hour", "day", "week", "30 minutes" or "4 hours".'),
    minimum:z.number().int().min(1).optional().describe('Shortest rental, in periods. Leave out for 1.'),
    maximum:z.number().int().min(1).optional().describe('Longest rental, in periods. Left out: 30 days, or one day when rented by the hour.'),deposit:z.string().optional().describe('Paid on top, not taxed.'),
  }).optional().describe('Required for every rental.'),
  detailing:z.strictObject({
    where,service_area,travel_fee,vehicle_types:z.array(NewVehicleType).max(5).optional().describe('Leave out when every vehicle costs the same.'),
  }).optional().describe('Car detailing: only needed for work at the customer or for prices by vehicle type.'),
  extras:z.array(NewExtra).max(20).optional().describe('What customers can add, at most 5 together with `detailing`.'),
  questions:z.array(NewQuestion).max(20).optional()
    .describe('Only questions whose answer changes the price or has to come from a list. Others, such as pets, belong to the booking form (propose_booking_form).'),
  active:z.boolean().optional().describe('Leave out: it is switched on if everything it needs is there.'),
  copy_of:id.optional().describe('Only when the owner wants a copy of this service. What you do not give comes from it, and extras and questions that you give are added.'),
  same_name_on_purpose:z.boolean().optional().describe('Only after the owner has said that they want a second one with this name.'),
});
type NewService=z.output<typeof NewService>;

const renamed=z.string().optional().describe('Only if it changes.');
const ChangedExtra=z.strictObject({name:z.string().describe('Its present name.'),new_name:renamed,price:z.string().optional().describe('e.g. "49.50"')});
const ChangedChoice=z.strictObject({label:z.string().describe('Its present text.'),new_label:renamed,extra_price:z.string().optional().describe('e.g. "10"')});
const ChangedQuestion=z.strictObject({
  text:z.string().describe('Its present text.'),new_text:renamed,required:z.boolean().optional().describe('Whether it has to be answered.'),
  kind:z.enum(['choose_one','choose_several']).optional().describe('To ask for a number instead, remove the question and add a new one.'),
  unit_price:z.string().optional().describe('For number.'),
  min:z.number().int().optional().describe('For number.'),max:z.number().int().optional().describe('For number.'),
  add_choices:z.array(NewChoice).max(20).optional().describe('New answers.'),change_choices:z.array(ChangedChoice).max(20).optional().describe('Answers to change.'),
  remove_choices:z.array(z.string()).max(20).optional().describe('Texts of the answers that go.'),
});
const ChangedVehicleType=z.strictObject({name:z.string().describe('Its present name.'),new_name:renamed,price_percent:z.string().optional().describe('e.g. "125"')});
const {duration_minutes}=NewService.shape;
const ServiceChange=z.strictObject({
  service_id:id.describe('From get_catalog.'),name:z.string().optional().describe('The new name.'),
  description:z.string().optional().describe('Customers do not see it on the booking form.'),
  price:z.string().optional().describe('For one visit, guest, group or rental period. '+PRICE),
  tax_percent:z.string().optional().describe('On top of the price, e.g. "7.25", or "0" for none.'),duration_minutes,
  guest_limit:z.number().int().optional().describe('Tours: the most guests in one group or on one departure.'),
  turnaround_minutes:z.number().int().optional().describe('Rentals and private tours: time between two bookings.'),
  active:z.boolean().optional().describe('false switches it off. Nothing can be deleted.'),
  location_id:id.nullable().optional().describe('null for none.'),unit_id:id.nullable().optional().describe('The one unit it uses. null for none.'),
  category_id:id.nullable().optional().describe('Any free unit of this category. null for none.'),
  rental:z.strictObject({
    period:z.string().optional().describe('What one price is for, e.g. "day".'),minimum:z.number().int().min(1).optional().describe('In periods.'),
    maximum:z.number().int().min(1).optional().describe('In periods.'),deposit:z.string().optional().describe('e.g. "200"'),
  }).optional().describe('Only for rentals.'),
  detailing:z.strictObject({
    where:where.optional(),service_area,travel_fee,
    add_vehicle_types:z.array(NewVehicleType).max(5).optional().describe('At most 5 in all.'),
    change_vehicle_types:z.array(ChangedVehicleType).max(5).optional().describe('Vehicle types to change.'),
    remove_vehicle_types:z.array(z.string()).max(5).optional().describe('Names of the vehicle types that go.'),
  }).optional().describe('Only for detailing packages.'),
  add_extras:z.array(NewExtra).max(20).optional().describe('New extras.'),change_extras:z.array(ChangedExtra).max(20).optional().describe('Extras to change.'),
  remove_extras:z.array(z.string()).max(20).optional().describe('Names of the extras that go.'),
  add_questions:z.array(NewQuestion).max(20).optional().describe('Only questions whose answer changes the price or has to come from a list. Others belong to the booking form.'),
  change_questions:z.array(ChangedQuestion).max(20).optional().describe('Questions to change.'),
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
/** `known`: answers that were there until now. One with the same text is still the same answer. */
const all=<Input,T extends {id:string}>(inputs:readonly Input[]|undefined,name:(input:Input)=>string,make:(input:Input,key:string)=>T,known:readonly InventoryChoice[]=[])=>
  (inputs??[]).reduce<T[]>((made,input)=>[...made,make(input,known.find(item=>fold(item.label)===fold(name(input)))?.id??localId(name(input),[...known,...made]))],[]);
type VehicleType=InventoryDetailing['vehicles'][number];
const vehicleType=(input:z.output<typeof NewVehicleType>,key:string):VehicleType=>
  ({id:key,label:line(input.name),multiplierBp:shareOf(input.price_percent)});
const extra=(currency:string)=>(input:z.output<typeof NewExtra>,key:string):InventoryAddon=>
  ({id:key,name:line(input.name),price:amount(input.price,currency,'the price of '+quoted(input.name))});
const choice=(currency:string)=>(input:z.output<typeof NewChoice>,key:string):InventoryChoice=>
  ({id:key,label:line(input.label),priceDelta:amount(input.extra_price??'0',currency,'the extra price of '+quoted(input.label))});
const question=(currency:string)=>(input:z.output<typeof NewQuestion>,key:string,old?:InventoryQuestion):InventoryQuestion=>({
  id:key,prompt:line(input.text),required:input.required??true,kind:input.kind==='number'?'quantity':input.kind==='choose_one'?'single_choice':'multi_choice',
  choices:all(input.choices,item=>item.label,choice(currency),old?.choices),
  unitPrice:amount(input.unit_price??'0',currency,'the price for each one of '+quoted(input.text)),
  minQty:input.min??0,maxQty:input.max??(input.kind==='number'?100:1),
});

type Entry<T>=Change<T>&{id:string;remove?:true};
/** Turns edits by name into entries by id, so that nothing unnamed is ever touched. */
function edited<T extends {id:string},Key extends string,New extends Record<Key,string>,Edit extends Record<Key,string>>(
  what:string,key:Key,nameOf:(item:T)=>string,list:readonly T[],
  input:{add:readonly New[]|undefined;change:readonly Edit[]|undefined;remove:readonly string[]|undefined},
  make:(input:New,key:string,old?:T)=>T,alter:(input:Edit,old:T)=>object,
):Entry<T>[]|undefined{
  const named=(name:string)=>list.find(item=>fold(nameOf(item))===fold(name));
  const find=(name:string)=>named(name)??refuse('There is no '+what+' '+quoted(name)+'. '+
    (list.length?'There is: '+list.map(item=>quoted(nameOf(item))).join(', ')+'.':'There is none at all.'));
  const gone=new Set((input.remove??[]).map(name=>find(name).id));
  const entries=[...[...gone].map(id=>({id,remove:true})),
    ...(input.change??[]).flatMap(item=>{const old=find(item[key]);return gone.has(old.id)?[]:[{...alter(item,old),id:old.id}];})] as Entry<T>[];
  for(const item of input.add??[]){
    const twin=named(item[key]),edit=twin&&entries.find(entry=>entry.id===twin.id);
    if(twin&&!edit)refuse(quoted(nameOf(twin))+' is already there. Change this '+what+' instead of adding it.');
    // What is taken out and added again stays the same thing, so that bookings and the words on the form still find it.
    entries.push((edit?.remove?make(item,twin!.id,twin):make(item,localId(item[key],[...list,...entries]))) as Entry<T>);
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
/** What the owner still has to say about it. `mobile`: a detailer who said at sign-up that they only work at the customer. */
function lacksOf(input:NewService,inventory:OwnerInventory,mobile:boolean):string[]{
  const mode=modeOf(input,inventory.businessType),{detailing}=input,rental=mode==='DATE_RANGE_RESOURCE';
  const seats=mode==='SCHEDULED_CAPACITY'&&!inventory.resources.some(unit=>unit.id===input.unit_id);
  const open:[string,boolean][]=[
    ['price',input.price===undefined],['rental (at least the period)',rental&&!input.rental],['duration_minutes',!rental&&input.duration_minutes===undefined],
    ['guest_limit',(seats||mode==='EXCLUSIVE_RESOURCE_SLOT')&&input.guest_limit===undefined],
    ['service_area',!!detailing&&detailing.where!=='shop'&&!detailing.service_area],
    // Only with it the form asks for the address.
    ['detailing (at sign-up they only worked at the customer, so where and the service_area)',
      mobile&&!detailing&&!input.location_id&&!input.unit_id&&!input.category_id]];
  return mode==='RESERVATION_GROUP'?[]:open.filter(([,missing])=>missing).map(([field])=>field);
}
/** What one period costs says nothing about another one. The owner can want the same number, but has to say so. */
function lacksPrice(input:{price?:string;rental?:{period?:string}},old:InventoryService|undefined,currency:string):string[]{
  if(!old?.rental||!old.price||input.price!==undefined||input.rental?.period===undefined)return [];
  const minutes=periodOf(input.rental.period);
  return minutes===old.rental.periodMinutes?[]
    :['price (for '+durationLabel(minutes)+', because '+quoted(old.name)+' costs '+priceLabel(old.price,currency)+' for '+durationLabel(old.rental.periodMinutes)+')'];
}
function askFor(items:readonly {name:string;lacks:readonly string[]}[]):void{
  const open=items.filter(item=>item.lacks.length).map(item=>quoted(item.name)+' needs '+item.lacks.join(', '));
  if(open.length)refuse('Something is still missing: '+open.join('; ')+'. Ask the owner for all of it at once, and do not invent it.');
}
/** The units that customers can really get with a service, and how much they take at the same time. */
const bookable=(inventory:OwnerInventory,uses:Uses)=>unitsOf(inventory,uses).filter(unit=>!unusable(inventory,unit));
const roomOf=(units:readonly InventoryResource[])=>units.reduce((sum,unit)=>sum+unit.capacity,0);
/** Where the units of a service are. Those of one category are always at the same place. */
const placeOf=(inventory:OwnerInventory,uses:Uses)=>unitsOf(inventory,uses)[0]?.locationId??null;
/** The longest rental in minutes: the checkout refuses more than a year, and the contract has a limit for the number of periods. */
const mostOf=(period:number)=>Math.min(525600,period*InventoryRental.shape.maxPeriods.maxValue!);
function checkLength(name:string,period:number,periods:number,limit:'minimum'|'maximum'):void{
  const most=durationLabel(mostOf(period));
  if(period*periods>mostOf(period))refuse((most==='365 days'?'Nothing':'With a price for '+durationLabel(period)+' nothing')+
    ' can be rented for more than '+most+' at once. Give '+quoted(name)+' a lower '+limit+'.');
}
function rentalOf(input:NonNullable<NewService['rental']>,currency:string,name:string):InventoryRental{
  const periodMinutes=periodOf(input.period),minPeriods=input.minimum??1;
  // A day for short periods, otherwise 30 days. The card says that this was not the owner's number.
  const usual=Math.floor((periodMinutes<1440?1440:43200)/periodMinutes),maxPeriods=input.maximum??Math.max(usual,minPeriods);
  checkLength(name,periodMinutes,maxPeriods,input.minimum&&!input.maximum?'minimum':'maximum');
  return {periodMinutes,minPeriods,maxPeriods,depositAmount:amount(input.deposit??'0',currency,'the deposit of '+quoted(name))};
}
/** Only what changes. A price for another period leaves the lengths as they are, so 30 days stay 30 days. One period as the shortest stays one period. */
function newTerms(input:NonNullable<ServiceChange['rental']>,old:InventoryRental,currency:string,name:string):Partial<InventoryRental>{
  const periodMinutes=maybe(input.period,periodOf),period=periodMinutes??old.periodMinutes;
  const lasting=(periods:number)=>period===old.periodMinutes?undefined:Math.max(1,Math.floor(Math.min(periods*old.periodMinutes,mostOf(period))/period));
  for(const limit of ['minimum','maximum'] as const)if(input[limit])checkLength(name,period,input[limit],limit);
  return given({periodMinutes,minPeriods:input.minimum??(old.minPeriods>1?lasting(old.minPeriods):undefined),maxPeriods:input.maximum??lasting(old.maxPeriods),
    depositAmount:maybe(input.deposit,text=>amount(text,currency,'the deposit of '+quoted(name)))});
}
const longest=({rental}:Pick<Service,'rental'>)=>rental&&durationLabel(rental.maxPeriods*rental.periodMinutes);
/** The same service under another name, with what the owner wants different. Its hours, its rules and its form are not part of it. */
function copyOf(source:InventoryService,input:NewService,inventory:OwnerInventory):Service{
  const name=line(input.name),{kind,extras=[],questions=[],detailing,copy_of:_source,same_name_on_purpose:_twin,active:_active,...rest}=input;
  if(kind||rest.rental&&!source.rental||detailing&&!source.detailing||source.rental&&rest.duration_minutes!==undefined)refuse(quoted(name)+' is sold the same way as '+
    quoted(source.name)+'. Leave out kind, and rental, detailing and duration_minutes unless '+quoted(source.name)+' has them.');
  // What has the name of something that is there takes its place. Everything else is added.
  const known=(list:readonly {name?:string;prompt?:string;label?:string}[],given:readonly string[])=>
    given.filter(text=>list.some(item=>fold((item.name??item.prompt??item.label)!)===fold(text)));
  const {vehicle_types=[],...place}=detailing??{};
  const patch=servicePatch({...rest,service_id:source.id,add_extras:extras,remove_extras:known(source.addons,extras.map(item=>item.name)),
    add_questions:questions,remove_questions:known(source.questions,questions.map(item=>item.text)),
    ...(detailing?{detailing:{...place,add_vehicle_types:vehicle_types,remove_vehicle_types:known(source.detailing!.vehicles,vehicle_types.map(item=>item.name))}}:{}),
  },{...source,name},inventory);
  // Another unit has a place of its own.
  return {...merged(source,patch as Change<InventoryService>),name,id:null,active:false,...(rest.location_id===undefined&&(rest.unit_id||rest.category_id)?{locationId:null}:{})};
}
/** Everything the owner said about one new service, with what follows from it. Whether it is on is decided later. */
function draftService(input:NewService,inventory:OwnerInventory):Service{
  if(input.copy_of)return copyOf(byId(inventory.services,input.copy_of,'service'),input,inventory);
  const {currency}=inventory,name=line(input.name),mode=modeOf(input,inventory.businessType),{detailing}=input;
  const uses={resourceId:input.unit_id??null,categoryId:input.category_id??null};
  const rental=input.rental?rentalOf(input.rental,currency,name):null;
  return {
    id:null,name,description:line(input.description??''),mode,active:false,...uses,locationId:input.location_id??null,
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
/** Whether customers come to the place of a service, or its people to them. */
const visited=(service:Service,type:BusinessType)=>type==='AUTO_DETAILING'?service.detailing?.serviceMode!=='Mobile':!CREWS.includes(type);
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
function sharedUnit(inventory:OwnerInventory,kinds:readonly InventoryResourceKind[],locationId:string|null):Uses|null{
  // One that is only out of service still does the work, so it is not replaced by a second one. Each shop has its own bays.
  const working=inventory.resources.filter(unit=>kinds.includes(unit.kind)&&unit.active),here=working.filter(unit=>unit.locationId===locationId);
  const near=here.length?here:working,pooled=near.filter(unit=>unit.mode==='pooled'),[first,...others]=pooled.length?pooled:near;
  if(!first)return null;
  // More units can join a category at any time, so it is better than its only unit.
  if(first.categoryId&&others.every(unit=>unit.categoryId===first.categoryId))return {resourceId:null,categoryId:first.categoryId};
  return others.length?refuse('This business has several of them: '+[first,...others].map(unit=>quoted(unit.name)+' ('+unit.id+')').join(', ')+
    '. Say which one does the work with unit_id, or with category_id if they are in one category.'):{resourceId:first.id,categoryId:null};
}
/** How many jobs can run side by side, as the owner says now or said at sign-up. */
const jobsOf=(jobs:number|undefined,signUp='')=>jobs??(/^[1-9]\d{0,4}$/.test(signUp)?Number(signUp)
  :refuse('Ask the owner how many jobs can run at the same time, usually the number of crews or bays, and pass it as jobs_at_the_same_time. '+
    'Without it the same people could be booked twice for one hour.'));
/** The crew or bay that a business without one gets together with its first services. */
function firstCrew(drafts:readonly Service[],inventory:OwnerInventory,people:boolean,capacity:number,name:string|undefined):Unit{
  const places=[...new Set(drafts.flatMap(service=>service.locationId??[]))],open=inventory.locations.filter(place=>place.active);
  const shop=inventory.businessType==='AUTO_DETAILING'&&!people&&drafts.every(inShop),kind=shop?'bay':'crew';
  if(places.length>1)refuse('These services are at different locations, so they cannot share one '+kind+'. Add a '+kind+
    ' for each location with propose_new_units first.');
  // The people of a detailer belong to the shop too, or no service there could ever use them.
  const only=inventory.businessType==='AUTO_DETAILING'&&open.length===1?open[0]!.id:null;
  return {
    id:null,name:maybe(name,line)||(shop?'Our shop':'Our team'),kind,mode:'pooled',capacity,active:true,maintenance:false,
    locationId:places[0]??only,categoryId:null,turnaroundMinutes:0,vehicle:null,
  };
}
const creation=(context:ToolContext,kind:'inventory.service'|'inventory.resource'|'inventory.category',{id:_,...value}:Service|Unit|Category)=>
  ({id:context.newId(),kind,command:{id:null,value} as unknown as Json});
/**
 * The category that the crews or bays share, at one place or, if none is given,
 * anywhere. While bookings are to come a unit cannot change and a service cannot
 * get another one, but new units can always join a category. So nobody who hires
 * a second team is stuck.
 */
function teamOf(context:ToolContext,inventory:OwnerInventory,kind:InventoryResourceKind,place?:string|null):{id:string;steps:StepDraft[]}{
  const others=inventory.resources.filter(unit=>unit.kind===kind&&unit.active&&(place===undefined||unit.locationId===place));
  const teams=[...new Set(others.flatMap(unit=>unit.categoryId??[]))];
  if(teams.length>1)refuse('Say with category_id where it belongs: '+teams.map(id=>quoted(nameIn(inventory.categories,id)!)+' ('+id+')').join(', ')+'.');
  if(teams[0])return {id:teams[0],steps:[]};
  for(let n=1;;n++){
    const name=TEAMS[kind]!+(n===1?'':' '+n),twin=inventory.categories.find(item=>fold(item.name)===fold(name));
    if(!twin){
      const step=creation(context,'inventory.category',{id:null,name,description:'',active:true});
      return {id:step.id,steps:[{...step,aside:true}]};
    }
    if(twin.active&&!inventory.resources.some(unit=>unit.categoryId===twin.id))return {id:twin.id,steps:[]};
  }
}

// ---- What the owner should know ---------------------------------------------------------------

const isPriced=(asked:InventoryQuestion)=>asked.unitPrice>0||asked.choices.some(answer=>answer.priceDelta>0);
const freeOnes=(list:readonly Service[])=>list.filter(costsNothing).map(service=>quoted(service.name)+
  (service.questions.some(isPriced)||service.addons.some(item=>item.price)||service.detailing?.mobileSurcharge?' can cost nothing, depending on what customers choose.':' costs nothing.')+
  ' A booking with a total of 0 cannot be completed online.');
/** What is still needed before customers can book these, or why they never can on a website. */
const untilBooked=(list:readonly Service[],never:Awaited<ReturnType<typeof neverOnWebsite>>,online:readonly unknown[]=[])=>[...new Set(list.flatMap(service=>never(service)??
  (online.includes(service.id)?[]:'Customers cannot book a service before it has opening hours and a published booking form.')))];
const addressRules=(list:readonly Service[])=>[...new Set(list.flatMap(service=>service.detailing?.serviceArea||[]))]
  .map(place=>'Work at the customer can only be booked when the address ends with "'+place+'", for example "12 Main Street, '+place+'".');
/** A boat's name without the words that only say how it is sold. */
const hull=(name:string)=>fold(name).replace(/\b\d+[ -]?(?:seats?|places?|guests?|persons?|people|pax)\b/g,' ')
  .replace(/\b(?:shared|private|seats?|places?|charters?|tours?|trips?|cruises?|whole|full|group|exclusive|pooled|public|open|per|by|for|the|boat)\b/g,' ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
/**
 * One boat that is sold by the seat and as a whole is two units that do not know of each other, and when two tours share
 * a boat only its seats are counted. Said when one of these units or services is new.
 */
function soldTwice(inventory:OwnerInventory,fresh:ReadonlySet<string>):string[]{
  const known=inventory.resources.filter(unit=>unit.active&&!TEAMS[unit.kind]),shared=known.filter(unit=>unit.mode==='pooled');
  const pairs=shared.flatMap(seats=>known.filter(whole=>whole.mode==='exclusive'&&whole.kind===seats.kind&&hull(whole.name)===hull(seats.name))
    .map(whole=>({seats,whole})));
  const halves=pairs.filter(({seats,whole})=>{
    const tours=servicesOf(inventory,seats),charters=servicesOf(inventory,whole);
    return fresh.has(seats.id)||fresh.has(whole.id)||tours.length>0&&charters.length>0&&[...tours,...charters].some(service=>fresh.has(service.id));
  });
  const groups=shared.map(unit=>({unit,tours:servicesOf(inventory,unit).filter(tour=>tour.active&&tour.mode==='SCHEDULED_CAPACITY')}))
    .filter(({tours})=>tours.length>1&&tours.some(tour=>fresh.has(tour.id)));
  return [
    ...halves.map(({seats,whole})=>quoted(seats.name)+' (by the seat) and '+quoted(whole.name)+' (as a whole) look like the same '+
      UNIT_TYPES[seats.kind].toLowerCase()+'. Booking Lumin treats them as two, so both can be sold for the same time unless the hours of their services '+
      'never overlap.'),
    ...groups.map(({unit,tours})=>listed(tours)+' share '+quoted(unit.name)+'. Booking Lumin only counts its places, so they can be sold for the same time '+
      'unless their departures never overlap.'),
  ];
}
/** The first service or unit fixes the time zone for good. Every card that waits can become the first, so all of them say it. */
async function timeZone(context:ToolContext):Promise<string[]>{
  return (await context.business.settings()).timezoneLocked?[]
    :['This fixes the time zone of your business for good: '+(await context.planned.settings()).timezone+'. Check that it is right before you approve.'];
}
const inShort=(service:InventoryService,currency:string)=>service.mode==='RESERVATION_GROUP'?'an outline of a combined trip'
  :priceLabel(service.price,currency)+(service.rental?' per '+pricePer(service):', '+durationLabel(service.durationMinutes));
/** The one with this name, or else one that most likely is the same. */
const namesake=<T extends {name:string}>(name:string,list:readonly T[])=>list.find(item=>fold(item.name)===fold(name))??list.find(item=>alike(item.name,name));
/**
 * Customers would find a service twice, and a new price would only reach one of them. Names are not unique in the product, so
 * this is where a second one is stopped, whether it is in the business, waits on a card, or is in the same list twice.
 */
function onlyOnce(context:ToolContext,items:readonly NewService[],{services,currency}:OwnerInventory):void{
  const names=items.map(item=>line(item.name)),twice=items.flatMap((item,index)=>{
    if(item.same_name_on_purpose)return [];
    const name=names[index]!,twin=namesake(name,services),here=names.slice(0,index).find(other=>alike(other,name));
    if(!twin)return here===undefined?[]:[quoted(here)+' and '+quoted(name)+' are the same.'];
    const waiting=context.waiting.find(proposal=>proposal.creates.includes(twin.id)),what=fold(twin.name)===fold(name)?quoted(name):quoted(name)+' looks like '+quoted(twin.name)+', which';
    return [what+(waiting?' already waits in proposal #'+waiting.number:' is already there with the id '+twin.id+(twin.active?'':', switched off'))+': '+inShort(twin,currency)+'.'];
  });
  if(twice.length)refuse(twice.join(' ')+' Leave these out and propose the others. To change one that is there use propose_service_changes with its id, and to correct one that waits propose it '+
    'again with the same ref. Only when the owner has said that they want another one like it, set same_name_on_purpose for it.');
}
/** What the owner reads on the card when there are two of the same, whoever wanted that. */
function sameNames(context:ToolContext,what:'service'|'unit',names:readonly string[],list:readonly {id:string;name:string;active:boolean}[]):string[]{
  return names.flatMap((name,index)=>{
    const twin=what==='service'?namesake(name,list):list.find(item=>fold(item.name)===fold(name)),waiting=twin&&context.waiting.find(proposal=>proposal.creates.includes(twin.id));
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
  const resourceId=change.category_id?null:change.unit_id,categoryId=change.unit_id?null:change.category_id;
  const terms=rental&&newTerms(rental,old.rental!,currency,old.name);
  const place=old.rental&&(change.unit_id||change.category_id)
    ?placeOf(inventory,{resourceId:change.unit_id??null,categoryId:change.category_id??null}):undefined;
  return given({
    name:maybe(change.name,line),description:maybe(change.description,line),price:money(change.price,'the price of '+own),
    taxRateBp:maybe(change.tax_percent,taxOf),durationMinutes:terms?.periodMinutes??change.duration_minutes,capacity:change.guest_limit,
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
    rental:terms,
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
function titleOf(done:readonly Done<InventoryService|InventoryResource|InventoryCategory>[],inventory:OwnerInventory):string{
  const {before,sets,after}=done[0]!,name=quoted(nameOnCard(inventory,before)),more=new Set(done.map(item=>item.after.id)).size-1;
  const only=(key:string)=>done.length===1&&sets.size===1&&sets.has(key);
  return more?'Change '+name+' and '+more+' more':only('active')?'Switch '+(after.active?'on ':'off ')+name:only('price')?'Change the price of '+name
    :only('name')?'Rename '+name+' to '+quoted(after.name):'Change '+name;
}
/**
 * Services that could take more at once than before if a limit of their own did
 * not hold them back: the number in their booking rules, or the guest limit of a
 * tour. The smallest number counts.
 */
async function heldBack(context:ToolContext,steps:readonly StepDraft[]):Promise<{name:string;most:number;guests:boolean;rules:boolean}[]>{
  const schedules=context.planned.has('calendar')?(await context.planned.calendar()).schedules:[];
  const before=await context.planned.inventory(),after=await context.after(steps).inventory();
  const room=(inventory:OwnerInventory,service:InventoryService)=>roomOf(bookable(inventory,service));
  return after.services.flatMap(service=>{
    const old=before.services.find(item=>item.id===service.id),shared=service.mode==='SCHEDULED_CAPACITY';
    if(!old||!service.active||service.rental)return [];
    // Only a tour that had all places of its boat should also get the new ones.
    const follows=!shared||service.capacity===old.capacity&&old.capacity===roomOf(unitsOf(before,old));
    const most=follows?room(after,service):Math.min(room(after,service),service.capacity),was=shared?Math.min(room(before,old),old.capacity):room(before,old);
    const limit=schedules.find(schedule=>schedule.scope==='service'&&schedule.targetId===service.id)?.policy?.capacity??most;
    const guests=shared&&service.capacity<most,rules=limit<most;
    return most>was&&(guests||rules)?[{name:service.name,most,guests,rules}]:[];
  });
}
/** The changes, and the steps that put the affected booking forms back online. */
async function changeOf(context:ToolContext,steps:StepDraft[],
  card:{title:string;consequences:string[];warnings:string[];next?:string[];/** Switched on just now. */on?:readonly InventoryService[];/** Bookings that can then no longer be moved. */frozen?:number}):Promise<ToolOutcome>{
  await checkWords(context,steps);
  const held=await heldBack(context,steps),times=await timesAfter(context,steps),back=await backOnline(context,steps),{frozen=0}=card;
  const guests=held.filter(item=>item.guests),rules=held.filter(item=>item.rules);
  const raise=(items:typeof held)=>items.map(({name,most})=>quoted(name)+' to '+most).join(', ')+'.';
  const next=[...card.next??[],...times.next,...(guests.length?['Raise guest_limit with propose_service_changes as well: '+raise(guests)]:[]),
    ...(rules.length?['The smaller limit counts, so raise at_the_same_time with propose_hours as well: '+raise(rules)]:[])];
  const limits=[...(guests.length?['The guest limit of '+listed(guests)+' stays as it is. It has to be raised before more guests can book.']:[]),
    ...(rules.length?['The booking rules of '+listed(rules)+' still allow fewer at the same time. That limit has to be raised as well.']:[])];
  const online=back.steps.filter(step=>step.kind==='journey.publish').map(step=>(step.command as {serviceId:string}).serviceId);
  const until=card.on?.length?untilBooked(card.on,await neverOnWebsite(context.planned),online):[];
  return {kind:'proposal',...(next.length?{next:next.join(' ')}:{}),draft:{
    area:'catalog',title:card.title,steps:[...steps,...back.steps],
    consequences:[...new Set([...until,...card.consequences,...limits,...back.consequences])],warnings:[...new Set([...card.warnings,...times.warnings,...back.warnings])],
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
  year:z.number().int().optional().describe('e.g. 2023'),plate:z.string().optional().describe('e.g. "ABC 1234". Every vehicle needs its own.'),
  odometer:z.number().int().optional().describe('Last reading in kilometres. In the United States owners mostly mean miles (x 1.609).'),
  notes:z.string().optional().describe('Only for vehicles: notes about maintenance. Customers do not see them.'),
};
const turnaround=z.number().int().optional().describe('To get it ready between two bookings. Time for driving between jobs belongs to propose_hours.');
const NewUnit=z.strictObject({
  name:z.string().describe('Customers see it when they choose a time, so "Toyota Corolla" or "Catamaran", not a plate.'),
  type:z.enum(Object.keys(NAMES) as [TypeName,...TypeName[]]).optional()
    .describe('vehicle is a car, van, truck or bus. Leave out for the usual type of the business.'),
  count:z.number().int().min(1).max(200).optional().describe('So many equal ones, numbered: "Tent" with 10 gives "Tent 1" to "Tent 10". Not for vehicles.'),
  shared:z.boolean().optional().describe('Tours: true for a boat that is sold by the seat, with `capacity`. false when one group takes all of it.'),
  capacity:z.number().int().min(1).optional().describe('Seats of a shared unit. For a crew or bay: jobs at the same time, 1 if left out.'),
  category_id:id.optional().describe('Units in one category can stand in for each other. A crew or bay joins the others without it.'),
  location_id:id.optional().describe('Where it stands. Rentals need one. Leave out for another crew or bay, which takes that of the others.'),
  turnaround_minutes:turnaround,...car,
});
type NewUnit=z.output<typeof NewUnit>;
const UnitChange=z.strictObject({
  unit_id:id.describe('From get_catalog.'),name:z.string().optional().describe('The new name.'),
  active:z.boolean().optional().describe('false switches it off, e.g. when it is sold. Nothing can be deleted.'),
  maintenance:z.boolean().optional().describe('true: out of service until it is set to false again.'),
  capacity:z.number().int().min(1).optional().describe('Seats of a shared unit, or jobs at the same time of a crew or bay.'),
  category_id:id.nullable().optional().describe('null for none.'),location_id:id.nullable().optional().describe('null for none.'),turnaround_minutes:turnaround,...car,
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
/** The numbers of those that are called `Tent 1`, `Tent 2` and so on. */
function numbersOf(name:string,taken:readonly string[]):number[]{
  const start=fold(name)+' ',ends=taken.map(fold).filter(other=>other.startsWith(start)).map(other=>other.slice(start.length).replace('#',''));
  return ends.filter(end=>/^\d{1,6}$/.test(end)).map(Number);
}
/** `Tent 4` and `Tent 5` when there are three already, and `Tent 6 x 12 m #4`, because one more number behind a size cannot be read. */
function numbered(name:string,count:number,taken:readonly string[]):string[]{
  const last=Math.max(0,...numbersOf(name,taken)),sign=/\d/.test(name)?' #':' ';
  return count===1?[name]:Array.from({length:count},(_,index)=>name+sign+(last+index+1));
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
  id:unit.id,name:unit.name,plate:inventory.resources.some(other=>other!==unit&&other.name===unit.name)?unit.vehicle?.plate:null,
  type:UNIT_TYPES[unit.kind],active:unit.active,maintenance:unit.maintenance||null,booked:bookedAs(unit),
  category:nameIn(inventory.categories,unit.categoryId),location:nameIn(inventory.locations,unit.locationId),
});
/** The short list says what else there is, so that "everything 10% more" does not forget the extras. */
const serviceLine=async(service:InventoryService,inventory:OwnerInventory,context:ToolContext)=>filled({
  ...serviceRow(service,inventory),extras:service.addons.length||null,
  priced_questions:service.questions.filter(isPriced).length||null,
  upcoming_bookings:(await openBookings(context.business,{serviceId:service.id})).length||null,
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
  const {out,reserved,over,readyAt}=await holdersOf(context.business,unit),{vehicle}=unit;
  const zone=[out,reserved,over].some(list=>list.length)?(await context.business.operations()).timezone:'UTC';
  return filled({
    ...unitRow(unit,inventory),time_between_bookings:unit.turnaroundMinutes?durationLabel(unit.turnaroundMinutes):null,
    ...(vehicle?{make:vehicle.make,model:vehicle.model,year:vehicle.year,plate:vehicle.plate,odometer_km:vehicle.odometer,notes:vehicle.maintenanceNote}:{}),
    used_by:servicesOf(inventory,unit).map(service=>service.name),
    out_with_a_customer:out.length?namedBookings(out,zone):null,reserved_for:reserved.length?namedBookings(reserved,zone):null,
    being_made_ready_until:over.length?instantLabel(readyAt,zone):null,
  });
}

// ---- The tools ---------------------------------------------------------------------------------------------

const canPropose=(port:ReadPort)=>!!port.inventory&&!!port.settings;

export const catalog:AreaModule={
  kinds:[services,units,categories],
  tools:[
    defineTool({
      name:'get_catalog',area:'catalog',access:'read',available:port=>!!port.inventory,
      description:'Shows what the business sells: services with price, duration and what they use, units (cars, boats, crews, bays, equipment) and categories '+
        'of units. Without arguments it is a short list of everything, which only counts extras and priced questions. With ids it gives all details: extras, '+
        'questions, vehicle types, rental terms, tax, plates and odometers, and what is missing to switch a service on. '+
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
          rows.push({kind:'services',id:item.id,row:await (input.ids?serviceDetails:serviceLine)(item,inventory,context)});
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
      description:'Proposes 1 to 10 new services with prices, extras and questions on one card, also a copy of one. Give only what the owner said, and ask first for a price or '+
        'duration that is missing. What is there already is changed with propose_service_changes, never added again. How a service is booked follows from the business. Rentals and tours without a unit (propose_new_units) are added switched off. '+
        'While the cars or items of a rental are not known, wait with the service, its rules and its form, or you write all three twice. '+
        'Cleaning, junk removal and detailing services share one crew or bay, which is created on the same card if there is none.',
      input:z.strictObject({
        services:z.array(NewService).min(1).max(10).describe('One entry for each service.'),
        jobs_at_the_same_time:z.number().int().min(1).max(100000).optional().describe('Only with the first services of cleaning, junk removal and detailing: '+
          'how many jobs can run side by side, so 2 for two crews or bays, unless the owner wants to see which one does which job (then propose_new_units first). '+
          'Left out, the answer from the sign-up counts. Never guess it.'),
        crew_name:z.string().optional().describe('How customers see this first crew or bay next to the times. Left out: "Our team" or "Our shop".'),
      }),
      label:input=>input.services.length===1?'Drafting a new service':'Drafting '+input.services.length+' new services',
      async run(input,context){
        const current=await context.planned.inventory(),type=current.businessType,names=input.services.map(item=>line(item.name));
        const answers=context.planned.has('snapshot')?(await context.planned.snapshot()).answers:{},people=answers.capacityModel==='Technicians';
        onlyOnce(context,input.services,current);
        askFor(input.services.map((item,index)=>({name:names[index]!,lacks:item.copy_of?lacksPrice(item,current.services.find(service=>service.id===item.copy_of),current.currency)
          :lacksOf(item,current,type==='AUTO_DETAILING'&&answers.serviceMode==='Mobile')})));
        const drafts=input.services.map(item=>draftService(item,current)),steps:StepDraft[]=[],next:string[]=[];
        const consequences=await timeZone(context),warnings=sameNames(context,'service',names,current.services);

        // Whatever does not name its own unit is done by the same crew or bay.
        const {jobs_at_the_same_time:jobs,crew_name}=input,loose=CREWS.includes(type)?drafts.filter(item=>!item.resourceId&&!item.categoryId):[];
        if((jobs??crew_name)!==undefined&&!loose.length)refuse('Leave out jobs_at_the_same_time and crew_name. '+
          'They are only for cleaning, junk removal and detailing services without a unit of their own.');
        for(const item of loose)Object.assign(item,sharers(item,type,people).reduce<Uses|null>((found,kinds)=>found??sharedUnit(current,kinds,item.locationId),null));
        const alone=loose.filter(item=>!item.resourceId&&!item.categoryId),linked=loose.filter(item=>!alone.includes(item));
        const whose=(items:readonly Service[])=>items.length===drafts.length?'All of this is':listed(items)+(items.length===1?' is':' are');
        for(const used of new Set(linked.map(item=>item.resourceId??item.categoryId))){
          const items=linked.filter(item=>used===(item.resourceId??item.categoryId)),team=bookable(current,items[0]!),most=roomOf(team);
          const work=listed(team)+': '+(most===1?'one job at a time':'up to '+most+' jobs at the same time');
          // Without one that works, the reason is given for each service below.
          if(!most)continue;
          // With a new crew on the same card the number and the name are about that one.
          if(!alone.length&&(jobs!==undefined&&jobs!==most||crew_name!==undefined))refuse('The work is already done by '+work+
            '. Leave out jobs_at_the_same_time and crew_name. To do more jobs, add another crew or bay with propose_new_units.');
          consequences.push(whose(items)+' done by '+work+', all '+(team.length===1?'its':'their')+' services together.');
        }
        if(alone.length){
          const unit=firstCrew(alone,current,people,jobsOf(jobs,answers.crewCapacity),crew_name),what=UNIT_TYPES[unit.kind].toLowerCase();
          const {id:categoryId,steps:category}=teamOf(context,current,unit.kind);
          steps.push(...category,{...creation(context,'inventory.resource',{...unit,categoryId}),aside:true});
          alone.forEach(item=>{item.categoryId=categoryId;});
          consequences.push(whose(alone)+' done by one shared '+what+', '+quoted(unit.name)+': '+bookedAs(unit)+', whatever the service.'+
            (jobs===undefined?' You gave this number when you signed up.':'')+' Customers see this name next to the times they choose from.',
            'The services use a category with this '+what+' in it, so another '+what+' can join at any time.');
        }

        const ready=await context.after(steps).inventory(),never=await neverOnWebsite(context.planned);
        drafts.forEach((item,index)=>{
          // Customers read the place on their booking, and the server only accepts the one where the unit is.
          if(visited(item,type))item.locationId??=placeOf(ready,item);
          const name=quoted(item.name),wish=input.services[index]!,problem=serviceProblem(ready,{...item,active:true}),wrong=serviceProblem(ready,item,
            'leave out unit_id and category_id for now, so that it is added switched off, and propose it again with the same ref once the units are there.');
          if(wrong)refuse(name+': '+wrong);
          if(wish.active&&problem)refuse(name+' cannot be switched on yet. '+problem+' Leave out `active` to add it switched off.');
          const source=wish.copy_of?current.services.find(service=>service.id===wish.copy_of):undefined;
          item.active=wish.active??(!problem&&source?.active!==false);
          if(item.mode==='RESERVATION_GROUP')consequences.push(name+' is only an outline for yourself. Customers neither see it nor book it.');
          else if(!item.active)consequences.push(name+(problem&&wish.active===undefined?' stays switched off for now. '+problem
            :' is switched off. Customers neither see it nor book it until it is switched on.'));
          if(source){
            consequences.push(name+' is a copy of '+quoted(source.name)+'. '+quoted(source.name)+' stays as it is.');
            next.push('The hours,'+(isTour(source)?' package dates,':'')+' booking rules, form and pictures of '+quoted(source.name)+' do not come along: read them with get_schedule and get_booking_form, and propose the same for '+name+'.');
          }
          if(item.rental&&wish.rental&&!wish.rental.maximum)consequences.push('You gave no longest rental for '+name+', so it is '+longest(item)+'.');
          steps.push(creation(context,'inventory.service',item));
        });
        const on=drafts.filter(item=>item.active),tight=drafts.filter(item=>item.rental&&![item,...unitsOf(ready,item)].some(one=>one.turnaroundMinutes));
        if(tight.length)consequences.push('There is no time between two rentals of '+listed(tight)+', so the next one can begin as soon as one ends.');
        consequences.push(...untilBooked(on,never));
        if(on.length)next.push('Hours come next with propose_hours'+(on.some(item=>!never(item))?', then the booking form with propose_booking_form.':'.'));
        // A crew only counts its own work. When it is new, somebody who works alone may think that it counts all of it.
        const after=await context.after(steps).inventory(),team=[...new Set((alone.length?alone:loose).flatMap(item=>unitsOf(after,item)))];
        const free=loose.length?after.services.filter(item=>item.active&&!item.resourceId&&!item.categoryId):[];
        const others=alone.length?after.services.filter(item=>item.active&&bookable(after,item).length&&!unitsOf(after,item).some(unit=>team.includes(unit))):[];
        const apart=[...others,...free];
        if(apart.length)warnings.push('Not part of the work of '+listed(team)+': '+listed(apart)+'. '+(apart.length===1?'It':'They')+
          ' can still be booked for the same hour.');
        const use=({categoryId,resourceId}:Uses)=>' use '+(nameIn(after.categories,categoryId)??nameIn(after.resources,resourceId))+' as well (propose_service_changes).';
        const near=others.filter(item=>!item.locationId||item.locationId===team[0]!.locationId);
        if(near.length)next.push('If the same people also do '+listed(near)+', offer to let '+(near.length===1?'it':'them')+use(alone[0]!));
        if(free.length)next.push('Offer to let '+listed(free)+use(loose[0]!));
        await checkWords(context,steps);
        return {kind:'proposal',...(next.length?{next:next.join(' ')}:{}),draft:{
          area:'catalog',title:drafts.length===1?'Add the service '+quoted(names[0]!)+(input.services[0]!.copy_of?' as a copy':''):'Add '+drafts.length+' services',risk:'low',
          steps,consequences:[...consequences,...addressRules(drafts)],
          warnings:[...warnings,...freeOnes(drafts),...soldTwice(after,new Set(steps.map(step=>step.id!)))],
        }};
      },
    }),

    defineTool({
      name:'propose_service_changes',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes changes to 1 to 10 existing services on one card. Give only what changes: every extra, question, answer and vehicle type that you '+
        'do not name stays. The kind of a service cannot change. While it has upcoming bookings, its duration, unit, location, limits and status are fixed. '+
        'Price, name, extras and questions can change, but after a new price or name none of those bookings can be moved any more, only cancelled. '+
        'A published booking form goes back online in the same proposal, on a website only once the owner has replaced its code.',
      input:z.strictObject({changes:z.array(ServiceChange).min(1).max(10).describe('One entry for each service.')}),
      label:input=>input.changes.length===1?'Drafting a change to a service':'Drafting changes to '+input.changes.length+' services',
      async run(input,context){
        const steps:StepDraft[]=[],done:Done<InventoryService>[]=[],consequences:string[]=[],warnings:string[]=[],frozen=new Set<string>();
        const start=await context.planned.inventory();
        // The warnings go back to the provider, which may have refused what customers wrote.
        const whose=whoseBooking(context),missing:{name:string;lacks:string[]}[]=[];
        let inventory=start;
        for(const change of input.changes){
          const old=byId(inventory.services,change.service_id,'service'),{patch,...made}=news(context,servicePatch(change,old,inventory),old);
          // With upcoming bookings the period cannot change at all, which is said when the card is made.
          const lacks=input.changes.some(other=>other.service_id===change.service_id&&other.price!==undefined)?[]:lacksPrice(change,old,inventory.currency);
          if(lacks.length&&!(await openBookings(context.planned,{serviceId:old.id})).length)missing.push({name:old.name,lacks});
          const {before,after,sets}=made,name=quoted(nameOnCard(inventory,after)),stuck=await frozenBookings(context.planned,before,after);
          if(stuck.length)warnings.push(counted(stuck.length,'upcoming booking')+' of '+quoted(nameOnCard(inventory,before))+
            ' can then no longer be moved to another day, only cancelled: '+namedBookings(stuck,(await context.planned.operations()).timezone,whose)+
            '. Move a booking that has to change before you approve this. The same goes for every booking that comes in until then.');
          stuck.forEach(booking=>frozen.add(booking.id));
          if(sets.has('name'))warnings.push(...sameNames(context,'service',[after.name],inventory.services.filter(item=>item.id!==before.id)));
          if(sets.has('active')&&!after.active)consequences.push('Customers can no longer book '+name+'. Everything about it stays saved, so it can be switched on again.');
          if([...sets].some(key=>key!=='active'&&key!=='description'))
            consequences.push('This counts for new bookings. Bookings that already exist stay as they were made, with the same price.');
          if(sets.has('description'))consequences.push('Customers do not see the description on the booking form.');
          if(change.rental?.period&&!change.rental.maximum&&longest(after)!==longest(before))
            consequences.push('You gave no new longest rental for '+name+', so it is '+longest(after)+' now.');
          if(change.detailing?.service_area)consequences.push(...addressRules([after]));
          steps.push({kind:'inventory.service',command:{id:before.id,patch}});
          done.push(made);
          inventory={...inventory,services:inventory.services.map(item=>item.id===before.id?after:item)};
        }
        askFor(missing);
        // A form that only takes quote requests has nothing to pay.
        for(const service of inventory.services.filter((service,index)=>costsNothing(service)&&!costsNothing(start.services[index]!)))
          if(!await onlyRequests(context.planned,service.id))warnings.push(...freeOnes([service]));
        const relinked=done.filter(({sets,after})=>after.active&&['active','resourceId','categoryId'].some(key=>sets.has(key)));
        warnings.push(...soldTwice(inventory,new Set(relinked.map(({after})=>after.id))));
        // A service that is the only one counts its own bookings, and that is enough.
        const type=inventory.businessType,bare=CREWS.includes(type)&&inventory.services.filter(item=>item.active).length>1
          ?relinked.filter(({after})=>!after.resourceId&&!after.categoryId).map(({after})=>after):[];
        if(bare.length)warnings.push(listed(bare)+(bare.length===1?' then uses':' then use')+' no crew'+(type==='AUTO_DETAILING'?' or bay':'')+
          ', so the same hour can be sold twice.');
        return changeOf(context,steps,{on:done.filter(({sets,after})=>sets.has('active')&&after.active).map(({after})=>after),title:titleOf(done,start),consequences,warnings,frozen:frozen.size});
      },
    }),

    defineTool({
      name:'propose_new_units',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes 1 to 20 new units on one card: cars, boats, crews, bays, tables or equipment that services use. A car, van, truck or bus needs '+
        'make, model, year and plate, so ask for all of them at once. One booking takes a whole unit, so ten tents are ten units (use `count`), except a boat '+
        'that is sold by the seat. Put equal units into one category (propose_category first), so that one service can use any free one. '+
        'The first crew or bay comes with the services (propose_new_services). Another one is added here, also while there are bookings.',
      input:z.strictObject({units:z.array(NewUnit).min(1).max(20).describe('One entry for each unit, or for several equal ones.')}),
      label:input=>input.units.length===1&&!input.units[0]!.count?'Drafting a new unit':'Drafting new units',
      async run(input,context){
        const current=await context.planned.inventory(),type=current.businessType,kinds=inventoryResourceKinds(type),rented=RENTALS.includes(type);
        const open=current.locations.filter(place=>place.active),steps:StepDraft[]=[],drafts:Unit[]=[];
        const left:string[]=[],missing:{name:string;lacks:string[]}[]=[],unread:string[]=[],known=new Set<string>(),onTop:string[]=[];
        for(const item of input.units){
          // Those before it on this card count as well.
          const stock=await context.after(steps).inventory(),name=line(item.name),count=item.count??1;
          const membersOf=(category:string|null|undefined)=>stock.resources.filter(unit=>category&&unit.categoryId===category);
          const kind=item.type?NAMES[item.type]:membersOf(item.category_id)[0]?.kind??NAMES[USUAL[type]],work=!!TEAMS[kind];
          if(!kinds.includes(kind))refuse('This business can only have these types of units: '+
            (Object.keys(NAMES) as TypeName[]).filter(one=>kinds.includes(NAMES[one])).join(', ')+'.');
          if(kind==='vehicle'&&count>1)refuse('Every vehicle needs its own plate, so list them one by one instead of using `count` for '+quoted(name)+'.');
          if(rented&&(item.shared||item.capacity))refuse('A rental always takes one whole unit, so leave out shared and capacity for '+
            quoted(name)+'. Ten equal ones are ten units: use count.');
          const team=item.category_id||!work?null:teamOf(context,stock,kind,item.location_id);
          const categoryId=item.category_id??team?.id??null;
          // A crew is like the ones that are there, or they could never be in one category.
          const like=membersOf(categoryId)[0]??stock.resources.find(unit=>work&&unit.kind===kind&&unit.active);
          if(item.shared===undefined&&!like&&!work&&item.capacity)refuse('Say whether '+quoted(name)+' is sold by the seat (shared: true) or booked as a '+
            'whole (shared: false). For a private tour leave out capacity: how many guests it takes is the guest_limit of the service.');
          // The first one has room for jobs, even if it is only one, so that crews with more can join it.
          const shared=work?like?.mode!=='exclusive':item.shared??like?.mode==='pooled',details=vehicleOf(item,kind,name);
          // Three tents at one place and three at another are six, when both places are named. So are those of two categories.
          const apart=(place:string|null|undefined,category:string|null|undefined)=>[[place,item.location_id],[category,item.category_id]].some(([one,other])=>one&&other&&one!==other);
          // Cars of one model have their plates. Of anything else a second one with the same name is most likely the same one.
          const twin=count===1&&stock.resources.find(unit=>fold(unit.name)===fold(name)&&unit.vehicle?.plate===details?.vehicle.plate&&
            !(steps.some(step=>step.id===unit.id)&&apart(unit.locationId,unit.categoryId)));
          const waits=twin&&context.waiting.find(proposal=>proposal.creates.includes(twin.id)),before=numbersOf(name,current.resources.map(unit=>unit.name)).length;
          const double=twin?steps.some(step=>step.id===twin.id):input.units.slice(0,input.units.indexOf(item)).some(one=>(count>1||(one.count??1)>1)&&fold(line(one.name))===fold(name)&&!apart(one.location_id,one.category_id));
          if(double)known.add(quoted(name)+' is in this list twice.');
          else if(twin)known.add(quoted(twin.name)+(waits
            ?' already waits in proposal #'+waits.number:' is already there with the id '+twin.id+(twin.active?'':', switched off'))+'.');
          if(count>1&&before)onTop.push('There '+(before===1?'is':'are')+' already '+before+' with the name '+quoted(name)+' and a number. These come on top.');
          missing.push({name,lacks:[...details?.lacks??[],...(shared&&!work&&!item.capacity?['capacity (how many places)']:[])]});
          // Every rental is collected somewhere, and only units at that same place can be rented. A bay is in the shop.
          const only=(rented||kind==='bay')&&open.length===1?open[0]!.id:null;
          const place=item.location_id??(like?like.locationId:only??(rented?refuse(open.length
            ?'Say at which location '+quoted(name)+' is: '+open.map(location=>quoted(location.name)+' ('+location.id+')').join(', ')+'.'
            :'Customers collect a rental somewhere, so the location comes first: propose_location with a ref, then use that ref as location_id here.'):null));
          steps.push(...team?.steps??[]);
          const names=numbered(name,count,stock.resources.map(unit=>unit.name)),rest=names.splice(20-steps.length);
          if(rest.length)left.push(rest.length===1?quoted(rest[0]!):quoted(name)+' with count '+rest.length);
          for(const each of names){
            const unit:Unit={id:null,name:each,kind,mode:shared?'pooled':'exclusive',capacity:item.capacity??1,active:true,maintenance:false,
              locationId:place,categoryId,turnaroundMinutes:item.turnaround_minutes??0,vehicle:details?.vehicle??null};
            drafts.push(unit);
            steps.push(creation(context,'inventory.resource',unit));
            if(details&&item.odometer===undefined)unread.push(steps.at(-1)!.id!);
          }
        }
        if(known.size)refuse([...known].join(' ')+' Leave these out and propose the others. To change one that is there use propose_unit_changes with its id, and to correct one that waits '+
          'propose it again with the same ref. Several equal ones on one card need `count`. Only when the owner has said that they have another one like it, give it a name of its own, such as '+
          quoted(line(input.units[0]!.name)+' 2')+', so that both can be told apart.');
        askFor(missing);
        const names=drafts.map(unit=>unit.name),one=drafts.length===1,them=one?'it':'them',fresh=new Set(steps.map(step=>step.id!)),next:string[]=[];
        const after=await context.after(steps).inventory();
        // One card can have units for different services, and some that no service uses yet.
        const groups=new Map<string,{users:InventoryService[];units:InventoryResource[]}>();
        for(const unit of after.resources.filter(item=>fresh.has(item.id))){
          const users=servicesOf(after,unit).filter(service=>service.active),key=users.map(service=>service.id).join();
          groups.set(key,{users,units:[...groups.get(key)?.units??[],unit]});
        }
        const idle=groups.get('')?.units??[],which=(units:readonly InventoryResource[],all=them)=>groups.size>1?listed(units.map(unit=>({name:nameOnCard(after,unit)}))):all;
        // From the Portal: a crew that services use directly, so that no other can take their jobs.
        const single=current.resources.filter(unit=>TEAMS[unit.kind]&&!unit.categoryId&&idle.some(other=>other.kind===unit.kind)&&servicesOf(current,unit).length);
        if(left.length)next.push('Only the first 20 fit on one card. Call this again for the rest, without this ref: '+left.join(', ')+'.');
        if(single.length)next.push('The services use '+listed(single)+' and not a category, so '+which(idle)+' cannot take their jobs yet. Put '+listed(single)+
          ' into the same category (propose_unit_changes) and let the services use that category (propose_service_changes). '+
          'Both are only possible while no booking of them is to come.');
        else if(idle.length)next.push(idle.filter(unit=>unit.mode==='exclusive'&&!unit.categoryId).length>1
          ?'Without a category each of '+which(idle)+' needs its own service. If they are equal, put them into one category.'
          :'Next a service has to use '+which(idle)+': propose_new_services, or propose_service_changes for one that is there.');
        return changeOf(context,steps,{title:'Add '+quoted(names[0]!)+(one?'':' and '+(drafts.length-1)+' more'),next,
          warnings:[...sameNames(context,'unit',names,current.resources),...onTop,...soldTwice(after,fresh)],consequences:[
            ...await timeZone(context),
            ...[...groups.values()].map(({users,units})=>users.length?listed(users)+' can use '+which(units)+' right away.'
              :which(units,one?'It':'They')+' cannot be booked yet. A service that is switched on has to use '+(units.length===1?'it':'them')+' first.'),
            ...(unread.length?['No odometer reading was given for '+listed(unread.map(id=>({name:nameOnCard(after,byId(after.resources,id,'unit'))})))+
              ', so it starts at 0 km.']:[]),
          ]});
      },
    }),

    defineTool({
      name:'propose_unit_changes',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes changes to 1 to 20 existing units on one card. Give only what changes. `maintenance` has no dates: for "in the garage on Tuesday" '+
        'use propose_closure, which keeps the unit bookable on all other days. While a unit is reserved or out with a customer, only its name can change. '+
        'For more jobs at the same time add another crew or bay (propose_new_units). The type of a unit and whether it is shared are fixed for good.',
      input:z.strictObject({changes:z.array(UnitChange).min(1).max(20).describe('One entry for each unit.')}),
      label:input=>input.changes.length===1?'Drafting a change to a unit':'Drafting changes to '+input.changes.length+' units',
      async run(input,context){
        const steps:StepDraft[]=[],done:Done<InventoryResource>[]=[],consequences:string[]=[],warnings:string[]=[],start=await context.planned.inventory();
        let inventory=start;
        for(const change of input.changes){
          const old=byId(inventory.resources,change.unit_id,'unit'),details=carDetails(change);
          const whole=old.vehicle||!Object.keys(details).length?null:vehicleOf(change,old.kind,old.name);
          if(whole?.lacks.length)refuse(quoted(old.name)+' has no vehicle details yet, so give all of them. Missing: '+whole.lacks.join(', ')+'.');
          const {patch,...made}=news(context,given({
            name:maybe(change.name,line),active:change.active,maintenance:change.maintenance,capacity:change.capacity,turnaroundMinutes:change.turnaround_minutes,
            locationId:change.location_id,categoryId:change.category_id,vehicle:whole?.vehicle??(Object.keys(details).length?details:undefined),
          }),old),{before,after,sets}=made;
          steps.push({kind:'inventory.resource',command:{id:before.id,patch}});
          done.push(made);
          inventory={...inventory,resources:inventory.resources.map(item=>item.id===before.id?after:item)};
          const name=quoted(nameOnCard(inventory,after));
          if(sets.has('name'))warnings.push(...sameNames(context,'unit',[after.name],inventory.resources.filter(item=>item.id!==before.id)));
          if(!unusable(inventory,before)&&unusable(inventory,after))consequences.push(name+' cannot be booked any more until you change this back.'+
            (change.maintenance?' If it is only for certain days, a closure for those days is better.':''));
          if(unusable(inventory,before)&&!unusable(inventory,after))consequences.push(name+' can be booked again.');
          if(sets.has('capacity'))consequences.push(name+' takes '+bookedAs(after)+' from now on.');
        }
        // Whatever used one of them until now and has nothing left.
        const lost=done.filter(({sets})=>['active','maintenance','categoryId'].some(key=>sets.has(key))).flatMap(({before})=>servicesOf(inventory,before));
        const empty=inventory.services.filter(service=>service.active&&lost.includes(service)&&!bookable(inventory,service).length);
        if(empty.length)warnings.push('Nothing is left to book for '+listed(empty)+' then.');
        const used=(state:OwnerInventory,unit:InventoryResource)=>servicesOf(state,unit).some(service=>service.active);
        const idle=inventory.resources.filter((unit,index)=>!unusable(inventory,unit)&&used(start,start.resources[index]!)&&!used(inventory,unit));
        if(idle.length)warnings.push('Nobody can book '+listed(idle.map(unit=>({name:nameOnCard(start,unit)})))+' then. A service that is switched on has to use '+
          (idle.length===1?'it':'them')+'.');
        const renamed=done.filter(({sets})=>sets.has('name')||sets.has('active')).map(({after})=>after.id);
        return changeOf(context,steps,{title:titleOf(done,start),warnings:[...warnings,...soldTwice(inventory,new Set(renamed))],
          consequences:consequences.length?consequences:['Bookings that already exist stay as they are.']});
      },
    }),

    defineTool({
      name:'propose_category',area:'catalog',access:'propose',available:canPropose,
      description:'Proposes a new category of units, or a change to one. A category holds equal units, for example "SUV" or "Party tents", so that one service '+
        'can use whichever is free. All units in it have the same type and location. It is not a menu for customers. Crews and bays get theirs by themselves.',
      input:z.strictObject({
        category_id:id.optional().describe('The category to change. Leave out for a new one.'),
        name:z.string().optional().describe('Required for a new one. Customers only see it in the form of a rental.'),
        description:z.string().optional().describe('Customers do not see it.'),
        active:z.boolean().optional().describe('false switches it off. Only possible once nothing active uses it.'),
      }),
      label:input=>input.category_id?'Drafting a change to a category':'Drafting a new category',
      async run(input,context){
        const name=maybe(input.name,line),description=maybe(input.description,line);
        if(!input.category_id){
          const value={name:name||refuse('Give the new category a name.'),description:description??'',active:input.active??true};
          const steps:StepDraft[]=[{id:context.newId(),kind:'inventory.category',command:{id:null,value}}];
          await checkWords(context,steps);
          return {kind:'proposal',next:'Units get into it with category_id in propose_new_units or propose_unit_changes.',draft:{
            area:'catalog',title:'Add the category '+quoted(value.name),risk:'low',consequences:['It is empty until you put units into it.'],steps,
          }};
        }
        const inventory=await context.planned.inventory(),before=byId(inventory.categories,input.category_id,'category');
        const {patch,...made}=news<InventoryCategory>(context,given({name,description,active:input.active}),before);
        const seen=made.sets.has('name')&&inventory.services.some(service=>service.rental&&service.categoryId===before.id);
        return changeOf(context,[{kind:'inventory.category',command:{id:before.id,patch}}],{title:titleOf([made],inventory),warnings:[],
          consequences:[(seen?'Customers see the new name in the booking form. ':'')+'The units in it and their bookings stay as they are.']});
      },
    }),
  ],
};
