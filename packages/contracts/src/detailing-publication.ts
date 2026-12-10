import {z} from 'zod';
import {CreateDetailingOffer,DetailingCatalogInput} from './detailing-catalog';
import {PriceBreakdown} from './pricing';
const Id=z.string().guid().transform(s=>s.toLowerCase());
const Revision=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const DetailingPresentation=z.object({accentColor:z.enum(['#4f46e5','#0e7490','#0f766e','#2563eb','#be123c']),layout:z.enum(['stacked','compact'])}).strict();
/** Menu rates describe the pinned owner catalog. They are never a checkout quote. */
export const DetailingCatalog=DetailingCatalogInput.refine(c=>CreateDetailingOffer.safeParse({...c,idempotencyKey:'catalog-validation-0001'}).success);
export const SaveDetailingDraft=z.object({expectedRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),serviceId:Id,name:CreateDetailingOffer.shape.name,presentation:DetailingPresentation}).strict();
export type SaveDetailingDraft=z.infer<typeof SaveDetailingDraft>;
export const DetailingDraft=SaveDetailingDraft.omit({expectedRevision:true}).extend({schemaVersion:z.literal(1),businessType:z.literal('AUTO_DETAILING'),flowId:Id,revision:Revision}).strict();
export type DetailingDraft=z.infer<typeof DetailingDraft>;
export const PublishDetailingDraft=z.object({expectedDraftRevision:Revision,allowedOrigins:z.array(z.string().max(2048).refine(s=>{try{const u=new URL(s);return u.protocol==='https:'&&u.origin===s;}catch{return false;}})).min(1).max(20).refine(a=>new Set(a).size===a.length)}).strict();
export type PublishDetailingDraft=z.infer<typeof PublishDetailingDraft>;
const CatalogKey=CreateDetailingOffer.shape.packages.element.shape.id;
const DetailingLocationFulfillment=z.object({locationId:CatalogKey,mode:z.enum(['shop','mobile'])}).strict();
export const DetailingFulfillmentPolicy=z.object({
 schemaVersion:z.literal(1),
 locations:z.array(DetailingLocationFulfillment).min(1).max(3)
  .refine(locations=>new Set(locations.map(location=>location.locationId)).size===locations.length),
}).strict();
export type DetailingFulfillmentPolicy=z.infer<typeof DetailingFulfillmentPolicy>;
export const PublishDetailingDraftWithFulfillment=PublishDetailingDraft.extend({
 schemaVersion:z.literal(2),
 fulfillmentPolicy:DetailingFulfillmentPolicy,
}).strict();
export type PublishDetailingDraftWithFulfillment=z.infer<typeof PublishDetailingDraftWithFulfillment>;
function publicationReceipt(pathPrefix: '/checkout/flow/' | '/checkout/detailing/flow/') {
 const publication=z.object({versionId:Id,installationId:Id,renderSchemaVersion:z.literal(7),hostedPath:z.string()}).strict()
  .refine(value=>value.hostedPath===pathPrefix+value.installationId);
 return z.object({flowId:Id,draftRevision:Revision,publication}).strict();
}
export const DetailingPublicationReceipt=publicationReceipt('/checkout/flow/');
export const DetailingFulfillmentPublicationReceipt=publicationReceipt('/checkout/detailing/flow/');
export type DetailingFulfillmentPublicationReceipt=z.infer<typeof DetailingFulfillmentPublicationReceipt>;
export type DetailingPublicationReceipt=z.infer<typeof DetailingPublicationReceipt>;

const DetailingAuthoringLocation=z.object({
 id:CatalogKey,label:CreateDetailingOffer.shape.locations.element.shape.label,
}).strict();
const DetailingAuthoringOffer=z.object({
 serviceId:Id,name:CreateDetailingOffer.shape.name,
 locations:z.array(DetailingAuthoringLocation).min(1).max(3).refine(value=>new Set(value.map(location=>location.id)).size===value.length),
}).strict();
const DetailingAuthoringInstallation=z.object({
 flowId:Id,draftRevision:Revision,versionId:Id,installationId:Id,allowedOrigins:PublishDetailingDraft.shape.allowedOrigins,
}).strict();
export const DetailingBookingFormCursor=z.string().regex(/^(offer|draft):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export const DetailingBookingFormWorkspace=z.object({
 schemaVersion:z.literal(1),tenantId:Id,offers:z.array(DetailingAuthoringOffer).max(100),
 drafts:z.array(DetailingDraft).max(100),installations:z.array(DetailingAuthoringInstallation).max(100),
 nextCursor:DetailingBookingFormCursor.nullable().optional(),
}).strict().refine(workspace=>{
 const revisions=new Map(workspace.drafts.map(draft=>[draft.flowId,draft.revision]));
 const lastDraft=workspace.drafts.at(-1),lastOffer=workspace.offers.at(-1);
 const expectedCursor=lastDraft?'draft:'+lastDraft.flowId:lastOffer?'offer:'+lastOffer.serviceId:undefined;
 return workspace.drafts.length+workspace.offers.length<=100 &&
  (!workspace.nextCursor||(workspace.drafts.length+workspace.offers.length===100&&workspace.nextCursor===expectedCursor)) &&
  revisions.size===workspace.drafts.length &&
  new Set(workspace.offers.map(offer=>offer.serviceId)).size===workspace.offers.length &&
  new Set(workspace.installations.map(installation=>installation.flowId)).size===workspace.installations.length &&
  new Set(workspace.installations.map(installation=>installation.installationId)).size===workspace.installations.length &&
  workspace.installations.every(installation=>revisions.get(installation.flowId)===installation.draftRevision);
});
export type DetailingBookingFormWorkspace=z.infer<typeof DetailingBookingFormWorkspace>;

export const DetailingQuoteInput=z.object({packageId:CatalogKey,vehicleId:CatalogKey,addonIds:z.array(CatalogKey).max(5).refine(a=>new Set(a).size===a.length),locationId:CatalogKey.optional()}).strict();
export type DetailingQuoteInput=z.infer<typeof DetailingQuoteInput>;

const StrictMoney=PriceBreakdown.shape.total.strict();
const QuotePricing=PriceBreakdown.extend({lines:z.array(PriceBreakdown.shape.lines.element.extend({amount:StrictMoney,quantity:z.number().int().safe().min(1)}).strict()).max(20),subtotal:StrictMoney,tax:StrictMoney,deposit:StrictMoney,total:StrictMoney}).strict();
export const DetailingQuoteReceipt=z.object({schemaVersion:z.literal(1),versionId:Id,installationId:Id,serviceId:Id,expiresAt:z.string().datetime({offset:true}),pricingModel:z.literal('package_subtotal_vehicle_multiplier'),selection:DetailingQuoteInput,pricing:QuotePricing,bookingMode:z.literal('unavailable'),paymentMode:z.literal('unavailable')}).strict().refine(r=>r.pricing.tax.amount===0&&r.pricing.deposit.amount===0&&r.pricing.total.amount===r.pricing.subtotal.amount&&[r.pricing.subtotal,r.pricing.tax,r.pricing.deposit,...r.pricing.lines.map(l=>l.amount)].every(m=>m.currency===r.pricing.total.currency)&&r.pricing.subtotal.amount>=0&&r.pricing.total.amount>=0&&exactLines(r.pricing.lines,r.pricing.subtotal.amount));
export type DetailingQuoteReceipt=z.infer<typeof DetailingQuoteReceipt>;

/** Signed multiplier adjustments remain valid; every intermediate stays exact. */
function exactLines(lines:readonly {amount:{amount:number};quantity:number}[],subtotal:number):boolean{const limit=BigInt(Number.MAX_SAFE_INTEGER);let sum=0n;for(const line of lines){if(!Number.isSafeInteger(line.amount.amount)||!Number.isSafeInteger(line.quantity)||line.quantity<1)return false;const product=BigInt(line.amount.amount)*BigInt(line.quantity);if(product>limit||product< -limit)return false;sum+=product;if(sum>limit||sum< -limit)return false;}return Number.isSafeInteger(subtotal)&&sum===BigInt(subtotal);}
