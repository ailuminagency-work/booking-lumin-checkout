import {createOwnerPaymentAttentionReader,createOwnerPaymentAttentionAcknowledger} from './owner-payment-attention';
import {createPaidJourneyCustomerFieldDraftOperations} from './paid-journey-customer-field-draft';
import {createPaidJourneyCustomerFieldPublicationOperations} from './paid-journey-customer-field-publication';
import {createPaidJourneyCustomerFieldPublicReader} from './paid-journey-customer-field-public-reader';
import {createPaidJourneyCustomerFieldSessionIssuer} from './paid-journey-customer-field-session';
import {createPaidJourneyCustomerFieldSessionReader} from './paid-journey-customer-field-session-read';
import {createPaidJourneyCustomerFieldAvailabilityReader} from './paid-journey-customer-field-availability';
import {createPaidJourneyMockPaymentWriter} from './paid-journey-payment';
import {createPaidJourneyHistoryRollback} from './paid-journey-history-rollback';
import {createPaidJourneyAvailabilityReader} from './paid-journey-availability';
import {createPaidJourneyCustomerFieldHoldWriter} from './paid-journey-customer-field-hold';
import {createPaidJourneyCustomerFieldMockPaymentWriter} from './paid-journey-customer-field-payment';
import {createPaidJourneyCustomerFieldPaymentStatusReader} from './paid-journey-customer-field-payment-status';
import {createPaidJourneyCustomerFieldPaymentRecoveryApi} from './paid-journey-customer-field-payment-recovery';
import {createPaidJourneyHoldWriter} from './paid-journey-hold';
import {createPaidJourneyHoldReader} from './paid-journey-hold-read';
import {createBookingFormAnswersReader} from './booking-form-answers';
import {createOwnerBookingPaymentSummaryReader} from './owner-booking-payment-summary';
import {createOwnerServiceSlotRescheduler} from './owner-booking-service-reschedule';
import {createOwnerServiceSlotRescheduleDiscovery} from './owner-booking-service-reschedule-discovery';
import {createOwnerBookingTestReceiptReader} from './owner-booking-test-receipt';
import {createOwnerBookingTestInvoiceRepository} from './owner-booking-test-invoice';
import {createConfirmationReceiptStatusReader} from './confirmation-receipt-status';
import {createConfirmationReceiptHistoryReader} from './confirmation-receipt-history';
import {createDetailingPaymentApi} from './detailing-payment';
import {createDetailingFulfillmentCustomerApi,detailingFulfillmentCustomerEnabled} from './detailing-fulfillment-http';
import {createDetailingReservationApi} from './detailing-reservation';
import {createDetailingAvailabilityReader} from './detailing-availability';
import {createDetailingOfferCreator,createDetailingOfferReader} from './detailing-catalog';
import {createConditionalCustomerFieldVersionHistoryReader} from './conditional-customer-field-version-history';
import {createConditionalCustomerFieldRollback} from './conditional-customer-field-rollback';
import {createConditionalCustomerFieldRollbackReceiptReader} from './conditional-customer-field-rollback-receipt';
import {createConditionalCustomerFieldInstallHealthReader} from './conditional-customer-field-install-health';
import {createConditionalCustomerFieldPublicationReader} from './conditional-customer-field-publication-reader';
import {createBusinessProfileInitializer} from './existing-business-profile';
import {attachRequestId} from './request-id';
import {createRequestTelemetry} from './request-telemetry';
import {readReleaseMetadata,serveReleaseMetadata} from './release-metadata';
import {createMigrationAttestationHandler,createMigrationAttestationReader} from './migration-attestation';
import {createCustomerFieldRollbackReceiptReader} from './customer-field-rollback-receipt';
import {createCustomerFieldRollback} from './customer-field-rollback';
import {createCustomerFieldVersionHistoryReader} from './customer-field-version-history';
import {createCustomerFieldInstallHealthReader} from './customer-field-install-health';
import {createPaidInstallHealthReader} from './paid-install-health';
import {createCustomerFieldPublicationReader} from './customer-field-publication-reader';
import {schedulingAuthoringEnabled,createOfferSchedulingCreator} from './owner-scheduling';
import {createDetailingSchedulingCreator} from './detailing-scheduling';
import {detailingPublicationEnabled,createDetailingPublicationApi} from './detailing-publication';
import {catalogAuthoringEnabled,createSimpleOfferCreator} from './owner-catalog';
import {businessOnboardingEnabled,createBusinessApi} from './business';
import {businessImportEnabled,createBusinessImportDraftApi} from './business-import-drafts';
import {createOwnerSetupDiscovery,createWebsiteDiscovery,websiteDiscoveryEnabled} from './website-discovery';
import {createOwnerSetupApi} from './owner-setup';
import {createProviderSettingsApi} from './provider-settings';
import {createPaymentProcessors,sandboxProcessors} from './payment-processors';
import {createOwnerMediaApi,ownerMediaStorageFromEnv} from './owner-media';
import {createJourneyStripeHttp,journeyStripeHttpPreflight} from './journey-stripe-http';
import {CHECKOUT_ORIGIN,ownerAreas} from './owner-areas';
import {checkOwnerSchema,productionOwner} from './production-owner';
import {createJourneyPayments} from './journey-wallet';
import {createStyleDiscovery} from './website-discovery';
import {createPaidPublicationRollback} from './paid-publication-rollback';
import {createPaidVersionHistoryReader} from './paid-version-history-reader';
import {createPaidDraftListReader} from './paid-draft-list-reader';
import {createPaidPublicationListReader,createPaidPublicationReader} from './paid-publication-reader';
import {createCustomerConfirmation,createCustomerMockPayment} from './customer-payment';
import {createMockPaymentWriter,mockPaymentsEnabled} from './mock-payment';
import {createCustomerHoldWriter} from './customer-hold';
import {createCustomerAvailabilityReader} from './customer-availability';
import {createRentalMockPaymentWriter} from './rental-mock-payment';
import {createRentalHoldReference,rentalHoldReferenceEnabled} from './rental-hold-reference';
import {createDraftWriter} from './draft';
import {readinessFailure} from './readiness-error';
import { createBookingConfirmation } from './confirmation';
import { createReservationWriter } from './reservation';
import { createPoolConfirmationOutboxDriver, type ConfirmationOutboxDriver } from './confirmation-outbox-driver';
import { createStagingConfirmationDeliveryProvider } from './confirmation-delivery-provider';
import { createOwnerBookingsListReader, createOwnerBookingDetailReader } from './owner-bookings';
import { createOwnerBookingPeriodCountsReader } from './owner-booking-period-counts';
import { createOwnerPaymentReviewsReader } from './owner-payment-reviews';
import { createOwnerPaymentConnectionsReader } from './owner-payment-connections';
import { createOwnerBookingCancelWriter } from './owner-booking-cancel';
import { paidPublicationEnabled, ownerBookingOperationsEnabled, paymentConnectionVisibilityEnabled, paymentAttentionVisibilityEnabled, paymentAttentionAcknowledgmentEnabled } from './capability-flags';
import { createSimulatedPaymentGuard } from './simulated-payment-readiness';
/**
 * @lumin/api â€” production entrypoint for the hostable Booking Lumin API service.
 *
 * Composes the framework-neutral flow HTTP BFF (`createFlowHttpServer`) over a
 * real PostgreSQL pool and REAL Supabase-JWT identity verification
 * (`createSupabaseIdentityVerifier`). This is the single hostable API service.
 *
 * This is NOT the local harness. `local.ts` (the `dev` script) uses a synthetic
 * `localIdentity` and MUST NEVER be used in production. This module refuses to
 * start unless every required secret/config value is present, and never logs or
 * echoes a secret.
 *
 * Scope: authenticated flow, reservation and confirmation routes, plus health
 * and readiness probes. Confirmation derives persisted payment evidence and
 * delegates state transitions exclusively to the atomic database authority.
 * Missing payment linkage or migration remains fail-closed.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Pool } from "pg";
import { createAvailabilityReader,createFlowRepository,createTenantProfileReader } from "./repository";
import { createFlowHttpServer } from "./http";
import { createSupabaseIdentityVerifier } from "./supabase-auth";

/** Read a required env var or fail fast. Never prints the value. */
function required(name: string): string {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

/** Parse a comma-separated origin allowlist; fail fast if none are supplied. */
function originList(name: string): readonly string[] {
  const origins = required(name)
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  if (origins.length === 0) throw new Error(`Environment variable ${name} must list at least one origin`);
  return Object.freeze(origins);
}

function port(): number {
  const raw = process.env.PORT ?? "8080";
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error("PORT must be an integer in the range 1-65535");
  }
  return value;
}

async function main(): Promise<void> {
  // ---- Configuration (fail fast; secrets are read, never logged) ----------
  const databaseUrl = required("DATABASE_URL");
  const projectUrl = required("SUPABASE_URL");
  // The identity verifier validates bearer tokens against Supabase's
  // /auth/v1/user endpoint using the project's anon/publishable key as the
  // `apikey`. That key is the required auth credential â€” there is no local
  // HS256/JWKS secret in this verifier. See supabase-auth.ts.
  const publicKey = required("SUPABASE_ANON_KEY");
  const ownerOrigins = originList("OWNER_ORIGINS");
  const customerOrigins = originList("CUSTOMER_ORIGINS");
  const production = productionOwner(process.env, ownerOrigins, customerOrigins);
  const listenPort = port();
  const releaseMetadata = readReleaseMetadata(process.env);
  const observeRequest = createRequestTelemetry(process.env);

  // ---- Real Supabase-JWT identity verification ----------------------------
  // Constructing the verifier validates projectUrl/publicKey shape and throws
  // INVALID_AUTH_CONFIGURATION on a bad config â€” surface that as a fatal start
  // error without leaking the key.
  let verifyIdentity: (bearer: string) => Promise<{ userId: string; sessionId: string; expiresAt: string }>;
  try {
    verifyIdentity = createSupabaseIdentityVerifier({ projectUrl, publicKey });
  } catch {
    throw new Error("Invalid Supabase authentication configuration (SUPABASE_URL / SUPABASE_ANON_KEY)");
  }

  // Adapt the identity verifier to the flow server's owner-auth seam:
  // (credential) => Promise<userId | null>. A verification failure yields null
  // (401) rather than throwing; the userId is a lowercased UUID, which the flow
  // server re-validates. SQL still re-checks current tenant membership.
  const authenticateOwner = async (credential: string): Promise<string | null> => {
    try {
      const evidence = await verifyIdentity(credential);
      return evidence.userId;
    } catch {
      return null;
    }
  };

  // ---- PostgreSQL pool + fixed-RPC repository -----------------------------
  const pool = new Pool({
    connectionString: databaseUrl,
    max: Number(process.env.PGPOOL_MAX ?? "10"),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 8000,
  });
  pool.on("error", () => {
    // Never log connection error detail (may embed the connection string).
  });
  const readMigrationAttestation = createMigrationAttestationReader(pool);
  if (production) await checkOwnerSchema(pool, readMigrationAttestation);
  const migrationAttestationHandler = createMigrationAttestationHandler({
    environment: process.env.BOOKING_LUMIN_ENV,
    // The handler extracts the raw token and maps verifier failures to 401.
    verifyIdentity,
    read: readMigrationAttestation,
    onFailure: () => console.warn(JSON.stringify({ event: "migration_attestation_failed", category: "schema_unavailable" })),
  });

  // ---- Payment-provenance pairing (app-side half of migration 0088) ------
  // The in-database allowlist refuses to confirm a provider this deployment
  // has not declared confirmable, but it travels WITH a restored dump, so it
  // cannot catch a staging database restored over production. This guard
  // checks the pairing from the other side: a non-staging process in front of
  // a database that would confirm simulated money serves nothing at all.
  const simulatedPaymentGuard = createSimulatedPaymentGuard(pool, process.env.BOOKING_LUMIN_ENV, {
    onUnsafe: (reason, providers) => {
      console.error(JSON.stringify({event: 'payment_provenance_mismatch', reason, providers, environment: process.env.BOOKING_LUMIN_ENV ?? null}));
    },
  });

  // The editor may advertise only the same staging capability and exact site
  // allowlist that will be passed to the existing customer runtime.
  const journeyTestBooking=process.env.BOOKING_LUMIN_ENV==='staging'&&
    process.env.BOOKING_LUMIN_OWNER_INVENTORY==='1'&&process.env.BOOKING_LUMIN_OWNER_CALENDAR==='1'&&
    process.env.BOOKING_LUMIN_OWNER_JOURNEY==='1'&&process.env.BOOKING_LUMIN_WEBSITE_ADAPTATION==='1'&&
    customerOrigins.includes(CHECKOUT_ORIGIN)&&
    process.env.BOOKING_LUMIN_CUSTOMER_RUNTIME==='1'&&ownerBookingOperationsEnabled(process.env)&&mockPaymentsEnabled(process.env);
  const journeyTestSiteIds=journeyTestBooking?
    (process.env.BOOKING_LUMIN_TEST_BOOKING_SITES??'').split(',').map(id=>id.trim()).filter(Boolean):[];
  const areas=ownerAreas(process.env,pool,{customerOrigins,testBookingSiteIds:journeyTestSiteIds,production});
  // Loaded only when it is wanted. A server without it is the same as before, also in memory.
  const assistant=!process.env.BOOKING_LUMIN_ASSISTANT?.trim()&&!process.env.BOOKING_LUMIN_MESSAGING?.trim()?null
    :(await import('./assistant-composition')).composeAssistant(process.env,{connectionString:databaseUrl,ownerOrigins,customerOrigins,testBookingSiteIds:journeyTestSiteIds,
      serving:()=>simulatedPaymentGuard.serving(),log:event=>console.log(JSON.stringify(event))});
  const processorOptions=sandboxProcessors(process.env,ownerOrigins);
  const flowServer = createFlowHttpServer({
    ...(processorOptions?{paymentProcessors:createPaymentProcessors(pool,processorOptions)}:{}),
    repository: createFlowRepository(pool),
    ...(assistant?.service?{assistant:assistant.service}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_JOURNEY_AUTHORING==='1'&&process.env.BOOKING_LUMIN_JOURNEY_PUBLICATION==='1'?{paidJourneyCustomerFieldPublication:createPaidJourneyCustomerFieldPublicationOperations(pool,{configuredCustomerOrigins:customerOrigins}),paidJourneyCustomerFieldPublicRead:createPaidJourneyCustomerFieldPublicReader(pool,customerOrigins),paidJourneyCustomerFieldSessionIssue:createPaidJourneyCustomerFieldSessionIssuer(pool,customerOrigins),paidJourneyCustomerFieldSessionRead:createPaidJourneyCustomerFieldSessionReader(pool,{configuredCustomerOrigins:customerOrigins}),paidJourneyCustomerFieldAvailability:createPaidJourneyCustomerFieldAvailabilityReader(pool,{configuredCustomerOrigins:customerOrigins}),paidJourneyCustomerFieldHold:createPaidJourneyCustomerFieldHoldWriter(pool,{configuredCustomerOrigins:customerOrigins}),...(mockPaymentsEnabled(process.env)?{
      paidJourneyCustomerFieldMockPayment:createPaidJourneyCustomerFieldMockPaymentWriter(pool,process.env,{configuredCustomerOrigins:customerOrigins}),
      paidJourneyCustomerFieldPaymentStatus:createPaidJourneyCustomerFieldPaymentStatusReader(pool,{configuredCustomerOrigins:customerOrigins}),
      paidJourneyCustomerFieldPaymentRecovery:createPaidJourneyCustomerFieldPaymentRecoveryApi(pool,{configuredCustomerOrigins:customerOrigins}),
    }:{})}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_JOURNEY_AUTHORING==='1'?{paidJourneyDrafts:true,...(()=>{const operations=createPaidJourneyCustomerFieldDraftOperations(pool);return{paidJourneyCustomerFieldDraftRead:operations.read,paidJourneyCustomerFieldDraftSave:operations.save};})()}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_JOURNEY_PUBLICATION==='1'?{paidJourneyPublication:true,...(()=>{const operations=createPaidJourneyHistoryRollback(pool,customerOrigins);return{paidJourneyHistory:operations.history,paidJourneyRollback:operations.rollback};})()}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_JOURNEY_SESSIONS==='1'?{paidJourneySessions:true,paidJourneyAvailability:createPaidJourneyAvailabilityReader(pool),paidJourneyHold:createPaidJourneyHoldWriter(pool),paidJourneyHoldRead:createPaidJourneyHoldReader(pool),...(mockPaymentsEnabled(process.env)?{paidJourneyMockPayment:createPaidJourneyMockPaymentWriter(pool,process.env)}:{})}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_NOTIFICATION_AUTHORING==='1'?{notificationAuthoring:true,notificationPlannerConfig:areas.notifications!,confirmationReceiptStatus:createConfirmationReceiptStatusReader(pool),confirmationReceiptHistory:createConfirmationReceiptHistoryReader(pool)}:{}),
    ...(paymentAttentionVisibilityEnabled(process.env)?{ownerPaymentAttention:createOwnerPaymentAttentionReader(pool)}:{}),
    ...(paymentAttentionAcknowledgmentEnabled(process.env)?{ownerPaymentAttentionAcknowledger:createOwnerPaymentAttentionAcknowledger(pool)}:{}),
    ...(ownerBookingOperationsEnabled(process.env)?{bookingFormAnswers:createBookingFormAnswersReader(pool),ownerBookings:createOwnerBookingsListReader(pool),ownerBookingPeriodCounts:createOwnerBookingPeriodCountsReader(pool),ownerPaymentReviews:createOwnerPaymentReviewsReader(pool),ownerBookingDetail:createOwnerBookingDetailReader(pool),ownerBookingPaymentSummary:createOwnerBookingPaymentSummaryReader(pool),ownerBookingTestReceipt:createOwnerBookingTestReceiptReader(pool),ownerBookingCancel:createOwnerBookingCancelWriter(pool)}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_OWNER_TEST_INVOICES==='1'&&ownerBookingOperationsEnabled(process.env)&&mockPaymentsEnabled(process.env)?{
     ownerBookingTestInvoice:createOwnerBookingTestInvoiceRepository(pool),
    }:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_OWNER_SERVICE_RESCHEDULE==='1'&&ownerBookingOperationsEnabled(process.env)&&mockPaymentsEnabled(process.env)?{
     ownerServiceReschedule:{discover:createOwnerServiceSlotRescheduleDiscovery(pool),move:createOwnerServiceSlotRescheduler(pool)},
    }:{}),
    // Its OWN flag: a deployment may want the booking surfaces on before any
    // payment connection exists to look at, and this one is read-only.
    ...(paymentConnectionVisibilityEnabled(process.env)?{ownerPaymentConnections:createOwnerPaymentConnectionsReader(pool)}:{}),
    tenantProfile: createTenantProfileReader(pool),
    ...(areas.settings?{operatingSettings:areas.settings}:{}),
    ...(process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_TEST_CONNECTIONS==='1'
      ?{providerSettings:createProviderSettingsApi(pool)}:{}),
    ...(areas.inventory?{ownerInventory:areas.inventory}:{}),
    ...(production?.media || (process.env.BOOKING_LUMIN_ENV==='staging'&&process.env.BOOKING_LUMIN_OWNER_MEDIA==='1')
      ?{ownerMedia:createOwnerMediaApi(pool,ownerMediaStorageFromEnv(process.env))}:{}),
    ...(process.env.BOOKING_LUMIN_STRIPE_BOOKING_SITE&&journeyTestSiteIds.includes(process.env.BOOKING_LUMIN_STRIPE_BOOKING_SITE)&&
      journeyStripeHttpPreflight(process.env).configured
      ?{journeyStripe:createJourneyStripeHttp(pool,process.env,{checkoutOrigin:CHECKOUT_ORIGIN,
        siteIds:[process.env.BOOKING_LUMIN_STRIPE_BOOKING_SITE]})}:{}),
    ...(areas.calendar?{ownerCalendar:areas.calendar}:{}),
    ...(areas.operations?{ownerOperations:areas.operations}:{}),
    ...(areas.journey?{ownerJourney:areas.journey}:{}),
    ...(areas.website?{website:areas.website,
      ...(journeyTestBooking?{booking:createJourneyPayments(pool,{checkoutOrigin:CHECKOUT_ORIGIN,siteIds:journeyTestSiteIds},process.env)}:{}),
      ...(websiteDiscoveryEnabled(process.env)?{websiteDiscoveryStyle:createStyleDiscovery()}:{}),
    }:{}),
    ...(businessOnboardingEnabled(process.env)?{businessOnboarding:true,ownerSetup:createOwnerSetupApi(pool),businessCreate:createBusinessApi(pool).create,businessProfile:createBusinessApi(pool).read,businessProfileInitialize:createBusinessProfileInitializer(pool)}:{}),
    ...(businessImportEnabled(process.env)?{businessImportDrafts:createBusinessImportDraftApi(pool)}:{}),
    ...(websiteDiscoveryEnabled(process.env)?{ownerSetupDiscovery:createOwnerSetupDiscovery(),businessImportDiscovery:createWebsiteDiscovery(),businessImportOwnerProfile:createBusinessApi(pool).read}:{}),
    ...(catalogAuthoringEnabled(process.env)?{catalogAuthoring:true,simpleOfferCreate:createSimpleOfferCreator(pool),detailingOfferCreate:createDetailingOfferCreator(pool),detailingOfferRead:createDetailingOfferReader(pool)}:{}),
    ...(schedulingAuthoringEnabled(process.env)?{schedulingAuthoring:true,offerSchedulingCreate:createOfferSchedulingCreator(pool),detailingSchedulingCreate:createDetailingSchedulingCreator(pool)}:{}),
    ...(detailingPublicationEnabled(process.env)?{detailingPublication:true,detailingPublicationApi:createDetailingPublicationApi(pool,customerOrigins),detailingAvailability:createDetailingAvailabilityReader(pool,customerOrigins),detailingReservationApi:createDetailingReservationApi(pool,customerOrigins)}:{}),
    ...(detailingFulfillmentCustomerEnabled(process.env)?{
      detailingFulfillmentCustomer:createDetailingFulfillmentCustomerApi(pool,customerOrigins,process.env),
      detailingFulfillmentOwner:createDetailingPublicationApi(pool,customerOrigins),
    }:{}),
    availability: createAvailabilityReader(pool),
    customerConfirmation: createCustomerConfirmation(pool),
    customerHold: createCustomerHoldWriter(pool),
    customerAvailability: createCustomerAvailabilityReader(pool),
    reservation: createReservationWriter(pool),
    confirmation: createBookingConfirmation(pool),
    draft: createDraftWriter(pool),
    // Simulated money only. mockPaymentsEnabled throws outside staging, so these
    // can never compose in production however the capability flags are set.
    ...(mockPaymentsEnabled(process.env)?{mockPayment:createMockPaymentWriter(pool,process.env),customerMockPayment:createCustomerMockPayment(pool,process.env),detailingPaymentApi:createDetailingPaymentApi(pool,customerOrigins,process.env)}:{}),
    // Publishing, reading publications, install health, version history and
    // rollback. None of these take or simulate a payment; they were previously
    // trapped behind the fake-payment gate, which is why an owner could not
    // publish or even read a publication in a production-mode deploy (gap G1).
    ...(paidPublicationEnabled(process.env)?{paidSimplePublication:true,paidInstallHealth:createPaidInstallHealthReader(pool,customerOrigins),customerFieldInstallHealth:createCustomerFieldInstallHealthReader(pool,customerOrigins),conditionalCustomerFieldInstallHealth:createConditionalCustomerFieldInstallHealthReader(pool,customerOrigins),paidPublication:createPaidPublicationReader(pool),paidCustomerFieldPublication:createCustomerFieldPublicationReader(pool,customerOrigins),paidConditionalCustomerFieldPublication:createConditionalCustomerFieldPublicationReader(pool,customerOrigins),paidPublications:createPaidPublicationListReader(pool),paidDrafts:createPaidDraftListReader(pool),paidVersionHistory:createPaidVersionHistoryReader(pool,customerOrigins),paidCustomerFieldVersionHistory:createCustomerFieldVersionHistoryReader(pool,customerOrigins),paidConditionalCustomerFieldVersionHistory:createConditionalCustomerFieldVersionHistoryReader(pool,customerOrigins),paidRollback:createPaidPublicationRollback(pool,customerOrigins),paidCustomerFieldRollback:createCustomerFieldRollback(pool,customerOrigins),paidConditionalCustomerFieldRollback:createConditionalCustomerFieldRollback(pool,customerOrigins),paidCustomerFieldRollbackReceipt:createCustomerFieldRollbackReceiptReader(pool,customerOrigins),paidConditionalCustomerFieldRollbackReceipt:createConditionalCustomerFieldRollbackReceiptReader(pool,customerOrigins)}:{}),
    ...(mockPaymentsEnabled(process.env)?{rentalMockPayment:createRentalMockPaymentWriter(pool,process.env)}:{}),
    ...(rentalHoldReferenceEnabled(process.env)?{rentalHoldReference:createRentalHoldReference(pool,customerOrigins)}:{}),
    authenticateOwner,
    ownerOrigins,
    customerOrigins,
    trustProxy: true, // Behind Render's TLS-terminating proxy (non-loopback peer).
    trustedProxyNetworks: process.env.BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS,
  });

  // ---- Public listening server: health/readiness + flow delegation --------
  const send = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(body));
  };

  const server = createServer({ maxHeaderSize: 16384 }, async (req: IncomingMessage, res: ServerResponse) => {
    attachRequestId(req, res);
    observeRequest(req, res);
    // Mispaired with a simulated-money database: serve nothing, not even the
    // probes, so the platform stops routing traffic to this instance.
    if (!simulatedPaymentGuard.serving()) {
      send(res, 503, { status: "unready", reason: "payment_provenance_mismatch" });
      return;
    }
    let path = "/";
    try {
      path = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      path = "/";
    }
    if (serveReleaseMetadata(req, res, path, releaseMetadata)) return;
    // Liveness: no auth, no I/O.
    if (req.method === "GET" && path === "/health") {
      send(res, 200, { status: "ok" });
      return;
    }
    // Readiness: no auth; a single bounded DB ping.
    if (req.method === "GET" && path === "/ready") {
      void pool
        .query("select 1")
        .then(() => send(res, 200, { status: "ready" }))
        .catch((error: unknown) => {
          console.warn(JSON.stringify({event: 'readiness_failed', category: readinessFailure(error)}));
          send(res, 503, { status: "unready" });
        });
      return;
    }
    // Staging-only, authenticated schema attestation. This is deliberately
    // separate from public /version: deployment metadata can be forged by a
    // stale environment value, while this reader proves the live database ran
    // the attestation migration through the server-side connection.
    if (await migrationAttestationHandler(req, res, path)) return;
    // Everything else is served by the authenticated flow BFF. The flow server
    // is never `.listen()`ed itself; we drive its request handler directly.
    flowServer.emit("request", req, res);
  });
  // Mirror the flow server's socket hardening on the listening server.
  server.requestTimeout = 20000;
  server.headersTimeout = 25000;
  server.keepAliveTimeout = 5000;

  const startListening = (): void => {
    server.listen(listenPort, "0.0.0.0", () => {
      // Keep deployment logs truthful without printing secrets or arbitrary env text.
      const environment = process.env.BOOKING_LUMIN_ENV === "staging" ? "STAGING" : process.env.BOOKING_LUMIN_ENV === "demo" ? "DEMO" : "PRODUCTION";
      console.log("@lumin/api listening on 0.0.0.0:" + listenPort + " (" + environment + "; real Supabase-JWT auth)");
      assistant?.start();
    });
  };
  // The first provenance check runs BEFORE the socket opens, so a process
  // paired with a simulated-money database never serves a single request. An
  // unreadable database yields 'unknown', not 'unsafe', and does not block
  // startup for legacy deployments. The production owner profile requires
  // affirmative verification before serving any request.
  void simulatedPaymentGuard.check().then(
    (verdict) => {
      if (verdict.status === 'unsafe' || (production && verdict.status !== 'safe')) {
        console.error("@lumin/api refused to start: " + (simulatedPaymentGuard.reason() ?? "payment provenance mismatch"));
        process.exit(1);
        return;
      }
      startListening();
    },
    // The reader never rejects; listen anyway rather than hang on a surprise.
    () => production ? process.exit(1) : startListening(),
  );

  // ---- Staging-only confirmation delivery driver --------------------------
  // Drains `booking.confirmed` outbox envelopes to the durable receipt ledger
  // via the existing confirmation outbox worker. Gated to STAGING + explicit
  // opt-in. The staging delivery provider acknowledges sends WITHOUT contacting
  // any real email/SMS provider, so it must never run in production; the env
  // gate enforces that. Only tenants with a connected provider connection AND a
  // ready planner config are drained (see confirmation-outbox-driver.ts).
  let confirmationDriver: ConfirmationOutboxDriver | undefined;
  if (process.env.BOOKING_LUMIN_ENV === "staging" && process.env.BOOKING_LUMIN_CONFIRMATION_DELIVERY === "1") {
    const rawInterval = Number(process.env.BOOKING_LUMIN_CONFIRMATION_DELIVERY_INTERVAL_MS ?? "15000");
    const intervalMs = Number.isInteger(rawInterval) && rawInterval >= 1000 && rawInterval <= 300000 ? rawInterval : 15000;
    confirmationDriver = createPoolConfirmationOutboxDriver(pool, createStagingConfirmationDeliveryProvider(), { intervalMs });
    confirmationDriver.start();
    console.log("@lumin/api confirmation delivery driver started (STAGING; mock delivery; interval " + intervalMs + "ms)");
  }

  // ---- Graceful shutdown ---------------------------------------------------
  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    console.log(`@lumin/api received ${signal}; shutting down`);
    simulatedPaymentGuard.stop();
    // Answers that are being written are stored as interrupted. That also ends their streams, which the server waits for.
    const assistantStopped = assistant?.stop();
    server.close(() => {
      void Promise.all([confirmationDriver?.stop(), assistantStopped])
        .catch(() => {})
        .finally(() => pool.end().finally(() => process.exit(0)));
    });
    // Hard deadline so a hung connection cannot block the platform.
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

main().catch((error: unknown) => {
  // Fail fast with a non-secret message.
  console.error(`@lumin/api failed to start: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
