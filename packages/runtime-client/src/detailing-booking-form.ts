import {z} from 'zod';
import {
  DetailingBookingFormCursor, DetailingBookingFormWorkspace, DetailingDraft, DetailingFulfillmentPublicationReceipt,
  PublishDetailingDraftWithFulfillment, SaveDetailingDraft,
} from '@lumin/contracts';

type Delivery = 'not_sent'|'rejected'|'unverified';
const failureStatus = {
  INVALID_REQUEST:400, UNAUTHENTICATED:401, FORBIDDEN:403, NOT_AVAILABLE:404,
  CONFLICT:409, UNSUPPORTED_CONFIG:422, RATE_LIMITED:429,
} as const;
type Code = keyof typeof failureStatus | 'UNVERIFIED';
const descriptions: Record<Code,string> = {
  INVALID_REQUEST:'Check the selected business, draft and form settings.',
  UNAUTHENTICATED:'Sign in again to manage this Booking Form.',
  FORBIDDEN:'Only a verified owner of this business can manage this Booking Form.',
  NOT_AVAILABLE:'This Booking Form has no current record.',
  CONFLICT:'This Booking Form changed. Check the saved draft and published link before trying again.',
  UNSUPPORTED_CONFIG:'Detailing Booking Form publishing is unavailable in this workspace.',
  RATE_LIMITED:'Too many Booking Form checks. Wait briefly and try again.',
  UNVERIFIED:'The Booking Form outcome could not be verified. Check the saved draft or published link.',
};
export class DetailingBookingFormError extends Error {
  constructor(readonly code: Code, readonly delivery: Delivery = 'not_sent') { super(descriptions[code]); }
}

type OwnerOperation = {
  tenantId:string; path:string; body?:SaveDetailingDraft|PublishDetailingDraftWithFulfillment; signal?:AbortSignal;
  query?:{cursor:string}|{flowId:string};
};
type OwnerTransport = (input:OwnerOperation)=>Promise<{status:number; value:unknown}>;
const id = DetailingDraft.shape.flowId;
const failure = z.object({ok:z.literal(false),code:z.enum(failureStatusKeys())}).strict();
function failureStatusKeys() {
  return Object.keys(failureStatus) as [keyof typeof failureStatus,...(keyof typeof failureStatus)[]];
}
function input<T>(schema:z.ZodType<T>, value:unknown):T {
  const parsed=schema.safeParse(value);
  if (!parsed.success) throw new DetailingBookingFormError('INVALID_REQUEST');
  return parsed.data;
}
function result<T>(schema:z.ZodType<T>, response:{status:number;value:unknown}, expects:(value:T)=>boolean, write=false):T {
  const {status,value}=response;
  const rejected=failure.safeParse(value);
  if (rejected.success && status===failureStatus[rejected.data.code]) {
    throw new DetailingBookingFormError(rejected.data.code,'rejected');
  }
  const parsed=z.object({ok:z.literal(true),data:schema}).strict().safeParse(value);
  if (status!==200 || !parsed.success || !expects(parsed.data.data)) {
    throw new DetailingBookingFormError('UNVERIFIED',write?'unverified':'not_sent');
  }
  return parsed.data.data;
}

/** The caller supplies the existing authenticated owner transport; this module defines only scoped operations. */
export function createDetailingBookingFormOperations(send:OwnerTransport) {
  const draftPath=(flowId:string)=>'/api/detailing-flows/'+flowId+'/draft';
  const publicationPath=(flowId:string)=>'/api/detailing-flows/'+flowId+'/fulfillment-publication';
  return {
    async readDetailingBookingFormWorkspace(tenantId:string, signal?:AbortSignal, cursor?:string) {
      const tenant=input(id,tenantId);
      const query=cursor===undefined?{}:{query:{cursor:input(DetailingBookingFormCursor,cursor)}};
      const response=await send({tenantId:tenant,path:'/api/detailing-booking-form-workspace',signal,...query});
      return result(DetailingBookingFormWorkspace,response,value=>value.tenantId===tenant&&
        (cursor===undefined||value.nextCursor!==cursor));
    },
    async readDetailingBookingFormDraftWorkspace(tenantId:string, flowId:string, signal?:AbortSignal) {
      const tenant=input(id,tenantId),flow=input(id,flowId);
      const response=await send({tenantId:tenant,path:'/api/detailing-booking-form-workspace',signal,query:{flowId:flow}});
      return result(DetailingBookingFormWorkspace,response,value=>value.tenantId===tenant&&
        value.offers.length===0&&value.nextCursor===null&&value.drafts.every(draft=>draft.flowId===flow));
    },
    async readDetailingBookingFormDraft(tenantId:string, flowId:string, signal?:AbortSignal) {
      const tenant=input(id,tenantId),flow=input(id,flowId);
      const response=await send({tenantId:tenant,path:draftPath(flow),signal});
      return result(DetailingDraft,response,value=>value.flowId===flow);
    },
    async saveDetailingBookingFormDraft(tenantId:string, flowId:string, value:SaveDetailingDraft, signal?:AbortSignal) {
      const tenant=input(id,tenantId),flow=input(id,flowId),body=input(SaveDetailingDraft,value);
      const response=await send({tenantId:tenant,path:draftPath(flow),body,signal});
      return result(DetailingDraft,response,draft=>draft.flowId===flow && draft.serviceId===body.serviceId &&
        draft.revision===body.expectedRevision+1 && draft.name===body.name &&
        draft.presentation.accentColor===body.presentation.accentColor && draft.presentation.layout===body.presentation.layout,true);
    },
    async publishDetailingBookingForm(tenantId:string, flowId:string, value:PublishDetailingDraftWithFulfillment, signal?:AbortSignal) {
      const tenant=input(id,tenantId),flow=input(id,flowId),body=input(PublishDetailingDraftWithFulfillment,value);
      const response=await send({tenantId:tenant,path:publicationPath(flow),body,signal});
      return result(DetailingFulfillmentPublicationReceipt,response,receipt=>receipt.flowId===flow &&
        receipt.draftRevision===body.expectedDraftRevision,true);
    },
    async readDetailingBookingFormPublication(tenantId:string, flowId:string, signal?:AbortSignal) {
      const tenant=input(id,tenantId),flow=input(id,flowId);
      const response=await send({tenantId:tenant,path:publicationPath(flow),signal});
      const rejected=failure.safeParse(response.value);
      if (response.status===404 && rejected.success && rejected.data.code==='NOT_AVAILABLE') return null;
      return result(DetailingFulfillmentPublicationReceipt,response,receipt=>receipt.flowId===flow);
    },
  };
}
