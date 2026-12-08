import {z} from 'zod';
import {DetailingCatalog,DetailingFulfillmentPolicy,DetailingPresentation,SaveDetailingDraft} from '@lumin/contracts';
/** Explicit owner-published preview, with no request or financial authority. */
export const DetailingCatalogRender=z.object({versionId:z.string().guid(),renderSchemaVersion:z.literal(7),businessType:z.literal('AUTO_DETAILING'),submissionMode:z.literal('detailing_quote'),bookingMode:z.literal('unavailable'),paymentMode:z.literal('unavailable'),pricingModel:z.literal('package_subtotal_vehicle_multiplier'),serviceId:z.string().guid(),catalog:DetailingCatalog,publication:z.object({name:SaveDetailingDraft.shape.name,presentation:DetailingPresentation,draftRevision:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)}).strict()}).strict();
export type DetailingCatalogRender=z.infer<typeof DetailingCatalogRender>;
export const isDetailingCatalogRender=(value:unknown):value is DetailingCatalogRender=>DetailingCatalogRender.safeParse(value).success;

const PublishedId = z.string().guid().refine(value => value === value.toLowerCase());
const LocationPolicy = DetailingFulfillmentPolicy.shape.locations.element;
const ExpiresAt = z.string().datetime({offset: true});
export const DetailingFulfillmentSessionToken = z.string().regex(/^detailing-v2\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const DetailingFulfillmentSession = z.object({
 schemaVersion: z.literal(2),
 installationId: PublishedId,
 sessionToken: DetailingFulfillmentSessionToken,
 expiresAt: ExpiresAt,
 render: DetailingCatalogRender,
}).strict();
export type DetailingFulfillmentSession = z.infer<typeof DetailingFulfillmentSession>;

export const DetailingLocationAddressRequirement = LocationPolicy.extend({
 schemaVersion: z.literal(2),
 installationId: PublishedId,
 versionId: PublishedId,
 serviceId: PublishedId,
 expiresAt: ExpiresAt,
 addressRequired: z.boolean(),
}).strict().refine(value => value.addressRequired === (value.mode === 'mobile'));
export type DetailingLocationAddressRequirement = z.infer<typeof DetailingLocationAddressRequirement>;
