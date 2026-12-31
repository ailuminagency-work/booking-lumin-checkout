# Frontend integration disposition — 31 December 2026

Target: `backup` from `a9cb8093989a69be50fadc5a9a1f1b1c4983685a`. Preserve the approved connected owner portal, current booking V5, and existing installations. This candidate changes no API, SQL, permissions, provider configuration, production or hosting source. No additional permanent branch is required.

## Reconciled source

| Candidate | Disposition |
| --- | --- |
| #349, `2b2ec054` | Transfer its customer-field review-step progression and test invoice printing with regression fixtures. Bring scoped filter memory and the existing test-invoice control into the current `OwnerOperationsPage`/`BookingRecord`, without a competing editor. Retain existing activity history and canonical payment, service, settings navigation; the historical `0160_owner_booking_schedule_activity.sql` collides with the installed `0160_tours_experiences_profile.sql`. Do not replay it. Existing newer owner operations cover a separate, authoritative history. The old service and payment-connection UI are not substituted for current inventory/processor screens. |
| #355, `a0ef5231` and #353, `1a5ed21d` | Overlapping staff UI proposals. Their shared font/theme and private Aruba/Island Stays owner assets were already adopted in `backup` (exact files). The present Command Center has a newer separate authenticated aggregate workspace and extensive route/access tests; its current suite and owner shell must not be replaced wholesale with the older report/shell/CSS. Retain history for further selective design review. |
| #94, `abb2215f`, #91, #90, #88 | Earlier template adoption UI and client/API/storage stack targets `ModeOwnerPortal`, a separate explicitly enabled local harness. The real owner flow is `OwnerSetup` with one locked business type and `OwnerInventoryPage`. Keep old template/adoption increment archived; historical migration 0033 conflicts with the current rental-confirmation migration. Do not enable local harness or expose earlier API for the Aruba pilot. |
| #69, #70 | Historical policy/document/loader runtime increments for an alternate product mode. Do not replace the current tenant-scoped published customer runtime and embed paths. Keep both heads for distinct compatibility/coverage review. |
| #253, #254 | Historical test Stripe connection writes and onboarding; distinct backend/provider gates and migration collisions. Current processor editor remains authoritative. No provider or payment action is activated through this integration. |
| #303, #302, #96, #95, #93, #92, #74, #73, #72 | Keep outstanding backend, test, artifact and planning increments available for separate reconciliation. No claim of full equivalence or safe branch deletion based solely on ancestry. |

## Acceptance boundaries

- Static registry regenerated and checked; retain existing routes and role gates. No private customer search terms are placed in URLs or storage. A new tenant/auth context starts a new filter memory.
- Test invoice controls are gated to staging, owner membership, current API availability and server-authoritative eligibility. Print reads a verified saved test invoice in an isolated document and is unavailable before issuance; no new financial operation.
- Older customer-field preview now requests a draft hold at the published review step, requires the currently selected verified slot, and returns to scheduling after a definitive hold rejection. No real payment enabled.
- Retain targeted unit and real-browser disposable PostgreSQL print tests, including one-page PDF, navigation/reload cleanup, selected invoice identity and unchanged financial and booking records. Full exact candidate CI and hosted staging acceptance must be recorded before claiming release-ready.
- For Aruba Life: new-account Google/email authentication, owner membership, one Tours & Experiences profile, service inventory, Journey, V5, published installation/headless connection, test payment and owner readback. No test fixture or private example workspace substitutes for the connected portal; do not enable live payments until the separate payment gate passes.
- The API on Render was independently verified at `a9cb8093` with staging metadata 0186 and health/readiness; the Netlify portal remained on `ffe0f3b9`. This candidate has not been deployed. Do not reapply 0185 or 0186.
