import {PaidJourneyOwnerPublication} from './paid-journey-owner-publication';
import {PaidJourneySessionResult} from './paid-journey-session';
import {PaidJourneyPublicationReceipt,PaidJourneyRender} from './paid-journey-publication';
import { ConditionalCustomerFields,ConditionalCustomerFieldAnswers,CustomerDraftFields,RosterVersion,parseRosterSnapshot } from "@lumin/contracts";
import { z } from "zod";
import {PaidJourneyDraft,PaidJourneyDraftReceipt} from './paid-journey-draft';
import { isDeepStrictEqual } from "node:util";
import { PaidConditionalCustomerFieldRender,PaidCustomerFieldRender,CustomerFieldAnswers,PaidOptionRender,PaidSimplePresentation, PaidSimpleRender, ConfigurableAuthoringV2, ConfigurableCatalog, normalizeConfigurablePublication } from "@lumin/workflow";
export const Uuid=z.string().guid();
/** Owner cancel input. Only an identity and the state the owner believed it was
 * in; no price, state target, tenant or payment field is accepted. */
export const OwnerBookingCancelInput=z.object({bookingId:Uuid,expectedState:z.enum(['draft','pending_payment','confirmed','completed','cancelled','refunded','failed'])}).strict();
const Key=z.string().min(1).max(100).refine(s=>!["__proto__","prototype","constructor"].includes(s),"Reserved field identifier");
const Version=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1);
export const BoundConfig=z.object({key:z.string().min(1).max(200),steps:z.array(z.object({key:Key,questionKey:Key,kind:z.literal("question").default("question"),required:z.boolean().default(false)}).strict()).min(1).max(50)}).strict().superRefine((c,ctx)=>{
 for(const key of ["key","questionKey"] as const)if(new Set(c.steps.map(s=>s[key])).size!==c.steps.length)ctx.addIssue({code:"custom",message:"Duplicate step reference"});
});
export const ServiceRender=z.object({id:Uuid,name:z.string().min(1).max(200),durationMinutes:z.number().int().min(5).max(1440),questions:z.array(z.object({id:Key,prompt:z.string().min(1).max(500),kind:z.enum(["single_choice","multi_choice","quantity"]),required:z.boolean(),choices:z.array(z.object({id:Key,label:z.string().min(1).max(200)}).strict()).max(50),minQty:z.number().int().min(0).max(10000).optional(),maxQty:z.number().int().min(0).max(10000).optional()}).strict()).min(1).max(50)}).strict();
export const Origin=z.string().max(2048).refine(s=>{try{const u=new URL(s);return u.protocol==="https:"&&u.origin===s;}catch{return false;}});
export const SaveDraft=z.object({expectedRevision:Version,serviceId:Uuid,name:z.string().trim().min(1).max(200),config:BoundConfig}).strict();
export const PublishDraft=z.object({expectedRevision:Version.refine(n=>n>0),allowedOrigins:z.array(Origin).min(1).max(20)}).strict();
export {PaidSimpleRender};
export const PublishPaidOption=z.object({serviceId:Uuid,name:z.string().trim().min(1).max(200),allowedOrigins:z.array(Origin).min(1).max(20)}).strict();
export const PublishPaidSimple=z.object({serviceId:Uuid,name:z.string().trim().min(1).max(200),allowedOrigins:z.array(Origin).min(1).max(20)}).strict();
export {PaidSimplePresentation};
export const SavePaidSimpleDraft=z.object({expectedRevision:Version,serviceId:Uuid,name:z.string().trim().min(1).max(200),presentation:PaidSimplePresentation}).strict();
export const SavePaidCustomerFieldDraft=SavePaidSimpleDraft.extend({schemaVersion:z.literal(2),customerFields:CustomerDraftFields}).strict();
export const SavePaidConditionalCustomerFieldDraft=SavePaidSimpleDraft.extend({schemaVersion:z.literal(3),customerFields:ConditionalCustomerFields}).strict().refine(postgresV2Strings,'Invalid database text');
const PaidSimpleDraftRevision=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const PublishPaidSimpleDraft=z.object({expectedDraftRevision:PaidSimpleDraftRevision,allowedOrigins:z.array(Origin).min(1).max(20)}).strict();
export const PaidSimpleDraft=SavePaidSimpleDraft.omit({expectedRevision:true}).extend({flowId:Uuid,revision:PaidSimpleDraftRevision}).strict();
export const PaidCustomerFieldDraft=SavePaidCustomerFieldDraft.omit({expectedRevision:true}).extend({flowId:Uuid,revision:PaidSimpleDraftRevision}).strict();
export const PaidConditionalCustomerFieldDraft=SavePaidSimpleDraft.omit({expectedRevision:true}).extend({schemaVersion:z.literal(3),customerFields:ConditionalCustomerFields,flowId:Uuid,revision:PaidSimpleDraftRevision}).strict().refine(postgresV2Strings,'Invalid database text');
export const AnyPaidSimpleDraft=z.union([PaidSimpleDraft,PaidCustomerFieldDraft,PaidConditionalCustomerFieldDraft]);
export const PaidSimpleDraftList=z.object({drafts:z.array(AnyPaidSimpleDraft).max(50)}).strict().refine(list=>list.drafts.every((d,i)=>i===0||list.drafts[i-1]!.flowId<d.flowId));
const OwnRequestAnswers=z.custom<Record<string,unknown>>(value=>{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const prototype=Object.getPrototypeOf(value);
 if(prototype!==Object.prototype&&prototype!==null)return false;
 const keys=Reflect.ownKeys(value);
 return keys.length<=50&&keys.every(key=>{
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  return typeof key==='string'&&descriptor?.enumerable===true&&'value' in descriptor&&Key.safeParse(key).success;
 });
},'Invalid request answers');
const RequestAnswers=OwnRequestAnswers.pipe(z.record(Key,z.union([z.object({quantity:z.number().int().min(0).max(10000)}).strict(),z.object({choiceIds:z.array(Key).max(50).refine(v=>new Set(v).size===v.length)}).strict()])));
export const RequestInput=z.object({idempotencyKey:z.string().min(16).max(128),answers:RequestAnswers,customer:z.object({name:z.string().trim().min(1).max(200).refine(s=>s.length<=200,'Name exceeds UTF-16 bound'),email:z.string().trim().email().max(254).refine(s=>s.length<=254,'Email exceeds UTF-16 bound')}).strict(),requestedStart:z.string().datetime({offset:true}).transform(s=>new Date(s).toISOString())}).strict();
/** Explicit V5 informational request boundary, intentionally not wired to the
 * legacy submit RPC. Acceptance additionally requires immutable field validation. */
export const CustomerFieldRequestInput=RequestInput.extend({schemaVersion:z.literal(2),answers:z.object({}).strict(),customerAnswers:CustomerFieldAnswers}).strict();
export const ConditionalCustomerFieldRequestInput=RequestInput.extend({schemaVersion:z.literal(3),answers:z.object({}).strict(),customerAnswers:ConditionalCustomerFieldAnswers}).strict().refine(postgresV2Strings,'Invalid database text');
const Draft=z.object({flowId:Uuid,name:z.string(),revision:Version,serviceId:Uuid,config:BoundConfig,service:ServiceRender}).strict();
const Render=z.object({versionId:Uuid,config:BoundConfig,service:ServiceRender}).strict();
// V2 is explicit; no permissive legacy fallback when a stored marker is present.
export const SaveConfigurableDraft=z.object({expectedRevision:Version,serviceId:Uuid,name:z.string().trim().min(1).max(200),authoring:ConfigurableAuthoringV2}).strict();
const ConfigurableRender=z.object({versionId:Uuid,renderSchemaVersion:z.literal(2),config:ConfigurableAuthoringV2.shape.config,service:ConfigurableCatalog,submissionMode:z.literal("unconfirmed_request")}).strict().superRefine((v,ctx)=>{
 try{const normalized=normalizeConfigurablePublication(v.service,{authoringVersion:2,config:v.config,questionOverrides:{}});if(!isDeepStrictEqual(normalized.snapshot.service,v.service))throw Error();}catch{ctx.addIssue({code:"custom",message:"Invalid pinned configuration"});}
});
const ConfigurableDraft=z.object({flowId:Uuid,name:z.string().min(1).max(200),revision:Version,serviceId:Uuid,authoring:ConfigurableAuthoringV2,effectiveService:ConfigurableCatalog}).strict().superRefine((v,ctx)=>{
 try{if(v.serviceId!==v.effectiveService.id)throw Error();const normalized=normalizeConfigurablePublication(v.effectiveService,v.authoring);if(!isDeepStrictEqual(normalized.snapshot.service,v.effectiveService))throw Error();}catch{ctx.addIssue({code:"custom",message:"Invalid effective configuration"});}
});
const FlowList=z.object({flows:z.array(z.object({flowId:Uuid,name:z.string(),status:z.enum(["draft","active","archived"]),revision:Version,serviceId:Uuid.nullable(),publishedVersionId:Uuid.nullable()}).strict()).max(100)}).strict();
/** PostgreSQL text/JSONB cannot represent NUL or isolated UTF-16 surrogates.
 * V2 HTTP boundary only; the pure JS contract has a broader string domain. */
export function postgresV2Strings(value:unknown):boolean{
 const pending=[value];while(pending.length){const v=pending.pop();if(typeof v==="string"){
  for(let i=0;i<v.length;i++){const c=v.charCodeAt(i);if(c===0)return false;if(c>=0xd800&&c<=0xdbff){const next=v.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))return false;}else if(c>=0xdc00&&c<=0xdfff)return false;}
 }else if(v&&typeof v==="object"){for(const [k,x] of Object.entries(v)){pending.push(k,x);}}}return true;
}
export const RpcResults={
 get_paid_journey_owner_publication:PaidJourneyOwnerPublication,issue_paid_journey_session:PaidJourneySessionResult,
 resolve_paid_journey_session:PaidJourneySessionResult,
 publish_paid_journey_draft:PaidJourneyPublicationReceipt,
 get_paid_journey_render:PaidJourneyRender,
 save_paid_journey_draft:PaidJourneyDraftReceipt.refine(postgresV2Strings,'Invalid database text'),
 get_paid_journey_draft:PaidJourneyDraft.refine(postgresV2Strings,'Invalid database text'),
 publish_paid_conditional_customer_field_draft:z.object({flowId:Uuid,draftRevision:PaidSimpleDraftRevision,versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(6),replayed:z.boolean()}).strict(),
 save_paid_conditional_customer_field_draft:z.object({schemaVersion:z.literal(3),flowId:Uuid,revision:PaidSimpleDraftRevision}).strict(),
 submit_conditional_customer_field_request:z.object({reference:z.string().min(1).max(100),state:z.literal("draft"),confirmed:z.literal(false)}).strict(),
 publish_paid_customer_field_draft:z.object({flowId:Uuid,draftRevision:PaidSimpleDraftRevision,versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(5),replayed:z.boolean()}).strict(),
 publish_paid_option_flow:z.object({versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(4)}).strict(),
 publish_paid_simple_draft:z.object({flowId:Uuid,draftRevision:PaidSimpleDraftRevision,versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(3),replayed:z.boolean()}).strict(),
 save_paid_simple_draft:z.object({flowId:Uuid,revision:PaidSimpleDraftRevision}).strict(),
 save_paid_customer_field_draft:z.object({schemaVersion:z.literal(2),flowId:Uuid,revision:PaidSimpleDraftRevision}).strict(),
 get_paid_simple_draft:AnyPaidSimpleDraft,
 publish_paid_simple_flow:z.object({versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(3)}).strict(),
 owner_roster_snapshot:z.unknown().transform((v,ctx)=>{try{return parseRosterSnapshot(v);}catch{ctx.addIssue({code:"custom",message:"Invalid roster snapshot"});return z.NEVER;}}),
 roster_provision:RosterVersion,roster_worker_put:RosterVersion,roster_crew_put:RosterVersion,roster_crew_member_set:RosterVersion,roster_eligibility_put:RosterVersion,roster_shift_put:RosterVersion,
 flow_owner_services:z.object({services:z.array(ServiceRender).max(100)}).strict(),
 flow_owner_list:FlowList,
 flow_owner_configurable_list:FlowList,
 get_configurable_flow_draft:ConfigurableDraft,
 save_configurable_flow_draft:z.object({flowId:Uuid,revision:Version,authoringVersion:z.literal(2)}).strict(),
 publish_configurable_flow:z.object({versionId:Uuid,installationId:Uuid,renderSchemaVersion:z.literal(2)}).strict(),
 flow_owner_draft:Draft,
 flow_owner_requests:z.object({requests:z.array(z.object({id:Uuid,reference:z.string().min(1).max(100),state:z.literal("draft"),slotStart:z.string(),createdAt:z.string()}).strict()).max(100)}).strict(),
 save_bound_flow_draft:z.object({flowId:Uuid,revision:Version}).strict(),
 publish_bound_flow:z.object({versionId:Uuid,installationId:Uuid}).strict(),
 issue_flow_session:z.object({expiresAt:z.string().datetime({offset:true}),render:z.union([Render,ConfigurableRender,PaidSimpleRender,PaidOptionRender,PaidCustomerFieldRender,PaidConditionalCustomerFieldRender])}).strict(),
 submit_customer_field_request:z.object({reference:z.string().min(1).max(100),state:z.literal("draft"),confirmed:z.literal(false)}).strict(),
 submit_flow_request:z.object({reference:z.string().min(1).max(100),state:z.literal("draft"),confirmed:z.literal(false)}).strict(),
};
export type FlowRpc=keyof typeof RpcResults;
