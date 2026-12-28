import {z} from 'zod';
import {AvailabilityRule,SchedulingPolicy} from './availability';
import {BusinessTimezone,CreateBusiness} from './business-profile';
import {OwnerInventory} from './owner-inventory';
import {TenantId} from './tenant';

const id=TenantId.transform(v=>v.toLowerCase());
const revision=z.number().int().min(0).max(2147483647);
const key=CreateBusiness.shape.idempotencyKey;
export const CalendarDate=z.iso.date().refine(v=>v>='1900-01-01'&&v<='9998-12-31');
const instant=z.iso.datetime({offset:true}).refine(v=>Number.isFinite(Date.parse(v)));
const minute=instant.refine(v=>Date.parse(v)%60000===0&&!/\.\d*[1-9]/.test(v),'Choose a whole minute.')
  .transform(v=>new Date(v).toISOString());
const units=z.number().int().min(1).max(100000);
const buffer=z.number().int().min(0).max(10080);
const scope=z.enum(['business','service','resource']);
type Target={scope:z.infer<typeof scope>;targetId:string|null};
const validTarget=(v:Target)=>(v.scope==='business')===(v.targetId===null);
const positive=(v:{start:string;end:string})=>Date.parse(v.start)<Date.parse(v.end);
const ordered=(v:{startMinute:number;endMinute:number})=>v.startMinute<v.endMinute;
const unique=(ids:unknown[])=>new Set(ids).size===ids.length;
const period=AvailabilityRule.pick({startMinute:true,endMinute:true}).strict();
const weekly=period.extend({weekday:AvailabilityRule.shape.weekday}).refine(ordered,'Opening time must precede closing time.');
const special=period.extend({date:CalendarDate}).refine(ordered,'Special hours must end after opening.');
const policy=SchedulingPolicy.extend({
  leadTimeMinutes:z.number().int().min(0).max(525600),horizonDays:z.number().int().min(1).max(365),
  slotIntervalMinutes:z.number().int().min(5).max(1440),capacity:units,
  prepMinutes:buffer,cleanupMinutes:buffer,travelMinutes:buffer,
}).strict().refine(p=>p.leadTimeMinutes<p.horizonDays*1440,'Minimum notice must be shorter than the booking horizon.');

export const CalendarSchedule=z.object({
  scope,targetId:id.nullable(),windows:z.array(weekly).max(7),special:z.array(special).max(100),
  policy:policy.nullable(),
}).strict().refine(validTarget,'Choose a business, service or resource.')
  .refine(s=>(s.scope==='service')===(s.policy!==null),'Only offerings have a booking policy.')
  .refine(s=>unique(s.windows.map(w=>w.weekday))&&unique(s.special.map(w=>w.date)),'Use one window per day.')
  .transform(s=>({...s,windows:[...s.windows].sort((a,b)=>a.weekday-b.weekday),
    special:[...s.special].sort((a,b)=>a.date.localeCompare(b.date))}));
export type CalendarSchedule=z.infer<typeof CalendarSchedule>;

const blockFields=z.object({scope,targetId:id.nullable(),kind:z.enum(['closure','maintenance','unavailable']),
  start:minute,end:minute,label:z.string().trim().min(1).max(140).regex(/^[^\p{Cc}\p{Cs}]+$/u)}).strict();
const validBlock=(b:z.infer<typeof blockFields>)=>validTarget(b)&&positive(b)&&
  (b.scope==='resource')===(b.kind!=='closure');
export const CalendarBlock=blockFields.extend({id}).refine(validBlock);
export type CalendarBlock=z.infer<typeof CalendarBlock>;

// Outside the selectable calendar (1900–9998). Two ordinary service closures
// enforce a limited package at allocation and confirmation, including buffers.
const first='1899-01-01T00:00:00.000Z',last='9999-01-01T00:00:00.000Z';
const tourDates=z.object({
  previous:z.tuple([id,id]).nullable(),
  next:z.object({start:minute,end:minute}).strict().refine(p=>positive(p)&&p.start>first&&p.end<last,
    'Choose a valid package date range.').nullable(),
}).strict().refine(p=>!!(p.previous||p.next),'No package dates to change.');
export type TourDates=z.infer<typeof tourDates>;
export function tourDateClosures(targetId:string,range:NonNullable<TourDates['next']>):Omit<CalendarBlock,'id'>[]{
  const service={scope:'service',targetId,kind:'closure'} as const;
  return [
    {...service,start:first,end:range.start,label:'Before package dates'},
    {...service,start:range.end,end:last,label:'After package dates'},
  ];
}
export function isTourDateClosure(b:Omit<CalendarBlock,'id'>){
  return b.scope==='service'&&((b.start===first&&b.label==='Before package dates')||
    (b.end===last&&b.label==='After package dates'));
}
export function tourDateLimits(blocks:CalendarBlock[],serviceId:string){
  return blocks.filter(b=>b.targetId===serviceId&&isTourDateClosure(b)).sort((a,b)=>a.start.localeCompare(b.start));
}

export const CalendarEvent=z.object({
  id:z.string().min(1).max(256),
  kind:z.enum(['confirmed','cancelled','pending','held','maintenance','closure','unavailable','assignment','job','completed']),
  start:instant,end:instant,serviceId:id.nullable(),resourceId:id.nullable(),bookingId:id.nullable(),
  quantity:z.number().int().min(0).max(2147483647),label:z.string().min(1).max(500),
}).strict().refine(positive);
export type CalendarEvent=z.infer<typeof CalendarEvent>;

const base={revision,inventoryRevision:revision,timezone:BusinessTimezone,idempotencyKey:key};
export const SaveOwnerCalendar=z.discriminatedUnion('action',[
  z.object({...base,action:z.literal('schedule'),schedule:CalendarSchedule,tourDates:tourDates.optional()}).strict()
    .refine(v=>!v.tourDates||v.schedule.scope==='service','Choose an offering for the package dates.'),
  z.object({...base,action:z.literal('block'),block:blockFields.refine(b=>validBlock(b)&&!isTourDateClosure(b),
    'Check the type, target and time range.')}).strict(),
  z.object({...base,action:z.literal('remove'),blockId:id}).strict(),
]);
export type SaveOwnerCalendar=z.infer<typeof SaveOwnerCalendar>;

export const OwnerCalendar=z.object({
  tenantId:id,timezone:BusinessTimezone,inventory:OwnerInventory,revision,lastMutationId:key.nullable(),
  defaults:SchedulingPolicy.strict().nullable(),schedules:z.array(CalendarSchedule),blocks:z.array(CalendarBlock),
  date:CalendarDate,days:z.union([z.literal(1),z.literal(7)]),now:instant,events:z.array(CalendarEvent),
}).strict().superRefine((s,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(s.inventory.tenantId!==s.tenantId||(s.revision===0)!==(s.lastMutationId===null))issue('Inconsistent calendar receipt.');
  if(!unique(s.schedules.map(v=>v.scope+'/'+v.targetId))||!unique(s.blocks.map(v=>v.id)))issue('Ambiguous calendar entries.');
  const offerings=new Set(s.inventory.services.filter(v=>v.mode!=='RESERVATION_GROUP').map(v=>v.id));
  const resources=new Set(s.inventory.resources.map(v=>v.id));
  for(const row of [...s.schedules,...s.blocks]){
    if(row.scope==='service'&&!offerings.has(row.targetId!)||row.scope==='resource'&&!resources.has(row.targetId!))
      issue('Unknown calendar target.');
  }
});
export type OwnerCalendar=z.infer<typeof OwnerCalendar>;

export const CalendarCheck=z.object({
  serviceId:id,start:minute,periods:z.number().int().min(1).max(10000),quantity:units,resourceId:id.nullable(),
}).strict();
export type CalendarCheck=z.infer<typeof CalendarCheck>;
export const CalendarProof=z.object({
  revision,inventoryRevision:revision,timezone:BusinessTimezone,periods:CalendarCheck.shape.periods,
  tenantId:id,serviceId:id,start:instant,end:instant,quantity:units,
  options:z.array(z.object({
    resourceId:id.nullable(),remaining:units,occupiedStart:instant,occupiedEnd:instant,
  }).strict()),
}).strict().refine(proof=>positive(proof)&&unique(proof.options.map(o=>o.resourceId))&&
  proof.options.every(o=>Date.parse(o.occupiedStart)<=Date.parse(proof.start)&&Date.parse(o.occupiedEnd)>=Date.parse(proof.end)));
export type CalendarProof=z.infer<typeof CalendarProof>;

export function savedCalendarRevision(input:SaveOwnerCalendar){
  const dates=input.action==='schedule'?input.tourDates:undefined;
  return input.revision+1+(dates?.previous?2:0)+(dates?.next?2:0);
}
export function calendarMatches(current:OwnerCalendar,input:SaveOwnerCalendar){
  if(current.revision!==savedCalendarRevision(input)||current.lastMutationId!==input.idempotencyKey||
    current.inventory.revision!==input.inventoryRevision||current.timezone!==input.timezone)return false;
  if(input.action==='remove')return !current.blocks.some(b=>b.id===input.blockId);
  if(input.action==='block'){
    return current.blocks.some(({id:_,...b})=>JSON.stringify(b)===JSON.stringify(input.block));
  }
  const expected=input.schedule;
  if(input.tourDates){
    const {previous,next}=input.tourDates;
    if(previous&&current.blocks.some(b=>previous.includes(b.id)))return false;
    const found=tourDateLimits(current.blocks,expected.targetId!);
    const wanted=next?tourDateClosures(expected.targetId!,next):[];
    if(found.length!==wanted.length||found.some((b,i)=>b.start!==wanted[i]!.start||b.end!==wanted[i]!.end))return false;
  }
  const actual=current.schedules.find(s=>s.targetId===expected.targetId&&s.scope===expected.scope);
  return !!actual&&JSON.stringify(actual)===JSON.stringify(expected);
}
