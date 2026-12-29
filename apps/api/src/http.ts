import {OwnerPaymentAttention,AttentionCursor,OwnerPaymentAttentionAcknowledgment,type OwnerPaymentAttentionAcknowledger,type OwnerPaymentAttentionReader} from './owner-payment-attention';
import {SavePaidJourneyCustomerFieldDraft,PaidJourneyCustomerFieldDraftReceipt,PaidJourneyCustomerFieldDraft,type PaidJourneyCustomerFieldDraftReader,type PaidJourneyCustomerFieldDraftWriter} from './paid-journey-customer-field-draft';
import {PublishPaidJourneyCustomerFieldDraft,PaidJourneyCustomerFieldPublicationReceipt,PaidJourneyCustomerFieldOwnerPublication,type createPaidJourneyCustomerFieldPublicationOperations} from './paid-journey-customer-field-publication';
import type {createPaidJourneyCustomerFieldPublicReader} from './paid-journey-customer-field-public-reader';
import {PaidJourneyCustomerFieldSessionResult,paidJourneyCustomerFieldSessionExpiryValid,type PaidJourneyCustomerFieldSessionIssuer} from './paid-journey-customer-field-session';
import {PaidJourneyCustomerFieldSessionContext,type PaidJourneyCustomerFieldSessionReader} from './paid-journey-customer-field-session-read';
import {PaidJourneyCustomerFieldAvailabilityQuery,PaidJourneyCustomerFieldAvailabilityReceipt,type PaidJourneyCustomerFieldAvailabilityReader} from './paid-journey-customer-field-availability';
import {PaidJourneyCustomerFieldPaymentRecoveryReceipt,PaidJourneyCustomerFieldPaymentStatus,PaidJourneyCustomerFieldRecoveryToken,PaidJourneyCustomerFieldRender,PreparePaidJourneyCustomerFieldPaymentRecovery} from '@lumin/workflow';
import {PaidJourneyHistory,PaidJourneyRollbackInput,PaidJourneyRollbackReceipt,type PaidJourneyHistoryReader,type PaidJourneyRollback} from './paid-journey-history-rollback';
import {PaidJourneyMockPaymentReceipt,type PaidJourneyMockPaymentWriter} from './paid-journey-payment';
import {PaidJourneyCustomerFieldHoldInput,PaidJourneyCustomerFieldHoldReceipt,type PaidJourneyCustomerFieldHoldWriter} from './paid-journey-customer-field-hold';
import {PaidJourneyCustomerFieldMockPaymentReceipt,type PaidJourneyCustomerFieldMockPaymentWriter} from './paid-journey-customer-field-payment';
import type {PaidJourneyCustomerFieldPaymentStatusReader} from './paid-journey-customer-field-payment-status';
import type {PaidJourneyCustomerFieldPaymentRecoveryApi} from './paid-journey-customer-field-payment-recovery';
import type {PaidJourneyHoldReader} from './paid-journey-hold-read';
import {PaidJourneyHoldInput,PaidJourneyHoldReceipt,type PaidJourneyHoldWriter} from './paid-journey-hold';
import {PaidJourneyAvailabilityQuery,PaidJourneyAvailabilityReceipt,type PaidJourneyAvailabilityReader} from './paid-journey-availability';
import {paidJourneySessionExpiryValid} from './paid-journey-session';
import {PublishPaidJourneyDraft} from './paid-journey-publication';
import {SavePaidJourneyDraft} from './paid-journey-draft';
import {OwnerBookingFormAnswers,type BookingFormAnswersReader} from './booking-form-answers';
import {OwnerBookingPaymentSummary,type OwnerBookingPaymentSummaryReader} from './owner-booking-payment-summary';
import type {createOwnerBookingTestReceiptReader} from './owner-booking-test-receipt';
import type {createOwnerBookingTestInvoiceRepository} from './owner-booking-test-invoice';
import {BookingTestInvoiceView} from '@lumin/contracts';
import {OwnerBookingsList,OwnerBookingDetail,type OwnerBookingsListReader,type OwnerBookingDetailReader} from './owner-bookings';
import {OwnerBookingPeriodCounts} from '@lumin/contracts';
import type {OwnerBookingPeriodCountsReader} from './owner-booking-period-counts';
import {OwnerPaymentReviews,type OwnerPaymentReviewsReader} from './owner-payment-reviews';
import {OwnerPaymentConnections,type OwnerPaymentConnectionsReader} from './owner-payment-connections';
import {OwnerBookingCancelReceipt,type OwnerBookingCancelWriter} from './owner-booking-cancel';
import type {createOwnerServiceSlotRescheduler} from './owner-booking-service-reschedule';
import type {createOwnerServiceSlotRescheduleDiscovery} from './owner-booking-service-reschedule-discovery';
import {
 OwnerServiceSlotReschedule, OwnerServiceSlotRescheduleReceipt,
 OwnerServiceSlotRescheduleDiscoveryQuery, OwnerServiceSlotRescheduleDiscoveryReceipt,
 ownerServiceRescheduleReadMatches, ownerServiceRescheduleMoveMatches,
} from '@lumin/contracts';
import {NotificationPlannerReceipt,SaveNotificationPlannerConfig,type NotificationPlannerConfigApi} from './notification-planner-config';
import {ConfirmationReceiptStatus,type ConfirmationReceiptStatusReader} from './confirmation-receipt-status';
import {ConfirmationReceiptHistory,type ConfirmationReceiptHistoryReader} from './confirmation-receipt-history';
import {DetailingPaymentReceipt,DetailingPaymentReadiness,type DetailingPaymentApi} from './detailing-payment';
import {handleDetailingFulfillmentCustomer,isDetailingFulfillmentPath,type DetailingFulfillmentCustomerApi} from './detailing-fulfillment-http';
import {DetailingFulfillmentTestPaymentError} from './detailing-fulfillment-test-payment';
import {DetailingReservationInput,DetailingRequestReceipt,DetailingHoldReceipt} from '@lumin/contracts';
import type {DetailingReservationApi} from './detailing-reservation';
import {DetailingAvailabilityQuery,DetailingAvailabilityReceipt} from '@lumin/contracts';
import type {DetailingAvailabilityReader} from './detailing-availability';
import type {DetailingFulfillmentPublisher} from './detailing-publication';
import {SaveDetailingDraft,DetailingDraft,PublishDetailingDraft,PublishDetailingDraftWithFulfillment,DetailingPublicationReceipt,DetailingFulfillmentPublicationReceipt,DetailingBookingFormWorkspace,DetailingQuoteInput} from '@lumin/contracts';
import {DetailingSessionResult,DetailingQuoteReceipt,type DetailingPublicationApi} from './detailing-publication';
import {CreateDetailingOffer,DetailingOfferReceipt,buildDetailingService} from '@lumin/contracts';
import {isDeepStrictEqual} from 'node:util';
import type {DetailingOfferCreator,DetailingOfferReader} from './detailing-catalog';
import {ConditionalCustomerFieldVersionHistory,type ConditionalCustomerFieldVersionHistoryReader} from './conditional-customer-field-version-history';
import {ConditionalCustomerFieldRollbackInput,ConditionalCustomerFieldRollbackReceipt,type ConditionalCustomerFieldRollback} from './conditional-customer-field-rollback';
import {ConditionalCustomerFieldRollbackReadReceipt,type ConditionalCustomerFieldRollbackReceiptReader} from './conditional-customer-field-rollback-receipt';
import {ConditionalCustomerFieldInstallHealth,type ConditionalCustomerFieldInstallHealthReader} from './conditional-customer-field-install-health';
import {ConditionalCustomerFieldPublicationReceipt,type ConditionalCustomerFieldPublicationReader} from './conditional-customer-field-publication-reader';
import type {BusinessProfileInitializer} from './existing-business-profile';
import {InitializeBusinessProfile} from '@lumin/contracts';
import {attachRequestId} from './request-id';
import {readReleaseMetadata,serveReleaseMetadata,type ReleaseEnvironment} from './release-metadata';
import {CustomerFieldRollbackReadReceipt,type CustomerFieldRollbackReceiptReader} from './customer-field-rollback-receipt';
import {CustomerFieldRollbackInput,CustomerFieldRollbackReceipt,type CustomerFieldRollback} from './customer-field-rollback';
import {CustomerFieldVersionHistory,type CustomerFieldVersionHistoryReader} from './customer-field-version-history';
import {CustomerFieldInstallHealth} from '@lumin/contracts';
import type {CustomerFieldInstallHealthReader} from './customer-field-install-health';
import {PaidInstallHealth} from '@lumin/contracts';
import {CustomerFieldPublicationReceipt,type CustomerFieldPublicationReader} from './customer-field-publication-reader';
import type {PaidInstallHealthReader} from './paid-install-health';
import {CreateOfferScheduling,OfferSchedulingReceipt,schedulingReceiptMatches} from '@lumin/contracts';
import type {OfferSchedulingCreator} from './owner-scheduling';
import {CreateDetailingScheduling,DetailingSchedulingReceipt,detailingSchedulingReceiptMatches} from '@lumin/contracts';
import type {DetailingSchedulingCreator} from './detailing-scheduling';
import {CreateSimpleOffer,SimpleOfferReceipt} from '@lumin/contracts';
import type {SimpleOfferCreator} from './owner-catalog';
import {BusinessProfile,BusinessImportWebsiteUrl,CreateBusinessImportDraft,CreateBusiness} from '@lumin/contracts';
import {OwnerSetupDiscovery,OwnerSetupRequest} from '@lumin/contracts';
import {verifyOwnerSetup,type OwnerSetupApi} from './owner-setup';
import {OperatingSettings, SaveOperatingSettings, ProviderSettingsRequest, ProviderSettingsState} from '@lumin/contracts';
import type {OperatingSettingsApi} from './operating-settings';
import type {ProviderSettingsApi} from './provider-settings';
import {ChangeProcessor,PaymentProcessors,isProcessorHandoff,StripeTestDetails} from '@lumin/contracts';
import type {createPaymentProcessors} from './payment-processors';
import {OwnerInventory, SaveOwnerInventory} from '@lumin/contracts';
import type {OwnerInventoryApi} from './owner-inventory';
import {OwnerMediaContent,OwnerMediaLibrary,OwnerMediaWrite,type OwnerMediaApi} from './owner-media';
import {JourneyStripeIntentRequest,type JourneyStripeHttp} from './journey-stripe-http';
import {CalendarCheck, CalendarDate, CalendarProof, OwnerCalendar, SaveOwnerCalendar} from '@lumin/contracts';
import type {OwnerCalendarApi} from './owner-calendar';
import {MovePreview,OwnerOperations,PreviewOwnerMove,SaveOwnerOperation} from '@lumin/contracts';
import type {OwnerOperationsApi} from './owner-operations';
import {JourneyDocument,JourneyValidation,OwnerJourney,SaveJourney,JourneySession,JourneySessionRequest,type OwnerJourneyApi} from '@lumin/workflow';
import type {BusinessCreator,BusinessProfileReader} from './business';
import {BusinessImportDraftDetails,BusinessImportDraftReceipt,SaveBusinessImportDraft,type BusinessImportDraftApi} from './business-import-drafts';
import {PaidRollbackInput,PaidRollbackReceipt,type PaidPublicationRollback} from './paid-publication-rollback';
import {PaidVersionHistory,type PaidVersionHistoryReader} from './paid-version-history-reader';
import {type PaidDraftListReader} from './paid-draft-list-reader';
import {PaidPublicationList,PaidPublicationReceipt,type PaidPublicationReader,type PaidPublicationListReader} from './paid-publication-reader';
import {type CustomerConfirmation,type CustomerMockPayment} from './customer-payment';
import {MockPaymentInput,MockPaymentReceipt,type MockPaymentWriter} from './mock-payment';
import {RentalMockPaymentInput,RentalMockPaymentReceipt,type RentalMockPaymentWriter} from './rental-mock-payment';
import {handleRentalHoldReference,isRentalHoldReferencePath,type RentalHoldReferenceApi} from './rental-hold-reference';
import {DraftInput,DraftReceipt,type DraftWriter} from './draft';
import { ConfirmationInput,ConfirmationReceipt,type BookingConfirmation } from './confirmation';
import { HoldInput,HoldReceipt,type ReservationWriter } from './reservation';
import type {CustomerHoldWriter} from './customer-hold';
import type {CustomerAvailabilityReader} from './customer-availability';
import {ASSISTANT_RATES,assistantReason,counter,handleAssistantRoute,isAssistantPath,signInLimit} from './assistant-http';
import type {AssistantService} from './assistant-service';
import { handleRosterRoute } from "./roster-http";
import { createServer,type IncomingMessage,type ServerResponse } from "node:http";
import {rateAddressReader} from './proxy-address';
import { createHash,randomBytes,randomUUID } from "node:crypto";
import { z } from "zod";
import type {createRuntimeApi} from './customer-runtime';
import {RuntimeProblem} from './runtime-configuration';
import {ChangeWebsite,WebsiteSession,WebsiteWorkspace,WebsiteOrigin,StyleProposal,type WebsiteApi} from '@lumin/workflow';
import { normalizeConfigurablePublication } from "@lumin/workflow";
import { ConditionalCustomerFieldRequestInput,SavePaidConditionalCustomerFieldDraft,CustomerFieldRequestInput,PublishPaidOption,PaidSimpleDraftList,Uuid,PublishPaidSimpleDraft,SavePaidCustomerFieldDraft,SavePaidSimpleDraft,PublishPaidSimple,SaveConfigurableDraft,postgresV2Strings,SaveDraft,PublishDraft,RequestInput,RpcResults,OwnerBookingCancelInput,type FlowRpc } from "./contracts";
import { FlowError,type FlowCode,type FlowRepository,type TenantProfileReader,type AvailabilityReader } from "./repository";
const statuses:Record<FlowCode,number>={ROSTER_NOT_INITIALIZED:409,ROSTER_TOO_LARGE:422,ROSTER_UNSUPPORTED_TIME:422,INVALID_REQUEST:400,UNAUTHENTICATED:401,FORBIDDEN:403,CONFLICT:409,NOT_AVAILABLE:404,UNSUPPORTED_CONFIG:422,INTERNAL_ERROR:500,RATE_LIMITED:429};
const DiscoverBusinessImportInput=z.object({
 idempotencyKey:SaveBusinessImportDraft.shape.idempotencyKey,
 websiteUrl:BusinessImportWebsiteUrl,
}).strict();
export interface FlowHttpOptions{
 /** The assistant of every business. Absent: its routes answer that it is not available here. */
 assistant?:AssistantService;
 notificationAuthoring?:boolean;
 notificationPlannerConfig?:NotificationPlannerConfigApi;
 bookingFormAnswers?:BookingFormAnswersReader;
 ownerBookings?:OwnerBookingsListReader;
 ownerBookingPeriodCounts?:OwnerBookingPeriodCountsReader;
 ownerBookingTestReceipt?:ReturnType<typeof createOwnerBookingTestReceiptReader>;
 ownerBookingTestInvoice?:Pick<ReturnType<typeof createOwnerBookingTestInvoiceRepository>,'inspect'|'issue'>;
 ownerBookingDetail?:OwnerBookingDetailReader;
 ownerBookingPaymentSummary?:OwnerBookingPaymentSummaryReader;
 ownerPaymentReviews?:OwnerPaymentReviewsReader;
 ownerPaymentAttention?:OwnerPaymentAttentionReader;
 ownerPaymentAttentionAcknowledger?:OwnerPaymentAttentionAcknowledger;
 ownerPaymentConnections?:OwnerPaymentConnectionsReader;
 ownerBookingCancel?:OwnerBookingCancelWriter;
 ownerServiceReschedule?:{
  discover:ReturnType<typeof createOwnerServiceSlotRescheduleDiscovery>;
  move:ReturnType<typeof createOwnerServiceSlotRescheduler>;
 };
 confirmationReceiptStatus?:ConfirmationReceiptStatusReader;
 confirmationReceiptHistory?:ConfirmationReceiptHistoryReader;
 detailingOfferCreate?:DetailingOfferCreator;
 detailingOfferRead?:DetailingOfferReader;
 releaseEnvironment?:ReleaseEnvironment;
 repository:FlowRepository;
 detailingPublication?:boolean;
 detailingPaymentApi?:DetailingPaymentApi;
 detailingFulfillmentCustomer?:DetailingFulfillmentCustomerApi;
 detailingReservationApi?:DetailingReservationApi;
 detailingAvailability?:DetailingAvailabilityReader;
 detailingPublicationApi?:DetailingPublicationApi;
 detailingFulfillmentOwner?:Pick<DetailingFulfillmentPublisher,'publishWithFulfillment'|'recoverWithFulfillment'>&Partial<Pick<DetailingFulfillmentPublisher,'workspace'>>;
 schedulingAuthoring?:boolean;
 offerSchedulingCreate?:OfferSchedulingCreator;
 detailingSchedulingCreate?:DetailingSchedulingCreator;
 catalogAuthoring?:boolean;
 simpleOfferCreate?:SimpleOfferCreator;
 businessOnboarding?:boolean;
 ownerSetup?:OwnerSetupApi;
 operatingSettings?:OperatingSettingsApi;
 providerSettings?:ProviderSettingsApi;
 paymentProcessors?:ReturnType<typeof createPaymentProcessors>;
 ownerInventory?:OwnerInventoryApi;
 ownerMedia?:OwnerMediaApi;
 journeyStripe?:JourneyStripeHttp;
 ownerCalendar?:OwnerCalendarApi;
 ownerOperations?:OwnerOperationsApi;
 ownerJourney?:OwnerJourneyApi;
 website?:WebsiteApi;
 booking?:ReturnType<typeof createRuntimeApi>;
 websiteDiscoveryStyle?:(url:string)=>Promise<StyleProposal>;
 ownerSetupDiscovery?:(websiteUrl:string)=>Promise<OwnerSetupDiscovery>;
 businessProfileInitialize?:BusinessProfileInitializer;
 businessCreate?:BusinessCreator;
 businessProfile?:BusinessProfileReader;
 businessImportDrafts?:BusinessImportDraftApi;
 businessImportDiscovery?:(websiteUrl:string)=>Promise<z.infer<typeof CreateBusinessImportDraft>>;
 businessImportOwnerProfile?:BusinessProfileReader;
 tenantProfile?:TenantProfileReader;
 availability?:AvailabilityReader;
 customerAvailability?:CustomerAvailabilityReader;
 customerHold?:CustomerHoldWriter;
 customerConfirmation?:CustomerConfirmation;
 customerMockPayment?:CustomerMockPayment;
 /** Explicit staging test-publication gate; owner identity remains required. */
 paidSimplePublication?:boolean;
 /** Versioned journey authoring only; off until a coherent release enables it. */
 paidJourneyHistory?:PaidJourneyHistoryReader;
 paidJourneyRollback?:PaidJourneyRollback;
 paidJourneyDrafts?:boolean;
 paidJourneyCustomerFieldDraftRead?:PaidJourneyCustomerFieldDraftReader;
 paidJourneyCustomerFieldDraftSave?:PaidJourneyCustomerFieldDraftWriter;
 paidJourneyCustomerFieldPublication?:ReturnType<typeof createPaidJourneyCustomerFieldPublicationOperations>;
 paidJourneyCustomerFieldPublicRead?:ReturnType<typeof createPaidJourneyCustomerFieldPublicReader>;
 paidJourneyCustomerFieldSessionIssue?:PaidJourneyCustomerFieldSessionIssuer;
 paidJourneyCustomerFieldSessionRead?:PaidJourneyCustomerFieldSessionReader;
 paidJourneyCustomerFieldAvailability?:PaidJourneyCustomerFieldAvailabilityReader;
 paidJourneyCustomerFieldHold?:PaidJourneyCustomerFieldHoldWriter;
 paidJourneyCustomerFieldMockPayment?:PaidJourneyCustomerFieldMockPaymentWriter;
 paidJourneyCustomerFieldPaymentStatus?:PaidJourneyCustomerFieldPaymentStatusReader;
 paidJourneyCustomerFieldPaymentRecovery?:PaidJourneyCustomerFieldPaymentRecoveryApi;
 /** Separate V8 publication/read capability. No customer session issuance. */
 paidJourneyPublication?:boolean;
 /** Dedicated V8 sessions only; no booking or financial capabilities. */
 paidJourneySessions?:boolean;
 paidJourneyAvailability?:PaidJourneyAvailabilityReader;
 paidJourneyHold?:PaidJourneyHoldWriter;
 paidJourneyHoldRead?:PaidJourneyHoldReader;
 paidJourneyMockPayment?:PaidJourneyMockPaymentWriter;
 paidPublication?:PaidPublicationReader;
 paidCustomerFieldPublication?:CustomerFieldPublicationReader;
 paidConditionalCustomerFieldPublication?:ConditionalCustomerFieldPublicationReader;
 paidPublications?:PaidPublicationListReader;
 paidDrafts?:PaidDraftListReader;
 paidVersionHistory?:PaidVersionHistoryReader;
 paidCustomerFieldVersionHistory?:CustomerFieldVersionHistoryReader;
 paidConditionalCustomerFieldVersionHistory?:ConditionalCustomerFieldVersionHistoryReader;
 paidInstallHealth?:PaidInstallHealthReader;
 customerFieldInstallHealth?:CustomerFieldInstallHealthReader;
 conditionalCustomerFieldInstallHealth?:ConditionalCustomerFieldInstallHealthReader;
 paidRollback?:PaidPublicationRollback;
 paidCustomerFieldRollback?:CustomerFieldRollback;
 paidConditionalCustomerFieldRollback?:ConditionalCustomerFieldRollback;
 paidCustomerFieldRollbackReceipt?:CustomerFieldRollbackReceiptReader;
 paidConditionalCustomerFieldRollbackReceipt?:ConditionalCustomerFieldRollbackReceiptReader;
 reservation?:ReservationWriter;
 confirmation?:BookingConfirmation;
 draft?:DraftWriter;
 mockPayment?:MockPaymentWriter;
 rentalMockPayment?:RentalMockPaymentWriter;
 rentalHoldReference?:RentalHoldReferenceApi;
 /** Fresh verified user identity only. SQL rechecks current tenant membership. */
 authenticateOwner?:(credential:string)=>Promise<string|null>;
 ownerOrigins:readonly string[];
 customerOrigins:readonly string[];
 now?:()=>number;
 /** When true, accept connections from non-loopback peers (a trusted platform
  *  proxy terminating TLS in front of the service, e.g. Render). Defaults to
  *  false so the local harness and integration tests stay loopback-only.
  *  The production entrypoint (src/main.ts) is the only caller that sets it. */
 trustProxy?:boolean;
 trustedProxyNetworks?:string;
}
function bearer(req:IncomingMessage){const h=req.headers.authorization;if(typeof h!=="string"||!/^Bearer [A-Za-z0-9._~-]{16,4096}$/.test(h))throw new FlowError("UNAUTHENTICATED");return h.slice(7);}
export const tokenHash=(token:string)=>createHash("sha256").update(token).digest("hex");
function send(res:ServerResponse,status:number,value:unknown){res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(JSON.stringify(value));}
function jsonBody(req:IncomingMessage,maxBytes=32768,plain=false):Promise<unknown>{
 const type=plain?/^text\/plain(?:;\s*charset=utf-8)?$/i:/^application\/json(?:;\s*charset=utf-8)?$/i;
 if(!type.test(req.headers["content-type"]??""))throw new FlowError("INVALID_REQUEST");
 return new Promise((resolve,reject)=>{let bytes=0;const chunks:Buffer[]=[];let failed=false;
  req.on("data",(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>maxBytes){if(!failed){failed=true;reject(new FlowError("INVALID_REQUEST"));}return;}if(!failed)chunks.push(chunk);});
  req.on("end",()=>{if(failed)return;try{resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));}catch{reject(new FlowError("INVALID_REQUEST"));}});
  req.on("error",()=>reject(new FlowError("INVALID_REQUEST")));req.on("aborted",()=>reject(new FlowError("INVALID_REQUEST")));
 });
}
/** Where a request really goes, with the dots resolved. Empty when it is no address at all. */
function pathOf(target="/"){try{return new URL(target,"http://127.0.0.1").pathname;}catch{return "";}}
function originHeader(req:IncomingMessage,allowed:readonly string[]){const value=req.headers.origin;if(typeof value!=="string"||!allowed.includes(value))throw new FlowError("FORBIDDEN");return value;}
function rawBody(req:IncomingMessage,maxBytes=65536):Promise<string>{
 return new Promise((resolve,reject)=>{let bytes=0;const chunks:Buffer[]=[];let failed=false;
  req.on("data",(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>maxBytes){if(!failed){failed=true;reject(new FlowError("INVALID_REQUEST"));}return;}if(!failed)chunks.push(chunk);});
  req.on("end",()=>{if(failed)return;resolve(Buffer.concat(chunks).toString("utf8"));});
  req.on("error",()=>reject(new FlowError("INVALID_REQUEST")));req.on("aborted",()=>reject(new FlowError("INVALID_REQUEST")));
 });
}
/** Local harness HTTP only. Production needs a separately reviewed TLS/auth composition. */
export function createFlowHttpServer(options:FlowHttpOptions){
 const releaseMetadata=readReleaseMetadata(options.releaseEnvironment??{});
 const ownerOrigins=[...options.ownerOrigins],customerOrigins=[...options.customerOrigins];
 const trustProxy=options.trustProxy===true;
 const rateAddress=rateAddressReader(trustProxy?options.trustedProxyNetworks:undefined);
 let nextSweep=0;
 const now=options.now??Date.now;const limits=new Map<string,{start:number;count:number}>();
 const discoveryLimits=new Map<string,{start:number;count:number}>();
 const countAssistant=counter(ASSISTANT_RATES.actor,now),countTurns=counter(ASSISTANT_RATES.turns,now),signIns=signInLimit(now);
 const server=createServer({maxHeaderSize:16384},async(req,res)=>{
  attachRequestId(req,res);
  try{
   const peer=req.socket.remoteAddress??"";if(!trustProxy&&!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(peer))throw new FlowError("FORBIDDEN");
   const address=rateAddress(peer,req.headers["x-forwarded-for"]);
   // A chat asks more often than any other screen. It is counted where its owner signs in, so it can never lock a customer out of checkout.
   // Decided by the path that the routes below see. As it was sent, `/api/assistant/../stripe-webhook` would pass as one of these.
   const assistantPath=isAssistantPath(pathOf(req.url));
   const instant=now();
   if(!assistantPath){
     if(instant>=nextSweep){
       nextSweep=instant+60000;
       for(const [key,entry] of limits)if(instant-entry.start>=60000)limits.delete(key);
     }
     let rate=limits.get(address);
     if(!rate||instant-rate.start>=60000){
       if(!rate&&limits.size>=50000)throw new FlowError("RATE_LIMITED");
       rate={start:instant,count:0};limits.set(address,rate);
     }
     if(++rate.count>120)throw new FlowError("RATE_LIMITED");
   }
   const url=new URL(req.url??"/","http://127.0.0.1");
   if(serveReleaseMetadata(req,res,url.pathname,releaseMetadata))return;
   if(url.pathname==="/health"&&req.method==="GET"){send(res,200,{ok:true,data:{mode:"LOCAL_HARNESS",providerConnections:false}});return;}
   const detailingFulfillment=isDetailingFulfillmentPath(url.pathname);
   // A site is authorized for its own preview only. Never add its origin to
   // the Checkout or Portal allowlist. No credentials or session token here.
   if(url.pathname==='/api/website-booking'){
    const origin=WebsiteOrigin.safeParse(req.headers.origin);
    if(!options.booking||!origin.success||req.headers.authorization!==undefined||req.headers.cookie!==undefined)
      throw new FlowError('FORBIDDEN');
    if(req.method!=='POST'||url.search)throw new FlowError('INVALID_REQUEST');
    const input=await jsonBody(req,16384,true);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Vary','Origin');
    try{
      const data=await options.booking.execute(origin.data,input);
      res.setHeader('Access-Control-Allow-Origin',origin.data);
      send(res,200,{ok:true,data});
    }catch(error){
      if(!(error instanceof RuntimeProblem))throw error;
      res.setHeader('Access-Control-Allow-Origin',origin.data);
      send(res,409,{ok:false,error:{code:error.code,field:error.field}});
    }
    return;
   }
   if(url.pathname==='/api/stripe-webhook'){
    if(!options.journeyStripe)throw new FlowError('FORBIDDEN');
    if(req.method!=='POST'||url.search||req.headers.origin!==undefined)throw new FlowError('INVALID_REQUEST');
    const payload=await rawBody(req,262144);
    const signature=typeof req.headers['stripe-signature']==='string'?req.headers['stripe-signature']:null;
    const data=await options.journeyStripe.webhook(payload,signature);
    send(res,200,{ok:true,data});return;
   }
   if(url.pathname==='/api/journey-stripe/intent'||url.pathname==='/api/journey-stripe/verify'||url.pathname==='/api/journey-stripe/confirm'){
    res.setHeader('Cache-Control','no-store');
    const origin=WebsiteOrigin.safeParse(req.headers.origin);
    if(!options.journeyStripe||!origin.success||req.headers.authorization!==undefined||req.headers.cookie!==undefined)
      throw new FlowError('FORBIDDEN');
    res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Origin',origin.data);
    if(req.method==='OPTIONS'){
     if(req.headers['access-control-request-method']!=='POST')throw new FlowError('FORBIDDEN');
     res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'60'});res.end();return;
    }
    if(req.method!=='POST'||url.search)throw new FlowError('INVALID_REQUEST');
    const input=JourneyStripeIntentRequest.parse(await jsonBody(req,2048));
    const data=url.pathname.endsWith('/intent')?await options.journeyStripe.createIntent(origin.data,input)
      :url.pathname.endsWith('/verify')?await options.journeyStripe.verify(origin.data,input)
      :await options.journeyStripe.confirm(origin.data,input);
    send(res,200,{ok:true,data});return;
   }
   if(url.pathname==='/api/website-session'){
    const origin=WebsiteOrigin.safeParse(req.headers.origin);
    if(!options.website||!origin.success||req.headers.authorization!==undefined||req.headers.cookie!==undefined)
      throw new FlowError('FORBIDDEN');
    if(req.method!=='POST'||url.search)throw new FlowError('INVALID_REQUEST');
    const {siteId}=z.strictObject({siteId:Uuid}).parse(await jsonBody(req,128,true));
    const result=WebsiteSession.safeParse(await options.website.session(origin.data,siteId));
    if(!result.success||result.data.siteId!==siteId||result.data.profile.origin!==origin.data)
      throw new FlowError('INTERNAL_ERROR');
    res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Origin',origin.data);
    send(res,200,{ok:true,data:result.data});return;
   }
   const rentalHoldReference=isRentalHoldReferencePath(url.pathname);
   const customer=url.pathname==='/api/journey-session'||detailingFulfillment||rentalHoldReference||url.pathname.startsWith('/api/public/paid-journey-customer-field-flow-sessions/')||url.pathname.startsWith('/api/public/paid-journey-customer-field-installations/')||url.pathname.startsWith('/api/paid-journey-flow-sessions/')||url.pathname.startsWith('/api/paid-journey-installations/')||url.pathname.startsWith("/api/detailing-installations/")||url.pathname.startsWith("/api/detailing-flow-sessions/")||url.pathname.startsWith("/api/installations/")||url.pathname.startsWith("/api/flow-sessions/");
   const origin=originHeader(req,customer?customerOrigins:ownerOrigins);
   res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin");
   if(req.method==="OPTIONS"){
    if(!["GET","POST"].includes(req.headers["access-control-request-method"]??""))throw new FlowError("FORBIDDEN");
    const requested=(req.headers["access-control-request-headers"]??"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
    if(requested.some(x=>!["content-type","authorization"].includes(x)))throw new FlowError("FORBIDDEN");
    res.writeHead(204,{"Access-Control-Allow-Methods":"GET, POST","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Max-Age":"60"});res.end();return;
   }
   const owner=async()=>{if(!options.authenticateOwner)throw new FlowError("UNAUTHENTICATED");let id:unknown;try{id=await options.authenticateOwner(bearer(req));}catch{throw new FlowError("UNAUTHENTICATED");}if(!Uuid.safeParse(id).success)throw new FlowError("UNAUTHENTICATED");return id as string;};
   const call=async(name:FlowRpc,params:readonly unknown[])=>{const value=await options.repository.call(name,params);try{return RpcResults[name].parse(value);}catch{throw new FlowError("INTERNAL_ERROR");}};
   if(customer){
    if(url.pathname==='/api/journey-session'){
     if(!options.ownerJourney)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST'||url.search||req.headers.authorization!==undefined)throw new FlowError('INVALID_REQUEST');
     const input=JourneySessionRequest.parse(await jsonBody(req,512));
     const result=JourneySession.safeParse(await options.ownerJourney.session(origin,input.installationId,input.token));
     if(!result.success||result.data.installationId!==input.installationId||(input.token&&input.token!==result.data.token))
       throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(rentalHoldReference){
     const data=await handleRentalHoldReference(options.rentalHoldReference,req,url,origin,()=>bearer(req),()=>jsonBody(req));
     if(req.method==='POST'&&'status' in data&&data.status==='unavailable'){
      send(res,409,{ok:false,code:'CONFLICT',outcome:'unavailable',installationId:data.installationId,versionId:data.versionId});return;
     }
     send(res,200,{ok:true,data});return;
    }
    if(detailingFulfillment){
     try{
      const data=await handleDetailingFulfillmentCustomer(options.detailingFulfillmentCustomer,req,url,origin,()=>bearer(req),()=>jsonBody(req));
      send(res,200,{ok:true,data});
     }catch(error){
      if(!(error instanceof DetailingFulfillmentTestPaymentError))throw error;
      send(res,statuses[error.code],{ok:false,code:error.code,delivery:error.delivery});
     }
     return;
    }
    const recoveryRoute = url.pathname.match(/^\/api\/public\/paid-journey-customer-field-installations\/([^/]+)\/payment-recovery$/);
    if (recoveryRoute) {
     const recovery = options.paidJourneyCustomerFieldPaymentRecovery;
     if (!recovery) throw new FlowError('UNSUPPORTED_CONFIG');
     if (req.method !== 'GET' && req.method !== 'POST') throw new FlowError('NOT_AVAILABLE');
     if (req.url?.includes('?')) throw new FlowError('INVALID_REQUEST');
     const installation = Uuid.parse(recoveryRoute[1]);
     if (installation !== installation.toLowerCase()) throw new FlowError('INVALID_REQUEST');
     const credential = bearer(req);
     if (req.method === 'POST') {
      if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(credential)) throw new FlowError('UNAUTHENTICATED');
      const {recoveryDigest} = PreparePaidJourneyCustomerFieldPaymentRecovery.parse(await jsonBody(req, 128));
      const prepared = PaidJourneyCustomerFieldPaymentRecoveryReceipt.safeParse(
       await recovery.prepare(tokenHash(credential), installation, origin, recoveryDigest),
      );
      if (!prepared.success || prepared.data.installationId !== installation ||
          !paidJourneyCustomerFieldSessionExpiryValid(prepared.data, now())) throw new FlowError('INTERNAL_ERROR');
      send(res, 200, {ok: true, data: prepared.data});
      return;
     }
     if (!PaidJourneyCustomerFieldRecoveryToken.safeParse(credential).success) throw new FlowError('UNAUTHENTICATED');
     if (req.headers['transfer-encoding'] !== undefined ||
         (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0')) throw new FlowError('INVALID_REQUEST');
     const readback = PaidJourneyCustomerFieldPaymentStatus.safeParse(await recovery.read(tokenHash(credential), installation, origin));
     if (!readback.success || (readback.data.status === 'confirmed' && readback.data.installationId !== installation)) {
      throw new FlowError('INTERNAL_ERROR');
     }
     send(res, 200, {ok: true, data: readback.data});
     return;
    }
    if(url.pathname==='/api/public/paid-journey-customer-field-flow-sessions/payment-status'){
     if(!options.paidJourneyCustomerFieldPaymentStatus)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?')||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);
     if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').length!==32||Buffer.from(token,'base64url').toString('base64url')!==token)throw new FlowError('UNAUTHENTICATED');
     const result=PaidJourneyCustomerFieldPaymentStatus.safeParse(await options.paidJourneyCustomerFieldPaymentStatus(tokenHash(token),origin));
     if(!result.success)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(url.pathname==='/api/public/paid-journey-customer-field-flow-sessions/mock-payment'){
     if(!options.paidJourneyCustomerFieldMockPayment)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);
     if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').length!==32||Buffer.from(token,'base64url').toString('base64url')!==token)throw new FlowError('UNAUTHENTICATED');
     z.object({}).strict().parse(await jsonBody(req));
     const result=PaidJourneyCustomerFieldMockPaymentReceipt.safeParse(await options.paidJourneyCustomerFieldMockPayment(tokenHash(token),origin));
     if(!result.success)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(url.pathname==='/api/public/paid-journey-customer-field-flow-sessions/hold'){
     if(!options.paidJourneyCustomerFieldHold)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);
     if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').length!==32||Buffer.from(token,'base64url').toString('base64url')!==token)throw new FlowError('UNAUTHENTICATED');
     const input=PaidJourneyCustomerFieldHoldInput.parse(await jsonBody(req));
     const result=PaidJourneyCustomerFieldHoldReceipt.safeParse(await options.paidJourneyCustomerFieldHold(tokenHash(token),origin,input));
     if(!result.success||result.data.slot.start!==input.requestedStart||Date.parse(result.data.slot.end)-Date.parse(result.data.slot.start)>1440*60000||Date.parse(result.data.expiresAt)<=now()||Date.parse(result.data.expiresAt)>now()+301000)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(url.pathname==='/api/public/paid-journey-customer-field-flow-sessions/availability'){
     if(!options.paidJourneyCustomerFieldAvailability)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')||[...url.searchParams.keys()].some(key=>key!=='from'&&key!=='to')||url.searchParams.getAll('from').length!==1||url.searchParams.getAll('to').length!==1)throw new FlowError('INVALID_REQUEST');
     const query=PaidJourneyCustomerFieldAvailabilityQuery.parse({from:url.searchParams.get('from'),to:url.searchParams.get('to')});
     const token=bearer(req);
     if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').length!==32||Buffer.from(token,'base64url').toString('base64url')!==token)throw new FlowError('UNAUTHENTICATED');
     const result=PaidJourneyCustomerFieldAvailabilityReceipt.safeParse(await options.paidJourneyCustomerFieldAvailability(tokenHash(token),origin,query));
     if(!result.success||result.data.slots.some(slot=>Date.parse(slot.start)<Date.parse(query.from)||Date.parse(slot.end)>Date.parse(query.to)))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(url.pathname==='/api/public/paid-journey-customer-field-flow-sessions/render'){
     if(!options.paidJourneyCustomerFieldSessionRead)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?')||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);
     if(!/^[A-Za-z0-9_-]{43}$/.test(token)||Buffer.from(token,'base64url').length!==32||Buffer.from(token,'base64url').toString('base64url')!==token)throw new FlowError('UNAUTHENTICATED');
     const result=PaidJourneyCustomerFieldSessionContext.safeParse(await options.paidJourneyCustomerFieldSessionRead(tokenHash(token),origin));
     if(!result.success||!paidJourneyCustomerFieldSessionExpiryValid(result.data,now()))throw new FlowError('INTERNAL_ERROR');
     // Internal tenant/flow/generation metadata is never part of the public receipt.
     send(res,200,{ok:true,data:{schemaVersion:2,installationId:result.data.installationId,expiresAt:result.data.expiresAt,render:result.data.render}});return;
    }
    const conditionalJourneySession=url.pathname.match(/^\/api\/public\/paid-journey-customer-field-installations\/([^/]+)\/sessions$/);
    if(conditionalJourneySession){
     if(!options.paidJourneyCustomerFieldSessionIssue)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?'))throw new FlowError('INVALID_REQUEST');
     const installation=Uuid.parse(conditionalJourneySession[1]);
     if(installation!==installation.toLowerCase())throw new FlowError('INVALID_REQUEST');
     z.object({}).strict().parse(await jsonBody(req));
     const sessionToken=randomBytes(32).toString('base64url');
     const result=PaidJourneyCustomerFieldSessionResult.safeParse(await options.paidJourneyCustomerFieldSessionIssue(installation,tokenHash(sessionToken),origin));
     if(!result.success||result.data.installationId!==installation||!paidJourneyCustomerFieldSessionExpiryValid(result.data,now()))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:{...result.data,sessionToken}});return;
    }
    const conditionalJourneyRender=url.pathname.match(/^\/api\/public\/paid-journey-customer-field-installations\/([^/]+)\/render$/);
    if(conditionalJourneyRender){
     if(!options.paidJourneyCustomerFieldPublicRead)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if(req.url?.includes('?')||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const installation=Uuid.parse(conditionalJourneyRender[1]);
     if(installation!==installation.toLowerCase())throw new FlowError('INVALID_REQUEST');
     const data=PaidJourneyCustomerFieldRender.safeParse(await options.paidJourneyCustomerFieldPublicRead(installation,origin));
     if(!data.success)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname==='/api/paid-journey-flow-sessions/mock-payment'){
     if(!options.paidJourneySessions||!options.paidJourneyMockPayment)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST'||[...url.searchParams].length)throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     z.object({}).strict().parse(await jsonBody(req));
     const result=PaidJourneyMockPaymentReceipt.safeParse(await options.paidJourneyMockPayment(tokenHash(token),origin));
     if(!result.success)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data:result.data});return;
    }
    if(url.pathname==='/api/paid-journey-flow-sessions/hold'&&req.method==='GET'&&options.paidJourneyHoldRead){
     if(!options.paidJourneySessions||!options.paidJourneyHoldRead)throw new FlowError('UNSUPPORTED_CONFIG');
     if([...url.searchParams].length||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     const output=PaidJourneyHoldReceipt.safeParse(await options.paidJourneyHoldRead(tokenHash(token),origin));
     if(!output.success||output.data.replayed!==true||Date.parse(output.data.expiresAt)<=now()||Date.parse(output.data.expiresAt)>now()+301000)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:output.data});return;
    }
    if(url.pathname==='/api/paid-journey-flow-sessions/hold'){
     if(!options.paidJourneySessions||!options.paidJourneyHold)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST'||[...url.searchParams].length)throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     const input=PaidJourneyHoldInput.parse(await jsonBody(req));
     const output=PaidJourneyHoldReceipt.safeParse(await options.paidJourneyHold(tokenHash(token),origin,input));
     if(!output.success||output.data.slot.start!==input.requestedStart||Date.parse(output.data.expiresAt)<=now()||Date.parse(output.data.expiresAt)>now()+5*60000+1000)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:output.data});return;
    }
    if(url.pathname==='/api/paid-journey-flow-sessions/availability'){
     if(!options.paidJourneySessions||!options.paidJourneyAvailability)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET'||[...url.searchParams.keys()].some(k=>k!=='from'&&k!=='to')||url.searchParams.getAll('from').length!==1||url.searchParams.getAll('to').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const query=PaidJourneyAvailabilityQuery.parse({from:url.searchParams.get('from'),to:url.searchParams.get('to')});
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     const result=PaidJourneyAvailabilityReceipt.safeParse(await options.paidJourneyAvailability(tokenHash(token),origin,query));
     if(!result.success||result.data.slots.some(s=>Date.parse(s.start)<Date.parse(query.from)||Date.parse(s.end)>Date.parse(query.to)))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    const journeySession=url.pathname.match(/^\/api\/paid-journey-installations\/([^/]+)\/sessions$/);
    if(journeySession){
     if(!options.paidJourneySessions)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
     if([...url.searchParams].length)throw new FlowError('INVALID_REQUEST');
     z.object({}).strict().parse(await jsonBody(req));const installation=Uuid.parse(journeySession[1]).toLowerCase(),sessionToken=randomBytes(32).toString('base64url');
     const data=RpcResults.issue_paid_journey_session.parse(await call('issue_paid_journey_session',[installation,tokenHash(sessionToken),origin]));
     if(data.installationId!==installation||!paidJourneySessionExpiryValid(data,now()))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:{schemaVersion:1,expiresAt:data.expiresAt,render:data.render,sessionToken}});return;
    }
    const journeyRender=url.pathname.match(/^\/api\/paid-journey-installations\/([^/]+)\/render$/);
    if(journeyRender){
     if(!options.paidJourneyPublication)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if([...url.searchParams].length||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const installation=Uuid.parse(journeyRender[1]).toLowerCase();
     const data=await call('get_paid_journey_render',[installation,origin]);
     send(res,200,{ok:true,data});return;
    }
    if(url.pathname==='/api/detailing-flow-sessions/availability'){
     if(!options.detailingPublication||!options.detailingAvailability)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET'||[...url.searchParams.keys()].some(k=>k!=='from'&&k!=='to')||url.searchParams.getAll('from').length!==1||url.searchParams.getAll('to').length!==1)throw new FlowError('INVALID_REQUEST');
     const query=DetailingAvailabilityQuery.parse({from:url.searchParams.get('from'),to:url.searchParams.get('to')});
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     const data=DetailingAvailabilityReceipt.safeParse(await options.detailingAvailability(tokenHash(token),origin,query));
     if(!data.success||data.data.slots.some(s=>Date.parse(s.start)<Date.parse(query.from)||Date.parse(s.end)>Date.parse(query.to)))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname==='/api/detailing-flow-sessions/payment-readiness'){
     if(!options.detailingPublication||!options.detailingPaymentApi)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='GET'||url.search||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     const data=DetailingPaymentReadiness.safeParse(await options.detailingPaymentApi.readiness(tokenHash(token),origin));if(!data.success)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data:data.data});return;
    }
    if(req.method==='POST'&&['/api/detailing-flow-sessions/mock-payment','/api/detailing-flow-sessions/confirm'].includes(url.pathname)){
     if(!options.detailingPublication||!options.detailingPaymentApi)throw new FlowError('UNSUPPORTED_CONFIG');
     if(url.search)throw new FlowError('INVALID_REQUEST');
     const origin=req.headers.origin;if(typeof origin!=='string'||!options.customerOrigins.includes(origin))throw new FlowError('FORBIDDEN');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     z.object({}).strict().parse(await jsonBody(req));
     const value=await (url.pathname.endsWith('/mock-payment')?options.detailingPaymentApi.mockPayment:options.detailingPaymentApi.confirm)(tokenHash(token),origin),data=DetailingPaymentReceipt.safeParse(value);if(!data.success)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname==='/api/detailing-flow-sessions/request'||url.pathname==='/api/detailing-flow-sessions/hold'){
     if(!options.detailingPublication||!options.detailingReservationApi)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST'||[...url.searchParams].length)throw new FlowError('INVALID_REQUEST');
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');
     if(url.pathname.endsWith('/request')){const body=DetailingReservationInput.parse(await jsonBody(req));const data=DetailingRequestReceipt.safeParse(await options.detailingReservationApi.request(tokenHash(token),origin,body));if(!data.success||data.data.slot.start!==body.requestedStart||data.data.selection.packageId!==body.selection.packageId||data.data.selection.vehicleId!==body.selection.vehicleId||data.data.selection.locationId!==body.selection.locationId||data.data.selection.addonIds.length!==body.selection.addonIds.length||data.data.selection.addonIds.some(id=>!body.selection.addonIds.includes(id)))throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data:data.data});return;}
     z.object({}).strict().parse(await jsonBody(req));const data=DetailingHoldReceipt.safeParse(await options.detailingReservationApi.hold(tokenHash(token),origin));if(!data.success)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname.startsWith('/api/detailing-')){
     if(!options.detailingPublication||!options.detailingPublicationApi)throw new FlowError('UNSUPPORTED_CONFIG');
     if(req.method!=='POST'||[...url.searchParams].length)throw new FlowError('INVALID_REQUEST');
     const installation=url.pathname.match(/^\/api\/detailing-installations\/([^/]+)\/sessions$/);
     if(installation){const id=Uuid.parse(installation[1]).toLowerCase();z.object({}).strict().parse(await jsonBody(req));const sessionToken=randomBytes(32).toString('base64url'),data=DetailingSessionResult.parse(await options.detailingPublicationApi.session(id,tokenHash(sessionToken),origin));send(res,200,{ok:true,data:{...data,sessionToken}});return;}
     if(url.pathname==='/api/detailing-flow-sessions/quote'){const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError('UNAUTHENTICATED');const body=DetailingQuoteInput.parse(await jsonBody(req)),data=DetailingQuoteReceipt.parse(await options.detailingPublicationApi.quote(tokenHash(token),origin,body));if(data.selection.packageId!==body.packageId||data.selection.vehicleId!==body.vehicleId||data.selection.locationId!==body.locationId||data.selection.addonIds.length!==body.addonIds.length||data.selection.addonIds.some(id=>!body.addonIds.includes(id)))throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data});return;}
     throw new FlowError('NOT_AVAILABLE');
    }
    if(url.pathname==="/api/flow-sessions/availability"){
     if(req.method!=="GET"||!options.customerAvailability)throw new FlowError("NOT_AVAILABLE");
     if([...url.searchParams.keys()].some(k=>k!=="from"&&k!=="to")||url.searchParams.getAll("from").length!==1||url.searchParams.getAll("to").length!==1)throw new FlowError("INVALID_REQUEST");
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError("UNAUTHENTICATED");
     const from=z.string().datetime({offset:true}).parse(url.searchParams.get("from"));
     const to=z.string().datetime({offset:true}).parse(url.searchParams.get("to"));
     const range=Date.parse(to)-Date.parse(from);if(!Number.isFinite(range)||range<=0||range>7*86400000)throw new FlowError("INVALID_REQUEST");
     const data=await options.customerAvailability(tokenHash(token),origin,new Date(from).toISOString(),new Date(to).toISOString());
     if(!data)throw new FlowError("NOT_AVAILABLE");
     send(res,200,{ok:true,data:{schemaVersion:1,...data}});return;
    }
    if([...url.searchParams].length||req.method!=="POST")throw new FlowError("INVALID_REQUEST");
    const match=url.pathname.match(/^\/api\/installations\/([^/]+)\/sessions$/);
    if(match){const id=Uuid.parse(match[1]);z.object({}).strict().parse(await jsonBody(req));
     const sessionToken=randomBytes(32).toString("base64url");const data=RpcResults.issue_flow_session.parse(await call("issue_flow_session",[id,tokenHash(sessionToken),origin]));send(res,200,{ok:true,data:{...data,sessionToken}});return;
    }
    if(url.pathname==="/api/flow-sessions/confirm"||url.pathname==="/api/flow-sessions/mock-payment"){
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError("UNAUTHENTICATED");
     z.object({}).strict().parse(await jsonBody(req));
     const mock=url.pathname.endsWith('/mock-payment');
     const writer=mock?options.customerMockPayment:options.customerConfirmation;
     if(!writer)throw new FlowError("UNSUPPORTED_CONFIG");
     const raw=await writer(tokenHash(token),origin);
     const data=mock?MockPaymentReceipt.parse(raw):ConfirmationReceipt.parse(raw);
     send(res,200,{ok:true,data:{schemaVersion:1,...data}});return;
    }
    if(url.pathname==="/api/flow-sessions/hold"){
     if(!options.customerHold)throw new FlowError("NOT_AVAILABLE");
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError("UNAUTHENTICATED");
     z.object({}).strict().parse(await jsonBody(req));
     const data=HoldReceipt.parse(await options.customerHold(tokenHash(token),origin));
     send(res,200,{ok:true,data:{schemaVersion:1,...data}});return;
    }
    if(url.pathname==="/api/flow-sessions/request"){
     const token=bearer(req);if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new FlowError("UNAUTHENTICATED");
     const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
     if(raw&&typeof raw==='object'&&Object.hasOwn(raw,'schemaVersion')){
      if((raw as {schemaVersion?:unknown}).schemaVersion===3){const body=ConditionalCustomerFieldRequestInput.parse(raw);const data=await call('submit_conditional_customer_field_request',[tokenHash(token),origin,body.idempotencyKey,body.customerAnswers,body.customer,body.requestedStart]);send(res,200,{ok:true,data});return;}
      const body=CustomerFieldRequestInput.parse(raw);const data=await call("submit_customer_field_request",[tokenHash(token),origin,body.idempotencyKey,body.customerAnswers,body.customer,body.requestedStart]);send(res,200,{ok:true,data});return;
     }
     const body=RequestInput.parse(raw);const data=await call("submit_flow_request",[tokenHash(token),origin,body.idempotencyKey,body.answers,body.customer,body.requestedStart]);send(res,200,{ok:true,data});return;
    }throw new FlowError("NOT_AVAILABLE");
   }
   if(assistantPath)signIns.count(address,req.headers.authorization);
   const actor=await owner();
   if(assistantPath){
    signIns.accept(req.headers.authorization);
    if(!options.assistant)throw new FlowError('UNSUPPORTED_CONFIG');
    countAssistant(actor);
    await handleAssistantRoute({req,res,url,actor,service:options.assistant,body:()=>jsonBody(req,({'/api/assistant/turns':350000,'/api/assistant/arrangement':65536} as Record<string,number>)[url.pathname]),countTurn:()=>countTurns(actor)});
    return;
   }
   if(url.pathname==='/api/owner-media'||url.pathname==='/api/owner-media/content'){
    const api=options.ownerMedia;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const content=url.pathname.endsWith('/content');
    if(content){
     if(req.method!=='GET'||url.searchParams.size!==2||!url.searchParams.has('tenantId')||!url.searchParams.has('assetId')||
        req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))
       throw new FlowError('INVALID_REQUEST');
     const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
     const assetId=Uuid.parse(url.searchParams.get('assetId')).toLowerCase();
     const data=OwnerMediaContent.safeParse(await api.content(actor,tenant,assetId));
     if(!data.success||data.data.tenantId!==tenant||data.data.assetId!==assetId)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(req.method!=='GET'&&req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    if(url.searchParams.size!==1||!url.searchParams.has('tenantId')||
       (req.method==='GET'&&(req.headers['transfer-encoding']!==undefined||
        (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))))
      throw new FlowError('INVALID_REQUEST');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const raw=req.method==='POST'?await jsonBody(req,2_200_000):undefined;
    const data=OwnerMediaLibrary.safeParse(raw===undefined?await api.read(actor,tenant):
      await api.write(actor,tenant,OwnerMediaWrite.parse(raw)));
    if(!data.success||data.data.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   if(url.pathname==='/api/website-adaptation'||url.pathname==='/api/website-adaptation/discover'){
    const api=options.website;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const reading=req.method==='GET',discover=url.pathname.endsWith('/discover');
    if(reading?(discover||url.searchParams.size!==2||req.headers['transfer-encoding']!==undefined||
       (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')):
       req.method!=='POST'||url.searchParams.size!==1)throw new FlowError('INVALID_REQUEST');
    const raw=reading?undefined:await jsonBody(req,16384);
    if(discover){
      if(!options.websiteDiscoveryStyle)throw new FlowError('UNSUPPORTED_CONFIG');
      const {serviceId,url:site}=z.strictObject({serviceId:Uuid,url:WebsiteOrigin}).parse(raw);
      const current=await api.read(actor,tenant,serviceId);
      if(current.tenantId!==tenant||current.serviceId!==serviceId)throw new FlowError('FORBIDDEN');
      const key='style:'+actor;
      let budget=discoveryLimits.get(key);
      if(!budget||instant-budget.start>=60000){budget={start:instant,count:0};discoveryLimits.set(key,budget);}
      if(++budget.count>6)throw new FlowError('RATE_LIMITED');
      const proposal=StyleProposal.safeParse(await options.websiteDiscoveryStyle(site));
      if(!proposal.success)throw new FlowError('NOT_AVAILABLE');
      send(res,200,{ok:true,data:{tenantId:tenant,serviceId,origin:site,proposal:proposal.data}});return;
    }
    const change=reading?null:ChangeWebsite.parse(raw);
    const serviceId=change?.serviceId??Uuid.parse(url.searchParams.get('serviceId')).toLowerCase();
    const result=WebsiteWorkspace.safeParse(change?await api.write(actor,tenant,change):await api.read(actor,tenant,serviceId));
    if(!result.success||result.data.tenantId!==tenant||result.data.serviceId!==serviceId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/owner-journey'||url.pathname==='/api/owner-journey/validate'){
    const api=options.ownerJourney;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const reading=req.method==='GET',validating=url.pathname.endsWith('/validate');
    if(reading?(validating||url.searchParams.size!==2||req.headers['transfer-encoding']!==undefined||
        (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')):
        req.method!=='POST'||url.searchParams.size!==1)throw new FlowError('INVALID_REQUEST');
    const raw=reading?undefined:await jsonBody(req,65536);
    if(!reading&&!postgresV2Strings(raw))throw new FlowError('INVALID_REQUEST');
    if(validating){
     const document=JourneyDocument.parse(raw);
     const validation=JourneyValidation.safeParse(await api.validate(actor,tenant,document));
     if(!validation.success||validation.data.tenantId!==tenant||validation.data.serviceId!==document.serviceId)
       throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:validation.data});return;
    }
    const change=reading?null:SaveJourney.parse(raw);
    const serviceId=change?.serviceId??Uuid.parse(url.searchParams.get('serviceId')).toLowerCase();
    const result=OwnerJourney.safeParse(change?await api.write(actor,tenant,change):await api.read(actor,tenant,serviceId));
    if(!result.success||result.data.tenantId!==tenant||result.data.serviceId!==serviceId||
       !customerOrigins.includes(result.data.checkoutOrigin))throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/owner-operations'||url.pathname==='/api/owner-operations/preview'){
    const api=options.ownerOperations;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const key=req.method==='GET'&&url.searchParams.has('receipt')?Uuid.parse(url.searchParams.get('receipt')):undefined;
    if(url.searchParams.size!==(key?2:1)||(req.method!=='GET'&&req.method!=='POST')||
       (req.method==='GET'&&(req.headers['transfer-encoding']!==undefined||
        (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))))
      throw new FlowError('INVALID_REQUEST');
    const body=req.method==='POST'?await jsonBody(req,8192):undefined;
    if(body!==undefined&&!postgresV2Strings(body))throw new FlowError('INVALID_REQUEST');
    if(url.pathname.endsWith('/preview')){
     const input=PreviewOwnerMove.parse(body);
     const preview=MovePreview.safeParse(await api.preview(actor,tenant,input));
     if(!preview.success||preview.data.tenantId!==tenant||preview.data.bookingId!==input.bookingId||
       preview.data.revision!==input.revision)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:preview.data});return;
    }
    const data=OwnerOperations.safeParse(req.method==='GET'?await api.read(actor,tenant,key):
      await api.write(actor,tenant,SaveOwnerOperation.parse(body)));
    if(!data.success||data.data.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   if(url.pathname==='/api/owner-calendar'||url.pathname==='/api/owner-calendar/check'){
    const api=options.ownerCalendar;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    if(url.pathname.endsWith('/check')){
     if(req.method!=='POST'||url.searchParams.size!==1)throw new FlowError('INVALID_REQUEST');
     const check=CalendarCheck.parse(await jsonBody(req,2048));
     const proof=CalendarProof.safeParse(await api.check(actor,tenant,check));
     if(!proof.success||proof.data.tenantId!==tenant||proof.data.serviceId!==check.serviceId||
        Date.parse(proof.data.start)!==Date.parse(check.start)||proof.data.quantity!==check.quantity||proof.data.periods!==check.periods||
        (check.resourceId&&proof.data.options.some(o=>o.resourceId!==check.resourceId)))
       throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:proof.data});return;
    }
    const date=url.searchParams.has('date')?CalendarDate.parse(url.searchParams.get('date')):null;
    const days=url.searchParams.get('days');
    if((days!=='1'&&days!=='7')||url.searchParams.size!==(date?3:2)||
        (req.method!=='POST'&&req.method!=='GET')||
        (req.method==='GET'&&(req.headers['transfer-encoding']!==undefined||
          (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))))
      throw new FlowError('INVALID_REQUEST');
    const span=days==='7'?7:1;
    const raw=req.method==='POST'?await jsonBody(req,32768):undefined;
    if(raw!==undefined&&!postgresV2Strings(raw))throw new FlowError('INVALID_REQUEST');
    const result=OwnerCalendar.safeParse(raw===undefined?await api.read(actor,tenant,date,span):
      await api.write(actor,tenant,SaveOwnerCalendar.parse(raw),date,span));
    if(!result.success||result.data.tenantId!==tenant||(date&&result.data.date!==date)||result.data.days!==span)
      throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/payment-test-details'){
    res.setHeader('Cache-Control','private, no-store');
    if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
    const input=url.searchParams.get('revision');
    if(url.searchParams.size!==2||!input||!/^[1-9]\d{0,15}$/.test(input)||!Number.isSafeInteger(Number(input))||
      req.headers['transfer-encoding']!==undefined||Number(req.headers['content-length']??0)!==0)
      throw new FlowError('INVALID_REQUEST');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const read=options.paymentProcessors?.testDetails;
    if(!read)throw new FlowError('UNSUPPORTED_CONFIG');
    const details=StripeTestDetails.safeParse(await read(actor,tenant,Number(input)));
    if(!details.success||details.data.tenantId!==tenant||details.data.revision!==Number(input)||
       Math.abs(Date.now()-Date.parse(details.data.observedAt))>60000)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:details.data});return;
   }
   if(url.pathname==='/api/operating-settings'||url.pathname==='/api/provider-settings'||url.pathname==='/api/owner-inventory'||url.pathname==='/api/payment-processors'){
    if(req.method!=='GET'&&req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    if(url.searchParams.size!==1||!url.searchParams.has('tenantId')||
       (req.method==='GET'&&(req.headers['transfer-encoding']!==undefined||
        (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))))
      throw new FlowError('INVALID_REQUEST');
    const tenant=Uuid.parse(url.searchParams.get('tenantId')).toLowerCase();
    const inventory=url.pathname==='/api/owner-inventory';
    const raw=req.method==='POST'?await jsonBody(req,inventory?262144:8192):undefined;
    if(raw!==undefined&&!postgresV2Strings(raw))throw new FlowError('INVALID_REQUEST');
    if(inventory){
     const api=options.ownerInventory;
     if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
     const data=OwnerInventory.safeParse(raw===undefined?await api.read(actor,tenant):
       await api.write(actor,tenant,SaveOwnerInventory.parse(raw)));
     if(!data.success||data.data.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname==='/api/operating-settings'){
     const api=options.operatingSettings;
     if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
     const data=OperatingSettings.safeParse(raw===undefined?await api.read(actor,tenant):
       await api.write(actor,tenant,SaveOperatingSettings.parse(raw)));
     if(!data.success||data.data.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(url.pathname==='/api/payment-processors'){
     const api=options.paymentProcessors;
     if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
     const request=raw===undefined?undefined:ChangeProcessor.parse(raw);
     const receipt=PaymentProcessors.safeParse(request?await api.write(actor,tenant,request):await api.read(actor,tenant));
     if(!receipt.success||receipt.data.tenantId!==tenant)throw new FlowError('INTERNAL_ERROR');
     const link=receipt.data.authorizationUrl;
     if(request?.action==='begin'?(!link||!isProcessorHandoff(request.id,link)):link!==undefined)
       throw new FlowError('INTERNAL_ERROR');
     res.setHeader('Cache-Control','no-store');
     send(res,200,{ok:true,data:receipt.data});return;
    }
    const api=options.providerSettings;
    if(!api)throw new FlowError('UNSUPPORTED_CONFIG');
    const request=raw===undefined?undefined:ProviderSettingsRequest.parse(raw);
    const data=ProviderSettingsState.safeParse(request?await api.write(actor,tenant,request):await api.read(actor,tenant));
    if(!data.success||data.data.tenantId!==tenant||
       (data.data.intent&&(request?.action!=='begin'||data.data.intent.provider!==request.provider)))
      throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   if(url.pathname==='/api/owner-setup'||url.pathname==='/api/owner-setup/discover'){
    if(!options.businessOnboarding||!options.ownerSetup)throw new FlowError('UNSUPPORTED_CONFIG');
    if(url.search)throw new FlowError('INVALID_REQUEST');
    const setup=options.ownerSetup;
    if(url.pathname.endsWith('/discover')){
     if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
     if(!options.ownerSetupDiscovery)throw new FlowError('UNSUPPORTED_CONFIG');
     const {websiteUrl}=DiscoverBusinessImportInput.pick({websiteUrl:true}).strict().parse(await jsonBody(req));
     if(new URL(websiteUrl).port||websiteUrl.includes('?'))throw new FlowError('INVALID_REQUEST');
     const key=actor.toLowerCase()+'|first-business';
     let rate=discoveryLimits.get(key);
     if(!rate||instant-rate.start>=60000){rate={start:instant,count:0};discoveryLimits.set(key,rate);}
     if(++rate.count>5)throw new FlowError('RATE_LIMITED');
     // The database refuses members without a setup document. A completed
     // document is available for readback only, never for pre-tenant discovery.
     if(verifyOwnerSetup(await setup.read(actor),null,true).profile)throw new FlowError('FORBIDDEN');
     const result=OwnerSetupDiscovery.safeParse(await options.ownerSetupDiscovery(websiteUrl));
     if(!result.success||result.data.websiteUrl!==websiteUrl||
       result.data.facts.some(f=>f.status!=='proposed'&&f.status!=='ambiguous'))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(req.method!=='GET'&&req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    if(req.method==='GET'&&(req.headers['transfer-encoding']!==undefined||
      (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')))throw new FlowError('INVALID_REQUEST');
    const body=req.method==='POST'?OwnerSetupRequest.parse(await jsonBody(req)):null;
    if(body&&!postgresV2Strings(body))throw new FlowError('INVALID_REQUEST');
    const state=body?await setup.write(actor,body):await setup.read(actor);
    send(res,200,{ok:true,data:verifyOwnerSetup(state,body,!!options.ownerSetupDiscovery)});return;
   }
   if(url.pathname==="/api/businesses"){
    if(!options.businessOnboarding||!options.businessCreate)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    if([...url.searchParams].length)throw new FlowError("INVALID_REQUEST");
    const body=CreateBusiness.parse(await jsonBody(req)),result=BusinessProfile.safeParse(await options.businessCreate(actor,body));
    if(!result.success||result.data.businessType!==body.businessType)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   const allowed=url.pathname==="/api/payment-attention"?["tenantId","limit","cursor"]:url.pathname==="/api/availability"?["tenantId","serviceId","from","to"]:url.pathname==="/api/bookings"?["tenantId","limit","before"]:url.pathname==="/api/payment-reviews"?["tenantId","limit","before","status"]:['/api/confirmation-receipts','/api/confirmation-receipt-history','/api/booking-form-answers','/api/bookings/detail','/api/bookings/payment-summary','/api/bookings/test-receipt','/api/bookings/test-invoice'].includes(url.pathname)?['tenantId','bookingId']:url.pathname==='/api/business-import-drafts'&&req.method==='GET'?['tenantId','draftId']:url.pathname==='/api/detailing-booking-form-workspace'?['tenantId','cursor','flowId']:url.pathname==='/api/bookings/reschedule'&&req.method==='GET'?['tenantId','bookingId','from','to']:["tenantId"];
   if([...url.searchParams.keys()].some(k=>!allowed.includes(k))||url.searchParams.getAll("tenantId").length!==1)throw new FlowError("INVALID_REQUEST");
   const tenant=Uuid.parse(url.searchParams.get("tenantId"));
   if(url.pathname==='/api/business-import-discovery'){
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    if(!options.businessImportDiscovery||!options.businessImportDrafts||!options.businessImportOwnerProfile)throw new FlowError('UNSUPPORTED_CONFIG');
    const body=DiscoverBusinessImportInput.parse(await jsonBody(req));
    // The existing owner-only RPC checks active tenant and BUSINESS_OWNER before fetch.
    const rawProfile=await options.businessImportOwnerProfile(actor,tenant);
    if(!rawProfile)throw new FlowError('FORBIDDEN');
    const profile=BusinessProfile.safeParse(rawProfile);
    if(!profile.success||profile.data.tenantId!==tenant.toLowerCase())throw new FlowError('INTERNAL_ERROR');
    const key=`${actor}|${tenant}`;const instant=now();
    let rate=discoveryLimits.get(key);
    if(!rate||instant-rate.start>=60000){rate={start:instant,count:0};discoveryLimits.set(key,rate);}
    if(++rate.count>5)throw new FlowError('RATE_LIMITED');
    const discovered=CreateBusinessImportDraft.safeParse(await options.businessImportDiscovery(body.websiteUrl));
    if(!discovered.success||discovered.data.websiteUrl!==body.websiteUrl)throw new FlowError('INTERNAL_ERROR');
    const receipt=BusinessImportDraftReceipt.safeParse(await options.businessImportDrafts.save(actor,tenant,{idempotencyKey:body.idempotencyKey,draft:discovered.data}));
    if(!receipt.success||receipt.data.tenantId!==tenant.toLowerCase()||receipt.data.candidateCount!==discovered.data.candidates.length)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:receipt.data});return;
   }
   if(url.pathname==='/api/business-import-drafts'){
    if(!options.businessImportDrafts)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method==='POST'){
     // Covers the 100-candidate UTF-8 contract envelope while remaining bounded.
     const body=SaveBusinessImportDraft.parse(await jsonBody(req,3*1024*1024));
     const receipt=BusinessImportDraftReceipt.safeParse(await options.businessImportDrafts.save(actor,tenant,body));
     if(!receipt.success||receipt.data.tenantId!==tenant.toLowerCase()||receipt.data.candidateCount!==body.draft.candidates.length)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:receipt.data});return;
    }
    if(req.method==='GET'){
     if(url.searchParams.getAll('draftId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const draftId=Uuid.parse(url.searchParams.get('draftId'));
     const receipt=BusinessImportDraftDetails.safeParse(await options.businessImportDrafts.read(actor,tenant,draftId));
     if(!receipt.success||receipt.data.tenantId!==tenant.toLowerCase()||receipt.data.draftId!==draftId.toLowerCase())throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:receipt.data});return;
    }
    throw new FlowError('NOT_AVAILABLE');
   }
   const journeyFieldPublication=url.pathname.match(/^\/api\/paid-journey-customer-field-flows\/([^/]+)\/(publish|publication)$/);
   if(journeyFieldPublication){
    if(!options.paidJourneyDrafts||!options.paidJourneyCustomerFieldPublication)throw new FlowError('UNSUPPORTED_CONFIG');
    const flow=Uuid.parse(journeyFieldPublication[1]).toLowerCase(),targetTenant=tenant.toLowerCase(),operations=options.paidJourneyCustomerFieldPublication;
    if(journeyFieldPublication[2]==='publication'){
     if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const data=PaidJourneyCustomerFieldOwnerPublication.safeParse(await operations.read(actor,targetTenant,flow));
     if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow||data.data.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const input=PublishPaidJourneyCustomerFieldDraft.parse(await jsonBody(req));
    if(input.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError('FORBIDDEN');
    const version=randomUUID(),installation=randomUUID(),data=PaidJourneyCustomerFieldPublicationReceipt.safeParse(await operations.publish(actor,targetTenant,flow,input,version,installation));
    if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow||data.data.draftRevision!==input.expectedDraftRevision||!data.data.replayed&&(data.data.versionId!==version||data.data.installationId!==installation))throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   const journeyFieldDraft=url.pathname.match(/^\/api\/paid-journey-customer-field-flows\/([^/]+)\/draft$/);
   if(journeyFieldDraft){
    if(!options.paidJourneyDrafts||!options.paidJourneyCustomerFieldDraftRead||!options.paidJourneyCustomerFieldDraftSave)throw new FlowError('UNSUPPORTED_CONFIG');
    const flow=Uuid.parse(journeyFieldDraft[1]).toLowerCase(),targetTenant=tenant.toLowerCase();
    if(req.method==='GET'){
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const data=PaidJourneyCustomerFieldDraft.safeParse(await options.paidJourneyCustomerFieldDraftRead(actor,targetTenant,flow));
     if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:data.data});return;
    }
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const body=SavePaidJourneyCustomerFieldDraft.parse(await jsonBody(req)),data=PaidJourneyCustomerFieldDraftReceipt.safeParse(await options.paidJourneyCustomerFieldDraftSave(actor,targetTenant,flow,body));
    if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow||data.data.revision!==body.expectedRevision+1)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   const journeyHistory=url.pathname.match(/^\/api\/paid-journey-flows\/([^/]+)\/versions$/);
   if(journeyHistory){
    if(!options.paidJourneyPublication||!options.paidJourneyHistory)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
    if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const flow=Uuid.parse(journeyHistory[1]).toLowerCase(),targetTenant=tenant.toLowerCase();
    const data=PaidJourneyHistory.safeParse(await options.paidJourneyHistory(actor,targetTenant,flow));
    if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   const journeyRollback=url.pathname.match(/^\/api\/paid-journey-flows\/([^/]+)\/rollback$/);
   if(journeyRollback){
    if(!options.paidJourneyPublication||!options.paidJourneyRollback)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const flow=Uuid.parse(journeyRollback[1]).toLowerCase(),targetTenant=tenant.toLowerCase(),body=PaidJourneyRollbackInput.parse(await jsonBody(req));
    const data=PaidJourneyRollbackReceipt.safeParse(await options.paidJourneyRollback(actor,targetTenant,flow,body));
    if(!data.success||data.data.tenantId!==targetTenant||data.data.flowId!==flow||data.data.versionId!==body.targetVersionId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:data.data});return;
   }
   const journeyOwnerPublication=url.pathname.match(/^\/api\/paid-journey-flows\/([^/]+)\/publication$/);
   if(journeyOwnerPublication){
    if(!options.paidJourneyPublication)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
    if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const flow=Uuid.parse(journeyOwnerPublication[1]).toLowerCase(),data=RpcResults.get_paid_journey_owner_publication.parse(await call('get_paid_journey_owner_publication',[actor,tenant.toLowerCase(),flow]));
    if(data.tenantId!==tenant.toLowerCase()||data.flowId!==flow||data.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data});return;
   }

   if(url.pathname==='/api/bookings/dashboard-counts'){
    if(!options.ownerBookingPeriodCounts)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase();
    const counts=OwnerBookingPeriodCounts.safeParse(await options.ownerBookingPeriodCounts(actor,tenantId));
    if(!counts.success||counts.data.tenantId!==tenantId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:counts.data});return;
   }
   if(url.pathname==='/api/bookings/payment-summary'){
    if(!options.ownerBookingPaymentSummary)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const result=OwnerBookingPaymentSummary.safeParse(await options.ownerBookingPaymentSummary(actor,tenantId,bookingId));
    if(!result.success||result.data.tenantId!==tenantId||result.data.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/bookings/test-invoice'){
    const operations=options.ownerBookingTestInvoice;
    if(!operations)throw new FlowError('UNSUPPORTED_CONFIG');
    if((req.method!=='GET'&&req.method!=='POST')||url.searchParams.getAll('bookingId').length!==1)throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    if(req.method==='GET'){
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    }else{
     z.object({}).strict().parse(await jsonBody(req,128));
    }
    const result=BookingTestInvoiceView.safeParse(await (req.method==='GET'
     ?operations.inspect(actor,tenantId,bookingId):operations.issue(actor,tenantId,bookingId)));
    if(!result.success||(req.method==='POST'&&result.data.status==='eligible'))throw new FlowError('INTERNAL_ERROR');
    const scope=result.data.status==='issued'?result.data.invoice:result.data;
    if(scope.tenantId!==tenantId||scope.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/bookings/test-receipt'){
    if(!options.ownerBookingTestReceipt)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const receipt=await options.ownerBookingTestReceipt(actor,tenantId,bookingId);
    if(receipt.tenantId!==tenantId||receipt.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    if(receipt.status==='unavailable')throw new FlowError('NOT_AVAILABLE');
    const filename='booking-test-receipt-'+bookingId+'.txt';
    const size=Buffer.byteLength(receipt.content,'utf8');
    if(receipt.filename!==filename||receipt.contentType!=='text/plain; charset=utf-8'||size===0||size>96*1024)throw new FlowError('INTERNAL_ERROR');
    res.writeHead(200,{
     'Content-Type':receipt.contentType,'Content-Disposition':'attachment; filename="'+filename+'"',
     'Content-Length':size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
     'Access-Control-Expose-Headers':'Content-Disposition',
    });
    res.end(receipt.content);return;
   }
   if(url.pathname==='/api/booking-form-answers'){
    if(!options.bookingFormAnswers)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const result=OwnerBookingFormAnswers.safeParse(await options.bookingFormAnswers(actor,tenantId,bookingId));
    if(!result.success||result.data.tenantId!==tenantId||result.data.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/bookings'){
    if(!options.ownerBookings)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    if(url.searchParams.getAll('limit').length>1||url.searchParams.getAll('before').length>1)throw new FlowError('INVALID_REQUEST');
    const limitRaw=url.searchParams.get('limit'),limit=limitRaw===null?25:Number(limitRaw);
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new FlowError('INVALID_REQUEST');
    const before=url.searchParams.get('before');
    if(before!==null&&!Number.isFinite(Date.parse(before)))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase();
    const result=OwnerBookingsList.safeParse(await options.ownerBookings(actor,tenantId,{limit,before}));
    if(!result.success||result.data.tenantId!==tenantId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   const acknowledgment=url.pathname.match(/^\/api\/payment-attention\/([^/]+)\/acknowledgment$/);
   if(acknowledgment){
    if(!options.ownerPaymentAttentionAcknowledger)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const receipt=Uuid.parse(acknowledgment[1]).toLowerCase(),tenantId=tenant.toLowerCase();
    z.object({}).strict().parse(await jsonBody(req));
    const result=OwnerPaymentAttentionAcknowledgment.safeParse(await options.ownerPaymentAttentionAcknowledger(actor,tenantId,receipt));
    if(!result.success||result.data.tenantId!==tenantId||result.data.receiptId!==receipt)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/payment-attention'){
    if(!options.ownerPaymentAttention)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    if(url.searchParams.getAll('limit').length>1||url.searchParams.getAll('cursor').length>1)throw new FlowError('INVALID_REQUEST');
    const raw=url.searchParams.get('limit');if(raw!==null&&!/^[1-9][0-9]{0,2}$/.test(raw))throw new FlowError('INVALID_REQUEST');
    const limit=raw===null?25:Number(raw),cursor=url.searchParams.get('cursor');
    if(limit>100||cursor!==null&&!AttentionCursor.safeParse(cursor).success)throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),result=OwnerPaymentAttention.safeParse(await options.ownerPaymentAttention(actor,tenantId,{limit,cursor}));
    if(!result.success||result.data.tenantId!==tenantId||result.data.items.length>limit)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/payment-reviews'){
    if(!options.ownerPaymentReviews)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    if(url.searchParams.getAll('limit').length>1||url.searchParams.getAll('before').length>1||url.searchParams.getAll('status').length>1)throw new FlowError('INVALID_REQUEST');
    const limitRaw=url.searchParams.get('limit'),limit=limitRaw===null?25:Number(limitRaw);
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new FlowError('INVALID_REQUEST');
    const before=url.searchParams.get('before');
    if(before!==null&&!Number.isFinite(Date.parse(before)))throw new FlowError('INVALID_REQUEST');
    // Default to the open queue: the operational question is what is parked now.
    const status=url.searchParams.get('status');
    if(status!==null&&status!=='open'&&status!=='all')throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase();
    const result=OwnerPaymentReviews.safeParse(await options.ownerPaymentReviews(actor,tenantId,{limit,before,openOnly:status!=='all'}));
    if(!result.success||result.data.tenantId!==tenantId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/payment-connections'){
    if(!options.ownerPaymentConnections)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    // tenantId only -- no limit, no cursor. 0006 holds unique (tenant_id,
    // provider), so a tenant has at most a handful of rows and paging it would
    // be a parameter surface for nothing. The global allowlist's ["tenantId"]
    // fallback already refuses every other query parameter.
    const tenantId=tenant.toLowerCase();
    const result=OwnerPaymentConnections.safeParse(await options.ownerPaymentConnections(actor,tenantId));
    if(!result.success||result.data.tenantId!==tenantId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/bookings/reschedule'){
    const operation=options.ownerServiceReschedule;
    if(!operation)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenantId=tenant.toLowerCase();
    if(req.method==='GET'){
     if(['bookingId','from','to'].some(key=>url.searchParams.getAll(key).length!==1)||
        req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const query=OwnerServiceSlotRescheduleDiscoveryQuery.parse({
      bookingId:url.searchParams.get('bookingId'),from:url.searchParams.get('from'),to:url.searchParams.get('to'),
     });
     const result=OwnerServiceSlotRescheduleDiscoveryReceipt.safeParse(await operation.discover(actor,tenantId,query));
     if(!result.success||!ownerServiceRescheduleReadMatches(result.data,tenantId,query))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    if(req.method==='POST'){
     const body=OwnerServiceSlotReschedule.parse(await jsonBody(req));
     const receipt=OwnerServiceSlotRescheduleReceipt.safeParse(await operation.move(actor,tenantId,body));
     if(!receipt.success||!ownerServiceRescheduleMoveMatches(receipt.data,tenantId,body))throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:receipt.data});return;
    }
    throw new FlowError('NOT_AVAILABLE');
   }
   if(url.pathname==='/api/bookings/cancel'){
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const body=OwnerBookingCancelInput.parse(await jsonBody(req));
    if(!options.ownerBookingCancel)throw new FlowError('UNSUPPORTED_CONFIG');
    const tenantId=tenant.toLowerCase(),bookingId=body.bookingId.toLowerCase();
    const receipt=OwnerBookingCancelReceipt.safeParse(await options.ownerBookingCancel(actor,tenantId,bookingId,body.expectedState));
    if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.bookingId!==bookingId||receipt.data.refundIssued!==false)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:{schemaVersion:1,...receipt.data}});return;
   }
   if(url.pathname==='/api/bookings/detail'){
    if(!options.ownerBookingDetail)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const cancellationEnabled=typeof options.ownerBookingCancel==='function';
    const result=OwnerBookingDetail.safeParse(await options.ownerBookingDetail(actor,tenantId,bookingId,cancellationEnabled));
    if(!result.success||result.data.tenantId!==tenantId||result.data.bookingId!==bookingId||result.data.booking.id!==bookingId)throw new FlowError('INTERNAL_ERROR');
    const {cancellation,...detail}=result.data;
    const canOfferCancellation=cancellationEnabled&&cancellation?.expectedState===detail.booking.state;
    send(res,200,{ok:true,data:{...detail,...(canOfferCancellation?{cancellation}:{})}});return;
   }
   if(url.pathname==='/api/confirmation-receipt-history'){
    if(!options.notificationAuthoring||!options.confirmationReceiptHistory)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const result=ConfirmationReceiptHistory.safeParse(await options.confirmationReceiptHistory(actor,tenantId,bookingId));
    if(!result.success||result.data.tenantId!==tenantId||result.data.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/confirmation-receipts'){
    if(!options.notificationAuthoring||!options.confirmationReceiptStatus)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'||url.searchParams.getAll('bookingId').length!==1||req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase(),bookingId=Uuid.parse(url.searchParams.get('bookingId')).toLowerCase();
    const result=ConfirmationReceiptStatus.safeParse(await options.confirmationReceiptStatus(actor,tenantId,bookingId));
    if(!result.success||result.data.tenantId!==tenantId||result.data.bookingId!==bookingId)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==='/api/notification-planner-config'){
    if(!options.notificationAuthoring||!options.notificationPlannerConfig)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET'&&req.method!=='POST')throw new FlowError('INVALID_REQUEST');
    const tenantId=tenant.toLowerCase();
    if(req.method==='GET'){
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const value=await options.notificationPlannerConfig.read(actor,tenantId);
     if(value===null){send(res,200,{ok:true,data:null});return;}
     const result=NotificationPlannerReceipt.safeParse(value);
     if(!result.success||result.data.tenantId!==tenantId)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data:result.data});return;
    }
    const body=SaveNotificationPlannerConfig.parse(await jsonBody(req));
    if(body.config.tenantId!==tenantId)throw new FlowError('INVALID_REQUEST');
    const result=NotificationPlannerReceipt.safeParse(await options.notificationPlannerConfig.save(actor,tenantId,body));
    if(!result.success||result.data.tenantId!==tenantId||result.data.revision!==body.expectedRevision+1||!isDeepStrictEqual(result.data.config,body.config))throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==="/api/bookings/mock-payment"){
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=MockPaymentInput.parse(await jsonBody(req));
    if(!options.mockPayment)throw new FlowError("UNSUPPORTED_CONFIG");
    const receipt=MockPaymentReceipt.safeParse(await options.mockPayment(actor,tenant,body.bookingId));
    if(!receipt.success||receipt.data.bookingId!==body.bookingId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{schemaVersion:1,...receipt.data}});return;
   }
   if(url.pathname==="/api/bookings/rental-mock-payment"){
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=RentalMockPaymentInput.parse(await jsonBody(req));
    if(!options.rentalMockPayment)throw new FlowError("UNSUPPORTED_CONFIG");
    const receipt=RentalMockPaymentReceipt.safeParse(await options.rentalMockPayment(actor,tenant,body.bookingId));
    if(!receipt.success||receipt.data.bookingId!==body.bookingId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{schemaVersion:1,...receipt.data}});return;
   }
   if(url.pathname==="/api/bookings/draft"){
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=DraftInput.parse(await jsonBody(req));
    if(!options.draft)throw new FlowError("UNSUPPORTED_CONFIG");
    const receipt=DraftReceipt.safeParse(await options.draft(actor,tenant,body));
    if(!receipt.success)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{schemaVersion:1,...receipt.data}});return;
   }
   if(url.pathname==="/api/bookings/confirm"){
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=ConfirmationInput.parse(await jsonBody(req));
    if(!options.confirmation)throw new FlowError("UNSUPPORTED_CONFIG");
    const result=ConfirmationReceipt.safeParse(await options.confirmation(actor,tenant,body.bookingId));
    if(!result.success||result.data.bookingId!==body.bookingId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{schemaVersion:1,...result.data}});return;
   }
   if(url.pathname==="/api/reservations/hold"){
    if(req.method!=="POST"||!options.reservation)throw new FlowError("NOT_AVAILABLE");
    const body=HoldInput.parse(await jsonBody(req));
    const data=HoldReceipt.parse(await options.reservation(actor,tenant,body.bookingId));
    if(data.bookingId!==body.bookingId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{schemaVersion:1,...data}});return;
   }
   if(url.pathname==='/api/detailing-booking-form-workspace'){
    if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
    if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
    const publisher=options.detailingFulfillmentOwner;
    if(!options.detailingPublication||!publisher?.workspace)throw new FlowError('UNSUPPORTED_CONFIG');
    if(url.searchParams.getAll('cursor').length>1||url.searchParams.getAll('flowId').length>1)throw new FlowError('INVALID_REQUEST');
    const result=DetailingBookingFormWorkspace.safeParse(await publisher.workspace(actor,tenant,{
     cursor:url.searchParams.get('cursor')??undefined,flowId:url.searchParams.get('flowId')??undefined,
    }));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase())throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:result.data});return;
   }
   const fulfillmentLink=url.pathname.match(/^\/api\/detailing-flows\/([^/]+)\/fulfillment-publication$/);
   if(fulfillmentLink) {
    const publisher=options.detailingFulfillmentOwner;
    if(!options.detailingPublication||!publisher)throw new FlowError('UNSUPPORTED_CONFIG');
    const flow=Uuid.parse(fulfillmentLink[1]).toLowerCase();
    let receipt;
    if(req.method==='GET') {
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     receipt=await publisher.recoverWithFulfillment(actor,tenant,flow);
    } else if(req.method==='POST') {
     const input=PublishDetailingDraftWithFulfillment.parse(await jsonBody(req));
     if(input.allowedOrigins.some(origin=>!customerOrigins.includes(origin)))throw new FlowError('FORBIDDEN');
     receipt=await publisher.publishWithFulfillment(actor,tenant,flow,input);
     if(receipt.draftRevision!==input.expectedDraftRevision)throw new FlowError('INTERNAL_ERROR');
    } else throw new FlowError('NOT_AVAILABLE');
    const checked=DetailingFulfillmentPublicationReceipt.safeParse(receipt);
    if(!checked.success||checked.data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:checked.data});return;
   }
   const detailingFlow=url.pathname.match(/^\/api\/detailing-flows\/([^/]+)\/(draft|publish-draft|publication)$/);
   if(detailingFlow){
    if(!options.detailingPublication||!options.detailingPublicationApi)throw new FlowError('UNSUPPORTED_CONFIG');
    const flow=Uuid.parse(detailingFlow[1]).toLowerCase(),kind=detailingFlow[2],api=options.detailingPublicationApi;
    if(kind==='draft'){if(req.method==='GET'){const data=DetailingDraft.parse(await api.read(actor,tenant,flow));if(data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data});return;}if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');const body=SaveDetailingDraft.parse(await jsonBody(req)),data=DetailingDraft.parse(await api.save(actor,tenant,flow,body));if(data.flowId!==flow||data.revision!==body.expectedRevision+1||data.serviceId!==body.serviceId||data.name!==body.name||!isDeepStrictEqual(data.presentation,body.presentation))throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data});return;}
    let data;if(kind==='publication'){if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');data=DetailingPublicationReceipt.parse(await api.recover(actor,tenant,flow));}else{if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');const body=PublishDetailingDraft.parse(await jsonBody(req));if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError('FORBIDDEN');data=DetailingPublicationReceipt.parse(await api.publish(actor,tenant,flow,body));if(data.draftRevision!==body.expectedDraftRevision)throw new FlowError('INTERNAL_ERROR');}if(data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');send(res,200,{ok:true,data});return;
   }
   const detailingSchedule=url.pathname.match(/^\/api\/catalog\/detailing-offers\/([^/]+)\/scheduling$/);
   if(detailingSchedule){
    if(!options.schedulingAuthoring||!options.detailingSchedulingCreate)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const service=Uuid.parse(detailingSchedule[1]).toLowerCase(),body=CreateDetailingScheduling.parse(await jsonBody(req)),result=DetailingSchedulingReceipt.safeParse(await options.detailingSchedulingCreate(actor,tenant,service,body));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase()||result.data.serviceId!==service||!detailingSchedulingReceiptMatches(result.data,body))throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   const scheduling=url.pathname.match(/^\/api\/catalog\/simple-offers\/([^/]+)\/scheduling$/);
   if(scheduling){
    if(!options.schedulingAuthoring||!options.offerSchedulingCreate)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const service=Uuid.parse(scheduling[1]).toLowerCase(),body=CreateOfferScheduling.parse(await jsonBody(req)),result=OfferSchedulingReceipt.safeParse(await options.offerSchedulingCreate(actor,tenant,service,body));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase()||result.data.serviceId!==service||!schedulingReceiptMatches(result.data,body))throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   const detailing=url.pathname.match(/^\/api\/catalog\/detailing-offers(?:\/([^/]+))?$/);
   if(detailing){
    if(!options.catalogAuthoring)throw new FlowError("UNSUPPORTED_CONFIG");
    if(detailing[1]){if(req.method!=="GET"||!options.detailingOfferRead)throw new FlowError("NOT_AVAILABLE");const service=Uuid.parse(detailing[1]).toLowerCase(),receipt=DetailingOfferReceipt.safeParse(await options.detailingOfferRead(actor,tenant,service));if(!receipt.success||receipt.data.tenantId!==tenant.toLowerCase()||receipt.data.service.id!==service)throw new FlowError("INTERNAL_ERROR");send(res,200,{ok:true,data:receipt.data});return;}
    if(req.method!=="POST"||!options.detailingOfferCreate)throw new FlowError("NOT_AVAILABLE");const body=CreateDetailingOffer.parse(await jsonBody(req)),receipt=DetailingOfferReceipt.safeParse(await options.detailingOfferCreate(actor,tenant,body));if(!receipt.success||receipt.data.tenantId!==tenant.toLowerCase()||!isDeepStrictEqual(receipt.data.service,buildDetailingService(receipt.data.service.id,tenant.toLowerCase(),body)))throw new FlowError("INTERNAL_ERROR");send(res,200,{ok:true,data:receipt.data});return;
   }
   if(url.pathname==="/api/catalog/simple-offers"){
    if(!options.catalogAuthoring||!options.simpleOfferCreate)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=CreateSimpleOffer.parse(await jsonBody(req)),result=SimpleOfferReceipt.safeParse(await options.simpleOfferCreate(actor,tenant,body));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase()||result.data.service.name!==body.name||result.data.service.description!==body.description||result.data.service.price.amount!==body.price.amount||result.data.service.price.currency!==body.price.currency||result.data.service.durationMinutes!==body.durationMinutes)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==="/api/business-profile/initialize"){
    if(!options.businessOnboarding||!options.businessProfileInitialize)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const body=InitializeBusinessProfile.parse(await jsonBody(req));
    const result=BusinessProfile.safeParse(await options.businessProfileInitialize(actor,tenant,body));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase()||result.data.businessType!==body.businessType)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==="/api/business-profile"){
    if(!options.businessOnboarding||!options.businessProfile)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const result=BusinessProfile.safeParse(await options.businessProfile(actor,tenant));
    if(!result.success||result.data.tenantId!==tenant.toLowerCase())throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   if(url.pathname==="/api/profile"){
    if(req.method!=="GET"||!options.tenantProfile)throw new FlowError("NOT_AVAILABLE");
    const profile=await options.tenantProfile(actor,tenant);
    if(!profile)throw new FlowError("NOT_AVAILABLE");
    send(res,200,{ok:true,data:{schemaVersion:1,profile}});return;
   }
   if(url.pathname==="/api/availability"){
    if(req.method!=="GET"||!options.availability)throw new FlowError("NOT_AVAILABLE");
    const service=Uuid.parse(url.searchParams.get("serviceId"));
    const from=z.string().datetime({offset:true}).parse(url.searchParams.get("from"));
    const to=z.string().datetime({offset:true}).parse(url.searchParams.get("to"));
    if(new Date(from).getTime()>=new Date(to).getTime())throw new FlowError("INVALID_REQUEST");
    const data=await options.availability(actor,tenant,service,new Date(from).toISOString(),new Date(to).toISOString());
    if(!data)throw new FlowError("NOT_AVAILABLE");
    send(res,200,{ok:true,data:{schemaVersion:1,...data}});return;
   }
   if(url.pathname==="/api/roster"||url.pathname.startsWith("/api/roster/")){
    const data=await handleRosterRoute(req,url.pathname,actor,tenant,call,()=>jsonBody(req));send(res,200,{ok:true,data});return;
   }
   if(url.pathname==="/api/paid-simple-drafts"){
    if(!options.paidSimplePublication||!options.paidDrafts)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const result=PaidSimpleDraftList.safeParse(await options.paidDrafts(actor,tenant));
    if(!result.success)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   const journeyPublish=url.pathname.match(/^\/api\/paid-journey-flows\/([^/]+)\/publish-draft$/);
   if(journeyPublish){
    if(!options.paidJourneyPublication)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='POST')throw new FlowError('NOT_AVAILABLE');
    const flow=Uuid.parse(journeyPublish[1]).toLowerCase(),targetTenant=tenant.toLowerCase();
    const body=PublishPaidJourneyDraft.parse(await jsonBody(req));
    if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError('FORBIDDEN');
    const version=randomUUID(),installation=randomUUID();
    const data=RpcResults.publish_paid_journey_draft.parse(await call('publish_paid_journey_draft',[actor,targetTenant,flow,body.expectedDraftRevision,version,installation,body.allowedOrigins,customerOrigins]));
    if(data.tenantId!==targetTenant||data.flowId!==flow||data.draftRevision!==body.expectedDraftRevision||(!data.replayed&&(data.versionId!==version||data.installationId!==installation)))throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data});return;
   }
   const journeyDraft=url.pathname.match(/^\/api\/paid-journey-flows\/([^/]+)\/draft$/);
   if(journeyDraft){
    if(!options.paidJourneyDrafts)throw new FlowError('UNSUPPORTED_CONFIG');
    const flow=Uuid.parse(journeyDraft[1]).toLowerCase(),targetTenant=tenant.toLowerCase();
    if(req.method==='GET'){
     if(req.headers['transfer-encoding']!==undefined||(req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'))throw new FlowError('INVALID_REQUEST');
     const data=RpcResults.get_paid_journey_draft.parse(await call('get_paid_journey_draft',[actor,targetTenant,flow]));
     if(data.flowId!==flow||data.tenantId!==targetTenant)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data});return;
    }
    if(req.method==='POST'){
     const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError('INVALID_REQUEST');
     const body=SavePaidJourneyDraft.parse(raw),data=RpcResults.save_paid_journey_draft.parse(await call('save_paid_journey_draft',[actor,targetTenant,flow,body.serviceId.toLowerCase(),body.expectedRevision,body.name,body.presentation,body.journey]));
     if(data.flowId!==flow||data.tenantId!==targetTenant||data.revision!==body.expectedRevision+1)throw new FlowError('INTERNAL_ERROR');
     send(res,200,{ok:true,data});return;
    }
    throw new FlowError('NOT_AVAILABLE');
   }
   const paidDraft=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/draft$/);
   if(paidDraft){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    const flow=Uuid.parse(paidDraft[1]);
    if(req.method==="GET"){send(res,200,{ok:true,data:await call("get_paid_simple_draft",[actor,tenant,flow])});return;}
    if(req.method==="POST"){
     const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
     if(raw&&typeof raw==='object'&&'schemaVersion' in raw){
      if((raw as {schemaVersion?:unknown}).schemaVersion===3){const body=SavePaidConditionalCustomerFieldDraft.parse(raw);const data=await call('save_paid_conditional_customer_field_draft',[actor,tenant,flow,body.serviceId,body.expectedRevision,body.name,body.presentation.accentColor,body.presentation.layout,body.customerFields]);send(res,200,{ok:true,data});return;}
      const body=SavePaidCustomerFieldDraft.parse(raw);
      const data=await call("save_paid_customer_field_draft",[actor,tenant,flow,body.serviceId,body.expectedRevision,body.name,body.presentation.accentColor,body.presentation.layout,body.customerFields]);
      send(res,200,{ok:true,data});return;
     }
     const body=SavePaidSimpleDraft.parse(raw);
     const data=await call("save_paid_simple_draft",[actor,tenant,flow,body.serviceId,body.expectedRevision,body.name,body.presentation.accentColor,body.presentation.layout]);
     send(res,200,{ok:true,data});return;
    }throw new FlowError("NOT_AVAILABLE");
   }
   if(url.pathname==="/api/paid-simple-flows"){
    if(!options.paidSimplePublication||!options.paidPublications)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const existing=await options.paidPublications(actor,tenant);
    if(!existing)throw new FlowError("FORBIDDEN");
    const result=PaidPublicationList.safeParse(existing);if(!result.success)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:result.data});return;
   }
   const conditionalFieldRollbackReceipt=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/rollback-receipt$/);
   if(conditionalFieldRollbackReceipt){
    if(!options.paidSimplePublication||!options.paidConditionalCustomerFieldRollbackReceipt)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(conditionalFieldRollbackReceipt[1]);const parsed=ConditionalCustomerFieldRollbackReadReceipt.safeParse(await options.paidConditionalCustomerFieldRollbackReceipt(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const customerFieldRollbackReceipt=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/rollback-receipt$/);
   if(customerFieldRollbackReceipt){
    if(!options.paidSimplePublication||!options.paidCustomerFieldRollbackReceipt)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(customerFieldRollbackReceipt[1]);const parsed=CustomerFieldRollbackReadReceipt.safeParse(await options.paidCustomerFieldRollbackReceipt(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const conditionalFieldRollback=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/rollback$/);
   if(conditionalFieldRollback){
    if(!options.paidSimplePublication||!options.paidConditionalCustomerFieldRollback)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(conditionalFieldRollback[1]).toLowerCase(),body=ConditionalCustomerFieldRollbackInput.parse(await jsonBody(req));
    const parsed=ConditionalCustomerFieldRollbackReceipt.safeParse(await options.paidConditionalCustomerFieldRollback(actor,tenant,flow,body));
    if(!parsed.success||parsed.data.flowId!==flow||parsed.data.versionId!==body.targetVersionId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const customerFieldRollback=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/rollback$/);
   if(customerFieldRollback){
    if(!options.paidSimplePublication||!options.paidCustomerFieldRollback)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(customerFieldRollback[1]).toLowerCase(),body=CustomerFieldRollbackInput.parse(await jsonBody(req));
    const parsed=CustomerFieldRollbackReceipt.safeParse(await options.paidCustomerFieldRollback(actor,tenant,flow,body));
    if(!parsed.success||parsed.data.flowId!==flow||parsed.data.versionId!==body.targetVersionId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const rollback=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/rollback$/);
   if(rollback){
    if(!options.paidSimplePublication||!options.paidRollback)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(rollback[1]).toLowerCase(),body=PaidRollbackInput.parse(await jsonBody(req));
    const parsed=PaidRollbackReceipt.safeParse(await options.paidRollback(actor,tenant,flow,body));
    if(!parsed.success||parsed.data.flowId!==flow||parsed.data.versionId!==body.targetVersionId)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const conditionalFieldHealth=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/health$/);
   if(conditionalFieldHealth){
    if(!options.paidSimplePublication||!options.conditionalCustomerFieldInstallHealth)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(conditionalFieldHealth[1]),parsed=ConditionalCustomerFieldInstallHealth.safeParse(await options.conditionalCustomerFieldInstallHealth(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const customerFieldHealth=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/health$/);
   if(customerFieldHealth){
    if(!options.paidSimplePublication||!options.customerFieldInstallHealth)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(customerFieldHealth[1]),parsed=CustomerFieldInstallHealth.safeParse(await options.customerFieldInstallHealth(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const installHealth=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/health$/);
   if(installHealth){
    if(!options.paidSimplePublication||!options.paidInstallHealth)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(installHealth[1]),parsed=PaidInstallHealth.safeParse(await options.paidInstallHealth(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const conditionalFieldHistory=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/versions$/);
   if(conditionalFieldHistory){
    if(!options.paidSimplePublication||!options.paidConditionalCustomerFieldVersionHistory)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(conditionalFieldHistory[1]);const parsed=ConditionalCustomerFieldVersionHistory.safeParse(await options.paidConditionalCustomerFieldVersionHistory(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const customerFieldHistory=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/versions$/);
   if(customerFieldHistory){
    if(!options.paidSimplePublication||!options.paidCustomerFieldVersionHistory)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(customerFieldHistory[1]);const parsed=CustomerFieldVersionHistory.safeParse(await options.paidCustomerFieldVersionHistory(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const versionHistory=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/versions$/);
   if(versionHistory){
    if(!options.paidSimplePublication||!options.paidVersionHistory)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(versionHistory[1]);const parsed=PaidVersionHistory.safeParse(await options.paidVersionHistory(actor,tenant,flow));
    if(!parsed.success||parsed.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:parsed.data});return;
   }
   const recovery=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/publication$/);
   if(recovery){
    if(!options.paidSimplePublication||!options.paidPublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(recovery[1]);
    const existing=await options.paidPublication(actor,tenant,flow);
    if(!existing)throw new FlowError("NOT_AVAILABLE");
    const receipt=PaidPublicationReceipt.safeParse(existing);
    if(!receipt.success)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:receipt.data});return;
   }
   const customerFieldRecovery=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/publication$/);
   if(customerFieldRecovery){
    if(!options.paidSimplePublication||!options.paidCustomerFieldPublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="GET")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(customerFieldRecovery[1]).toLowerCase(),existing=await options.paidCustomerFieldPublication(actor,tenant,flow);
    if(!existing)throw new FlowError("NOT_AVAILABLE");
    const receipt=CustomerFieldPublicationReceipt.safeParse(existing);
    if(!receipt.success||receipt.data.flowId!==flow)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:receipt.data});return;
   }
   const conditionalRecovery=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/publication$/);
   if(conditionalRecovery){
    if(!options.paidSimplePublication||!options.paidConditionalCustomerFieldPublication)throw new FlowError('UNSUPPORTED_CONFIG');
    if(req.method!=='GET')throw new FlowError('NOT_AVAILABLE');
    const flow=Uuid.parse(conditionalRecovery[1]).toLowerCase(),result=await options.paidConditionalCustomerFieldPublication(actor,tenant,flow);
    if(!result)throw new FlowError('NOT_AVAILABLE');
    const receipt=ConditionalCustomerFieldPublicationReceipt.safeParse(result);if(!receipt.success||receipt.data.flowId!==flow)throw new FlowError('INTERNAL_ERROR');
    send(res,200,{ok:true,data:receipt.data});return;
   }
   const publishConditionalFields=url.pathname.match(/^\/api\/paid-conditional-customer-field-flows\/([^/]+)\/publish-draft$/);
   if(publishConditionalFields){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(publishConditionalFields[1]);const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
    const body=PublishPaidSimpleDraft.parse(raw);if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_paid_conditional_customer_field_draft.parse(await call("publish_paid_conditional_customer_field_draft",[actor,tenant,flow,body.expectedDraftRevision,randomUUID(),randomUUID(),body.allowedOrigins]));
    if(data.flowId!==flow||data.draftRevision!==body.expectedDraftRevision)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{flowId:data.flowId,draftRevision:data.draftRevision,publication:{versionId:data.versionId,installationId:data.installationId,renderSchemaVersion:6,hostedPath:`/checkout/flow/${data.installationId}`}}});return;
   }
   const publishCustomerFields=url.pathname.match(/^\/api\/paid-customer-field-flows\/([^/]+)\/publish-draft$/);
   if(publishCustomerFields){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(publishCustomerFields[1]);const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
    const body=PublishPaidSimpleDraft.parse(raw);if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_paid_customer_field_draft.parse(await call("publish_paid_customer_field_draft",[actor,tenant,flow,body.expectedDraftRevision,randomUUID(),randomUUID(),body.allowedOrigins]));
    if(data.flowId!==flow||data.draftRevision!==body.expectedDraftRevision)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{flowId:data.flowId,draftRevision:data.draftRevision,publication:{versionId:data.versionId,installationId:data.installationId,renderSchemaVersion:5,hostedPath:`/checkout/flow/${data.installationId}`}}});return;
   }
   const publishSaved=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/publish-draft$/);
   if(publishSaved){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(publishSaved[1]);const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
    const body=PublishPaidSimpleDraft.parse(raw);if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_paid_simple_draft.parse(await call("publish_paid_simple_draft",[actor,tenant,flow,body.expectedDraftRevision,randomUUID(),randomUUID(),body.allowedOrigins]));
    if(data.flowId!==flow||data.draftRevision!==body.expectedDraftRevision)throw new FlowError("INTERNAL_ERROR");
    send(res,200,{ok:true,data:{flowId:data.flowId,draftRevision:data.draftRevision,publication:{versionId:data.versionId,installationId:data.installationId,renderSchemaVersion:3,hostedPath:`/checkout/flow/${data.installationId}`}}});return;
   }
   const paidOption=url.pathname.match(/^\/api\/paid-option-flows\/([^/]+)\/publish$/);
   if(paidOption){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(paidOption[1]);const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
    const body=PublishPaidOption.parse(raw);if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_paid_option_flow.parse(await call("publish_paid_option_flow",[actor,tenant,flow,body.serviceId,body.name,randomUUID(),randomUUID(),body.allowedOrigins]));
    send(res,200,{ok:true,data:{...data,hostedPath:`/checkout/flow/${data.installationId}`}});return;
   }
   const paid=url.pathname.match(/^\/api\/paid-simple-flows\/([^/]+)\/publish$/);
   if(paid){
    if(!options.paidSimplePublication)throw new FlowError("UNSUPPORTED_CONFIG");
    if(req.method!=="POST")throw new FlowError("NOT_AVAILABLE");
    const flow=Uuid.parse(paid[1]);const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");
    const body=PublishPaidSimple.parse(raw);if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_paid_simple_flow.parse(await call("publish_paid_simple_flow",[actor,tenant,flow,body.serviceId,body.name,randomUUID(),randomUUID(),body.allowedOrigins]));
    send(res,200,{ok:true,data:{...data,hostedPath:`/checkout/flow/${data.installationId}`}});return;
   }
   const lists:Record<string,FlowRpc>={"/api/configurable-flows":"flow_owner_configurable_list","/api/services":"flow_owner_services","/api/flows":"flow_owner_list","/api/requests":"flow_owner_requests"};
   if(req.method==="GET"&&Object.hasOwn(lists,url.pathname)){send(res,200,{ok:true,data:await call(lists[url.pathname]!,[actor,tenant])});return;}
   const configurable=url.pathname.match(/^\/api\/configurable-flows\/([^/]+)\/(draft|publish)$/);
   if(configurable){
    const flow=Uuid.parse(configurable[1]);
    if(configurable[2]==="draft"&&req.method==="GET"){send(res,200,{ok:true,data:await call("get_configurable_flow_draft",[actor,tenant,flow])});return;}
    if(configurable[2]==="draft"&&req.method==="POST"){
     const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");const b=SaveConfigurableDraft.parse(raw);
     const catalog=RpcResults.flow_owner_services.parse(await call("flow_owner_services",[actor,tenant])).services.find(s=>s.id===b.serviceId);if(!catalog)throw new FlowError("NOT_AVAILABLE");
     let authoring;try{authoring=normalizeConfigurablePublication(catalog,b.authoring).authoring;}catch{throw new FlowError("UNSUPPORTED_CONFIG");}
     send(res,200,{ok:true,data:await call("save_configurable_flow_draft",[actor,tenant,flow,b.serviceId,b.expectedRevision,b.name,authoring])});return;
    }
    if(configurable[2]==="publish"&&req.method==="POST"){
     const raw=await jsonBody(req);if(!postgresV2Strings(raw))throw new FlowError("INVALID_REQUEST");const b=PublishDraft.parse(raw);if(b.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
     const data=RpcResults.publish_configurable_flow.parse(await call("publish_configurable_flow",[actor,tenant,flow,b.expectedRevision,randomUUID(),randomUUID(),b.allowedOrigins]));send(res,200,{ok:true,data:{...data,hostedPath:`/checkout/flow/${data.installationId}`}});return;
    }throw new FlowError("NOT_AVAILABLE");
   }
   const match=url.pathname.match(/^\/api\/flows\/([^/]+)\/(draft|publish)$/);if(!match)throw new FlowError("NOT_AVAILABLE");const flow=Uuid.parse(match[1]);
   if(match[2]==="draft"&&req.method==="GET"){send(res,200,{ok:true,data:await call("flow_owner_draft",[actor,tenant,flow])});return;}
   if(match[2]==="draft"&&req.method==="POST"){
    const raw=await jsonBody(req);const body=SaveDraft.safeParse(raw);if(!body.success)throw new FlowError("INVALID_REQUEST");
    const b=body.data;send(res,200,{ok:true,data:await call("save_bound_flow_draft",[actor,tenant,flow,b.serviceId,b.expectedRevision,b.name,b.config])});return;
   }
   if(match[2]==="publish"&&req.method==="POST"){
    const body=PublishDraft.parse(await jsonBody(req));if(body.allowedOrigins.some(o=>!customerOrigins.includes(o)))throw new FlowError("FORBIDDEN");
    const data=RpcResults.publish_bound_flow.parse(await call("publish_bound_flow",[actor,tenant,flow,body.expectedRevision,randomUUID(),randomUUID(),body.allowedOrigins]));
    send(res,200,{ok:true,data:{...data,hostedPath:`/checkout/flow/${data.installationId}`}});return;
   }throw new FlowError("NOT_AVAILABLE");
  }catch(error){const code=error instanceof FlowError&&Object.hasOwn(statuses,error.code)?error.code:error instanceof z.ZodError?"INVALID_REQUEST":"INTERNAL_ERROR";if(!res.headersSent)send(res,statuses[code],{ok:false,code,...assistantReason(error)});else res.end();}
 });
 server.requestTimeout=20000;server.headersTimeout=25000;server.keepAliveTimeout=5000;
 return server;
}
