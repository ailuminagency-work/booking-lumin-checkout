# Wave 6 · Website adaptation and installation

**OPEN · Functional preview candidate · December 12, 2026.** Wave 5 base `80411ee31f41a5ddf02efd6f932588ade3c14b30`. Wave 7 stays closed. The installed experience is an explicit preview of a published form. No availability, quotes, holds, payments or bookings can be created by this module.

## What an owner can do

Open Booking Form, select a published offering and choose **Website & installation**. Enter the exact HTTPS website origin. For a generic site, analyze its public page or enter its presentation settings. For Framer, import the reviewed style JSON or enter the settings directly. Review values and customer states before saving. **Save style** requires a fresh matching read. **Install preview** pins the publication to that origin. Allow the origin on the Checkout host and use either the inline code once on the page or the Site ID property in the Framer adapter. Load the approved page and refresh status. A recent server check and a rendered browser check provide separate evidence.

## Reuse and boundaries

| Existing surface | Wave 6 behavior |
|---|---|
| Website discovery | Reuses the existing constrained website reader. Parses theme metadata, basic inline styles, local style rules and a small set of custom properties. The proposal is approximate. No page scripts, linked CSS, external fonts or arbitrary CSS are imported. |
| Portal and workflow | Existing Booking Form, service selection, version history and publication guard. A strict presentation profile covers fonts, colors, sizing, spacing, radius, controls, cards, motion, breakpoints and reference names. Fonts must exist on the host. No operational values are accepted in the style profile. |
| Wave 5 publication | Same versioned contract and validation, reused by the API and shared conditional fields. A preview load checks the active site, approved origin and publication, validates a fresh Journey session and retires it in the transaction recording the verified load. A concurrent profile change rolls that transaction back. |
| Checkout and SDK | A standalone ES module mounts into an isolated shadow root. The browser sends the Site ID to the preview endpoint without credentials. Checkout serves the module to configured exact origins. Website origins gain no access to owner endpoints. |
| Existing Aruba Life pilot | The old single-charter page and its inventory remain separate. Wave 6 uses the same shared path for the charter, Detailing and Rental. The Aruba Life style data is a test fixture. Native component references do not grant access to a project or copy its private properties. |
| Journey Assurance | The test runner compares an independent browser observation with the pinned contract and saved installation. It requires actual enabled inputs, the published version and preview method, and all 19 example states. Local authority over availability, resource selection, quotes, holds, payment or confirmation is blocked. The check covers the supported preview and does not certify arbitrary websites or transaction behavior. |

## Control and recovery contract

| Object and event | Guard and operation | Persisted effect and visible result | Failure and recovery |
|---|---|---|---|
| Published offering → Website & installation, Back to journey | Current owner and published contract. Read the website and recheck the Journey. | No write. The selected service remains visible. Returning refreshes the Journey. | Missing publication keeps the action hidden. Expired access clears the editor. A failed read offers Reload website. |
| Website origin, Platform, Analyze website, Import Framer style | Canonical HTTPS origin. Server reads the current offering before discovery. JSON imports accept presentation data only and cannot set the origin. | An editable proposal is shown. No settings or site changes until Save style. | Bad imports, invalid inputs and discovery failure leave manual entry available. |
| Font, color, radius, spacing, treatment, motion and width controls | Typed limits, readable contrast and increasing breakpoints. | Preview of the pending settings. Discard style changes restores the last read. | Invalid settings prevent saving. Busy state prevents repeat actions. |
| Save style | Owner, expected revision and unique mutation ID. Validate the profile on the server. | Profile, receipt and audit event. A fresh GET checks tenant, offering, exact document, revision and writer receipt. Style-only changes keep the Site ID and require a fresh load. | Stale writes conflict. Lost replies trigger readback without replaying a write. A different owner can read the profile without seeing or claiming the prior receipt. |
| Install preview, installation code and Site ID | Clean saved profile, current version and Journey installation. Server validates the pin. | One active binding per offering, revision, receipt and audit. Read-only inline code and Site ID appear after verification. | Changed origin or publication requires explicit replacement. The old binding cannot serve the new version. Stale or failed reads hide the snippet. |
| Refresh status, Reload website | Re-read the website and compare publication identity and issues. | HEALTHY means a verified load of the matching profile and publication within 15 minutes as of the check. UNKNOWN covers missing or expired proof. UPDATE_REQUIRED covers version or origin drift. BROKEN covers unavailable bindings. | A failed refresh locks the editor. Reload fetches current authority. Never use these indicators as confirmation of a payment or a remote page render. |
| Mobile, Tablet, Desktop, Customer state, Example state, Return to form, Reset preview fields | Shared conditional form, labeled examples, no checkout action. | State is local to preview. Hidden answers clear and reset clears visible answers. | Unavailable, expiry, processing, uncertainty and recovery use the same presentation. Unknown payment explicitly warns against paying again. |
| Inline mount, Framer Site ID, Try again, Retry | Valid site, registered module, staging environment, exact HTTPS origin. No component network activity on canvas or without a Site ID. | Fresh validated public contract. A successful load records preview health. No customer answers are submitted. | Bounded load failure, explicit retry. A changed binding requires new owner approval. |

## Aruba Life evidence

The selected **lumin** connection read the original Aruba Life project and edited only Aruba Life Booking Test. The original design provided Cal Sans, Inter, the two dark blue colors, off-white, the card language and the 1200, 810 and 390 layouts. The new unpublished `/journey-preview` page contains a linked Tour Package Card and `Booking/JourneyPreview.tsx`. The card links to the existing pilot on the test home page. The separate booking component is in its unconfigured state. The original site and that test home page were left unchanged.

Framer returned identical source for [the adapter](../examples/website-adaptation/JourneyPreview.tsx) and no diagnostics. Its desktop, tablet and phone layouts were inspected. The native card is a linked instance. Fields use the shared Booking Lumin form styled by the profile. The browser suite compiles the exact component with a substitute for Framer property registration and the render target. The hosted editor has no valid Site ID for this candidate yet.

## Deployment and recovery

- The API requires staging, the existing inventory, calendar and Journey flags, the approved Checkout origin, and `BOOKING_LUMIN_WEBSITE_ADAPTATION=1`. Public website discovery additionally requires the existing business import and website discovery switches. Build Portal and Checkout with their previous wave settings and `VITE_WEBSITE_ADAPTATION_STAGING=true`. Set `BOOKING_LUMIN_EMBED_ORIGINS` on the Checkout server to the exact approved HTTPS origins, comma separated.
- The isolated staging database currently has a different migration history. Its numbered migrations stop at 0140 alongside four separate Aruba pilot entries. The local replay through 0167 does not authorize blindly applying the intervening migrations. Compare both schema histories and rehearse on a disposable copy before changing that database.
- The checked staging deployments were Checkout `8a5917e1a598261b7867f6441998549ff00f0953` and Portal `4dd3b1ecfb25eec6716633c90ba85cb4df5e98f9`. Neither supplied this preview build. The existing remote is public. Use an approved private source destination for candidate CI and isolated staging. No hosting or production publication occurred in this run.
- To revert the preview, disable the new switches and remove the test origin from Checkout. Preserve records and older Journey installations. For a compatible style change, resave the prior reviewed style and recheck the loaded page. Rebinding a changed origin or version issues a fresh Site ID.
- **Remaining gate** — run the reviewed candidate on isolated staging, install a valid ID for the actual Framer test preview origin, check that page in a browser at all three breakpoints, reconcile it to the owner's published version and health, and verify the native experience. Only then consider freezing the wave. Live-provider certification is separate.

## Regression evidence

[Final machine-readable result](WAVE_6_WEBSITE_RESULT.json) · 15 browser checks, 40 layout observations, 19 customer state examples. Chromium 160.0.8195.19 exercised eight surfaces at 320, 390, 768, 1280 and 1920 CSS pixels. The last two runs returned matching Portal, Checkout and Framer test host hashes. Both used PostgreSQL 18.6 after a clean 165-migration replay through 0167. No unexpected business, reservation or financial writes were recorded.

| Acceptance story | Evidence |
|---|---|
| A · Aruba Life | The exact adapter code passed the local component host exercise. Missing Site ID and canvas were idle. A failed module load recovered by keyboard. A mixed-case ID resolved to the approved site. Guest count toggled a required question and removed the hidden answer. The actual Framer draft still awaits the hosted pairing. |
| B · Detailing | Review of the site's proposed colors, font and card radius, owner edit, save, refresh, installation on a separate origin, mobile versus shop conditions and CSS isolation. |
| C · Rental | A second public page produced different style suggestions. Location and category were read from the published contract. Changing category cleared a hidden driver answer. |
| D · Website change | A changed CSS radius needed a second explicit owner save. After a lost reply and a failed customer read, recovery applied the new radius at the same URL. Journey, catalog and scheduling records were unchanged. |
| Failure and recovery | Blocked writes, stale tabs, different business readback, expired owner access and re-publication were exercised. API and database checks covered another owner's read without access to the writer receipt, concurrent edits, origin replacement and a price change. The race regression requires zero unrevoked preview sessions after a failed validation. |
| Earlier waves | The Wave 1 browser suite passed all five profiles. Wave 2 passed 22 checks, Wave 3 passed 16, Wave 4 passed 18 and Wave 5 passed 16 on schema 0167. |

### Local test record

Across the workspace runs, 339 test files and 7,762 tests passed. The counts below deduplicate reruns. Five frontend host tests also passed. Type checks passed for workflow, runtime client, flow UI, Portal, Checkout and API. These are local results. GitHub Actions has not run for this candidate.

| Workspace | Files | Tests |
|---|---:|---:|
| Contracts | 26 | 639 |
| Core | 9 | 105 |
| Runtime client including the separately run website suite | 41 | 1,720 |
| API | 134 | 2,798 |
| Portal | 74 | 1,393 |
| Workflow | 18 | 396 |
| Flow UI | 10 | 245 |
| Checkout | 27 | 466 |

Two Windows runs with Node 24.15.0 lost different API fork workers. Both affected files passed independently. A threaded attempt also terminated. The full isolated API suite then passed in one run using Node 20.20.2, matching the CI major version, with two fork workers. No suite was disabled. The cause of the Node 24 process exits remains unconfirmed.

Use the network-denied Playwright invocation in [CI](../.github/workflows/ci.yml) with [the Wave 6 harness](../scripts/wave6-acceptance.mts). The Railway address is an intercepted alias in that harness. Authentication and website origins are synthetic. The built applications, HTTP handlers, database transactions and fresh readback use the product code.

The integration lead implemented the contracts, Portal, discovery, HTTP, SDK and Framer changes. `/root/persistence` implemented storage and reviewed the Portal, assurance and transaction corrections. `/root/adapted_view` implemented the shared preview and mount and reviewed stale Portal state and Framer retry behavior. `/root/acceptance` built and independently exercised the browser harness. Review and corrections cover the functional preview. They do not certify an unbound Framer deployment.
