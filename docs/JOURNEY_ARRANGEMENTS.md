# Booking Lumin • Journey arrangements

## A · Baseline and plan

DONE (verified) — Local checkout `work/booking-check-integration`, GitHub `ailuminagency-work/booking-lumin-checkout`, clean branch `codex/booking-form-v5` at `31485a470ec0c1c087f1b6b2f3542a5dae0ea68b` before editing. Fetched `refs/heads/base44/frontend-system100` into FETCH_HEAD at `ed99fff0cf7b7363462fa079fb31c3dfb99d52aa`. Both trees are `670c86762726830babb329fbb2b69ee0cf0e8c4b`. No applicable tracked AGENTS.md. Read the two identical master prompts, three unique references, `OWNER_JOURNEY_COMPOSER.md` and current code. Work targets local development only, Windows, Node 24.15.0, npm 11.12.1. No publishing or deployment.

Plan — Store only bounded optional grouping settings on the existing journey. Keep the ordered step instances and workflow intact. Share grouping across map, draft, owner preview, hosted owner form and demo walkthrough. Evaluate scoped proposals before selection. Leave the general assistant and transaction flows separate. Re-run tests and inspect the rendered service route.

| Reference or area | Decision | Evidence and boundary |
| --- | --- | --- |
| 01 • entry | EXTEND | `apps/portal/src/pages/Services.tsx` ServiceDetailPage and `connected/OwnerInventoryPage.tsx` already reach `connected/JourneyEditor.tsx`. Preserve Setup, manual map, /booking-journey and /embed. No new destination. |
| 02 • compare | REUSE | `packages/flow-ui/src/JourneySurface.tsx`, JourneyPresentation photos and calendar serve this owner contract. `connected/V5Sources.ts` maps other paid/request sources. Do not rebind a service to those sources or generate a second customer form. |
| 03 • map and live preview | EXTEND | `JourneyCanvas.tsx`, JourneyEditor, JourneyStepDetails and OwnerJourneyPage have synchronized selection, move, rule, check, preview, revision and publish controls. Mark visible groups alongside the protected sequence. |
| Scope, service and inputs | KEEP | `connected/OwnerJourneyPage.tsx` checks owner, inventory, tenant, revisions and ID. `demo-onboarding/demoJourney.ts` journeyOffering maps eligible local catalog entries. `packages/workflow/src/ownerJourney.ts` defaultJourney and inspect bind packages, vehicle, address, catalog questions, resource, rental, guests, optional add-ons and contact to a service profile. No reservation group. Conditions depend on location, guest count or category. |
| Availability, quote, hold, checkout and confirmation | KEEP | `ownerJourney.ts` describe, compileJourney, JourneyContract and journeyWorkflow. Server inspection owns schedules and capacity. Contract scope is preview_only and staging_mock. `apps/checkout/src/flows/HostedOwnerJourney.tsx` reads a version-bound session. No transaction methods in JourneySurface. Separate paid flows and `customer-runtime-form.tsx` retain their own rules. |
| Save, version, installation | REUSE | `packages/workflow/src/journeyWorkspace.ts` SaveJourney, matchesJourney, JourneyVersion. `apps/api/src/owner-journey.ts` checks snapshots and recompiled projection. `supabase/migrations/0166_owner_journey.sql` stores draft and immutable JSON documents. `journey-embed.tsx` uses AdaptedJourney and JourneySurface for preview. Existing staging flags in `apps/api/src/owner-areas.ts` stay off unless already configured. |
| Service selection on another website | BLOCKED | An installation is version-bound. No verified arbitrary external selection handshake on this surface. No fabricated URL. |
| Inquiry, no-payment, promotions, upgrades | CONFLICT | Other supported customer paths do not authorize changing the outcome of an owner journey. Keep their contracts. Reference optional catalog extras only where present. |
| Media, appearance | LINK | Use existing JourneyAppearanceEditor and JourneyPhotos. Leave Booking Form, its themes, glass, typography and blur untouched. Existing appearance is browser scoped for this route. |
| Model, voice and uploads | DEFER | `apps/api/src/assistant-composition.ts`, `assistant-service.ts`, `packages/assistant/src/model.ts` and `areas/forms.ts` implement a metered business assistant with history, tools and approval actions. No isolated proposal-only mode. No action tools or raw model call in a journey. Text-only local choices are explicitly labeled. |

### Baseline
Run from repo root, logs in the enclosing workspace under `outputs/journey-composer/baseline-*.log`. No lint script at root or the five target workspaces.

| Before changes or during the first edit pass | Result |
| --- | --- |
| `npm.cmd run test -w @lumin/portal -- Journey V5 navigation.test --maxWorkers=3` | 335 passed in 17 files |
| `npm.cmd run test -w @lumin/workflow -- Journey --maxWorkers=3` | 195 passed in 6 files |
| `npm.cmd run test -w @lumin/runtime-client -- Journey --maxWorkers=3` | 439 passed in 12 files |
| `npm.cmd run test -w @lumin/flow-ui -- --maxWorkers=3` | 273 passed in 14 files |
| `npm.cmd run test -w @lumin/checkout -- Journey HostedFlow.guided --maxWorkers=3` | 196 passed in 6 files. Run overlapped editing. |
| `npm.cmd run typecheck -w @lumin/portal -w @lumin/workflow -w @lumin/runtime-client -w @lumin/flow-ui -w @lumin/checkout` | First three passed. The last two saw the partly edited contract. Separate `tsc --noEmit -p packages/flow-ui/tsconfig.json` and `tsc --noEmit -p apps/checkout/tsconfig.json` checks reading changed sources from the starting commit in memory passed. See baseline-HEAD-types logs. |

### A · Compatibility checklist

1. **DONE (verified)** — Branch, tree parity, commit, worktree and test baseline above. No pre-edit bundle size comparison.
2. **DONE (verified)** — Reference mapping and inventory above. The three concepts target the existing service editor. The approved V5 Booking Form remains a separate appearance tool.
3. **PARTIAL** — Regression tests cover local service navigation, the existing map, V5, shared cards, hosted sessions, embeds and checkout. Deployed parity is unverified.
4. **DONE (verified)** — Traced capability boundaries in source. The server owns schedule and resource eligibility, pricing, reservations, payment and publication. No assertion about operational account readiness.

## B · Composer checklist

1. **DONE (verified)** — [JourneyArranger](../apps/portal/src/connected/JourneyArranger.tsx) opens on explicit action inside [JourneyEditor](../apps/portal/src/connected/JourneyEditor.tsx). Existing journeys open in the map. No sidebar or setup changes.
2. **DONE (verified)** — Reference 01 uses text, a service token, available steps and starters. Reference 02 uses actual [JourneyArrangementPreview](../apps/portal/src/connected/JourneyArrangementPreview.tsx) instances, inert thumbnails, radio selection and an interactive preview. Reference 03 uses [JourneyCanvas](../apps/portal/src/connected/JourneyCanvas.tsx) group labels, original inspector, a live pane and existing device controls. Narrow panes stack. The service's actual renderer determines imagery, calendar, headings and operation notices. No copied prices, mock slots, invented progress, new glass or payment widgets.
3. **DONE (verified)** — The composer has transient choices and aborts on exit. Typing, comparing, cancellation, errors and late replies do not change the document. [JourneyArranger tests](../apps/portal/src/connected/JourneyArranger.test.tsx) cover duplicate submits, refusal, network failure, stale apply and local selection. The demo keeps separate in-memory drafts across valid service links and warns before unloading. Unknown service links fail closed.
4. **DONE (verified) for local fallback** — [journeyProposals](../packages/workflow/src/journeyProposals.ts) recognizes a bounded set of English instructions and asks for clarification on unsupported input. It can offer one to three distinct arrangements. **DEFERRED** — Live AI. No model is called. A test-only ranking callback receives just request, revision, service and step identifiers, kinds, required flags and eligible layout names. Strict responses can only rank allowed layouts. No raw owner prompt, service descriptions, tenant history, customer information, secrets or action tools go to a provider. Text is limited to 800 characters. Local checks bind selection to tenant, service, draft, catalog and schedule revisions.
5. **DONE (verified)** — Compare, refine, preview, apply, undo immediately, restore original layout, manually edit, check and explicitly save. Applying changes only presentation. Existing save, check, reload and separate publish actions retain authority. Example instructions include “Compare arrangements. No add-ons.” followed by “Keep everything in one card.” A direct one-card request yields one matching candidate. A request to move a protected step is declined.
6. **DONE (verified)** — [ownerJourney](../packages/workflow/src/ownerJourney.ts) shares defaultJourney, journeyStructureIssues, describe and journeyScreens. Only optional layout, hideAddons, splitCheckout and separateQuestions travel on the existing document and compiled contract. [journeyWorkspace](../packages/workflow/src/journeyWorkspace.ts) compares the versioned arrangement. Saved form adjustments in [forms-core](../packages/assistant/src/areas/forms-core.ts) preserve the layout. Labels, IDs, conditions and ordering stay intact. No parallel catalog, engine, storage or migration.
7. **DONE (verified)** — [Workflow tests](../packages/workflow/src/ownerJourney.test.ts) compare all five supported service modes against their unarranged contracts. Only presentation changes. Reordered or missing protected operations, invalid requirements, foreign or stale scope, unexpected action keys and unknown layouts fail. Optional add-ons can be hidden. Their catalog and sales rules stay intact.

## C · Customer composition and reliability checklist

1. **PARTIAL** — Single card, guided and compact groups work in the existing [JourneySurface](../packages/flow-ui/src/JourneySurface.tsx) and grouped browser walkthrough. Single cards omit synthetic progress. Plain appointments start at availability. The installation already pins a service and version. **BLOCKED** — No trusted arbitrary website preselection handoff for this contract. That starter explains why it is unavailable. A separate paid checkout retains its transaction phases.
2. **PARTIAL** — Covered add-ons on and off, repeated questions, service item choices, conditional branches, date ranges, different service modes and invalid service links. The [demo walkthrough](../apps/portal/src/pages/platform/JourneyWalkthrough.tsx) retains its browser-only simulation. Inquiry and no-payment outcomes cannot be selected on this contract. No separate lead or booking path was introduced.
3. **DONE (verified)** — Grouping never includes a success screen. Confirmation remains an outcome node. The shared staging form cannot issue a receipt. Existing customer runtime tests exercise transaction states with isolated data.
4. **DONE (verified)** — [Preview tests](../apps/portal/src/connected/JourneyArrangementPreview.test.tsx) exercise conditional fields, images, cart items, calendar, answer isolation and device changes. No fetch or storage writes in the candidate preview. [Hosted and embed tests](../apps/checkout/src/flows/HostedOwnerJourney.arrangement.test.tsx) use mocked transport for a single version-bound session read per mount. No booking, hold, payment or notification requests.
5. **DONE (verified) in isolated browser** — Four viewport widths, keyboard, touch, focus, reduced motion and overflow checks. See D for evidence. No hardware or assistive technology certification.
6. **PARTIAL** — Saved and reopened same ID in demo. [OwnerJourneyPage tests](../apps/portal/src/connected/OwnerJourneyPage.test.tsx) use a simulated connected client for save, fresh read, stale conflict, explicit reload and unchanged active publication. No real database or staging publish exercised.
7. **PARTIAL** — Core controls exercised. Unsupported microphone and attachment controls omitted. Appearance links to the existing Booking Form. Current owner preview uses its own supported photo and calendar settings. Browser-scoped appearance is not proof of published V5 styling. Existing privileged publish and installation controls were left alone.

## D · Regression and release checklist

1. **DONE (verified)** — Final selection below. All seven type checks and both local application builds passed. No lint target found in the baseline. Browser tests included the actual compiled demo.
2. **DONE (verified)** — Workflow tests cover strict schema, service/category isolation, protected sequencing, preserved patch contents, branches, repeated inputs, no-ops, stale scope and unknown IDs. Portal tests cover refusal, cancellation, failure and late replies using injected doubles. An appointment with no optional selections now shows availability without a blank opening step.
3. **DONE (verified) with local fixtures** — Prompt, compare, preview, apply, manual edits, reopen, explicit save and reload. [DemoBookingJourneyPage tests](../apps/portal/src/pages/platform/DemoBookingJourneyPage.test.tsx) also exercise undo, compact, add-on toggle and original layout reset with a pending manual change. The connected client test asserts validation, save followed by GET, and exact equality of versions, active version and installation before and after the draft save.
4. **DONE (verified) for supported contracts** — [Walkthrough tests](../apps/portal/src/pages/platform/JourneyWalkthrough.test.tsx) recheck capacity. [Customer runtime tests](../apps/checkout/src/customer-runtime.test.tsx) cover offered time, stale selection, unavailable holds, decline, expiry, unverified success and status recovery. [Confirmation tests](../apps/checkout/src/steps/Confirmation.test.tsx) distinguish verified, pending and failed states. Unknown service URLs, mismatched proposal service IDs and unsupported external entry are rejected. No external preselection protocol exists to test end to end. All provider responses and transactional data were isolated fixtures.
5. **DONE (verified)** — No production access, real model call, booking, payment, push, new branch, migration, permission change or deployment in this implementation. Existing draft/version JSON carries the optional field. No active installation changed. Starting and ending HEAD are both `31485a470ec0c1c087f1b6b2f3542a5dae0ea68b`. Changes remain in the working tree.
6. **DONE (verified)** — This is the continuation ledger. Current release limits and remaining checks follow.

### Final verification

Run in `work/booking-check-integration` from the outer workspace. Results count only the final run per workspace. Earlier overlapping, narrower or mid-edit runs are excluded. Full repository suites outside the affected areas were not run.

| Evidence file | Command | Result |
| --- | --- | --- |
| portal.log | `npm.cmd run test -w @lumin/portal -- Journey V5 navigation.test --maxWorkers=3` | 350 / 20 files |
| workflow.log | `npm.cmd run test -w @lumin/workflow -- Journey --maxWorkers=3` | 215 / 6 |
| assistant.log | `npm.cmd run test -w @lumin/assistant -- forms --maxWorkers=2` | 86 / 2 |
| api.log | `npm.cmd run test -w @lumin/api -- owner-journey.test --maxWorkers=2` | 17 / 1 |
| runtime.log | `npm.cmd run test -w @lumin/runtime-client -- Journey --maxWorkers=3` | 439 / 12 |
| flow.log | `npm.cmd run test -w @lumin/flow-ui -- --maxWorkers=3` | 273 / 14 |
| checkout.log | `npm.cmd run test -w @lumin/checkout -- Journey HostedFlow customer-runtime Confirmation.test --maxWorkers=3` | 434 / 13 |
| **Total** | **7 workspace test commands** | **1,814 passed / 68 files** |
| types.log | `npm.cmd run typecheck -w @lumin/portal -w @lumin/workflow -w @lumin/runtime-client -w @lumin/flow-ui -w @lumin/checkout -w @lumin/assistant -w @lumin/api` | All passed |
| typestest.log | `npm.cmd run typecheck -w @lumin/portal` | Passed again after the undo test |
| portalbuild.log | `npm.cmd run build -w @lumin/portal -- --outDir ../../../../outputs/journey-composer/final-portal` | Passed. Vite reported a 515.65 kB main bundle over 500 kB and third-party annotation warnings. |
| checkoutbuild.log | `npm.cmd run build -w @lumin/checkout -- --outDir ../../../../outputs/journey-composer/final-checkout` | Passed |
| demobuild.log | `$env:VITE_RUNTIME_ENV='demo'; $env:VITE_RUNTIME_MODE='demo'; npm.cmd run build -w @lumin/portal -- --outDir ../../../../outputs/journey-composer/isolated-demo` | Passed. Process-only environment in a separate local shell. |
| Worktree | `git diff --check` | Passed |

### Browser evidence

From the outer workspace, Chrome 159.0.8154.113 ran offline in disposable browser contexts with synthetic demo data. Both harnesses use the installed local Playwright Core and Chrome paths. Artifacts are in `outputs/journey-composer/browser`. No test domain in a harness is a hosted URL.

* `node .test-temp/journey-composer-smoke.mjs` — 16 recorded states across 1536, 768, 390 and 320 px. Keyboard and touch flows, radio selection, device switching, isolated answers, guided back, refinement, manual edit, reload and unchanged bookings passed. No observed horizontal page overflow, unexpected clipped controls, external requests or browser errors. Reduced motion was enabled. Minimum measured ratio across 380 sampled solid foreground/background pairs was 5.09 to 1. Gradients, thumbnails and disabled controls were excluded from that measurement. See `results.json`.
* `node .test-temp/journey-compiled-demo.mjs` — Loaded the built application in demo mode via local asset interception. Navigated Services → Premium Detail Package → Booking Journey, sent the handoff example, previewed and applied one card without optional add-ons. Verified no saved journey until Save journey. Reload preserved the layout and the same service ID. No page errors or unexpected requests. See `compiled-demo.json`.
* Compare the three conceptual references with `01-prompt-detail.png`, `02-comparison-detail.png`, `02b-preview-detail.png` and `03-map-calendar.png`. The same folder contains all four viewport widths. Images show the original map and actual service data. The shared preview explains server actions in place of unverified availability, pricing or a payment form.

### Update: the assistant reads the words (AI-06, December 28 2026)

The ranking interface now has a real source. `POST /api/assistant/arrangement` is the reviewed, tenant-scoped path that gate 2 below asked for, and nothing else of the assistant is reachable through it.

| Question | Answer |
| --- | --- |
| Who may ask | The owner of the business, checked like every route of the assistant. The service is read from that business, and the draft of the editor has to pass `journeyStructureIssues` for it. An outdated catalog revision is refused. |
| What reaches the provider | The owner's words, the name and kind of the service, the names of its add-ons, and the numbered list of eligible groupings with the kinds of their steps. No ids, prices, places, customers, conversation, or wording of the owner's own questions. |
| What can come back | Up to three numbers from that list and one or two sentences without links or markup. There are no tools. Anything else is thrown away as no answer. |
| Who decides | `eligibleArrangements` lists, `assistedArrangement(...).resolve` checks again in the browser against the current draft, `change` puts it into the draft. Save and publish stay with the owner. |
| Rules of the service | The fixed patterns still name them. Their sentence stands beside the answer, whatever the assistant says. |
| Cost | Reserved before and settled after each request, in the same limits per business and day as the chat. At most 3,000 written tokens, 30 seconds, 12 questions a minute together with the chat. |
| Without the AI | No connection, switched off or used up: local suggestions as before. A failed answer is said so, and "Suggest without the AI" uses the fixed patterns. A scripted answer on staging is called a script. |

Evidence is offline and simulated, see AI-06 in [ASSISTANT_LEDGER.md](ASSISTANT_LEDGER.md). No live model has answered yet.

### Remaining gates in priority order

1. **BLOCKED for hosted acceptance** — No verified development URL serves this local change. [App.tsx](../apps/portal/src/App.tsx) redirects the dedicated journey route and nested service paths in the Base44 staging editor. [ConnectedPortal](../apps/portal/src/connected/ConnectedPortal.tsx) gates journeys on the staging inventory/calendar path and `VITE_OWNER_JOURNEY_STAGING`. [OwnerInventoryPage](../apps/portal/src/connected/OwnerInventoryPage.tsx) can render a service's journey when enabled. Use an approved private development deployment of matching portal, API and customer readers with the authorized owner and an isolated staging tenant. Check save, fresh persisted read, stale conflict and unchanged published version. Test a separate staging publication and pinned installation only with permission. Older strict readers may reject a new arranged document, so verify compatibility before enabling connected writes. No public launch or production credentials are needed.
2. **BUILT, live model not connected** — see the update above. Before it: The existing metered assistant has broader conversation and action access. A live integration needs a reviewed, authenticated, tenant-scoped server path restricted to ranking eligible layouts, independent of business chat history, with quotas, cost controls and strict output validation. Only enable after approval of provider use and any billing effects. No model key belongs in the browser. Local matching is limited to recognized English patterns.
3. **BLOCKED for other outcomes** — Third-party preselection requires a verified service and installation binding. Inquiry and no-payment require compatible existing outcome contracts. A real paid customer journey needs an approved transaction-capable binding for the selected service. The current owner contract is preview-only with staging mock payment. Hiding optional add-ons is presentation only. It does not remove products or change server pricing rules.
4. **DEFERRED for visual parity beyond this contract** — Appearance controls remain in their existing editors. A separate V5 paid-form visual source cannot be assumed to represent the same version or checkout. Voice, uploads and production styling changes were excluded.
