# Booking Lumin feature ownership

## Functional changes from the Harbor staging baseline

| Surface | Authoritative operation | Limits |
|---|---|---|
| Services and Media | Owner inventory saves the offering first. Owner Media stores and verifies the image and assignment. A second save cannot silently replace another tab's cover. The assistant proposes covers from the existing library (`media.cover`) through the same `setCover`. | Browser galleries and public installation photos remain separate. A failed photo does not recreate the service. |
| Service recovery | Portal session handoff plus current authenticated membership and inventory revision | Ten minutes, explicit restore, no selected files or automatic submissions |
| Global assistant | Existing assistant tools and approvals. `AssistantDock` keeps the one `ConnectedAssistant` mounted: a panel beside every authorized page, the page itself on /operator | Review uploaded material separately. Apply only after approval. Hosted inference requires a configured model and credential. |
| Journey | Shared arrangement validator in the workflow package, and `POST /api/assistant/arrangement` for the words of the owner | Service eligibility controls date and package order. The assistant only chooses from the eligible groupings. No automatic publishing or inquiry conversion. |
| Booking Form look | `public.booking_appearance` (0183), one design and up to 24 themes for the business. The page saves it, and the assistant proposes it (`appearance.save`) with a preview on the card | Published forms and websites keep theirs until the owner takes the saved one over. No free styles, no logo and no other form through the assistant. |
| Tours | Inventory duration, owner calendar and existing allocation path | Up to seven elapsed days for supported guest offers. A date-limited offer keeps its own price. One seasonal discount inside a published tour form, decided by the server at checkout. No atomic multi-leg itinerary. The assistant proposes package dates (`calendar.dates`), the seasonal price and request-only forms through the same owner operations. |

Run `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/test-service-media.mts` to replay the migrations and exercise tenant boundaries, stale tabs, replacement, removal and rollback in the existing disposable database harness.

Use this guide with [the route and component registry](PORTAL_REGISTRY.md). The implementation of an action belongs to its business operation. A shortcut opens that action with the same service, business, permissions and pending-change checks. A missing capability stays unavailable. Demo data never fills a connected view.

## Selection and publication

- `offering-selection.ts` selects the existing tenant service. `V5Inventory` converts the matching inventory and Journey into a display model. Read the offering again after edits. A missing or stale record requires a refresh. The earlier forms editor retains its own publication contracts.
- `WebsiteAdaptation` proposes supported saved appearance properties for owner review. Apply and install explicitly. A local cover file remains browser-scoped until transferred with the existing design export. Preview and payment use the published service and version. The Netlify staging test page loads the Railway module under the registered website origin.
- Assistant preparation can include owner-reviewed text, Word and PDF files and pictures with an available model and catalog permission. A long list is read in parts, one question after the other. Approval remains mandatory. A saved booking form links to the same service in the existing arrangement editor. Never infer a payment or a booking from a chat response.

## Authoritative surfaces

| Operation | Owner and shared implementation | Contracts to preserve |
|---|---|---|
| Entry and account selection | `ConnectedPortal`, `ConnectedSignIn` and the existing Supabase client | Verify membership on sign-in, reload and tenant changes. Preserve return handling and prevent credentials from crossing application origins. |
| Shell and visual behavior | `Layout`, shared control styles, `lumin-theme.css` and `workspace-layout.css` | Maintain keyboard focus, reduced motion, usable zoom and responsive layouts. Keep the same capability gates in every navigation size. |
| Business and location defaults | `OwnerSetup`, `OperatingSettingsPage` and `BusinessEditor` | Use business profile initialization, operating settings and revisions. No second profile source. |
| Services, packages and options | `OwnerInventoryPage` and `InventoryForms` | Keep price, duration, add-ons and service schedule with the offering. Use the inventory API with a fresh readback. Preserve simple and Detailing records. |
| Resources, assets and media | Resource inventory and `OwnerMediaPage` | Reuse the media library from resource and appearance contexts. Upload and usage permissions differ from equipment capacity. |
| Calendar and availability | `OwnerCalendarPage` and service-specific scheduling controls | Keep business hours and blocks separate from offering schedules. Server availability and reservation rules decide whether a time is free. |
| Workforce and allocations | Roster and planning APIs | A planning allocation does not confirm an appointment or authorize a payment. A demo workforce page cannot provide connected operations. |
| Journey composition | `OwnerJourneyPage`, `JourneyArranger` and the existing map | Arrange supported steps. Validate order, conditions, dependencies and protected payment and confirmation behavior in the same editor. |
| Appearance and preview | `V5Studio`, `V5Sources` and shared Flow UI | The chosen journey supplies the screens. Preserve saved presentation and form-specific controls. Keep sample previews distinct from published links. |
| Installation and publication | Existing form and journey publishers, version readers and `CopyInstallationSnippet` | Require a verified tenant, version, installation and allowed website origin. Preserve older installation and rollback contracts. |
| Customer checkout | Existing public Checkout flows and `journey-embed` | Preserve server prices, capacity, holds, recovery and exact session provenance. Never substitute owner sign-in for a customer checkout. |
| Bookings, customers and leads | `OwnerOperationsPage`, booking detail and earlier booking readers | Use the existing record ID. Cancellation, rescheduling and fulfillment have different permissions. Cancellation never initiates a refund. |
| Payments | `PaymentWorkspace`, `PaymentProcessors` and the existing transaction views | Account facts, current provider verification and paid booking evidence are distinct. Preserve processor-neutral contracts, webhooks and exclusive claims. Never retry an uncertain payment automatically. |
| Assistant ([state of the work](ASSISTANT_LEDGER.md)) | `ConnectedAssistant`, assistant permissions, tools and proposal approvals | Reuse the global owner's context. A journey suggestion, settings explanation or payment question must not grant extra tools or apply a financial action. |
| Notifications and documents | Notification settings, confirmation outbox, recorded receipts and booking document APIs | Distinguish recorded send evidence from customer delivery. Keep test documents marked. |
| Integrations | `ConnectedIntegrationsOverview` and existing provider editors | Contextual links reuse the provider editor. Display the actual enabled capabilities. |
| Dashboard and analytics | `ConnectedDashboard`, `ConnectedOverview` and `ConnectedAnalytics` | Use authorized period counts and records. Keep demo metrics outside connected mode. |
| Command Center | `ConnectedCommandCenter` and restricted platform reads | Keep internal controls separate from the business owner portal. Verify internal permissions independently. |

## Reconciliation decisions

- December 31 integration on `backup` (`a9cb8093` baseline): reconcile PR #349's forward-only customer-field review step, issued test-invoice PDF and scoped booking filter retention into their existing routes. The current `BookingRecord` already renders schedule history, `PaymentWorkspace`/`PaymentProcessors` own processor configuration, and `OwnerInventoryPage` and `OperatingSettingsPage` own service and settings operations. Do not import a second legacy service or payment editor. PR #349's historical 0160 migration collides with the installed Tours profile and is not replayed. See [frontend integration disposition](FRONTEND_INTEGRATION_2026-12-31.md) for retained work and release gates.
- The reviewed Base44 visual source is [faddf87d](https://github.com/ailuminagency-work/booking-lumin-checkout/commit/faddf87d2a3f5dc23ae503c8d25c6e77a7498575). Transfer shared appearance and accessibility improvements into the current controls. The visual QA fixture does not define a product route.
- [PR #377](https://github.com/ailuminagency-work/booking-lumin-checkout/pull/377) is already in the integration history. [PR #387](https://github.com/ailuminagency-work/booking-lumin-checkout/pull/387) adds demo Tours behavior. Keep vacation dates, questions, selections and capacity checks in the demo context. Connected overnight reservations require their own verified server contract.
- [PR #77](https://github.com/ailuminagency-work/booking-lumin-checkout/pull/77) and [PR #79](https://github.com/ailuminagency-work/booking-lumin-checkout/pull/79) proposed earlier migrations numbered 0032 and 0033. Those numbers now belong to atomic and rental confirmation. Business profiles use 0044, 0054 and 0160. The 0095 capacity guard and 0169 website allocation checks cover the active scheduled pathway. Preserve the old terminology, template hints and optional unscheduled-service distinction for separate review.
- The existence of a merged change, successful automation or an archived branch does not establish availability in a connected business. Test the actual credentials, capabilities and deployment before describing an operation as available.

## Maintenance

Update this file whenever ownership moves. Regenerate the registry and run targeted component, route and API tests. Check saved IDs, old bookmarks, user roles, isolated test payments and reload behavior before removing an entry. Record the source commit, deployed revisions, test scope and outstanding gaps in release evidence. Keep private recovery files and customer data out of this repository.
