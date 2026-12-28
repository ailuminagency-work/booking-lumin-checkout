import {z} from 'zod';
import {BusinessProfile, BusinessType, CreateBusiness} from './business-profile';
import {BusinessImportWebsiteUrl} from './business-import-draft';
import {hasDefinedMinorUnits} from './money';

// Configuration evidence only. Nothing here can set a service rate, enable a
// provider, publish inventory, or confer access to another tenant.
export const ownerSetupFactLabels = {
  name:'Business name', type:'Business type', location:'Location', contact:'Contact',
  offerings:'Offerings', pricing:'Visible pricing', language:'Booking language', design:'Website design',
} as const;
const clean = (max:number) => z.string().max(max).refine(v=>v===v.trim()&&!/[\p{Cc}\p{Cs}]/u.test(v));
export const OwnerSetupFact=z.object({
  key:z.enum(Object.keys(ownerSetupFactLabels) as [keyof typeof ownerSetupFactLabels,...(keyof typeof ownerSetupFactLabels)[]]),
  value:clean(400).min(1),
  status:z.enum(['proposed','ambiguous','confirmed','rejected']),
}).strict().refine(f=>f.key!=='name'||f.value.length<=200);
export type OwnerSetupFact=z.infer<typeof OwnerSetupFact>;
const facts=z.array(OwnerSetupFact).max(8).refine(fs=>new Set(fs.map(f=>f.key)).size===fs.length);
export const OwnerSetupWebsite=BusinessImportWebsiteUrl.refine(url=>!new URL(url).port&&!url.includes('?'));
export const OwnerSetupDiscovery=z.object({
  websiteUrl:OwnerSetupWebsite,
  facts:facts.refine(fs=>fs.length>0&&fs.every(f=>f.status==='proposed'||f.status==='ambiguous')),
}).strict();
export type OwnerSetupDiscovery=z.infer<typeof OwnerSetupDiscovery>;

type Question={key:string;label:string;options?:readonly string[];range?:readonly [number,number]};
type Model={capabilities:string[];questions:Question[]};
const crew:Question={key:'crewCapacity',label:'Available crews',range:[1,10000]};
const duration:Question={key:'durationMinutes',label:'Default duration in minutes',range:[1,1440]};
const pickup:Question={key:'pickupLocation',label:'Pickup location'};
const turnaround:Question={key:'turnaroundMinutes',label:'Turnaround in minutes',range:[0,10080]};
const pricing:Question={key:'pricingUnit',label:'Rental pricing unit',options:['Hour','Day','Week','Reservation']};
const area:Question={key:'serviceArea',label:'Service area'};
const models:Record<BusinessType, Model>={
  AUTO_DETAILING:{capabilities:['TIME_SLOT_SERVICE','CONFIGURABLE_PACKAGE','MOBILE_OR_SHOP','SERVICE_AREA','RESOURCE_CAPACITY','VEHICLE_INPUT','PAYMENTS'],questions:[
    {key:'serviceMode',label:'Where do you work?',options:['Mobile','Shop','Both']}, duration,area,
    {key:'capacityModel',label:'What limits availability?',options:['Bays','Technicians','Both']},
  ]},
  VEHICLE_RENTAL:{capabilities:['DATE_RANGE_RESOURCE','EXCLUSIVE_RESOURCE','LOCATION','TURNAROUND','ODOMETER','MAINTENANCE','VEHICLE_CATEGORIES','PAYMENTS'],questions:[
    pricing,pickup,{key:'minimumMinutes',label:'Minimum rental in minutes',range:[1,525600]},turnaround,
    {key:'ageRule',label:'Is there a minimum driver age?',options:['Yes','No']},
    {key:'minimumAge',label:'Minimum driver age',range:[1,120]},
  ]},
  TOURS_EXPERIENCES:{capabilities:['SCHEDULED_CAPACITY','EXCLUSIVE_RESOURCE_SLOT','DATE_RANGE_RESOURCE','RESERVATION_GROUP'],questions:[
    {key:'allocation',label:'How do guests reserve?',options:['Private resource','Per person','Both']},
    {key:'schedule',label:'Departure schedule',options:['Scheduled departures','By request','Date range','Mixed']},
    {key:'maxGuests',label:'Maximum guests per reservation',range:[1,100000]},
    {key:'paymentPolicy',label:'Payment policy',options:['Full payment','Deposit','Pay on arrival']},
  ]},
  HOUSEKEEPING:{capabilities:['TIME_SLOT_SERVICE','RESOURCE_CAPACITY','SERVICE_AREA','PROPERTY_INPUT'],questions:[area,duration,crew]},
  JUNK_REMOVAL:{capabilities:['TIME_SLOT_SERVICE','RESOURCE_CAPACITY','SERVICE_AREA','LOAD_SIZE'],questions:[area,crew]},
  EQUIPMENT_RENTAL:{capabilities:['DATE_RANGE_RESOURCE','LOCATION','TURNAROUND'],questions:[pricing,pickup,turnaround]},
  EVENT_RENTAL:{capabilities:['DATE_RANGE_RESOURCE','LOCATION','TURNAROUND'],questions:[pricing,pickup,turnaround]},
};
export function ownerSetupCapabilities(type:BusinessType):string[]{return [...models[type].capabilities];}
export function ownerSetupQuestions(type:BusinessType,answers:Record<string,string>):Question[]{
  const questions=models[type].questions;
  const offersRentals=type==='TOURS_EXPERIENCES'&&['Date range','Mixed'].includes(answers.schedule??'');
  // Existing tour profiles stay valid. An absent decision leaves rental
  // checkout disabled. Only an explicit owner answer authorizes it.
  const driver=offersRentals?models.VEHICLE_RENTAL.questions.filter(q=>q.key==='ageRule'||q.key==='minimumAge')
    .map(q=>q.key==='ageRule'?{...q,label:'Minimum driver age for rentals? Leave blank to keep rentals off.'}:q):[];
  return [...questions,...driver].filter(q=>
    !(type==='AUTO_DETAILING'&&q.key==='serviceArea'&&answers.serviceMode==='Shop')&&
    !(q.key==='minimumAge'&&answers.ageRule!=='Yes'));
}
// Only onboarding for vehicles and Tours rentals asks about driver age.
// A missing decision there must never be interpreted as an exemption.
export function rentalAgePolicy(type:BusinessType, answers?:Readonly<Record<string,string>>|null):number|null|'unsupported' {
  if(!answers)return 'unsupported';
  const {ageRule,minimumAge}=answers;
  if(type==='EQUIPMENT_RENTAL'||type==='EVENT_RENTAL')
    return ageRule===undefined&&minimumAge===undefined?null:'unsupported';
  if(type!=='VEHICLE_RENTAL'&&type!=='TOURS_EXPERIENCES')return 'unsupported';
  if(ageRule==='No'&&minimumAge===undefined)return null;
  const age=Number(minimumAge);
  return ageRule==='Yes'&&typeof minimumAge==='string'&&/^[1-9]\d{0,2}$/.test(minimumAge)&&age<=120?age:'unsupported';
}
const BaseDocument=z.object({
  step:z.enum(['source','type','facts','questions','review']),
  source:z.enum(['manual','website']),websiteUrl:z.union([z.literal(''),OwnerSetupWebsite]),
  businessType:BusinessType.nullable(), name:clean(200),slug:clean(100),timezone:clean(100),currency:clean(3),
  facts,answers:z.record(z.string().regex(/^[a-zA-Z]{1,32}$/),clean(200)),
}).strict();
export type OwnerSetupDocument=z.infer<typeof BaseDocument>;
const businessFields=CreateBusiness.omit({idempotencyKey:true});
const setupZones = new Set(['UTC',...(typeof Intl.supportedValuesOf==='function'?Intl.supportedValuesOf('timeZone'):[])]);
/** Names that Intl still prefers, although the time zone database has replaced them. A database server may only know the new ones. */
const RENAMED:Readonly<Record<string,string>>={
  'America/Buenos_Aires':'America/Argentina/Buenos_Aires','America/Catamarca':'America/Argentina/Catamarca','America/Cordoba':'America/Argentina/Cordoba',
  'America/Jujuy':'America/Argentina/Jujuy','America/Mendoza':'America/Argentina/Mendoza','America/Coral_Harbour':'America/Atikokan','America/Godthab':'America/Nuuk',
  'America/Indianapolis':'America/Indiana/Indianapolis','America/Louisville':'America/Kentucky/Louisville','Asia/Calcutta':'Asia/Kolkata','Asia/Katmandu':'Asia/Kathmandu',
  'Asia/Rangoon':'Asia/Yangon','Asia/Saigon':'Asia/Ho_Chi_Minh','Atlantic/Faeroe':'Atlantic/Faroe','Europe/Kiev':'Europe/Kyiv','Pacific/Enderbury':'Pacific/Kanton',
  'Pacific/Ponape':'Pacific/Pohnpei','Pacific/Truk':'Pacific/Chuuk',
};
export function normalizedSetupZone(zone:string):string{
  if(!businessFields.shape.timezone.safeParse(zone).success)return zone;
  const known=setupZones.has(zone)?zone:new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone;
  return RENAMED[known]??known;
}
export function ownerSetupErrors(d:OwnerSetupDocument, through:'type'|'facts'|'questions'):string[]{
  if(!d.businessType)return ['Choose a business type.'];
  const errors:string[]=[];
  if(through==='type')return errors;
  if(!businessFields.shape.name.safeParse(d.name).success)errors.push('Enter your business name.');
  if(!businessFields.shape.slug.safeParse(d.slug).success)errors.push('Use 2–100 lowercase letters, numbers or internal hyphens for the business slug.');
  if(!businessFields.shape.timezone.safeParse(d.timezone).success||normalizedSetupZone(d.timezone)!==d.timezone)
    errors.push('Choose a valid IANA timezone, such as America/Aruba.');
  if(!hasDefinedMinorUnits(d.currency))errors.push('Enter a supported three-letter currency code.');
  for(const f of d.facts){
    if(f.status==='proposed'||f.status==='ambiguous')errors.push('Review the proposed '+ownerSetupFactLabels[f.key].toLowerCase()+'.');
    if(f.status==='confirmed'&&((f.key==='name'&&f.value!==d.name)||(f.key==='type'&&f.value!==d.businessType)))errors.push('Confirm the updated '+ownerSetupFactLabels[f.key].toLowerCase()+'.');
  }
  if(through==='questions'){
    for(const q of ownerSetupQuestions(d.businessType,d.answers)){
      const value=d.answers[q.key];
      if(!value&&d.businessType==='TOURS_EXPERIENCES'&&q.key==='ageRule')continue;
      if(!value||!value.trim()||(q.options&&!q.options.includes(value))||
        (q.range&&(!/^(0|[1-9]\d*)$/.test(value)||Number(value)<q.range[0]||Number(value)>q.range[1])))
        errors.push(q.label+(q.range?' must be a whole number from '+q.range[0]+' to '+q.range[1]+'.':' is required.'));
    }
  }
  return errors;
}
export const OwnerSetupDocument=BaseDocument.superRefine((d,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if((d.source==='website')!==!!d.websiteUrl)issue('Check the setup source.');
  const allowed=d.businessType?ownerSetupQuestions(d.businessType,d.answers):[];
  if(Object.keys(d.answers).some(key=>!allowed.some(q=>q.key===key)))issue('Unexpected setup answer.');
  const through=d.step==='review'?'questions':d.step==='questions'?'facts':d.step==='facts'?'type':null;
  if(through)ownerSetupErrors(d,through).forEach(issue);
});
export const OwnerSetupRequest=z.object({
  action:z.enum(['create','save']), revision:z.number().int().nonnegative().max(2147483646),document:OwnerSetupDocument,
}).strict().refine(r=>r.action!=='create'||(r.document.step==='review'&&r.revision>0));
export type OwnerSetupRequest=z.infer<typeof OwnerSetupRequest>;
export const OwnerSetupState=z.object({
  revision:z.number().int().nonnegative(),document:OwnerSetupDocument.nullable(),
  profile:BusinessProfile.nullable(),capabilities:z.array(z.string()),discoveryEnabled:z.boolean(),
}).strict().refine(s=>{
  if((s.revision===0)!==(s.document===null))return false;
  if(s.profile&&(s.document?.step!=='review'||s.profile.businessType!==s.document.businessType))return false;
  const expected=s.document?.businessType?ownerSetupCapabilities(s.document.businessType):[];
  return s.capabilities.length===expected.length&&expected.every((c,i)=>s.capabilities[i]===c);
});
export type OwnerSetupState=z.infer<typeof OwnerSetupState>;
