import {z} from 'zod';
import {BusinessTimezone,CreateBusiness} from '@lumin/contracts';
import {JourneyContract,JourneyDocument} from './ownerJourney';

const id=z.string().guid().transform(v=>v.toLowerCase());
const revision=z.number().int().nonnegative();
const idempotencyKey=CreateBusiness.shape.idempotencyKey;
const base={serviceId:id,revision,inventoryRevision:revision,calendarRevision:revision,idempotencyKey};
export const SaveJourney=z.discriminatedUnion('action',[
  z.strictObject({...base,action:z.literal('save'),document:JourneyDocument}),
  z.strictObject({...base,action:z.literal('publish'),reviewedTimezone:BusinessTimezone.optional(),
    reviewedPickup:z.strictObject({id,name:z.string().min(1).max(120)}).optional()}),
  z.strictObject({...base,action:z.literal('rollback'),versionId:id}),
]).refine(x=>x.action!=='save'||x.document.serviceId===x.serviceId);
export type SaveJourney=z.infer<typeof SaveJourney>;

export function matchesJourney(doc:JourneyDocument,contract:JourneyContract){
  return doc.serviceId===contract.serviceId&&JSON.stringify(doc.arrangement)===JSON.stringify(contract.arrangement)&&
    doc.inquiryOnly===contract.inquiryOnly&&JSON.stringify(doc.promotion)===JSON.stringify(contract.promotion)&&
    doc.steps.length===contract.steps.length&&
    doc.steps.every((step,i)=>{
      const other=contract.steps[i];
      return !!other&&step.id===other.id&&step.label===other.label&&step.kind===other.kind&&
        step.required===other.required&&JSON.stringify(step.condition)===JSON.stringify(other.condition);
    });
}
const timestamp=z.iso.datetime({offset:true});
const issues=z.array(z.string().min(1));
export const JourneyVersion=z.strictObject({
  versionId:id,revision:revision.positive(),publishedAt:timestamp,contract:JourneyContract,document:JourneyDocument,
}).refine(v=>matchesJourney(v.document,v.contract));
export type JourneyVersion=z.infer<typeof JourneyVersion>;
export const OwnerJourney=z.strictObject({
  tenantId:id,serviceId:id,revision,inventoryRevision:revision,calendarRevision:revision,timezone:BusinessTimezone,
  lastMutationId:idempotencyKey.nullable(),draft:JourneyDocument.nullable(),versions:z.array(JourneyVersion),
  activeVersionId:id.nullable(),installationId:id.nullable(),checkoutOrigin:z.url().refine(s=>URL.canParse(s)&&new URL(s).origin===s),
  issues,publishedIssues:issues,
}).refine(w=>
  (!w.draft||w.draft.serviceId===w.serviceId)&&
  w.versions.every(v=>v.revision<=w.revision&&v.contract.tenantId===w.tenantId&&v.contract.serviceId===w.serviceId)&&
  new Set(w.versions.map(v=>v.versionId)).size===w.versions.length&&
  (w.versions.length===0? !w.activeVersionId&&!w.installationId :
    !!w.installationId&&w.versions.some(v=>v.versionId===w.activeVersionId)));
export type OwnerJourney=z.infer<typeof OwnerJourney>;
export const JourneyValidation=z.strictObject({
  tenantId:id,serviceId:id,issues,contract:JourneyContract.nullable(),
}).refine(r=>r.contract?r.issues.length===0&&r.contract.tenantId===r.tenantId&&r.contract.serviceId===r.serviceId:r.issues.length>0);
export type JourneyValidation=z.infer<typeof JourneyValidation>;

const token=z.string().regex(/^[0-9a-f]{64}$/);
export const JourneySessionRequest=z.strictObject({installationId:id,token:token.nullable()});
export const JourneySession=z.strictObject({installationId:id,versionId:id,token,expiresAt:timestamp,contract:JourneyContract});
export type JourneySession=z.infer<typeof JourneySession>;
export type OwnerJourneyApi={
  read(actor:string,tenant:string,serviceId:string):Promise<OwnerJourney>;
  write(actor:string,tenant:string,request:SaveJourney):Promise<OwnerJourney>;
  validate(actor:string,tenant:string,document:JourneyDocument):Promise<JourneyValidation>;
  session(origin:string,installationId:string,token:string|null):Promise<JourneySession>;
};
