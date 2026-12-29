# Wave 7 · Customer booking runtime

**Status — COMPLETE / FROZEN CORE for the supported functional scope.**

The freeze covers the paid synthetic paths below, the server-only atomic group foundation, and their recovery behavior. No open P0 or P1 was identified in that scope. Future changes must preserve these contracts or carry an explicitly reviewed migration. Hosted installation, remote CI, provider certification, owner operations and production release remain separate gates. Keep Wave 8 closed.

Built on Wave 6 commit `b356f5be508cee04c527bb207fa779bcfa42a9cd`. The earlier preview remains a preview. Wave 7 provides a separately authorized test transaction on that publication. No production payment, customer traffic, refund initiation, real website publication or Wave 8 work is authorized by this result.

## Contract and reuse

| Existing system | Role in customer transactions |
|---|---|
| HostedFlow, HostedJourneyFlow, HostedDetailingFlow, HostedRentalHoldReference | Existing hosted paths retain their own session and recovery contracts. No redirect of existing traffic. The rental hold reference alone does not confirm a rental. |
| Wave 5 publication and Wave 6 adaptation | The server checks the site, exact website origin, checkout origin, installation, business, active service, contract, version and binding digest. The preview contract still has no mutation capability. The test API has an additional allowlist. |
| Workflow, runtime client and Flow UI | The public protocol is in `packages/workflow/src/bookingRuntime.ts`. The SDK sends typed operations over credential-free HTTPS. The shared adapted shell renders reviewed styles. Only visible, bound questions and supported choices are accepted. |
| Pricing and inventory | Configuration becomes the existing Selection. The shared pricing engine computes all lines, tax, currency and deposit. A payment uses total plus deposit. Display uses the shared currency precision. Zero-value payment policies are outside this paid test path. |
| Availability, capacity and resources | Tenant-local choices are derived from the existing calendar engine. UTC claims cover full occupied intervals, including turnaround. A quote does not promise capacity. Both hold and settlement verify the selection. A competing claim can win between search and hold. |
| Confirmation and recovery | Existing payment confirmation, state history, resource claims and outbox are used. The new site-specific branch requires a matching durable test outcome and exact draft, allocations, amounts and version. The service and resource locks remain authoritative. |
| Housekeeping and earlier pilots | No migration of legacy checkout flows, no change to the prior hosted claims. The full browser additions here cover Detailing, Rental and two tours modes. |

## Business operations and controls

| Object and starting state | Event and guard | Domain action and persisted effect | Customer and owner readback | Failure and recovery |
|---|---|---|---|---|
| Installation, initial load | Mount with an approved site ID and exact origin | Status read checks the pinned installation and transaction. Session identity is a random per-site UUID in tab storage. The database stores its digest. | Current profile and configuration or saved transaction. No new booking on refresh. | Inaccessible storage, unapproved site or expired session never starts a payment. |
| Configuration | Select a published offering's choices, extras, guests, location and dates. Check availability. | Validate visible fields against the published Journey, apply price inputs and ask the calendar for the requested day and period. | The customer sees valid resources, times and capacity. No owner mutation. | Hidden fields and unsupported combinations are rejected. Change the selection and search again. |
| Available option | Choose an exact server departure | Reprove the date, range, resource and party size. Persist a quote with answers, service, line items, due amount, currency and deadline. | The quote summary is from a fresh server read. | No client-authored totals. Requote after material changes. A price change invalidating the publication requires the current link. |
| Quoted selection | Hold selection while still valid | One locked transaction creates the draft, claims and mutation receipt. Holds last up to ten minutes. The quote deadline also respects notice and preparation cutoffs. | Hold identity and server deadline survive refresh. The calendar includes the allocation. | Contention returns a conflict. No losing draft. Change selection releases eligible claims and resets the session. |
| Held selection | Enter customer, driver, age and visible custom fields. Review booking. | Validate required data before saving the review. A configured area must match the full comma-delimited suffix of the service address. This is a declared area check, with no geocoding. | A fresh review shows the customer, selection, schedule and quote. | Field guidance preserves editable input. Underage, invalid and incomplete submissions create no payment. |
| Review | Pay with test provider | Recheck price, eligibility, active allocation and deadlines. Write one durable simulated attempt. Reconcile the outcome in a separate database transaction. | Only a confirmed booking with a linked successful payment can show a reference. | Block repeated payment while processing, action required or unknown. Check status after loss. A terminal failure permits a fresh selection. |
| Pending simulator attempt | Verified provider outcome, bound to the exact tenant, booking, quote, intent, amount and currency | Record the outcome under the database row lock. A duplicate can reconcile only the same terminal outcome. | The trusted consumer invokes the same customer status logic. No browser credentials or secret values in the event. | A failed observation can be redelivered. A failed booking commit after an observed success can be retried by status. |
| Successful attempt | Status, signed simulator observation or original response | Validate the durable proof, consume all claims, link customer and payment, preserve the per-booking contact and answers, append history and queue one booking.confirmed event. | Direct database checks, owner detail reader and refreshed customer screen must agree. An email shared by two travelers does not overwrite the first traveler's contact. | Interrupted commit rolls back the business writes. Status resumes the same attempt. Late success after expiry remains unresolved and cannot issue a new charge. |
| Confirmed reservation | Reload or repeat the same operation | Read the original linked payment and reference. Keep the original version when a new Journey is published while the site grant remains active. | The original receipt remains pinned. No extra payment, capacity claim or event. | Site revocation or session expiry ends online receipt access. Contact the business before another payment. No automatic transfer to a new installation ID. |
| Required group of quoted legs | Internal server coordinator, one tenant, origin, reviewed amount, currency and contact | Check every leg, hold each, reprice, validate customer and allocate simulated payments. Confirm all within one transaction. Save one aggregate receipt plus itemized per-booking allocations. | Replaying the same group returns identical references. | Any failed leg rolls back all writes, including confirmation events. This is a synchronous simulator foundation only. Wave 3 package outlines remain unpublished. |

## Functional test boundary

The browser uses the built Checkout module, local HTTP service, synthetic site origins and real disposable PostgreSQL. The Aruba Life presentation comes from the reviewed design fixture. The module is imported with `mountBooking(element, siteId)` or registered as `lumin-journey-booking`. The independent preview mount and `lumin-journey-preview` retain their original behavior.

The deployment configuration must retain the earlier staging and Journey prerequisites. The test transaction additionally requires `BOOKING_LUMIN_OWNER_BOOKING_OPS=1`, `BOOKING_LUMIN_FAKE_PAYMENTS=1`, `BOOKING_LUMIN_CUSTOMER_RUNTIME=1` and an exact comma-separated `BOOKING_LUMIN_TEST_BOOKING_SITES` list on the server. Checkout must have the Wave 6 staging flags plus `VITE_CUSTOMER_RUNTIME_STAGING=true`. No public flag grants a transaction on its own. The simulator stores payment observations in PostgreSQL. Outcomes are chosen server-side. It never collects card data or calls a real provider.

### Framer test component

[Aruba Life Booking Test](https://framer.com/projects/qZn7NHirpjZ3IJPky2lG) contains the updated [JourneyPreview](../examples/website-adaptation/JourneyPreview.tsx) in `Booking/JourneyPreview.tsx`. The **lumin** connection returned the same source after writing, no diagnostics, and the existing component ID. Preview remains the default. Test booking requires an explicit Boolean property and an authorized installation. The unbound test page remains unpublished. There was no modification to the original Aruba Life project.

The browser suite compiles that exact source and supplies Framer property registration and render targets. The staging module URL is intercepted and hash checked. A failed module load issues no transaction request. Keyboard retry makes one initial status request. Both island flows use the test booking component. Detailing and Rental use the direct SDK mount. The Framer canvas is verified separately from browser execution. No disposable installation IDs belong in the actual editor.

### Recovery contract

Only an existing server-validated hold and current quote can enter payment. The simulator checks the database clock immediately before and after payment insertion. A deadline crossed during a write causes rollback. The next status read releases the allocations. A provider success received after the deadline remains unresolved and cannot authorize another attempt.

The customer remembers unsent inputs only in memory and only on a matching hold. Browser history restoration clears pending UI and reads status before showing payment controls. The countdown includes network time. Unavailable selections offer a fresh selection. Invalid fields have associated feedback and keyboard focus. No client countdown, saved draft or delayed HTTP response can confirm a reservation.

## Regression protection

Run with the external network denial import and disposable PostgreSQL as wired in `.github/workflows/ci.yml`. The browser suite also needs the Playwright module path specified by that job.

- `scripts/wave7-acceptance.mts` builds Checkout, publishes real fixtures, exercises the adapted websites and reconciles session, customer, booking, payment, resource, capacity, history, immutable snapshots and outbox. It records response loss, two-tab payment and keyboard controls at 320, 390, 768, 1280 and 1920 pixels.
- `scripts/wave7-recovery.mts` checks identity, competing customers, current prices, turnarounds, conditional answers, provider uncertainty, expiry, failed commit and publication changes.
- `scripts/test-wave7-group.mts` runs all four lifecycle profiles, per-reservation contact readback, a nonzero rental deposit, minimum age, aggregate amount mismatch, second-leg interruption and a concurrent group retry.
- `apps/api/src/payment-attestation.integration.mjs` checks the actual database reader and migration guard. Migration 0170 pins the changed payment writer and its new allocation helpers while retaining the existing 0151 checks.
- Checkout component tests exercise opt-in controls, conditional fields, disabled states, retry guidance, uncertain results, currency precision and recovery. The runtime client separately checks receipt and customer identity before displaying the booking-specific contact.

## Acceptance record

[Read the five receipts and the reconciled counts](WAVE_7_CUSTOMER_RUNTIME_RESULT.json). This file omits request bodies, personal details and browser session identities. The built module SHA-256 was `d03666f73540487fbf985216e9229875f9258d47b32d9e114798414864c97f06`. The browser, recovery and group runs used fresh loopback PostgreSQL 18.6 databases through migration 0170, with 168 migrations applied. External network access was blocked. No provider credentials were used.

| Customer action | Verified due (USD) | Failure exercised and recovered |
|---|---:|---|
| Mobile detail | 262.50 | Unsupported area and invalid phone corrected. Payment response lost after write. |
| Shop detail | 237.50 | Hold blocked before send. Reload during payment. Failed outcome write followed by repeated delivery. |
| Three-day rental | 310.00 | Two tabs submitted different payment action keys concurrently. One response was lost. Both retrieved the same receipt. |
| Private charter, six guests | 960.00 | Module load failed. Keyboard retry restored the form. Hold response lost after allocation. One vessel reserved. |
| Shared departure, six guests | 505.00 | Customer save response lost. Duplicate success notifications arrived before the processing reply. Six seats committed. |

Chromium 160.0.8195.19 completed 19 browser checks, including keyboard activation of the primary controls and reload. There were 196 layout observations at 320, 390, 768, 1280 and 1920 pixels plus 810 and 1200 for the Aruba flows, no detected horizontal overflow and 30 screenshots. Five customer records matched five confirmed bookings, five test attempts, five payment rows, five consumed resource reservations, four consumed capacity holds and five durable confirmation events. The rental used the exclusive resource claim alone. Refund count was zero.

The 22 recovery checks covered identity, expiry, provider states, stale price and publication, contention and failed persistence. A real owner calendar edit blocked both an enclosing rental and a turnaround-only conflict. Removing maintenance restored the vehicle. A delayed payment insert expired and rolled back without an attempt. Two independent sessions competed for the last detailing slot. Only the winner could save the same guest details and pay. The SDK transport held back a processing response during two success observations in the simulator ledger. Status and retry returned the original payment. Late provider success after expiry stayed unresolved. A database failure after earlier provider success left no partial confirmation and status recovery committed once. The eight lifecycle and group checks included repeated customer email, driver age, deposit allocation and interruption during the second leg. The browser checks also delivered signed test outcomes over loopback HTTP through two workers with independent verification contexts. Live-provider delivery and cross-device transfer of an existing session are outside this contract.

The first Wave 5 rerun timed out waiting for the draft restoration notice. The captured screen still showed the correct unsaved label. The test previously pressed Back on the URL change alone. It now requires the Services & Pricing heading to appear and the editor input to detach before going Back. The original restoration, label and database revision assertions are unchanged. The full Journey rerun passed all 16 checks. Independent review accepted the synchronization change.

The Wave 1–6 acceptance harnesses ran against the same application source and schema head 0170. The local source tree before these two ledger updates was `257ff74a2c68d1d6fcc08a2c6b5bf8cbe59b1de3`. GitHub CI on the final commit is still pending. The prior payment attestation suite rejected 318 drift cases. No migration changed during this follow-up.

The seven local Vitest suites passed 6,703 tests in this follow-up. The API passed 2,798, Checkout 496, adapters 407, the runtime client 1,722, contracts 639, workflow 396 and Flow UI 245. Typechecks passed in the same seven workspaces. The Playwright scenarios, profile database tests and recovery checks are separate from this total.

| Regression suite | Observed result on disposable infrastructure |
|---|---|
| Wave 1 | Five owner profiles, 72 profile checks, synthetic sign-in, import and creation concurrency |
| Wave 2 | 22 checks, 65 layout observations |
| Wave 3 | 16 checks, 60 layout observations |
| Wave 4 | 18 checks, 45 layout observations |
| Wave 5 | 16 checks, 45 layout observations |
| Wave 6 | 15 checks, 40 layout observations, including the unchanged preview default |
| Wave 7 | 19 browser checks, 196 layout observations, 22 recovery checks and eight lifecycle and group checks |

## Review ownership and remaining boundaries

In the follow-up to `43ecbd5347b59ac7d476cd100a6d06bd1788748c`, the integration lead handled the payment cutoff, signed simulator consumer, Framer component, browser delivery and reconciliation checks. `/root/customer_recovery` handled customer controls and failure states. `/root/rental_proof` verified maintenance, stale quotes and mid-write expiry. `/root/transaction_review` identified the timing and failed-delivery retry issues and accepted their corrections. `/root/final_gate` reviewed the interface and identified the missing test-mode loader retry. That test subsequently passed in Chromium. The independent reviewer rechecked the final staged test, Framer source digest and database receipt identities and found no unresolved P0 or P1 in the bounded functional core.

The integration lead owned scope, pricing, calendar reuse, commands, group coordination, readiness and integration. `/root/lifecycle` owned the allocation and confirmation adapter, immutable snapshots and owner reader. `/root/customer_view` built the adapted controls and recovery scenarios. `/root/browser_runtime` built and exercised the independent browser and database checks. `/root/wave7_governor` reviewed the integrated behavior and identified the readiness, repeated-contact, currency, cutoff and recovery issues.

Customer acceptance ends at the committed reservation and durable event. It does not establish delivery to an inbox, staff access, the full Portal answers display or a live payment. The owner HTTP reader and client have separate checks. A real owner Portal browser read of two bookings sharing an email remains distinct from those checks.

Wave 6 remains open for the hosted Framer test project. The canonical remote is public, and the existing staging database has a different migration history as recorded in the Wave 6 ledger. Keep reviewed source private and rehearse migration reconciliation in isolation before any staging rollout. No Wave 8 activation or hosted score increase follows from this disposable proof.
