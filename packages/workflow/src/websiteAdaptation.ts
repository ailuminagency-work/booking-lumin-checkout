import {z} from 'zod';
import {JourneyContract} from './ownerJourney';

const id=z.string().guid().transform(v=>v.toLowerCase());
export const WebsiteOrigin=z.string().max(255).refine(s=>{
  if(!URL.canParse(s))return false;
  const u=new URL(s);
  return u.origin===s && u.protocol==='https:' && u.port!=='0' && !/\.(?:localhost|local)$/.test(u.hostname) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname);
});
const font=z.string().min(1).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u).refine(v=>v===v.trim());
const color=z.string().regex(/^#[a-fA-F0-9]{6}$/);
function luminance(c:string){
  return [0.2126,0.7152,0.0722].reduce((sum,w,i)=>{
    const n=parseInt(c.slice(i*2+1,i*2+3),16)/255;
    return sum+w*(n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4);
  },0);
}
export function siteContrast(a:string,b:string){
  const x=luminance(a),y=luminance(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
const pixels=(min:number,max:number)=>z.number().int().min(min).max(max);
const style={
  headingFont:font,bodyFont:font,primary:color,secondary:color,surface:color,text:color,
  radius:pixels(0,48),spacing:pixels(8,32),
  button:z.enum(['solid','rounded','pill']),input:z.enum(['outlined','filled']),
  card:z.enum(['flat','raised']),motion:z.enum(['none','subtle']),
  mobile:pixels(320,600),tablet:pixels(600,1100),desktop:pixels(960,2400),
};
export const StyleProposal=z.strictObject(style).partial().refine(s=>Object.keys(s).length>0);
export type StyleProposal=z.infer<typeof StyleProposal>;
export const SiteProfile=z.strictObject({
  origin:WebsiteOrigin,platform:z.enum(['generic','framer']),...style,
  componentRefs:z.array(z.string().min(1).max(120).regex(/^[\p{L}\p{N} _./:'-]+$/u)).max(24),
}).refine(s=>s.mobile<s.tablet&&s.tablet<s.desktop&&
  (s.platform==='framer'||!s.componentRefs.length))
  .refine(s=>siteContrast(s.surface,s.text)>=4.5&&siteContrast(s.surface,s.primary)>=3);
export type SiteProfile=z.infer<typeof SiteProfile>;
export const SiteVariant=z.enum([
  'LOADING','READY','SELECTED','NO_AVAILABILITY','RESOURCE_CHANGED','HOLD_ACTIVE','HOLD_EXPIRING',
  'HOLD_EXPIRED','PRICE_CHANGED','VALIDATION_ERROR','PAYMENT_CREATING','PAYMENT_ACTION_REQUIRED',
  'PAYMENT_PROCESSING','PAYMENT_FAILED','PAYMENT_UNKNOWN','CONFIRMING','CONFIRMED','TEMPORARY_ERROR','RECOVERY',
]);
export type SiteVariant=z.infer<typeof SiteVariant>;
const revision=z.number().int().nonnegative();
const base={serviceId:id,revision,idempotencyKey:id};
const pin={installationId:id,versionId:id};
export const ChangeWebsite=z.discriminatedUnion('action',[
  z.strictObject({...base,action:z.literal('save'),profile:SiteProfile}),
  z.strictObject({...base,action:z.literal('install'),...pin}),
]);
export type ChangeWebsite=z.infer<typeof ChangeWebsite>;
export const WebsiteWorkspace=z.strictObject({
  tenantId:id,serviceId:id,revision,lastMutationId:id.nullable(),profile:SiteProfile.nullable(),
  installation:z.strictObject({siteId:id,...pin,origin:WebsiteOrigin,compatibility:z.literal(1)}).nullable(),
  health:z.enum(['HEALTHY','UPDATE_REQUIRED','BROKEN','UNKNOWN']),issues:z.array(z.string().min(1)),
  // Positive, owner-only server evidence. Absence means no test entry is
  // advertised. It is not a customer capability or a reservation promise.
  testBookingAvailable:z.literal(true).optional(),
// The receipt belongs to the writer. Other authorized owners read the same
// revision without that receipt and cannot claim it as proof of their save.
}).refine(s=>(s.revision===0)===(s.profile===null)&&(s.revision>0||s.lastMutationId===null)&&
  (s.installation?s.revision>=2:s.health==='UNKNOWN')&&
  (s.health!=='HEALTHY'||(s.installation&&s.profile&&s.installation.origin===s.profile.origin&&!s.issues.length))&&
  (!s.testBookingAvailable||s.health==='HEALTHY'));
export type WebsiteWorkspace=z.infer<typeof WebsiteWorkspace>;
export const WebsiteSession=z.strictObject({siteId:id,...pin,contract:JourneyContract,profile:SiteProfile,revision:revision.min(2)});
export type WebsiteSession=z.infer<typeof WebsiteSession>;
export type WebsiteApi={
  read(actor:string,tenant:string,serviceId:string):Promise<WebsiteWorkspace>;
  write(actor:string,tenant:string,request:ChangeWebsite):Promise<WebsiteWorkspace>;
  session(origin:string,siteId:string):Promise<WebsiteSession>;
};
