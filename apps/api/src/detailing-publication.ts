import {randomUUID} from 'node:crypto';
import {capabilityEnabled} from './capability-flags';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {SaveDetailingDraft,DetailingDraft,PublishDetailingDraft,PublishDetailingDraftWithFulfillment,DetailingFulfillmentPolicy,DetailingPublicationReceipt,DetailingFulfillmentPublicationReceipt,DetailingBookingFormCursor,DetailingBookingFormWorkspace,DetailingOfferReceipt,buildDetailingService,DetailingQuoteInput,DetailingQuoteReceipt,DetailingSchedulingReceipt,Selection,Service} from '@lumin/contracts';
import {DetailingCatalogRender} from '@lumin/workflow';
import {createPricingEngine} from '@lumin/core';
import {FlowError} from './repository';
const Id=z.string().guid().transform(s=>s.toLowerCase()),Origins=PublishDetailingDraft.shape.allowedOrigins;
const Publication=z.object({flowId:Id,draftRevision:z.number().int().positive().safe(),versionId:Id,installationId:Id,renderSchemaVersion:z.literal(7),replayed:z.boolean().optional()}).strict();
const FulfillmentPublication=z.object({publication:Publication,fulfillmentPolicy:DetailingFulfillmentPolicy}).strict();
export const DetailingSessionResult=z.object({expiresAt:z.string().datetime({offset:true}),render:DetailingCatalogRender}).strict();
export {DetailingQuoteReceipt};
export const detailingPublicationEnabled=(env:Record<string,string|undefined>)=>capabilityEnabled(env,'BOOKING_LUMIN_DETAILING_PUBLICATION');
export interface DetailingPublicationApi{save(actor:string,tenant:string,flow:string,input:SaveDetailingDraft):Promise<DetailingDraft>;read(actor:string,tenant:string,flow:string):Promise<DetailingDraft>;publish(actor:string,tenant:string,flow:string,input:PublishDetailingDraft):Promise<DetailingPublicationReceipt>;recover(actor:string,tenant:string,flow:string):Promise<DetailingPublicationReceipt>;session(installation:string,hash:string,origin:string):Promise<z.infer<typeof DetailingSessionResult>>;quote(hash:string,origin:string,input:DetailingQuoteInput):Promise<DetailingQuoteReceipt>;}
export type DetailingFulfillmentPublisher=DetailingPublicationApi&{
 workspace(actor:string,tenant:string,query?:{cursor?:string;flowId?:string}):Promise<DetailingBookingFormWorkspace>;
 publishWithFulfillment(actor:string,tenant:string,flow:string,input:PublishDetailingDraftWithFulfillment):Promise<DetailingFulfillmentPublicationReceipt>;
 recoverWithFulfillment(actor:string,tenant:string,flow:string):Promise<DetailingFulfillmentPublicationReceipt>;
};
function invalid():never{throw new FlowError('INVALID_REQUEST');}
function parse<T extends z.ZodTypeAny>(schema:T,value:unknown):z.output<T>{const p=schema.safeParse(value);if(!p.success)invalid();return p.data;}
function validate<T extends z.ZodTypeAny>(schema:T,value:unknown):z.output<T>{const p=schema.safeParse(value);if(!p.success)throw new FlowError('INTERNAL_ERROR');return p.data;}
function receipt(r:z.infer<typeof Publication>, fulfillment=false):DetailingPublicationReceipt {
 const schema=fulfillment?DetailingFulfillmentPublicationReceipt:DetailingPublicationReceipt;
 const prefix=fulfillment?'/checkout/detailing/flow/':'/checkout/flow/';
 return schema.parse({flowId:r.flowId,draftRevision:r.draftRevision,publication:{versionId:r.versionId,installationId:r.installationId,renderSchemaVersion:7,hostedPath:prefix+r.installationId}});
}
export function createDetailingPublicationApi(pool:Pool,approvedInput:readonly string[],clock=()=>Date.now()):DetailingFulfillmentPublisher{
 const approved=parse(Origins,[...approvedInput]);
 async function tx<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{const c=await pool.connect();let broken=false;try{await c.query('begin isolation level read committed');await c.query("set local statement_timeout='5s'");await c.query("set local lock_timeout='3s'");await c.query('set local role service_role');const r=await fn(c);await c.query('commit');return r;}catch(e){try{await c.query('rollback');}catch{broken=true;}if(e instanceof FlowError)throw e;const code=(e as {code?:string}).code;throw new FlowError(code==='42501'?'FORBIDDEN':code==='P0002'?'NOT_AVAILABLE':code==='0A000'?'UNSUPPORTED_CONFIG':code==='22023'?'INVALID_REQUEST':['23505','40001','40P01','55P03','57014'].includes(code??'')?'CONFLICT':'INTERNAL_ERROR');}finally{c.release(broken);}}
 async function rpc(c:PoolClient,sql:string,args:unknown[]){const r=await c.query(sql,args);if(r.rows.length!==1)throw new FlowError('INTERNAL_ERROR');return r.rows[0]?.result;}
 const ids=(a:string,t:string,f:string)=>parse(z.tuple([Id,Id,Id]),[a,t,f]);
 const checkedReceipt=(publication:z.infer<typeof Publication>,flow:string,revision:number,version:string,installation:string,fulfillment=false)=>{
  if(publication.flowId!==flow||publication.draftRevision!==revision||typeof publication.replayed!=='boolean'||
     (!publication.replayed&&(publication.versionId!==version||publication.installationId!==installation)))throw new FlowError('INTERNAL_ERROR');
  return receipt(publication,fulfillment);
 };
 const renderCheck=(value:unknown)=>{const v=validate(DetailingSessionResult,value);if(Date.parse(v.expiresAt)<=clock())throw new FlowError('FORBIDDEN');return v;};
 const Context=z.object({service:DetailingOfferReceipt.shape.service,catalog:DetailingCatalogRender.shape.catalog,scheduling:DetailingSchedulingReceipt,render:DetailingCatalogRender,installationId:Id,expiresAt:z.string().datetime({offset:true})}).strict();
 async function resolve(c:PoolClient,hash:string,origin:string){const r=validate(Context,await rpc(c,'select public.resolve_detailing_flow_session($1::text,$2::text,$3::jsonb) result',[hash,origin,JSON.stringify(approved)]));if(r.service.id!==r.render.serviceId||r.scheduling.serviceId!==r.service.id||r.scheduling.tenantId!==r.service.tenantId||!isDeepStrictEqual(r.catalog,r.render.catalog)||!isDeepStrictEqual(buildDetailingService(r.service.id,r.service.tenantId,{...r.catalog,idempotencyKey:'catalog-validation-0001'}),r.service)||Date.parse(r.expiresAt)<=clock())throw new FlowError('FORBIDDEN');return r;}
 return{
 workspace:async(actor,tenantId,query={})=>{
  const [a,t]=parse(z.tuple([Id,Id]),[actor,tenantId]);
  const {cursor,flowId}=parse(z.object({cursor:DetailingBookingFormCursor.optional(),flowId:Id.optional()})
   .strict().refine(value=>!value.cursor||!value.flowId),query);
  return tx(async c=>{
   const result=validate(DetailingBookingFormWorkspace,await rpc(c,
    'select public.owner_detailing_booking_form_workspace($1::uuid,$2::uuid,$3::text,$4::uuid) result',
    [a,t,cursor??null,flowId??null]));
   if(result.tenantId!==t||result.nextCursor===undefined||
      (flowId&&(result.offers.length||result.nextCursor||result.drafts.some(draft=>draft.flowId!==flowId))))throw new FlowError('INTERNAL_ERROR');
   return result;
  });
 },
 save:async(a,t,f,input)=>{[a,t,f]=ids(a,t,f);const b=parse(SaveDetailingDraft,input);return tx(async c=>{const r=validate(DetailingDraft,await rpc(c,'select public.save_detailing_draft($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::text,$7::text,$8::text) result',[a,t,f,b.serviceId,b.expectedRevision,b.name,b.presentation.accentColor,b.presentation.layout]));if(r.flowId!==f||r.revision!==b.expectedRevision+1||r.serviceId!==b.serviceId||r.name!==b.name||!isDeepStrictEqual(r.presentation,b.presentation))throw new FlowError('INTERNAL_ERROR');return r;});},
 read:async(a,t,f)=>{[a,t,f]=ids(a,t,f);return tx(async c=>{const r=validate(DetailingDraft,await rpc(c,'select public.get_detailing_draft($1::uuid,$2::uuid,$3::uuid) result',[a,t,f]));if(r.flowId!==f)throw new FlowError('INTERNAL_ERROR');return r;});},
 publish:async(a,t,f,input)=>{[a,t,f]=ids(a,t,f);const b=parse(PublishDetailingDraft,input);if(b.allowedOrigins.some(o=>!approved.includes(o)))throw new FlowError('FORBIDDEN');const version=randomUUID(),installation=randomUUID();return tx(async c=>{const r=validate(Publication,await rpc(c,'select public.publish_detailing_draft($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::uuid,$7::jsonb) result',[a,t,f,b.expectedDraftRevision,version,installation,JSON.stringify(b.allowedOrigins)]));const saved=checkedReceipt(r,f,b.expectedDraftRevision,version,installation);
  if(r.replayed){
   // The shared issuer can replay either policy. Only the legacy owner read verifies a usable V1 link.
   const active=validate(Publication,await rpc(c,'select public.owner_detailing_publication($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result',[a,t,f,JSON.stringify(approved)]));
   if(!isDeepStrictEqual(receipt(active),saved))throw new FlowError('CONFLICT');
  }
  return saved;});},
 // The current HTTP publisher still uses the v1 method. Opt-in publication awaits an address-aware request path.
 publishWithFulfillment:async(a,t,f,input)=>{
  [a,t,f]=ids(a,t,f);
  const body=parse(PublishDetailingDraftWithFulfillment,input);
  if(body.allowedOrigins.some(origin=>!approved.includes(origin)))throw new FlowError('FORBIDDEN');
  const version=randomUUID(),installation=randomUUID();
  return tx(async c=>{
   const command='select public.publish_detailing_draft_with_fulfillment($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::uuid,$7::jsonb,$8::jsonb) result';
   const params=[a,t,f,body.expectedDraftRevision,version,installation,JSON.stringify(body.allowedOrigins),JSON.stringify(body.fulfillmentPolicy)];
   const bound=validate(FulfillmentPublication,await rpc(c,command,params));
   const expected=new Map(body.fulfillmentPolicy.locations.map(({locationId,mode})=>[locationId,mode]));
   if(bound.fulfillmentPolicy.locations.length!==expected.size||
      bound.fulfillmentPolicy.locations.some(({locationId,mode})=>expected.get(locationId)!==mode))throw new FlowError('INTERNAL_ERROR');
   return checkedReceipt(bound.publication,f,body.expectedDraftRevision,version,installation,true);
  });
 },
 recoverWithFulfillment:async(a,t,f)=>{
  [a,t,f]=ids(a,t,f);
  return tx(async c=>{
   const r=validate(Publication,await rpc(c,'select public.owner_detailing_fulfillment_publication($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result',[a,t,f,JSON.stringify(approved)]));
   if(r.flowId!==f)throw new FlowError('INTERNAL_ERROR');
   return receipt(r,true);
  });
 },
 recover:async(a,t,f)=>{[a,t,f]=ids(a,t,f);return tx(async c=>{const r=validate(Publication,await rpc(c,'select public.owner_detailing_publication($1::uuid,$2::uuid,$3::uuid,$4::jsonb) result',[a,t,f,JSON.stringify(approved)]));if(r.flowId!==f)throw new FlowError('INTERNAL_ERROR');return receipt(r);});},
 session:async(i,hash,origin)=>{i=parse(Id,i);if(!/^[0-9a-f]{64}$/.test(hash)||!approved.includes(origin))invalid();return tx(async c=>{const r=renderCheck(await rpc(c,'select public.issue_detailing_flow_session($1::uuid,$2::text,$3::text,$4::jsonb) result',[i,hash,origin,JSON.stringify(approved)]));const context=await resolve(c,hash,origin);if(context.installationId!==i||context.expiresAt!==r.expiresAt||!isDeepStrictEqual(context.render,r.render))throw new FlowError('INTERNAL_ERROR');return r;});},
 quote:async(hash,origin,input)=>{if(!/^[0-9a-f]{64}$/.test(hash)||!approved.includes(origin))invalid();const b=parse(DetailingQuoteInput,input);return tx(async c=>{const r=await resolve(c,hash,origin),catalog=r.catalog;if(!catalog.packages.some(p=>p.id===b.packageId)||!catalog.vehicles.some(v=>v.id===b.vehicleId)||b.addonIds.some(id=>!catalog.addons.some(a=>a.id===id))||(catalog.locations.length? !catalog.locations.some(l=>l.id===b.locationId):b.locationId!==undefined))invalid();const choice={...b,addonIds:catalog.addons.filter(a=>b.addonIds.includes(a.id)).map(a=>a.id)};const selection=Selection.parse({serviceId:r.service.id,addonIds:choice.addonIds,answers:{package:{choiceIds:[b.packageId]},vehicle:{choiceIds:[b.vehicleId]},...(b.locationId?{location:{choiceIds:[b.locationId]}}:{})}});let pricing;try{pricing=createPricingEngine().price(Service.parse(r.service),selection);}catch{invalid();}const final=await resolve(c,hash,origin);if(!isDeepStrictEqual(final,r))throw new FlowError('CONFLICT');return validate(DetailingQuoteReceipt,{schemaVersion:1,versionId:r.render.versionId,installationId:r.installationId,serviceId:r.service.id,expiresAt:r.expiresAt,pricingModel:'package_subtotal_vehicle_multiplier',selection:choice,pricing,bookingMode:'unavailable',paymentMode:'unavailable'});});}
 };
}
