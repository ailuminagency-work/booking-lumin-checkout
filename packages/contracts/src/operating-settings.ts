import {z} from 'zod';
import {BusinessTimezone,BusinessType,CreateBusiness} from './business-profile';
import {OwnerSetupWebsite} from './owner-setup';
import {CreateOfferScheduling} from './owner-scheduling';
import {CurrencyCode} from './money';

const Id=z.string().guid().transform(v=>v.toLowerCase());
const plain=(max:number)=>z.string().max(max).refine(v=>!/\p{Cc}|\p{Cs}/u.test(v),'Remove invalid characters.').transform(v=>v.trim());
const required=(max:number)=>plain(max).pipe(z.string().min(1));
const phone=plain(40)
  .refine(v=>/^\+[1-9](?:\d|[ .-]|\(\d{1,6}\))*\d$/.test(v),'Include the country code, starting with +.')
  // The zero in "+31 (0)6 12345678" is only dialled inside the country. With it the number would be wrong.
  .transform(v=>v.replace(/\(0\)/,'').replace(/[ .()-]/g,''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/,'Use 8–15 digits, including the country code.'));
const email=plain(254).pipe(z.union([z.literal(''),z.email()]));
const locale=plain(35).transform((v,ctx)=>{
  if(!v)return '';
  try{
    const canonical=Intl.getCanonicalLocales(v)[0];
    if(canonical&&/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(canonical)
      &&Intl.DateTimeFormat.supportedLocalesOf([canonical]).length)return canonical;
  }catch{/* Invalid language tag. */}
  ctx.addIssue({code:'custom',message:'Choose a supported locale such as en-US.'});
  return z.NEVER;
});
const website=plain(2048).pipe(z.union([z.literal(''),OwnerSetupWebsite]));
const defaults=CreateOfferScheduling.shape.policy.refine(p=>p.leadTimeMinutes<p.horizonDays*1440,
  'Minimum notice must be shorter than the booking horizon.').nullable();
const revision=z.number().int().min(0).max(2147483647);
const idempotencyKey=CreateBusiness.shape.idempotencyKey;

export const OperatingLocationType=z.enum(['shop','pickup','office','departure','other']);
export type OperatingLocationType=z.infer<typeof OperatingLocationType>;
const location=z.object({
  id:Id.nullable(),name:required(120),address:required(300),type:OperatingLocationType,active:z.boolean(),
}).strict();

export const SaveOperatingSettings=z.discriminatedUnion('action',[
  z.object({
    action:z.literal('identity'),revision,idempotencyKey,
    name:required(200),email,phone,websiteUrl:website,locale,
    timezone:BusinessTimezone,acknowledgeTimezone:z.boolean(),
  }).strict(),
  z.object({action:z.literal('defaults'),revision,idempotencyKey,defaults}).strict(),
  z.object({action:z.literal('location'),revision,idempotencyKey,location}).strict(),
]);
export type SaveOperatingSettings=z.infer<typeof SaveOperatingSettings>;

/** Current owner settings. Website discovery notes never establish a connection,
 * and an active location alone does not publish availability. */
export const OperatingSettings=z.object({
  tenantId:Id,status:z.literal('active'),businessType:BusinessType.nullable(),
  revision,lastMutationId:idempotencyKey.nullable(),lastLocationId:Id.nullable(),
  name:required(200),slug:CreateBusiness.shape.slug,currency:CurrencyCode,timezone:BusinessTimezone,
  timezoneLocked:z.boolean(),email,phone:z.union([z.literal(''),phone]),websiteUrl:website,locale,
  setupSource:z.enum(['manual','website']).nullable(),setupWebsiteUrl:website,
  defaults,locations:z.array(location.extend({id:Id,address:plain(300)})),
}).strict().refine(s=>
  (s.revision===0)===(s.lastMutationId===null)&&
  (!s.lastLocationId||s.locations.some(l=>l.id===s.lastLocationId))&&
  (s.setupSource==='website')===!!s.setupWebsiteUrl&&
  new Set(s.locations.map(l=>l.id)).size===s.locations.length);
export type OperatingSettings=z.infer<typeof OperatingSettings>;

/** Compare only normalized fields belonging to this operation. The caller
 * must separately bind the response tenant to the current owner context. */
export function operatingSettingsMatch(saved:OperatingSettings,input:SaveOperatingSettings):boolean{
  if(saved.revision!==input.revision+1||saved.lastMutationId!==input.idempotencyKey)return false;
  if(input.action==='location'){
    const item=saved.locations.find(l=>l.id===saved.lastLocationId),expected=input.location;
    return !!item&&(!expected.id||expected.id===item.id)&&item.name===expected.name
      &&item.address===expected.address&&item.type===expected.type&&item.active===expected.active;
  }
  if(saved.lastLocationId)return false;
  if(input.action==='defaults'){
    return saved.defaults?.leadTimeMinutes===input.defaults?.leadTimeMinutes
      &&saved.defaults?.horizonDays===input.defaults?.horizonDays
      &&saved.defaults?.slotIntervalMinutes===input.defaults?.slotIntervalMinutes;
  }
  return saved.name===input.name&&saved.phone===input.phone&&saved.email===input.email
    &&saved.websiteUrl===input.websiteUrl&&saved.timezone===input.timezone&&saved.locale===input.locale;
}
