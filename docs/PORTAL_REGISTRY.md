# Booking Lumin route and component registry

Generated from application source with `node scripts/portal-registry.mjs`. Use `--check` to detect drift or `--audit path/to/report.json` for per-control source locations, handlers, links, settings, imports and asset candidates.

Counts describe static JSX sites. A mapped control can render many times and a conditional site may be hidden. Categories overlap. Review counts flag native buttons without an obvious binding. Component props, delegated actions, permissions and runtime availability require separate verification.

| App | Modules | Components | Actions | Fields | Tab sites | Overlays | Links | Editors | Settings sites | Review |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| portal | 190 | 371 | 793 | 722 | 21 | 41 | 268 | 52 | 136 | 0 |
| checkout | 49 | 71 | 104 | 89 | 0 | 2 | 1 | 6 | 12 | 0 |
| command-center | 22 | 25 | 26 | 28 | 0 | 0 | 43 | 0 | 0 | 0 |

## Owner portal

| Path | Router | Possible renderers or connected slots |
| --- | --- | --- |
| `/book` | `DemoWorkspace` | `CustomerEmbedPage` |
| `/book/:serviceId` | `DemoWorkspace` | `CustomerEmbedPage` |
| `/` | `PortalRoutes` | `DashboardPage`, `dashboard`, `section` |
| `/bookings` | `PortalRoutes` | `BookingsPage`, `bookings`, `operations` |
| `/bookings/legacy` | `PortalRoutes` | `bookings` |
| `/bookings/:bookingId` | `PortalRoutes` | `BookingsPage`, `UnavailablePage`, `bookingDetail`, `operations` |
| `/calendar` | `PortalRoutes` | `DemoCalendarPage`, `UnavailablePage`, `calendar` |
| `/calendar/availability` | `PortalRoutes` | `AvailabilityPage`, `UnavailablePage`, `calendar` |
| `/settings/availability` | `PortalRoutes` | `calendar` |
| `/calendar/*` | `PortalRoutes` | `UnavailablePage` |
| `/workers` | `PortalRoutes` | `UnavailablePage`, `WorkforcePage`, `workers` |
| `/workers/*` | `PortalRoutes` | `UnavailablePage`, `workers` |
| `/leads` | `PortalRoutes` | `LeadsPage`, `UnavailablePage`, `operations` |
| `/payments` | `PortalRoutes` | `PaymentsPage`, `UnavailablePage`, `payments` |
| `/payments/:paymentId` | `PortalRoutes` | `PaymentsPage`, `UnavailablePage`, `payments` |
| `/documents` | `PortalRoutes` | `DocumentsPage` |
| `/communications` | `PortalRoutes` | `CommunicationsPage`, `UnavailablePage` |
| `/policies` | `PortalRoutes` | `PoliciesPage`, `UnavailablePage` |
| `/operator` | `PortalRoutes` | `OperatorPage`, `UnavailablePage`, `operator` |
| `/analytics` | `PortalRoutes` | `AnalyticsPage`, `UnavailablePage`, `analytics` |
| `/booking-journey` | `PortalRoutes` | `DemoBookingJourneyPage`, `UnavailablePage`, `journey` |
| `/customers` | `PortalRoutes` | `CustomersPage`, `UnavailablePage`, `operations` |
| `/customers/:customerId` | `PortalRoutes` | `CustomersPage`, `UnavailablePage`, `operations` |
| `/leads/:leadId` | `PortalRoutes` | `LeadsPage`, `UnavailablePage`, `operations` |
| `/services/*` | `PortalRoutes` | `inventory` |
| `/services` | `PortalRoutes` | `ServicesPage`, `services` |
| `/services/resources` | `PortalRoutes` | `ResourcesPage`, `UnavailablePage` |
| `/services/templates` | `PortalRoutes` | `UnavailablePage`, `→ /services` |
| `/services/new` | `PortalRoutes` | `ServiceBuilderPage`, `UnavailablePage` |
| `/services/:serviceId/edit` | `PortalRoutes` | `ServiceBuilderPage`, `UnavailablePage` |
| `/services/:serviceId` | `PortalRoutes` | `ServiceDetailPage`, `UnavailablePage` |
| `/pricing/*` | `PortalRoutes` | `UnavailablePage`, `→ /services/new` |
| `/invoices/*` | `PortalRoutes` | `UnavailablePage` |
| `/embed` | `PortalRoutes` | `CheckoutConfigPage`, `UnavailablePage`, `embed` |
| `/embed/legacy` | `PortalRoutes` | `→ /embed` |
| `/embed/*` | `PortalRoutes` | `UnavailablePage` |
| `/media` | `PortalRoutes` | `MediaLibraryPage`, `UnavailablePage`, `media` |
| `/integrations` | `PortalRoutes` | `IntegrationsPage`, `UnavailablePage`, `→ /settings/integrations` |
| `/integrations/*` | `PortalRoutes` | `UnavailablePage` |
| `/settings` | `PortalRoutes` | `SettingsPage`, `UnavailablePage`, `settings` |
| `/settings/business` | `PortalRoutes` | `SettingsPage`, `UnavailablePage`, `settings` |
| `/settings/*` | `PortalRoutes` | `UnavailablePage`, `settings` |
| `/*` | `PortalRoutes` | `section` |

The portal router shares declarations across modes. A demo renderer is only a possibility for explicit demo mode. Lowercase slot names refer to the connected controller. Capability and role checks determine which slots are supplied.

## Connected portal

| Slot | Controller or loader |
| --- | --- |
| `payments` | `ConnectedPayments` |
| `operator` | `ConnectedAssistant`, `p` |
| `analytics` | `ConnectedAnalytics` |
| `operations` | `OwnerOperationsPage` |
| `journey` | `loadJourney` |
| `connectedIntegrations` | `operatingSettings` |
| `canSwitchResources` | `role` |
| `calendar` | `OwnerCalendarPage` |
| `media` | `OwnerMediaPage` |
| `dashboard` | `ConnectedDashboard`, `ConnectedOverview`, `ConnectedPaymentAttention` |
| `settings` | `ConnectedSettings`, `OperatingSettingsPage` |
| `bookings` | `bookingList` |
| `bookingDetail` | `bookingDetail` |
| `services` | `serviceList()` |
| `inventory` | `loadInventory` |
| `embed` | `ConnectedBookingFormLoader`, `p`, `section` |

## Compatibility and navigation maps

| Source | From | To |
| --- | --- | --- |
| `CONNECTED_TARGETS` | `/integrations` | `/settings/integrations` |
| `CONNECTED_ALIASES` | `/settings/availability` | `/calendar/availability` |
| `CONNECTED_ALIASES` | `/settings/payments` | `/payments` |
| `LEGACY` | `/availability` | `/calendar/availability` |
| `LEGACY` | `/resources` | `/services/resources` |
| `LEGACY` | `/checkout` | `/embed` |

## Customer checkout

| Path relative to the configured base | Renderer |
| --- | --- |
| `/journey-paypal` | `PayPalReturn` |
| `/flow/:installationId` | `HostedInstallationFlow` |
| `/journey/installation/:installationId` | `HostedOwnerJourney` |
| `/journey/flow/:installationId` | `HostedJourneyFlow` |
| `/journey-fields/flow/:installationId` | `HostedJourneyCustomerFieldFlow` |
| `/detailing/flow/:installationId` | `HostedDetailingFulfillmentFlow` |
| `/rental/flow/:installationId` | `HostedRentalHoldReference` |
| Connected default | `ConnectedCheckout` |
| Explicit demo default | `DemoCheckoutEntry` |

Checkout validates URL formats and modes in [App.tsx](../apps/checkout/src/App.tsx). The dedicated /checkout/ alias is limited by the published route prefix. Invalid published links fail closed.

## Command Center demo routes

| Path | Router | Renderer |
| --- | --- | --- |
| `/` | `DemoWorkspace` | `Overview` |
| `/businesses` | `DemoWorkspace` | `Businesses` |
| `/businesses/:businessId` | `DemoWorkspace` | `BusinessDetail` |
| `/bookings` | `DemoWorkspace` | `Bookings` |
| `/economics` | `DemoWorkspace` | `Economics` |
| `/subscriptions` | `DemoWorkspace` | `Subscriptions` |
| `/usage` | `DemoWorkspace` | `Usage` |
| `/health` | `DemoWorkspace` | `Health` |
| `/integrations` | `DemoWorkspace` | `Integrations` |
| `/support` | `DemoWorkspace` | `Support` |
| `/audit` | `DemoWorkspace` | `Audit` |
| `/permissions` | `DemoWorkspace` | `Permissions` |
| `/release` | `DemoWorkspace` | `Release` |
| `/*` | `DemoWorkspace` | `section` |

The signed-in Command Center uses [ConnectedCommandCenter](../apps/command-center/src/connected/ConnectedCommandCenter.tsx) with permission-checked views. Its view keys are `platform_business_stats`, `platform_booking_stats`, `platform_economics`, `platform_integration_health`.

## Workspace entry components

| Module | Declared components and lazy bindings |
| --- | --- |
| [checkout/src/App.tsx](../apps/checkout/src/App.tsx) | `HostedOwnerJourney`, `HostedDetailingFlow`, `HostedDetailingFulfillmentFlow`, `HostedRentalHoldReference`, `HostedJourneyCustomerFieldFlow`, `HostedJourneyFlow`, `ConnectedCheckout`, `RouteLoadingBoundary`, `RouteLoading`, `StepBody`, `Shell`, `HostedInstallationFlow`, `PayPalReturn`, `App`, `DemoCheckoutEntry` |
| [checkout/src/connected/ConnectedCheckout.tsx](../apps/checkout/src/connected/ConnectedCheckout.tsx) | `ConnectedCheckout`, `RequestForm` |
| [command-center/src/App.tsx](../apps/command-center/src/App.tsx) | `ErrorBoundary`, `App`, `DemoWorkspace` |
| [command-center/src/connected/ConnectedCommandCenter.tsx](../apps/command-center/src/connected/ConnectedCommandCenter.tsx) | `ConnectedCommandCenter`, `AggregateWorkspace` |
| [portal/src/App.tsx](../apps/portal/src/App.tsx) | `FlowPortal`, `ModeOwnerPortal`, `ConnectedPortal`, `ErrorBoundary`, `PortalModeLoading`, `OwnerPortalEntry`, `PortalApplication`, `DemoWorkspace`, `App` |
| [portal/src/components/Layout.tsx](../apps/portal/src/components/Layout.tsx) | `PortalShell`, `Layout` |
| [portal/src/components/PortalRoutes.tsx](../apps/portal/src/components/PortalRoutes.tsx) | `AvailabilityPage`, `BookingsPage`, `DemoCalendarPage`, `CheckoutConfigPage`, `CustomersPage`, `DashboardPage`, `IntegrationsPage`, `MediaLibraryPage`, `ResourcesPage`, `ServiceDetailPage`, `ServicesPage`, `ServiceBuilderPage`, `SettingsPage`, `LeadsPage`, `PaymentsPage`, `DocumentsPage`, `CommunicationsPage`, `PoliciesPage`, `OperatorPage`, `AnalyticsPage`, `WorkforcePage`, `DemoBookingJourneyPage`, `UnavailablePage`, `RouteWait`, `PortalRoutes` |
| [portal/src/connected/BookingStudio.tsx](../apps/portal/src/connected/BookingStudio.tsx) | `Choices`, `StepDesign`, `GuidedInstall`, `GuidedCanvas` |
| [portal/src/connected/ConnectedBookingFormWorkspace.tsx](../apps/portal/src/connected/ConnectedBookingFormWorkspace.tsx) | `ConnectedBookingFormWorkspace` |
| [portal/src/connected/ConnectedNotificationSettings.tsx](../apps/portal/src/connected/ConnectedNotificationSettings.tsx) | `ConnectedNotificationSettings` |
| [portal/src/connected/ConnectedPortal.tsx](../apps/portal/src/connected/ConnectedPortal.tsx) | `ConnectedPortal`, `ConnectedAssistant` |
| [portal/src/connected/ConnectedSettings.tsx](../apps/portal/src/connected/ConnectedSettings.tsx) | `ConnectedSettings` |
| [portal/src/connected/OperatingSettingsPage.tsx](../apps/portal/src/connected/OperatingSettingsPage.tsx) | `ReadState`, `OperatingSettingsPage`, `OwnerSettings` |
| [portal/src/connected/OwnerCalendarPage.tsx](../apps/portal/src/connected/OwnerCalendarPage.tsx) | `OwnerCalendarPage`, `CalendarContent` |
| [portal/src/connected/OwnerInventoryPage.tsx](../apps/portal/src/connected/OwnerInventoryPage.tsx) | `Summary`, `State`, `LinkedOfferings`, `OwnerInventoryPage`, `Catalog` |
| [portal/src/connected/OwnerJourneyPage.tsx](../apps/portal/src/connected/OwnerJourneyPage.tsx) | `OwnerJourneyPage`, `SettingsLegacyLink`, `JourneyHeading`, `Composer`, `JourneyDialog` |
| [portal/src/connected/OwnerMediaPage.tsx](../apps/portal/src/connected/OwnerMediaPage.tsx) | `OwnerMediaPage`, `Library` |
| [portal/src/connected/OwnerOperationsPage.tsx](../apps/portal/src/connected/OwnerOperationsPage.tsx) | `OwnerOperationsPage` |
| [portal/src/connected/PaymentWorkspace.tsx](../apps/portal/src/connected/PaymentWorkspace.tsx) | `Checkout`, `Sheet`, `Domains`, `PaymentWorkspace`, `Workspace` |
| [portal/src/connected/V5Inspector.tsx](../apps/portal/src/connected/V5Inspector.tsx) | `Hint`, `Range`, `Toggle`, `Select`, `Accent`, `ThemeDialog`, `Responsive`, `V5Inspector` |
| [portal/src/connected/V5Studio.tsx](../apps/portal/src/connected/V5Studio.tsx) | `V5Studio`, `InventoryStudio`, `Studio` |
| [portal/src/pages/ServiceBuilder.tsx](../apps/portal/src/pages/ServiceBuilder.tsx) | `ServiceBuilderPage` |
| [portal/src/pages/Settings.tsx](../apps/portal/src/pages/Settings.tsx) | `SettingsPage` |
| [portal/src/pages/platform/BookingJourneyComposer.tsx](../apps/portal/src/pages/platform/BookingJourneyComposer.tsx) | `BookingJourneyComposerPage`, `Example`, `OwnerWalkthrough` |
| [portal/src/pages/platform/DemoBookingJourneyPage.tsx](../apps/portal/src/pages/platform/DemoBookingJourneyPage.tsx) | `DemoBookingJourneyPage` |

The detailed audit includes nested helper components, imports and dynamic imports with literal paths. Unused bindings are lexical candidates. Reachability starts at each main.tsx and follows relative module paths. Public files, shared packages, vendor aliases and external embeds can be referenced outside this graph. Do not delete any candidate on this evidence alone.
