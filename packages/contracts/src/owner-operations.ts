import {z} from 'zod';
import {PriceBreakdown} from './pricing';
import {BusinessTimezone} from './business-profile';

const id=z.uuid(), timestamp=z.iso.datetime(), date=z.iso.date();
const count=z.number().int().nonnegative().safe(),reading=count.max(10000000);
const text=(max:number)=>z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u);
const contact={name:text(400),email:z.string().trim().min(3).max(400),phone:z.string().nullable()};
const note=text(1000);
export const OperationAction=z.enum(['arrive','dispatch','start','checkIn','complete','pickup','return','cancel','note','reschedule','extend']);
export type OperationAction=z.infer<typeof OperationAction>;
const assignment=z.strictObject({start:timestamp,end:timestamp,resource:z.string().nullable()});
const BookingEvent=z.strictObject({at:timestamp,action:z.string(),note:z.string().nullable(),
  previous:assignment.optional(),next:assignment.optional()});
export const OperationBooking=z.strictObject({
  id,reference:text(200),revision:count,state:z.enum(['confirmed','completed','cancelled','refunded']),
  phase:z.enum(['UPCOMING','DISPATCHED','ARRIVED','IN_SERVICE','CHECKED_IN','COMPLETED','IN_USE','RETURNED','CANCELLED']),
  actions:z.array(OperationAction),customerId:id,customer:z.strictObject(contact),serviceId:id,serviceName:z.string(),
  mode:z.string(),start:timestamp,end:timestamp,location:z.string(),resourceId:id.nullable(),resourceName:z.string().nullable(),
  category:z.string().nullable(),quantity:count,answers:z.array(z.strictObject({label:z.string(),value:z.string()})),
  pricing:PriceBreakdown,paymentState:z.string(),paymentId:id,provider:z.string(),paid:count,quoteId:id,versionId:id,
  pickupAt:timestamp.nullable(),returnAt:timestamp.nullable(),startOdometer:reading.nullable(),endOdometer:reading.nullable(),
  odometer:reading.nullable(),maintenanceAt:reading.nullable(),maintenanceDue:z.boolean(),turnaroundUntil:timestamp.nullable(),
  periods:count,periodMinutes:count.nullable(),maxPeriods:count,history:z.array(BookingEvent),
  blockedBy:text(200).optional(),nextReference:text(200).optional(),
});
export type OperationBooking=z.infer<typeof OperationBooking>;
export const OperationLead=z.strictObject({
  id,revision:count,...contact,serviceId:id,requestedDate:date.nullable(),notes:z.string().nullable(),
  state:z.enum(['NEW','CONTACTED','CONVERTED','CLOSED']),createdAt:timestamp,bookingId:id.nullable(),customerId:id.nullable(),
});
export type OperationLead=z.infer<typeof OperationLead>;
export const OwnerOperations=z.strictObject({
  tenantId:id,timezone:BusinessTimezone,now:timestamp,
  bookings:z.array(OperationBooking),customers:z.array(z.strictObject({
    id,name:z.string(),email:z.string(),phone:z.string().nullable(),
    earlier:z.array(z.strictObject({id,reference:z.string(),state:OperationBooking.shape.state,start:timestamp,end:timestamp})).optional(),
  })),leads:z.array(OperationLead),
  services:z.array(z.strictObject({id,name:z.string(),active:z.boolean(),website:z.string().nullable()})),
  receipt:z.strictObject({idempotencyKey:id,objectId:id,revision:count,action:z.string(),digest:z.string().regex(/^[a-f0-9]{64}$/)}).nullable(),
});
export type OwnerOperations=z.infer<typeof OwnerOperations>;

export const PreviewOwnerMove=z.strictObject({
  action:z.enum(['reschedule','extend']),bookingId:id,revision:count,date:date.optional(),periods:count.min(1).max(10000).optional(),
}).refine(x=>x.action==='extend'?!!x.periods&&!x.date:!!x.date&&!x.periods);
export type PreviewOwnerMove=z.infer<typeof PreviewOwnerMove>;
export const MoveOption=z.strictObject({
  start:timestamp,end:timestamp,resourceId:id.nullable(),resourceName:z.string().nullable(),
  occupiedStart:timestamp,occupiedEnd:timestamp,
});
export type MoveOption=z.infer<typeof MoveOption>;
export const MovePreview=z.strictObject({
  tenantId:id,bookingId:id,revision:count,options:z.array(MoveOption),currency:z.string(),due:count,
  issue:z.enum(['CONFLICT','PRICE_CHANGED','PAYMENT_REQUIRED']).nullable(),
});
export type MovePreview=z.infer<typeof MovePreview>;
const identity={idempotencyKey:z.uuidv4()},booking={...identity,bookingId:id,revision:count};
const transition=z.strictObject({...booking,action:z.enum(['arrive','dispatch','start','checkIn','complete','cancel']),note:note.optional()});
export const SaveOwnerOperation=z.union([
  transition,z.strictObject({...booking,action:z.literal('note'),note}),
  z.strictObject({...booking,action:z.literal('pickup'),at:timestamp,odometer:reading,maintenanceAt:reading.optional(),note:note.optional()}),
  z.strictObject({...booking,action:z.literal('return'),at:timestamp,odometer:reading,note:note.optional()}),
  z.strictObject({...identity,action:z.literal('createLead'),name:text(200),email:z.email().max(254),phone:text(32)
    .regex(/^\+[1-9][0-9 ()-]{6,30}$/).refine(v=>/^\d{7,15}$/.test(v.replace(/\D/g,''))).optional(),
    serviceId:id,requestedDate:date.optional(),notes:note.optional()}),
  z.strictObject({...identity,action:z.enum(['contactLead','closeLead']),leadId:id,revision:count}),
  z.strictObject({...identity,action:z.literal('convertLead'),leadId:id,revision:count,bookingId:id}),
  z.strictObject({...identity,...PreviewOwnerMove.shape,option:MoveOption}).refine(x=>PreviewOwnerMove.safeParse({
    action:x.action,bookingId:x.bookingId,revision:x.revision,date:x.date,periods:x.periods,
  }).success),
]);
export type SaveOwnerOperation=z.infer<typeof SaveOwnerOperation>;

// Hash the parsed, ordered command so a lost response cannot be reconciled to
// a previous use of the key for a different object, note or schedule.
export const ownerCommandBytes=(input:SaveOwnerOperation)=>
  new TextEncoder().encode(JSON.stringify(SaveOwnerOperation.parse(input)));

export function operationMatches(view:OwnerOperations,input:SaveOwnerOperation,digest:string):boolean{
  const r=view.receipt;
  if(!r||r.action!==input.action||r.digest!==digest||r.idempotencyKey!==input.idempotencyKey||
    r.revision!==('revision' in input?input.revision+1:0))return false;
  if(input.action==='createLead'||'leadId' in input){
    const lead=view.leads.find(l=>l.id===r.objectId&&l.revision===r.revision);
    if(!lead)return false;
    if(input.action==='createLead')return lead.state==='NEW'&&lead.email===input.email.toLowerCase()&&
      lead.name===input.name&&lead.phone===(input.phone??null)&&lead.requestedDate===(input.requestedDate??null)&&
      lead.notes===(input.notes??null)&&lead.serviceId===input.serviceId;
    return lead.id===input.leadId&&(input.action==='convertLead'?
      lead.state==='CONVERTED'&&lead.bookingId===input.bookingId&&
        view.bookings.some(b=>b.id===lead.bookingId&&b.customerId===lead.customerId):
      lead.state===(input.action==='contactLead'?'CONTACTED':'CLOSED'));
  }
  const b=view.bookings.find(b=>b.id===input.bookingId&&b.id===r.objectId&&b.revision===r.revision);
  if(!b||!b.history.some(e=>e.action===input.action&&e.note===('note' in input?input.note??null:null)))return false;
  switch(input.action){
    case 'note':return true;
    case 'pickup':return b.phase==='IN_USE'&&b.startOdometer===input.odometer&&
      (input.maintenanceAt===undefined||b.maintenanceAt===input.maintenanceAt)&&b.pickupAt===new Date(input.at).toISOString();
    case 'return':return b.phase==='RETURNED'&&b.state==='completed'&&b.endOdometer===input.odometer&&
      b.odometer===input.odometer&&b.returnAt===new Date(input.at).toISOString();
    case 'extend':case 'reschedule':return b.state==='confirmed'&&b.resourceId===input.option.resourceId&&
      b.start===input.option.start&&b.end===input.option.end;
    case 'cancel':return b.phase==='CANCELLED'&&b.state==='cancelled';
    case 'complete':return b.phase==='COMPLETED'&&b.state==='completed';
    case 'dispatch':return b.phase==='DISPATCHED';
    case 'arrive':return b.phase==='ARRIVED';
    case 'start':return b.phase==='IN_SERVICE';
    case 'checkIn':return b.phase==='CHECKED_IN';
  }
}
