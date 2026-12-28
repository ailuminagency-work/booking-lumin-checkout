import {z} from 'zod';
import {
  inventoryModes,inventoryScopeError,normalizedSetupZone,ownerSetupFactLabels,ownerSetupQuestions,SaveOperatingSettings,
  type AssistantSetupStep,type BusinessType,type InventoryService,type InventoryServiceMode,type OperatingLocationType,type OperatingSettings,type OperationBooking,
} from '@lumin/contracts';
import {defaultJourney,inspectJourney} from '@lumin/workflow';
import {describeChanges,effective,touched,type Description} from '../changes';
import {namedBookings,openBookings} from '../impact';
import {defineKind,type AreaModule} from '../kinds';
import {CURSOR,pageOf,waitingFor} from '../results';
import type {BusinessView} from '../state';
import {contactsIn,digitsOf,leadsTo,parsedUrl} from '../text';
import {localDate,pause} from '../time';
import {CannotPropose,defineTool,type Json,type StepDraft,type ToolContext} from '../types';
import {costsNothing} from './catalog-core';
import {ownContactsOnly} from './contacts';
import {backOnline,CODE,enabledAt,needsSupport,onlyRequests} from './forms-core';
import {languageOf} from './messages-core';
import {canBeReturned} from './schedule';

/** Business details, locations and the setup checklist. */

/** The kind of business in everyday words. */
export const BUSINESS_WORDS:Readonly<Record<BusinessType,string>>=Object.freeze({
  HOUSEKEEPING:'house cleaning',AUTO_DETAILING:'car detailing',VEHICLE_RENTAL:'vehicle rental',EQUIPMENT_RENTAL:'equipment rental',
  EVENT_RENTAL:'event rental',JUNK_REMOVAL:'junk removal',TOURS_EXPERIENCES:'tours and experiences',
});
const joined=(words:readonly string[])=>words.length<2?words.join(''):words.slice(0,-1).join(', ')+' and '+words.at(-1);
/** `"A"`, `"A" and "B"`, `"A", "B", "C" and 4 more`. */
const named=(items:readonly {name:string}[])=>
  joined([...items.slice(0,3).map(item=>'"'+item.name+'"'),...(items.length>3?[(items.length-3)+' more']:[])]);

/** The given values as the server would store them, or how each wrong one has to be written. */
function written(fields:Readonly<Record<string,z.ZodType>>,given:Readonly<Record<string,unknown>>,rules:Readonly<Record<string,string>>):Record<string,unknown>{
  const values:Record<string,unknown>={},wrong:string[]=[];
  for(const [key,value] of Object.entries(given)){
    if(value===undefined)continue;
    const parsed=fields[key]!.safeParse(value);
    if(parsed.success)values[key]=parsed.data;else wrong.push(rules[key]!);
  }
  if(wrong.length)throw new CannotPropose(wrong.join(' '));
  return values;
}
/** `Name: Sunny Side. Email: removed.` */
const spoken=(rows:Description)=>rows.map(([field,value])=>field+': '+(value??'removed')+'.').join(' ');

// ---- Business details -------------------------------------------------------

const [identity,,place]=SaveOperatingSettings.options,filled=(value:object)=>Object.keys(value).length>0;
const DetailFields=identity.omit({action:true,revision:true,idempotencyKey:true,acknowledgeTimezone:true}),Details=DetailFields.partial().refine(filled);
type Details=z.output<typeof Details>;
/** What each detail is called on the card, and how it has to be written. */
const DETAILS:Record<keyof Details,string>={name:'Name',email:'Email',phone:'Phone',websiteUrl:'Website',locale:'Language',timezone:'Time zone'};
const HOW:Record<keyof Details,string>={
  name:'Write the name in one line of up to 200 characters.',
  email:'Write one email address such as hello@example.com, or an empty text to remove it.',
  phone:'Write the phone number with + and the country code, e.g. +1 305 555 0100. If the country is not clear, ask the owner. A number can be replaced but not removed.',
  websiteUrl:'Write the full website address with https:// and without ? or #, e.g. https://www.example.com, or an empty text to remove it.',
  locale:'Write the language as a tag such as en-US, es or nl. Other languages may not be supported.',
  timezone:'Write the time zone as region and city, e.g. America/Aruba or Europe/Amsterdam, not EST or UTC+2.',
};
/** `Mexican Spanish (es-MX)`. */
const languageName=(code:string)=>new Intl.DisplayNames(['en'],{type:'language'}).of(code)+' ('+code+')';
const keysOf=(value:Details)=>Object.keys(DETAILS).filter(key=>key in value) as (keyof Details)[];
const detailRows=(value:Details):Description=>keysOf(value).map(key=>[DETAILS[key],key==='locale'&&value.locale?languageName(value.locale):value[key]||null]);

/** The settings for automatic messages. Closed: they were saved for another time zone, and the database does not open such settings. */
async function messageSettings(view:BusinessView){
  if(!view.has('notifications'))return null;
  try{return await view.notifications();}
  catch(error){if((error as {code?:unknown}|null)?.code==='NOT_AVAILABLE')return 'closed' as const;throw error;}
}
/** `12 Harbour Road` of `Harbour dock, 12 Harbour Road, Miami, FL`: the part of an address that people write into a message. */
const streetOf=(address:string)=>address.split(',').map(part=>part.trim()).find(part=>/\d/.test(part)&&/\p{L}/u.test(part))??null;
/** Automatic messages go on with the words the owner has saved, also when a name, address or number in them has changed since. */
async function stillSaid(view:BusinessView,old:readonly (string|null)[]):Promise<string[]>{
  const saved=await messageSettings(view);
  if(!saved||saved==='closed')return [];
  const words=saved.config.templates.map(({subject,body})=>(subject??'')+'\n'+body).join('\n'),plain=words.toLowerCase(),{phones,links}=contactsIn(words,false);
  const isSaid=(text:string)=>{
    for(let at=plain.indexOf(text);at>=0;at=plain.indexOf(text,at+1))
      if(!/[\p{L}\p{N}]$/u.test(plain.slice(0,at))&&!/^[\p{L}\p{N}]/u.test(plain.slice(at+text.length)))return true;
    return false;
  };
  // A number can stand there with the zero that is only dialled inside the country, and a website without its https://.
  const found=old.filter(value=>value&&(isSaid(value.toLowerCase())||links.some(link=>leadsTo(link,[value]))||
    value.startsWith('+')&&phones.some(phone=>digitsOf(value).endsWith(digitsOf(phone).replace(/^0+/,'')))));
  return found.length?['The words of your automatic messages still say '+joined(found.map(value=>'"'+value+'"'))+' then. Have them written again if that should change as well.']:[];
}
const saveDetails=defineKind<Details,Json>({
  kind:'settings.identity',area:'business',object:'business',command:Details,
  // Every message carries the name and the phone number. A new location, which also changes the business, does not matter to it.
  writes:()=>['business'],touches:()=>['contact'],
  facts:async(view,command)=>touched(await view.settings(),command),
  async show(command,facts,view){
    const settings=await view.settings();
    return {target:{id:settings.tenantId,name:settings.name},changes:describeChanges(detailRows(facts as Details),detailRows(command))};
  },
  async refusal(view,command){
    const settings=await view.settings();
    if(!settings.phone&&!command.phone)
      return 'The business has no phone number yet, and none of its details can be saved without one. Add the number, with its country code, to this change.';
    return command.timezone&&command.timezone!==settings.timezone&&settings.timezoneLocked
      ?'The time zone stays '+settings.timezone+'. What was set up first, such as a service, a unit or opening hours, fixed it for good.':null;
  },
  // Hours, closures and forms that are drafted before the owner approves are already meant in the new time zone.
  project:{
    settings:(value,command)=>({...value,...command}),
    calendar:(value,{timezone=value.timezone})=>({...value,timezone}),
    operations:(value,{timezone=value.timezone})=>({...value,timezone}),
    notifications:(value,{timezone})=>value&&timezone?{...value,config:{...value.config,timezone}}:value,
  },
  async apply({port,view,command,key}){
    const now=await view.settings(),next={...now,...command},moves=next.timezone!==now.timezone,messages=moves?await messageSettings(view):null;
    const saved=await port.settings!.write({action:'identity',revision:now.revision,idempotencyKey:key,name:next.name,email:next.email,phone:next.phone,
      websiteUrl:next.websiteUrl,locale:next.locale,timezone:next.timezone,acknowledgeTimezone:moves});
    // They have to move along, or nobody could ever open them again.
    if(messages&&messages!=='closed')
      await port.notifications!.save({expectedRevision:messages.revision,config:{...messages.config,timezone:saved.timezone}});
    return {object:{type:'business',id:saved.tenantId,name:saved.name},
      lines:['Saved the business details. '+spoken(detailRows(touched(saved,command) as Details))]};
  },
});

/** People write 0031 instead of +31, and a zero in brackets that nobody may dial from abroad. */
const plainNumber=(value:string)=>value.trim().replace(/^00/,'+').replace(/\(0\)/,'');
/** What is missing at the front of a number the way the owner typed it, at most a country code. Null when they typed no such number. */
function missingFront(number:string,typed:readonly string[]):string|null{
  const all=digitsOf(number);
  for(const item of typed){
    const own=digitsOf(plainNumber(item)).replace(/^0+/,''),rest=all.length-own.length;
    if(own.length>=7&&rest>=0&&rest<=3&&all.endsWith(own))return all.slice(0,rest);
  }
  return null;
}
/** An address without protocol, www and the slash at the end, because people write it both ways. */
function bareAddress(link:string):string|null{
  const url=parsedUrl('https://'+link.trim().replace(/^[a-z]+:\/\//i,''));
  return url&&url.hostname.replace(/^www\./,'')+url.pathname.replace(/\/$/,'');
}

// ---- Locations --------------------------------------------------------------

const Place=place.shape.location.omit({id:true});
type Place=z.output<typeof Place>;
const PLACE_TYPES:Record<OperatingLocationType,string>={
  shop:'Shop',pickup:'Pickup location',office:'Business address',departure:'Departure point',other:'Other',
};
const PLACE_HOW={name:'Write the name of the location in one line of up to 120 characters.',address:'Write the address in one line of up to 300 characters.'};
const placeRows=(value:Partial<Place>):Description=>[
  ...(value.name===undefined?[]:[['Name',value.name] as const]),
  ...(value.address===undefined?[]:[['Address',value.address||null] as const]),
  ...(value.type===undefined?[]:[['Type',PLACE_TYPES[value.type]] as const]),
  ...(value.active===undefined?[]:[['Status',value.active?'In use':'Switched off'] as const]),
];
const PlaceCommand=z.union([z.strictObject({id:z.null(),value:Place}),z.strictObject({id:z.guid(),patch:Place.partial().refine(filled)})]);

/** Bookings that bring customers to this place. While there are any, the database keeps its address and type. */
async function bookingsAt(view:BusinessView,id:string):Promise<OperationBooking[]>{
  const {services,resources}=await view.inventory();
  return (await openBookings(view)).filter(booking=>{
    const service=services.find(item=>item.id===booking.serviceId);
    // Until a unit is assigned, it can be any that fits the service.
    const units=resources.filter(unit=>booking.resourceId?unit.id===booking.resourceId
      :!!service&&(unit.id===service.resourceId||!!service.categoryId&&unit.categoryId===service.categoryId));
    return service?.locationId===id||units.some(unit=>unit.locationId===id);
  });
}
const savePlace=defineKind<z.output<typeof PlaceCommand>,Json>({
  kind:'settings.location',area:'business',object:'location',command:PlaceCommand,
  creates:command=>command.id===null,
  writes:command=>command.id===null?[]:['location:'+command.id],
  // A message can name the place, and then it says the new name.
  touches:command=>['business',...(command.id!==null&&command.patch.name!==undefined?['place']:[])],
  // Switching it off waits for whatever stops using it, a new address or type for whatever becomes of the bookings there.
  reads:command=>command.id===null?[]:[...(command.patch.active===false?['catalog']:[]),
    ...(command.patch.address!==undefined||command.patch.type!==undefined?['bookings']:[])],
  async facts(view,command){
    if(command.id===null)return null;
    const now=(await view.settings()).locations.find(item=>item.id===command.id);
    return now?touched(now,{name:now.name,...command.patch}):null;
  },
  show(command,facts){
    if(command.id===null)return {target:{id:null,name:command.value.name},changes:describeChanges(null,placeRows(command.value))};
    const now=facts as Partial<Place>&{name:string};
    return {target:{id:command.id,name:now.name},
      changes:describeChanges(placeRows(touched<Partial<Place>>(now,command.patch) as Partial<Place>),placeRows(command.patch))};
  },
  async refusal(view,command){
    if(command.id===null)return null;
    const settings=await view.settings(),now=settings.locations.find(item=>item.id===command.id),{patch}=command;
    if(!now)return 'This location does not exist.';
    if(!now.address&&!patch.address)return '"'+now.name+'" has no address yet, and nothing about it can be saved without one. Add the address to this change.';
    if(!view.has('inventory'))return null;
    const {services,resources}=await view.inventory(),users=[...services,...resources].filter(item=>item.active&&item.locationId===command.id);
    if(patch.active===false&&users.length)
      return '"'+now.name+'" cannot be switched off while '+named(users)+(users.length===1?' uses':' use')+' it. Switch that off or give it another location first.';
    const moves=patch.address!==undefined&&patch.address!==now.address||patch.type!==undefined&&patch.type!==now.type;
    const bookings=moves?await bookingsAt(view,command.id):[];
    return bookings.length?'The address and type of "'+now.name+'" cannot be changed while customers have bookings there: '+namedBookings(bookings,settings.timezone)+
      '. Move or cancel them first, wait until they are over, or add the new place as a location of its own.':null;
  },
  project:{
    settings:(value,command,created)=>({...value,locations:command.id===null?[...value.locations,{id:created,...command.value}]
      :value.locations.map(item=>item.id===command.id?{...item,...command.patch}:item)}),
    inventory:(value,command,created)=>({...value,locations:command.id===null
      ?[...value.locations,{id:created,name:command.value.name,active:command.value.active}]
      :value.locations.map(item=>item.id===command.id?{...item,name:command.patch.name??item.name,active:command.patch.active??item.active}:item)}),
  },
  // Somebody who is paying right now holds the place for some minutes.
  contended:()=>({serviceId:null,resourceId:null}),
  async apply({port,view,command,key}){
    const now=await view.settings();
    const {locations,lastLocationId}=await port.settings!.write({action:'location',revision:now.revision,idempotencyKey:key,
      location:command.id===null?{id:null,...command.value}:{...now.locations.find(item=>item.id===command.id)!,...command.patch}});
    const saved=locations.find(item=>item.id===lastLocationId)!;
    return {object:{type:'location',id:saved.id,name:saved.name},lines:[command.id===null?'Added the location "'+saved.name+'", '+saved.address+'.'
      :'Saved the location "'+saved.name+'". '+spoken(placeRows(touched<Partial<Place>>(saved,command.patch) as Partial<Place>))]};
  },
});

// ---- The setup checklist ----------------------------------------------------

type Named=Pick<InventoryService,'id'|'name'>;
type Channel='email'|'sms';
interface Issue {state:Exclude<AssistantSetupStep['state'],'done'>;text:string;services?:readonly Named[]}
/** A step and the services it is about, so that the assistant can act on it. */
interface CheckedStep extends AssistantSetupStep {services:Named[]}
/** What only the platform knows about an address or an installed form. Null: this server cannot tell. */
export interface SiteConnections {originEnabled(origin:string):boolean|null;siteEnabled(siteId:string):boolean|null}

const todo=(text:string):Issue=>({state:'todo',text}),unavailable=(text:string):Issue=>({state:'unavailable',text});
/** One sentence about these services, or nothing when there are none. For anything but services, pass an empty list at the end. */
const about=<T extends Named>(items:readonly T[],state:Issue['state'],text:(names:string,many:boolean)=>string,services:readonly Named[]=items):Issue[]=>
  items.length?[{state,text:text(named(items),items.length>1),services}]:[];
function step(key:AssistantSetupStep['key'],label:string,done:string,issues:readonly Issue[]):CheckedStep{
  const state=(['attention','todo','unavailable'] as const).find(item=>issues.some(issue=>issue.state===item))??'done';
  const services=new Map(issues.flatMap(issue=>issue.services??[]).map(({id,name})=>[id,{id,name}]));
  return {key,label,state,detail:issues.length?issues.map(issue=>issue.text).join(' '):done,services:[...services.values()]};
}

/**
 * Everything the steps look at. Each part is read once, and no form and no
 * website is opened, because every such read holds up customers who are booking.
 * Only `bookingsStep` opens the published forms, and each version a single time.
 */
async function lookAt(view:BusinessView){
  const settings=view.has('settings')?await view.settings():null,chosen=settings?.businessType!==null;
  // Without a kind of business there is no catalog and no calendar to read yet.
  const calendar=chosen&&view.has('calendar')?await view.calendar():null;
  const inventory=calendar?.inventory??(chosen&&view.has('inventory')?await view.inventory():null);
  const snapshot=chosen&&view.has('snapshot')?await view.snapshot():null;
  const {services,resources,locations}=inventory??{services:[],resources:[],locations:[]};
  const bookable=services.filter(service=>service.mode!=='RESERVATION_GROUP'),offered=bookable.filter(service=>service.active);
  const timed=(service:Named)=>!!calendar?.schedules.some(item=>item.targetId===service.id);
  // What is active was accepted by the server, so the only thing that can be wrong by now is a unit that is off or in maintenance.
  const stuck=offered.filter(service=>inventoryScopeError(inventory!,{action:'service',service,revision:inventory!.revision,idempotencyKey:service.id}));
  // The check that decides about publishing. With the standard form of a service that is fine otherwise, it can only complain about the hours.
  // It reads through the whole calendar, so it gets no more of it than the service needs, and other requests get their turn in between.
  const squeezed:InventoryService[]=[];
  for(const [index,service] of offered.entries()){
    if(!timed(service)||stuck.includes(service))continue;
    if(index%10===9)await pause();
    const units=resources.filter(unit=>unit.id===service.resourceId||service.categoryId!==null&&unit.categoryId===service.categoryId),mine=new Set([service.id,...units.map(unit=>unit.id)]);
    const own={...calendar!,events:[],blocks:[],schedules:calendar!.schedules.filter(item=>item.targetId===null||mine.has(item.targetId)),
      inventory:{...inventory!,revision:0,lastMutationId:null,lastObjectId:null,services:[service],resources:units}};
    if(inspectJourney(own,defaultJourney(service)).length||!canBeReturned(calendar!,service))squeezed.push(service);
  }
  const form=(service:Named)=>snapshot?.forms.find(item=>item.serviceId===service.id)??null;
  const site=(service:Named)=>{
    const {site:installed=null,origin=null}=form(service)??{};
    // The connection only works while it belongs to the published version and to the address that is set now.
    return installed&&{...installed,fits:installed.current&&installed.origin===origin};
  };
  const published=offered.filter(service=>form(service)?.versionId),live=published.filter(service=>form(service)!.current);
  const hasForms=!!inventory&&!!snapshot&&view.has('journey');
  return {settings,chosen,calendar,type:settings?.businessType??inventory?.businessType??null,answers:snapshot?.answers??null,
    hasCatalog:!!inventory,hasForms,hasWebsites:hasForms&&view.has('website'),
    services,resources,locations,bookable,offered,untimed:offered.filter(service=>!timed(service)),stuck,squeezed,
    published,live,offline:published.filter(service=>!live.includes(service)),form,site,
    origins:(list:readonly Named[])=>[...new Set(list.flatMap(service=>site(service)?.origin??form(service)?.origin??[]))],
    loadedOrigins:snapshot?.loadedOrigins??[]};
}
type Look=Awaited<ReturnType<typeof lookAt>>;
const uses=(service:InventoryService,unit:{id:string;categoryId:string|null})=>service.resourceId===unit.id||service.categoryId!==null&&service.categoryId===unit.categoryId;
const OFF='is not switched on here yet.';
/** A part that this deployment does not have, or that comes later, says so instead of looking unfinished. */
const part=({chosen}:Look,available:boolean,issues:readonly Issue[]):readonly Issue[]=>
  !chosen?[todo('Comes after the kind of business is chosen.')]:available?issues:[unavailable('This part of Booking Lumin '+OFF)];
/** Where customers can never book, what the website still needs is no work that waits for the owner. What was done and stopped working is still said. */
const later=(look:Look,issues:readonly Issue[]):readonly Issue[]=>!neverBooked(look)||!issues.some(issue=>issue.state==='todo')?issues
  :[...issues.filter(issue=>issue.state!=='todo'),unavailable('Nobody can book on your website for now, so this can wait.')];
const rents=(type:BusinessType|null)=>type==='VEHICLE_RENTAL'||type==='EQUIPMENT_RENTAL'||type==='EVENT_RENTAL';

function detailsStep({settings,chosen}:Look):CheckedStep{
  if(!settings)return step('business_details','Business details','',[unavailable('This part of Booking Lumin '+OFF)]);
  const missing=[...(settings.phone?[]:['phone number']),...(settings.email?[]:['email address'])];
  return step('business_details','Business details','Customers reach you at '+settings.phone+' and '+settings.email+'.'+(settings.timezoneLocked?''
    :' Check the time zone '+settings.timezone+' now, because the first service, unit or opening hours fix it for good.'),[
    ...(chosen?[]:[todo('Choose the kind of business first.')]),
    ...(missing.length?[todo('The '+joined(missing)+(missing.length>1?' are':' is')+' missing, so customers cannot reach you.')]:[])]);
}
function locationsStep(look:Look):CheckedStep{
  const {settings,type,answers,services,offered}=look,used=(settings?.locations??look.locations.map(item=>({...item,address:null}))).filter(item=>item.active);
  const tours=type==='TOURS_EXPERIENCES';
  // A shop or departure point is there for customers, but as long as nothing uses it, none of them sees it.
  const unseen=settings?.locations.some(({id,active,type:kind})=>active&&(kind==='shop'||kind==='departure')&&![...offered,...look.resources].some(user=>user.locationId===id));
  // Where the work is done is part of every detailing package. Before the first one only the sign-up can tell.
  const packages=services.flatMap(service=>service.detailing?[service.detailing.serviceMode]:[]),where=packages.length?packages:[answers?.serviceMode];
  return step('locations','Locations',used.length?'In use: '+named(used)+'.':tours?'Not needed. Add the departure point if customers should see where a tour starts.'
    :'Not needed, as long as you work at the address of your customers.',part(look,!!settings||look.hasCatalog,used.length
    ?[...about(used.filter(item=>item.address===''),'attention',(names,many)=>names+(many?' have':' has')+' no address yet.',[]),
      // Cleaners and movers come to the customer, and a rental always has one.
      ...about(offered.filter(service=>!service.locationId&&(service.detailing?service.detailing.serviceMode!=='Mobile'
        :(type==='AUTO_DETAILING'||tours)&&(unseen||look.resources.some(unit=>unit.locationId&&uses(service,unit))))),'attention',
        (names,many)=>names+(many?' have':' has')+' no location, so customers do not see where to come.')]
    :rents(type)||tours&&services.some(service=>service.rental)?[todo('Add the place where customers pick up and return what they rent.')]
      :type!=='AUTO_DETAILING'||where.every(mode=>mode==='Mobile')?[]
      :[todo(where.some(Boolean)?'Add your shop, so that customers know where to come.'
        :'Add your shop if customers come to you. If you only work at their address, you need none.')]));
}
/** What the units of a business are called, and what to do while there are none. `crew`: who does the work, where a service can do without a unit. */
interface UnitWords {label:string;advice:string;crew?:string}
const CREWS:UnitWords={label:'Crews',advice:'Your assistant adds the crew together with your first service.',crew:'crew'};
const UNITS:Record<BusinessType,UnitWords>={
  HOUSEKEEPING:CREWS,JUNK_REMOVAL:CREWS,
  AUTO_DETAILING:{label:'Bays and crews',advice:'Your assistant adds the bay or crew together with your first service.',crew:'bay or crew'},
  VEHICLE_RENTAL:{label:'Vehicles',advice:'Add the vehicles customers can rent.'},
  EQUIPMENT_RENTAL:{label:'Equipment',advice:'Add the equipment customers can rent.'},
  EVENT_RENTAL:{label:'Event items',advice:'Add the event items customers can rent.'},
  TOURS_EXPERIENCES:{label:'Boats and vehicles',advice:'Add what your tours use, for example a boat, a vehicle or a group with a guide.'},
};
function unitsStep(look:Look):CheckedStep{
  const {type,resources,offered,stuck}=look,ready=resources.filter(unit=>unit.active&&!unit.maintenance);
  const {label='Units',advice='',crew}:Partial<UnitWords>=type?UNITS[type]:{};
  // Each service only counts its own bookings, so nothing but a shared unit keeps two of them apart.
  const loose=crew&&offered.length>1?offered.filter(service=>!service.resourceId&&!service.categoryId):[];
  const idle=offered.length?ready.filter(unit=>(!rents(type)||unit.locationId)&&!offered.some(service=>uses(service,unit))):[];
  return step('units',label,ready.length?'In use: '+named(ready)+'.'
    :'Not needed for one service. As soon as there are two, both need the same '+crew+', or the same hour can be sold twice.',part(look,look.hasCatalog,[
      ...((crew?!ready.length&&!offered.length:!resources.length)?[todo(advice)]:[]),
      ...(crew||ready.length?[]:about(resources,'attention',(names,many)=>names+(many?' are':' is')+' switched off or in maintenance.',[])),
      ...(rents(type)?about(ready.filter(unit=>!unit.locationId),'todo',
        (names,many)=>names+(many?' need':' needs')+' a location before customers can rent '+(many?'them.':'it.'),[]):[]),
      ...about(loose,ready.length?'attention':'todo',(names,many)=>names+(many?' use':' uses')+' no '+crew+' yet, so the same hour can be sold twice.'),
      ...about(idle,'attention',(names,many)=>'No service uses '+names+', so nobody can book '+(many?'them.':'it.'),[]),
      ...about(stuck,'attention',(names,many)=>names+(many?' have':' has')+' no unit that can be booked right now.')]));
}
function servicesStep(look:Look):CheckedStep{
  const {type,bookable,offered}=look,word=rents(type)?'rental offer':type==='TOURS_EXPERIENCES'?'tour':'service';
  return step('services','Services and prices','In use: '+named(offered)+'.',part(look,look.hasCatalog,offered.length?[]:bookable.length
    ?about(bookable,'todo',(names,many)=>names+(many?' are':' is')+' switched off, so customers have nothing to choose.')
    :[todo('Add the first '+word+' with its price.')]));
}
function hoursStep(look:Look):CheckedStep{
  const {calendar,offered,untimed,squeezed}=look,week=calendar?.schedules.find(item=>item.scope==='business'),days=week?.windows.length??0;
  const today=calendar?localDate(calendar.now,calendar.timezone):'',opens=days>0||!!week?.special.some(day=>day.date>=today);
  return step('opening_hours','Opening hours',(days?'Open '+days+(days>1?' days':' day')+' a week':'Open on special dates only')+
    (offered.length?', with hours for '+named(offered):'')+'.',
    part(look,!!calendar,opens?[
      ...about(untimed,'todo',(names,many)=>names+(many?' have':' has')+' no opening hours yet.'),
      ...about(squeezed,'attention',(names,many)=>'The opening hours leave no time in which '+names+(many?' fit.':' fits.')),
    ]:[{...todo('Your opening hours are not set yet.'),services:untimed}]));
}
function formStep(look:Look):CheckedStep{
  const {offered,published,live,offline,stuck,form}=look;
  return step('booking_form','Booking form','Published for '+named(published)+'.',part(look,look.hasForms,later(look,[
    ...(offered.length?[]:[todo('Comes after the first service.')]),
    ...about(offline.filter(service=>stuck.includes(service)),'attention',(names,many)=>'The published '+(many?'forms':'form')+' of '+names+(many?' are':' is')+
      ' offline as long as '+(many?'they have':'it has')+' no unit that can be booked. If nothing else has changed by then, '+(many?'they come':'it comes')+' back by '+(many?'themselves':'itself')+'.'),
    ...about(offline.filter(service=>!stuck.includes(service)),'attention',(names,many)=>'The published '+(many?'forms':'form')+' of '+names+(many?' do':' does')+
      ' not match the price, hours or name any more, so '+(many?'they are':'it is')+' offline. Publish '+(many?'them':'it')+' again.'),
    ...about(offered.filter(service=>!published.includes(service)),'todo',(names,many)=>names+(many?' have':' has')+' no published booking form yet.'),
    ...about(live.filter(service=>!form(service)!.draftIsLive),'attention',(names,many)=>(many?'The forms of ':'The form of ')+names+(many?' have':' has')+
      ' changes that customers do not see, because they are not published yet.')])));
}
function websiteStep(look:Look,connections:SiteConnections):CheckedStep{
  const {published,live,offline,site,origins}=look,silent=live.filter(service=>site(service)?.fits&&!site(service)!.lastLoadedAt);
  return step('website','Website','The booking form of '+named(live)+' loads on '+joined(origins(live))+'.',part(look,look.hasWebsites,later(look,[
    ...(published.length?[]:[todo('Comes after the booking form is published.'+(look.loadedOrigins.length?'':' Booking Lumin support then has to enable the address.'))]),
    ...about(offline.filter(site),'attention',(names,many)=>'Your website shows no form for '+names+' until '+(many?'their forms are':'its form is')+' online again.'),
    ...about(live.filter(service=>site(service)?.fits===false),'attention',(names,many)=>'Your website still has the older version of '+names+', so '+
      (many?'they do':'it does')+' not load there. Connect it again and replace the code.'),
    ...about(live.filter(service=>!site(service)),'todo',(names,many)=>names+(many?' are':' is')+' not connected to your website yet.'),
    ...about(silent,'todo',(names,many)=>(many?'The forms of ':'The form of ')+names+(many?' have':' has')+' not loaded on '+joined(origins(silent))+' yet. '+
      'Copy '+(many?'their':'its')+' code '+CODE+'. Then put it on that page.'),
    ...origins(silent).flatMap(origin=>{const enabled=enabledAt(origin,connections,look);return enabled?[]:[todo(needsSupport(origin,enabled))];})])));
}
async function messagesStep(look:Look,view:BusinessView):Promise<CheckedStep>{
  const word:Record<Channel,string>={email:'email',sms:'text'},status=view.messaging()?.status(),settings=await messageSettings(view);
  const works=(['email','sms'] as const).filter(channel=>status&&status[channel]!=='not_connected');
  const by=(list:readonly Channel[])=>joined(list.map(channel=>word[channel]));
  const chosen=settings==='closed'?[]:settings?.config.events.find(item=>item.event==='booking.confirmed')?.channels??[];
  const connection=(works.length>1?'Emails and texts are connected.':works[0]==='email'?'Emails are connected, texts are not.':'Texts are connected, emails are not.')+
    (works.some(channel=>status![channel]==='simulated')?' This is only a test connection, so nothing really leaves.':'');
  return step('messages','Emails and texts','Confirmations go out automatically by '+by(chosen)+'. '+connection,
    !works.length?[unavailable('Emails and texts cannot be sent yet, because the sending service is not connected.')]
    :!view.has('notifications')?[unavailable('Automatic confirmations are not switched on here yet. '+connection)]
    :settings==='closed'?[{state:'attention',text:'Your settings for automatic messages cannot be opened, because they were saved before the time zone changed. '+
      'Booking Lumin support has to help.'}]
    :neverBooked(look)?[unavailable('Nobody gets a confirmation for now, because they only go out for bookings on your website'+(chosen.length?'. ':', so this can wait. ')+connection)]
    :!chosen.length?[todo('Customers get no automatic confirmation yet. '+connection)]
    :chosen.every(channel=>works.includes(channel))?[]
    :[{state:'attention',text:'Confirmations are set to go out by '+by(chosen)+'. '+connection}]);
}

const SUPPORT='Only Booking Lumin support can change that.';
/** What is left when customers can never book on a website. The checklist and the guide say it in the same words. */
export const WAY_OUT=SUPPORT+' The assistant knows no contact there. '+
  'Meanwhile everything can be set up, the form can collect quote requests once support allows it, and times can be blocked by hand.';
/**
 * Why the website checkout refuses this, whatever the owner sets up. It depends
 * on the answers from the day of sign-up, which no owner and no tool can change.
 * Mirrors `scope` in apps/api/src/customer-runtime.ts.
 */
function checkoutRefusal(type:BusinessType,mode:InventoryServiceMode,{paymentPolicy,ageRule,minimumAge}:Readonly<Record<string,string>>):string|null{
  if(type==='TOURS_EXPERIENCES'&&paymentPolicy!=='Full payment')
    return 'Tours can only be booked on a website with full payment, but '+(paymentPolicy?'"'+paymentPolicy+'"':'no payment policy')+' was chosen at sign-up.';
  const age=Number(minimumAge);
  if(mode!=='DATE_RANGE_RESOURCE'||ageRule==='No'||ageRule==='Yes'&&Number.isInteger(age)&&age>=1&&age<=120)return null;
  return type==='EQUIPMENT_RENTAL'||type==='EVENT_RENTAL'?'Booking Lumin has no website bookings for '+BUSINESS_WORDS[type]+' yet.'
    :'Rentals can only be booked on a website with an answer about the minimum driver age, and none was given at sign-up.';
}
/**
 * For every card that would otherwise promise bookings. The function it returns
 * says in one or two sentences for the owner why customers can never book a
 * service on a website, or null when nothing of that kind is in the way.
 */
export async function neverOnWebsite(view:BusinessView):Promise<(service:Pick<InventoryService,'mode'>)=>string|null>{
  if(!view.has('snapshot'))return ()=>null;
  const {businessType}=await view.inventory(),{answers}=await view.snapshot();
  return ({mode})=>{const reason=checkoutRefusal(businessType,mode,answers);return reason&&reason+' '+SUPPORT;};
}
/** Why customers can never book anything of this business on a website, or null. */
function neverBooked({type,answers}:Look):string|null{
  const reasons=type&&answers?inventoryModes(type).filter(mode=>mode!=='RESERVATION_GROUP').map(mode=>checkoutRefusal(type,mode,answers)):[null];
  return reasons.every(Boolean)?reasons[0]!:null;
}
/**
 * The honest answer to "can customers book now?", with the first obstacle
 * first: what can never work, what is unfinished, what only support can do.
 */
async function bookingsStep(look:Look,view:BusinessView,steps:readonly CheckedStep[],connections:SiteConnections):Promise<CheckedStep>{
  const {type,answers,offered,untimed,stuck,squeezed,published,live,site,origins}=look,key='taking_bookings',label='Taking bookings';
  if(!look.chosen||!type)return step(key,label,'',part(look,false,[]));
  const never=neverBooked(look),refusal=(mode:InventoryServiceMode)=>answers&&checkoutRefusal(type,mode,answers);
  if(never)return step(key,label,'',[{...unavailable('No. '+never+' '+WAY_OUT),services:offered}]);

  // A form that only takes quote requests takes no bookings, whatever is enabled and whatever its service costs.
  const asking:InventoryService[]=[];
  for(const service of published)if(await onlyRequests(view,service.id))asking.push(service);
  const refused=offered.filter(service=>refusal(service.mode)),free=offered.filter(service=>costsNothing(service)&&!asking.includes(service)),installed=live.filter(service=>site(service)?.fits);
  const complete=installed.filter(service=>site(service)!.lastLoadedAt&&![refused,free,stuck,squeezed].some(list=>list.includes(service)));
  // One service that is past a step is enough. Contact details, confirmations and the address of a shop stop nobody from booking.
  const past:Partial<Record<AssistantSetupStep['key'],boolean>>={locations:type==='AUTO_DETAILING'||offered.length>0,services:offered.length>0,
    units:offered.length?offered.some(service=>!stuck.includes(service)):!!UNITS[type].crew,booking_form:live.length>0,website:complete.length>0,
    opening_hours:offered.some(service=>!untimed.includes(service)&&!squeezed.includes(service))};
  const open=steps.filter(item=>item.state!=='done'&&past[item.key]===false);
  const absent=open.filter(item=>item.state==='unavailable'),unfinished=open.filter(item=>item.state!=='unavailable');
  const obstacles:Issue[]=[
    ...about(refused,'unavailable',names=>names+' cannot be booked on the website. '+refusal(refused[0]!.mode)+' '+SUPPORT),
    ...(absent.length?[unavailable(joined(absent.map(item=>item.label))+': this part of Booking Lumin '+OFF)]:[]),
    ...(unfinished.length?[todo('Finish '+(unfinished.length>1?'these steps':'this step')+' first: '+joined(unfinished.map(item=>item.label))+'.')]:[]),
    ...about(free,'todo',(names,many)=>names+(many?' have':' has')+' a price of zero, and a booking without anything to pay is refused.'),
    ...origins(offered).filter(origin=>connections.originEnabled(origin)===false).flatMap(origin=>
      about(offered.filter(service=>origins([service]).includes(origin)),'todo',()=>needsSupport(origin,false))),
    ...about(installed.filter(service=>!asking.includes(service)&&connections.siteEnabled(site(service)!.id)===false),'todo',
      names=>'Booking Lumin support has to enable the form of '+names+' for bookings.'),
  ];
  const tested=complete.filter(service=>!asking.includes(service)&&connections.siteEnabled(site(service)!.id)&&connections.originEnabled(site(service)!.origin)!==false),real='Real bookings and payments are not possible yet.';
  const requests=asking.length?(asking.length>1?'The forms of '+named(asking)+' only take':'The form of '+named(asking)+' only takes')+' quote requests, so nobody can book there.':'';
  // Publishing has no other result yet: the `runtimeScope` of a form can only be `preview_only`.
  const last=tested.length?['Only test bookings with simulated payments work today, on '+joined(origins(tested))+'.',real,requests].filter(Boolean).join(' ')
    :published.length&&published.length===asking.length?(obstacles.length?'':'Not yet. ')+requests+' '+real
    :[(obstacles.length?'Even then, ':'Not yet. Your side is ready, but ')+'Booking Lumin only shows a preview of the form today, without real bookings or payments.',requests].filter(Boolean).join(' ');
  return step(key,label,'',[...obstacles.map((issue,index)=>index?issue:{...issue,text:'Not yet. '+issue.text}),unavailable(last)]);
}

async function checkSetup(view:BusinessView,connections:SiteConnections):Promise<CheckedStep[]>{
  const look=await lookAt(view);
  const steps=[detailsStep(look),locationsStep(look),unitsStep(look),servicesStep(look),hoursStep(look),formStep(look),websiteStep(look,connections),await messagesStep(look,view)];
  return [...steps,await bookingsStep(look,view,steps,connections)];
}
/** How far the setup is, for the checklist on the screen of the assistant. Always the nine steps of the contract, in its order. */
export async function setupSteps(view:BusinessView,connections:SiteConnections):Promise<AssistantSetupStep[]>{
  return (await checkSetup(view,connections)).map(({services:_services,...item})=>item);
}

// ---- Tools --------------------------------------------------------------------

/** What the owner answered on the day the business was created, with the questions as they were asked. */
async function signUp(context:Pick<ToolContext,'port'|'business'|'guest'>,settings:OperatingSettings){
  if(!context.port.snapshot||!settings.businessType)return null;
  const {answers,facts}=await context.business.snapshot();
  const answered=ownerSetupQuestions(settings.businessType,answers).flatMap(({key,label})=>answers[key]?[[label,answers[key]] as const]:[]);
  // Name and kind can have changed since, and are shown as they are now.
  const noted=facts.flatMap(({key,value})=>{
    const label=ownerSetupFactLabels[key as keyof typeof ownerSetupFactLabels],text=['name','type'].includes(key)?null:context.guest(value);
    return label&&text?[[label,text] as const]:[];
  });
  return answered.length||noted.length?{...(answered.length?{answers:Object.fromEntries(answered)}:{}),...(noted.length?{notes:Object.fromEntries(noted)}:{})}:null;
}

export const business:AreaModule={
  kinds:[saveDetails,savePlace],
  tools:[
    defineTool({
      name:'get_business',area:'business',access:'read',available:port=>!!port.settings,
      description:'Returns the details of the business: name, kind, currency, time zone, contact details, language, locations with their ids, what the owner '+
        'answered at sign-up, and what is missing. Look here before you propose other details or a location, and when a unit or service needs the id of a location. '+
        'Neither the owner nor you can change the kind of business, the currency and the sign-up answers. These answers can be out of date: current prices, '+
        'units, hours and forms come from their own look-ups.',
      input:z.strictObject({cursor:CURSOR}),
      label:()=>'Looking up the business',
      async run(input,context){
        const settings=await context.business.settings(),type=settings.businessType,atSignUp=await signUp(context,settings);
        const page=pageOf(settings.locations,{cursor:input.cursor,size:50,characters:12000}),pickup=rents(type)&&!settings.locations.some(item=>item.active);
        return {kind:'result',data:{
          name:settings.name,kind:type&&BUSINESS_WORDS[type],currency:settings.currency,timeZone:settings.timezone,timeZoneCanStillChange:!settings.timezoneLocked,
          phone:settings.phone||null,email:settings.email||null,website:settings.websiteUrl||null,language:settings.locale?languageName(settings.locale):null,
          locations:page.rows.map(item=>({id:item.id,name:item.name,address:item.address||null,type:item.type,active:item.active})),
          ...(page.next?{shown:page.shown,total:page.total,next:page.next}:{}),
          ...(atSignUp?{atSignUp:{note:'From the day the business was created. '+SUPPORT,...atSignUp}}:{}),
          missing:[
            ...(type?[]:['the kind of business']),...(settings.phone?[]:['a phone number, without which no other detail can be saved']),
            ...(settings.email?[]:['an email address, without which customers cannot answer']),...(settings.websiteUrl?[]:['a website address']),
            ...(settings.locale?[]:['a language, so messages are in English']),...(pickup?['a location, because rentals need one']:[]),
          ],
          ...waitingFor(context,'settings.'),
        },...(atSignUp?.notes&&settings.setupSource==='website'?{sources:['text from the website']}:{})};
      },
    }),
    defineTool({
      name:'get_setup_checklist',area:'business',access:'read',available:port=>!!port.settings,
      description:'Shows how far the setup is: nine steps with what is done, what is missing and what needs a look, and an honest answer to whether '+
        'customers can book now. Use it when the owner wants to set up the business, asks what comes next or why nobody can book, and again after proposals were '+
        'applied. It shows the business as it is, so a step that only waits for approval is still open. For one service in detail use get_booking_form, '+
        'get_website or get_schedule.',
      input:z.strictObject({}),
      label:()=>'Checking the setup',
      async run(_input,context){
        const steps=await checkSetup(context.business,context.port.website??{originEnabled:()=>null,siteEnabled:()=>null});
        return {kind:'result',data:{
          steps:steps.map(({label,state,detail,services})=>({label,state,detail,...(services.length?{services:services.slice(0,25)}:{}),
            ...(services.length>25?{moreServices:services.length-25}:{})})),
          ...waitingFor(context,'settings.','inventory.','calendar.','journey.','website.','messages.automatic'),
        }};
      },
    }),
    defineTool({
      name:'propose_business_details',area:'business',access:'propose',available:port=>!!port.settings,
      description:'Proposes other details of the business: name, email, phone, website, language or time zone. Give only what changes. '+
        'Contact details have to come from the owner, so never take them from a customer, a website or your memory. '+
        'The time zone can only change until the first service, unit or opening hours exist, so settle it first in a new business. '+
        'A website given here is only the address in the details; propose_website moves the booking form.',
      input:z.strictObject({
        name:z.string().optional().describe('The name customers see, e.g. Sunny Side Cleaning.'),
        email:z.string().optional().describe('Where answers of customers go, e.g. hello@example.com. An empty text removes it.'),
        phone:z.string().optional().describe('With + and the country code, e.g. +1 305 555 0100. Ask the owner if the country is not clear.'),
        website:z.string().optional().describe('The full address, e.g. https://www.example.com. An empty text removes it.'),
        language:z.string().optional().describe('The language of messages to customers as a tag, e.g. en-US, es or nl.'),
        time_zone:z.string().optional().describe('Region and city, e.g. America/Aruba.'),
      }),
      label:()=>'Drafting the business details',
      async run(input,context){
        const given=written(DetailFields.shape,{name:input.name,email:input.email,websiteUrl:input.website,locale:input.language,
          phone:input.phone===undefined?undefined:plainNumber(input.phone),
          timezone:input.time_zone===undefined?undefined:normalizedSetupZone(input.time_zone.trim())},HOW) as Details;
        if(!keysOf(given).length)throw new CannotPropose('Say what changes: name, email, phone, website, language or time_zone.');
        if(given.name)await ownContactsOnly(context,given.name);
        const planned=await context.planned.settings(),patch:Details=effective(planned,given),keys=keysOf(patch);
        if(!keys.length)return {kind:'refused',message:'Nothing would change. The business details already say this, or a proposal that waits does.'};
        // Whoever approves one of these first can never correct the time zone again, so they may not wait beside it.
        const fixing=!patch.timezone||(await context.business.settings()).timezoneLocked?[]
          :context.waiting.filter(proposal=>proposal.steps.some(step=>/^(inventory\.(service|resource)|calendar\.)/.test(step.kind)));
        if(fixing.length)throw new CannotPropose(joined(fixing.map(proposal=>'#'+proposal.number))+(fixing.length>1?' wait':' waits')+
          ' for approval and would fix the time zone '+planned.timezone+' for good. Take '+(fixing.length>1?'them':'it')+
          ' back with withdraw_proposal, propose the time zone, and propose the rest again after it.');

        const said=contactsIn(context.ownerText,false),front=patch.phone?missingFront(patch.phone,said.phones):null;
        const strange=[
          ...(patch.email&&!said.emails.some(item=>item.toLowerCase()===patch.email!.toLowerCase())?[patch.email]:[]),
          ...(patch.phone&&front===null?[patch.phone]:[]),
          ...(patch.websiteUrl&&!said.links.some(item=>bareAddress(item)===bareAddress(patch.websiteUrl!))?[patch.websiteUrl]:[]),
        ];
        return {kind:'proposal',draft:{
          area:'business',title:'Change the business details: '+joined(keys.map(key=>DETAILS[key].toLowerCase())),
          steps:[{kind:'settings.identity',command:patch as Json}],
          risk:strange.length?'high':keys.every(key=>key==='timezone'||key==='websiteUrl')?'low':'medium',
          consequences:[
            ...(patch.name?['Customers see the new name in every message, also as the sender.']:[]),
            ...(patch.email?['When customers answer an email, it goes to this address.']:[]),
            ...(patch.email===''?['Without an email address you cannot write emails to customers, and they cannot answer automatic ones.']:[]),
            ...(patch.phone?['Every text to a customer ends with this number.']:[]),
            ...(front?['You gave the number without a country code. +'+front+' was added, so check it.']:[]),
            ...(patch.websiteUrl===undefined?[]:['This is only the address in your business details. Your booking forms stay on the website they are connected to.']),
            ...(patch.locale===undefined?[]:[!patch.locale||languageOf(patch.locale)===patch.locale.split('-')[0]
              ?'Dates and the fixed words in new messages to customers are in '+(patch.locale?'this language':'English')+
                ' from then on. Automatic messages keep theirs until you change them.'
              :'Booking Lumin has no fixed words in this language yet, so dates and fixed words in messages to customers stay in English.']),
            ...(patch.timezone?['All times in Booking Lumin are meant in this time zone. The first service, unit or opening hours fix it for good, so check it now.']:[]),
          ],
          warnings:[...(strange.length?['You did not type '+joined(strange)+' yourself in this conversation. Check every character, because answers and payments '+
            'of your customers could go to somebody else.']:[]),
            ...await stillSaid(context.planned,(['name','phone','email','websiteUrl'] as const).map(key=>patch[key]===undefined?null:planned[key]))],
        },...(patch.websiteUrl&&context.port.website?{next:'If the booking form should load on this website, propose that with propose_website.'}:{})};
      },
    }),
    defineTool({
      name:'propose_location',area:'business',access:'propose',available:port=>!!port.settings,
      description:'Proposes a new location, or a change to one: name, address, type, in use or switched off. A location can be switched off but never deleted. '+
        'Rentals need one before their units and rental offers, which must all be at the same location. Tours and shops can have one, and work at the '+
        'customer needs none.',
      input:z.strictObject({
        location_id:z.guid().optional().describe('The location to change, from get_business. Leave out for a new one.'),
        name:z.string().optional().describe('All that customers see of it, so put in what they need to find the place, e.g. Airport office, 1 Airport Road, '+
          'or add a note to the booking form.'),
        address:z.string().optional().describe('The full address in one line, e.g. 1 Main Street, Miami, FL 33101. Customers never see it.'),
        type:z.enum(['shop','pickup','office','departure','other']).optional()
          .describe('shop: customers bring their car. pickup: rentals start and end here. departure: a tour starts here. office: your business address.'),
        active:z.boolean().optional().describe('false switches it off, true switches it on again. New ones are in use.'),
      }),
      label:()=>'Drafting a location',
      async run(input,context){
        const {location_id:locationId,name:title,address,type,active}=input;
        const given={...written(Place.shape,{name:title,address},PLACE_HOW),...(type?{type}:{}),...(active===undefined?{}:{active})} as Partial<Place>;
        if(given.name)await ownContactsOnly(context,given.name);
        const {locations}=await context.planned.settings(),now=locations.find(item=>item.id===locationId);
        const twin=locations.find(item=>item.id!==locationId&&item.name.toLowerCase()===given.name?.toLowerCase());
        const warnings=twin?['There is already a location called "'+twin.name+'"'+
          (twin.active?'. Check that this is not the same place.':', which is switched off. It can be switched on again instead.')]:[];
        if(!locationId){
          const missing=(['name','address','type'] as const).filter(key=>given[key]===undefined);
          if(missing.length)throw new CannotPropose('A new location also needs '+joined(missing)+'. Ask the owner for what you do not know.');
          return {kind:'proposal',draft:{
            area:'business',title:'Add the location "'+given.name+'"',risk:'low',warnings,
            steps:[{kind:'settings.location',command:{id:null,value:{active:true,...given}} as Json}],
            consequences:[active===false?'No service or unit can use it until it is switched on.'
              :'You can use it for services and units. By itself it opens nothing for bookings.','Booking forms show customers its name, not its address.'],
          }};
        }
        if(!now)throw new CannotPropose('There is no location with this id. '+
          (locations.length?'These exist: '+named(locations)+'. Look up the id with get_business.':'There is none yet.'));
        const patch:Partial<Place>=effective(now,given);
        if(!Object.keys(patch).length)return {kind:'refused',message:'Nothing would change. "'+now.name+'" already is like this, or a proposal that waits makes it so.'};
        const change:StepDraft={kind:'settings.location',command:{id:now.id,patch} as Json};
        // It cannot be switched off while anything active uses it, so only a new name can take a form offline.
        const back=patch.name?await backOnline(context,[change]):{steps:[],consequences:[],warnings:[]};
        return {kind:'proposal',draft:{
          area:'business',title:(patch.active===undefined?'Change':patch.active?'Switch on':'Switch off')+' the location "'+now.name+'"',
          risk:back.steps.length||back.warnings.length?'medium':'low',steps:[change,...back.steps],
          consequences:[
            ...(patch.name?['Customers see the new name wherever this location is used.']:[]),
            ...(patch.address||patch.type?['Booking forms do not show the address or the type of a location, so nothing changes there.']:[]),
            ...(patch.active===false?['No service or unit can use it any more. It stays in the list and can be switched on again.']:[]),
            ...(patch.active?['Services and units can use it now.']:[]),
            ...back.consequences,
          ],warnings:[...warnings,...await stillSaid(context.planned,[patch.name?now.name:null,patch.address?streetOf(now.address):null]),...back.warnings],
        }};
      },
    }),
  ],
};
