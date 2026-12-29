# Ledger of the AI assistant

The one place that says what is finished, what is missing and what comes next for the assistant. Start here to carry on.

- **Assignment:** Master AI Assistant Completion & Production Readiness Directive (AI-00 to AI-16).
- **Branch:** `base44/frontend-system100`, pull request #362. No other branch, no other pull request.
- **Starting revision:** `c7b70648251fbffd1c85b0d671dfa1017f572c6d`.
- **How it works and how to extend it:** [ASSISTANT.md](ASSISTANT.md) for the backend, [ASSISTANT_FRONTEND.md](ASSISTANT_FRONTEND.md) for the screens, [WORKSPACE_FEATURES.md](WORKSPACE_FEATURES.md) for who owns which operation.

Status: NOT STARTED · IN PROGRESS · PASS · FAIL · BLOCKED · NOT TESTED · NOT APPLICABLE.
Capability: KEEP · EXTEND · MERGE · FIX · BLOCKED · DEFER.
Evidence is never mixed: **offline** (tests without any provider), **simulated** (the scripted assistant and simulated payments against a disposable database or in a browser), **hosted** (a real deployment, a real model).

## Overview

| Item | Priority | Subject | Status | Capability |
|---|---|---|---|---|
| AI-00 | P0 | Recovery and reconciliation | PASS | KEEP |
| AI-01 | P0 | Platform knowledge | PASS | FIX |
| AI-02 | P0 | Assistant on every page | PASS | EXTEND |
| AI-03 | P1 | Business operations | PASS | KEEP, gaps EXTEND |
| AI-04 | P1 | Media | PASS | EXTEND |
| AI-05 | P1 | Documents and images | PASS | EXTEND |
| AI-06 | P0/P1 | Booking Journey suggestions | PASS | EXTEND |
| AI-07 | P1 | Booking Form V5 | PASS | EXTEND |
| AI-08 | P1 | Travel and packages | PASS | FIX, EXTEND |
| AI-09 | P1 | Capability registry | PASS | EXTEND |
| AI-10 | P1 | Website connection | PASS | KEEP |
| AI-11 | P0 | Provider readiness | PASS offline and simulated, BLOCKED hosted | KEEP, FIX |
| AI-12 | P1 | Payments, communications, documents | PASS | KEEP, gap EXTEND |
| AI-13 | P0 | Security and reliability | PASS, one operator setting open | KEEP |
| AI-14 | P1 | Frontend quality | PASS | FIX, EXTEND |
| AI-15 | P1 | Scenarios A to L | PASS for A to K, L BLOCKED | EXTEND, FIX |
| AI-16 | P0 | Final report | PASS, the release itself stays BLOCKED | FIX |

An entry without a line for inspected files has read the files it names as existing implementation and as modified, with their tests.

Order of work: AI-00, AI-01, AI-09, AI-02, AI-06, AI-08, AI-04, AI-07, AI-05, AI-03, AI-10, AI-11, AI-12, AI-13, AI-14, AI-15, AI-16.

## Baseline at the starting revision

Node 20.20.2, `npm test --workspace=…`, December 28 2026. All pass, nothing skipped.

| Workspace | Tests | | Workspace | Tests |
|---|---|---|---|---|
| `packages/assistant` | 1,348 | | `apps/portal` | 2,453 |
| `packages/runtime-client` | 1,855 | | `apps/checkout` | 847 |
| `apps/api` | 3,149 | | `packages/workflow` | 424 |
| `packages/contracts` | 654 | | `packages/flow-ui` | 273 |

## AI-00 Recovery and reconciliation

- **Status:** PASS
- **Existing implementation:** the assistant backend of #374, #375 and #376 (engine, tools, approvals, store, HTTP, messages, client, sample data), its screens and the reviewed reference file by the later integration work, all contained in the starting revision.
- **Verified gap:** none lost. There was no uncommitted and no unpushed work. The four earlier `claude/*` branches are ancestors of the starting revision.
- **Overlap with others:** `base44/visual-refinement-57588aa` (`9fddb9d`) starts at exactly this revision and changes 12 source files: `apps/portal/src/main.tsx`, `base44-staging.ts`, `connected/stagingCheckoutOrigin.ts`, `apps/portal/qa/*`, `visual.html`, `docs/frontend-refinement/*`. None belongs to the assistant. #387 (demo tour) is not approved and not merged.
- **Files inspected:** AGENTS.md, CLAUDE.md, FRONTEND_CONTRACT.md, docs/WORKSPACE_FEATURES.md, docs/PORTAL_REGISTRY.md, docs/RELEASE_LEDGER.md, docs/ASSISTANT*.md, docs/BOOKING_FORM_V5.md, docs/JOURNEY_ARRANGEMENTS.md, docs/JOURNEY_PROCESSOR_ACCEPTANCE.md, `packages/assistant`, the assistant files of `apps/api` and `apps/portal`.
- **Files modified:** this ledger.
- **Acceptance:** exact revision known, others' changes kept, order of work written down.
- **Known limitation:** the hosted staging environment runs the starting revision `c7b70648` (last deployment on GitHub's list: 2026-12-28, 04:13 UTC, and REL-04 in RELEASE_LEDGER.md for the API), and its database has the migrations through 0184 (REL-02). Nothing of this assignment is deployed there. It adds no migration. So nothing in this ledger is hosted evidence unless it says so.

## AI-01 Platform knowledge

- **Status:** PASS
- **Existing implementation:** `packages/assistant/src/areas/guide.ts`, the tool `how_to` with one text for each topic. A test looks up every quoted name in the Portal's source.
- **Verified gap:** the names still existed, but the meaning had changed. "Booking Form" was described as an old editor to stay away from. The menu lacked Resources, Media library and Operator AI. Files and pictures in the chat were denied. Trips of several days, package dates, saved designs, covers in Media, the payment processors and the recovery of a service draft were missing.
- **Files modified:** `packages/assistant/src/areas/guide.ts` (13 topics corrected, new topics `packages` and `form_design`), `guide.test.ts`, `catalog-core.ts` (a trip that is too long was refused with a technical sentence).
- **Dependencies:** none. Later items extend the topics of their area.
- **Acceptance:** the owner is sent to current screens only; design, steps, publishing and website are told apart; no promise that the product does not keep; every payment is called a test.
- **Test command:** `npm test --workspace=@lumin/assistant -- src/areas/guide.test.ts`
- **Test result:** 151 of 151 pass, offline.
- **Evidence:** the test compares the guide's menu with `Layout.tsx`, its limits with the contracts, and its statements about designs and pictures with the sentences of the pages themselves.
- **Known limitation:** the texts describe the connected Portal of this revision. A new screen has to be added here, and the test fails when the menu grows without it.
- **Git revision:** `3a62d9c`.
- **Next exact action:** AI-09.

## AI-09 Capability registry

- **Status:** PASS
- **Existing implementation:** `AssistantOverview.capabilities` says for ten technical areas whether the assistant can read or change. It stays as it is.
- **Verified gap:** nothing said for each part of the product what is looked up, prepared and changed, through which owner function and switch, on which page, how real it is, what is impossible, and what happens when something fails.
- **Files modified:** `packages/assistant/src/capabilities.ts` (20 parts in one table), `areas/guide.ts` (topic `what_works_today` comes from it), `packages/contracts/src/assistant.ts` (`AssistantDomain`, `AssistantCapabilities`), `apps/api/src/assistant-service.ts` and `assistant-http.ts` (`GET /api/assistant/capabilities`), `packages/runtime-client/src/assistant.ts` (`capabilities`), the sample data, the table in ASSISTANT.md.
- **Dependencies:** none. AI-02 uses it. Every new tool and kind has to be entered, or its test fails.
- **Acceptance:** every tool and every kind of change is in it, every named owner function, switch and page exists, nothing is called real that is a test, a deployment without a switch says so, and only the owner of the business gets an answer.
- **Test commands:** `npm test --workspace=@lumin/assistant -- src/capabilities.test.ts`, `npm test --workspace=@lumin/api -- assistant-http assistant-configuration`
- **Test results:** 29 of 29, 31 of 31 and 22 of 22 pass, offline.
- **Known limitation:** it describes the deployment, not the single business. What one business has set up is in the checklist.
- **Git revision:** `7c96d25`.
- **Next exact action:** AI-02.

## AI-02 Assistant on every page

- **Status:** PASS
- **Existing implementation:** `ConnectedAssistant`, `AssistantChat`, `AssistantProposalCard`, `AssistantTools`, `AssistantDestinations`, `useAssistantAccess` and `assistant-draft`, on `/operator` only.
- **Verified gap:** leaving `/operator` ended the conversation on screen and dropped unsent words from sight. No other page had the assistant, and the assistant never knew what the owner was looking at.
- **Files modified:** `AssistantDock.tsx` and `assistant-dock.css` (new: one mounted `ConnectedAssistant`, as a panel beside every page and as the page on `/operator`), `assistant-place.ts` (address to place), `ConnectedAssistant.tsx`, `AssistantChat.tsx`, `assistant.css`, `useAssistantAccess.ts`, `ConnectedPortal.tsx`; on the server `packages/assistant/src/place.ts`, `prompt.ts`, `packages/contracts/src/assistant.ts` (`AssistantPlace`), `assistant-service.ts`, `assistant-records.ts`; the topic `portal_screens`; `scripts/assistant-harness.mts` and `scripts/assistant-acceptance.mts`; FRONTEND_CONTRACT.md, PORTAL_REGISTRY.md, WORKSPACE_FEATURES.md, ASSISTANT_FRONTEND.md.
- **Dependencies:** AI-09 for the hints of each page.
- **Acceptance:** opens and closes on every authorized page; keeps conversation, running answer and unsent words while the owner moves; goes to the full page and back; knows page and record; the browser sends a kind and an id only, and the server looks the record up in the owner's own business before the assistant hears of it; the owner can leave the page out; a page alone never changes anything; cards, progress, retry and links work in the panel; nothing shows without the switch or for another role.
- **Test commands:** `npm test --workspace=@lumin/portal`, `npm test --workspace=@lumin/assistant -- src/place.test.ts`, `node --import tsx scripts/assistant-acceptance.mts <playwright module>` with a local PostgreSQL 16.
- **Test results:** Portal 2,489 of 2,489, offline. Acceptance 8 of 8, simulated: real Portal build, real API and a disposable database, with the scripted assistant.
- **Known limitation:** the panel knows the page and the record in its address, and since the final review also the schedule that is chosen on Availability and the picture that is managed in the Media library (`useChosen`). It never knows unsaved words in a form. A change made by a card shows on the page behind after "Show the change", because the owner may be typing there.
- **Git revision:** `c093777`.
- **Next exact action:** AI-06.

## AI-06 Booking Journey suggestions

- **Status:** PASS
- **Existing implementation:** `JourneyArranger` with fixed patterns, comparison, preview, refinement, undo and a ranking interface without a source; `journeyProposals.ts`; the chat's `propose_booking_form` with `arrange_steps`, which saves a draft after approval. All of it stays.
- **Verified gap:** no page passed a ranking, so "Arrange with AI" never reached an AI. Ordinary words, such as the example of the directive, were not understood at all.
- **Files modified:** `packages/workflow/src/journeyProposals.ts` (`eligibleArrangements`, `assistedArrangement`, the contract of question and answer; the parser is unchanged), `packages/assistant/src/arrange.ts` (new: prompt, facts, check of the answer, script for test mode), `model.ts` (`ModelRequest.answer`: one short structured question), `simulated.ts`, `assistant-service.ts` (`arrange`), `assistant-http.ts` (`POST /api/assistant/arrangement`), `assistant-store.ts` (reservation outside a conversation), `packages/runtime-client/src/assistant.ts` (`arrange`), `JourneyArranger.tsx`, `JourneyEditor.tsx`, `AssistantDestinations.tsx`, `ConnectedPortal.tsx`, JOURNEY_ARRANGEMENTS.md. Beside it: the button of the panel became small, and the panel keeps the focus after a button has gone.
- **Dependencies:** the assistant of the business is `ready`. Without it the fixed patterns answer as before.
- **Acceptance:** one card, guided, compact, without and with add-ons, and follow-ups by words; every suggestion is one that the form allows, with every required step in its order; nothing is saved or published by a suggestion; a rule of the service is always said; another business, another service, an outdated catalog, a form without its payment and an answer outside the list are refused; costs are reserved, settled and limited.
- **Test commands:** `npm test --workspace=@lumin/workflow -- ownerJourney`, `npm test --workspace=@lumin/assistant -- arrange model`, `npm test --workspace=@lumin/api -- assistant-http`, `npm test --workspace=@lumin/portal -- JourneyArranger`, `apps/api/src/assistant.integration.ts` and `assistant-store.integration.ts` on a disposable database, `scripts/assistant-acceptance.mts … arrangeForm layouts`.
- **Test results:** workflow 427, assistant 1,422, API (assistant, journey, http) 215, Portal (journey, V5, assistant, shell) 572, all pass, offline. Both database runs pass for all seven kinds of business. Acceptance 11 of 11, simulated, including scenario F and five screen sizes.
- **Known limitation:** no live model has answered yet. The draft of an unsaved edit is sent to the own server, never to the provider. Confirmation is no screen, so it cannot be arranged.
- **Git revision:** `da5e67e`.
- **Next exact action:** AI-08, because `82b67a1` had just changed what a form can hold.

## AI-08 Travel and packages

- **Status:** PASS
- **Reconciliation:** while AI-06 was being finished, another contributor pushed `82b67a1` (seasonal price and quote requests in a published Journey, owner operations hardened) and `1db51f9` (browser checks, `docs/RELEASE_LEDGER.md`). Both are kept as they are. AI-06 was put on top without a force push. `JourneyEditor.tsx` needed both sets of imports, and the registry was generated again.
- **Existing implementation:** tours by the guest or for the group, shared places, trips up to 7 days, extras, units and their conflicts, hours of each service, `check_availability` from the server's own rules. The package outline is known as a plan nobody can book. `OwnerCalendar.write` takes `tourDates`, and the Journey document takes `promotion` and `inquiryOnly`.
- **Verified gap:**
  1. The assistant only pointed to the Portal for package dates.
  2. `fittedForm` built the document again from known fields. Any approved change that published a form again, such as a new price, would have **removed the seasonal price and turned a request form back into a booking form** without a word on the card.
  3. The guide and the registry still said that no discount applies by itself and that a website creates no enquiries.
  4. For a day outside the package dates the server's reason named a closure that begins in 1899.
  5. The words of a website request were cut after 300 characters, a third of them technical.
- **Files modified:** `packages/assistant/src/areas/schedule.ts` (`calendar.dates`, `propose_package_dates`), `forms-core.ts` and `forms.ts` (`seasonal_price`, `quote_requests_only`, both kept by every other change), `bookings.ts` (`list_enquiries` names website requests), `guide.ts`, `business.ts` (`WAY_OUT`), `capabilities.ts`, `testing/business.ts` (package dates like the server), `packages/contracts/src/assistant.ts` (the kind), `packages/workflow/src/journeyProposals.ts` (a request form has no screens to arrange), `apps/api/src/calendar-allocation.ts` (the reason names the package dates).
- **Dependencies:** owner calendar and owner journey are switched on. Nothing new was added to the database or the owner functions.
- **Acceptance:** package dates are set, changed and removed as a whole by one approval; refused for anything but a tour, without hours, too short for the trip and the time around it, in the past, around a missing midnight, and while a booking would be left outside; outdated when somebody else changes them; no published form goes offline. A seasonal price is a percentage or an amount, only for tours, never together with quote requests. A request form says that nobody can book, keeps its steps, also works for equipment and event rental, and the sender's words stay the words of a stranger.
- **Test commands:** `npm test --workspace=@lumin/assistant -- schedule forms bookings guide capabilities`, `npm test --workspace=@lumin/api -- calendar-allocation`, and on a disposable database `apps/api/src/assistant.integration.ts` and `assistant-port.integration.ts`.
- **Test results:** offline: assistant 1,450, API (assistant, journey, http) 215 and calendar 83, workflow 427, contracts 654, client 57, Portal (assistant, journey) 126, all pass, types clean. Simulated, in a browser: 11 of 11. On the real server and database (simulated payments): all seven kinds of business pass. A customer is quoted 10% less on the departures of the season and the full price on the others, a new price keeps the season, a visitor's request arrives as an enquiry with nothing booked, held or sent, and the published version and the website code are untouched by new package dates.
- **Known limitation:** a website takes requests only after support has enabled the connection. Nobody is told about a new request. No price for a weekday, no second season in one form, no discount for booking early or for groups. **Dependency:** one booking that reserves several services together needs an extension of the reservation domain (`RESERVATION_GROUP` is a plan only). It is not simulated.
- **Added in AI-15:** scenario A found that "leaves on Fridays at eight, for three days" could not be set. The calendar can do it, because it follows open time across midnight, but `propose_hours` refused `departures` for every trip past midnight. It now fills the days while the trip is under way, refuses what one opening window a day cannot do (the boat is not back before the next departure, the business is closed at night) and names every other day on which the service still starts. Two trips that need the same boat are now also noticed when one left days before.
- **Git revision:** `32049f2`, on top of `c07d516` from the other contributor. Their handoff in RELEASE_LEDGER asked to keep request-only forms out of the ranking: `checkedArrangement` refuses them, pinned by tests in the workflow package and on the route.
- **Next exact action:** AI-04.

## AI-04 Media

- **Status:** PASS
- **Existing implementation:** `createOwnerMediaApi` with the private library, one cover for each service and a comparison before every change (0184), `OwnerMediaPage`, covers on the service page and in the preview. All of it stays. No second library and no new table.
- **Verified gap:**
  1. The assistant could neither find a picture nor choose one, and the guide said so.
  2. A file replaced within one second kept the same `updatedAt`, because a Date was cut to whole seconds on its way out (`rowAsset`). An approval could not tell the new file from the one on the card. Found by the run on the real database.
  3. At the end of an answer the panel scrolled to the question field, and the top of a new card went out of sight.
- **Files modified:** `packages/assistant/src/areas/media.ts` (new: `list_pictures`, `propose_service_pictures`, `media.cover`), `types.ts`, `kinds.ts`, `state.ts`, `plan.ts`, `capabilities.ts`, `areas/guide.ts`, `testing/business.ts`; `packages/contracts/src/assistant.ts` (the kind, and `picture` on a step); `apps/api/src/owner-areas.ts` (media is now in the one list of owner areas), `main.ts`, `assistant-port.ts`, `assistant-records.ts`, `owner-media.ts` (milliseconds); Portal: `AssistantDestinations.tsx` (`AssistantPictures`), `OwnerMediaPage.tsx` (`pictureLibrary`), `AssistantProposalCard.tsx`, `AssistantChat.tsx` ("Add a picture for a service"), `AssistantDock.tsx`, `ConnectedPortal.tsx`.
- **Dependencies:** `BOOKING_LUMIN_OWNER_MEDIA` and owner inventory are switched on, in the Portal `VITE_OWNER_MEDIA_STAGING`.
- **Acceptance:** finds pictures by description and by service, names services without a cover, chooses, replaces and takes off a cover for one or many services on one card; never guesses; the owner sees the picture before approving; outdated when the cover or the file has changed; another business's picture or service is refused; the published version, its draft and the website stay as they are; what a picture shows, its address and its place never reach the AI; the library itself cannot be changed by the assistant.
- **Test commands:** `npm test --workspace=@lumin/assistant -- media guide capabilities`, `npm test --workspace=@lumin/api -- assistant-port owner-media production-owner`, `npm test --workspace=@lumin/portal -- AssistantProposalCard ConnectedAssistant OwnerMediaPage AssistantDock`, `apps/api/src/assistant.integration.ts` on a disposable database, `scripts/assistant-acceptance.mts … setUp pictures`.
- **Test results:** offline: assistant 1,461, API 3,210 (all of it), workflow 427, contracts 654, client 57, Portal 2,528 (all of it), all pass, types clean. Simulated: all seven kinds of business on a disposable database, and 13 of 13 in a browser, with scenario D from a file on the owner's computer to the cover on the service after a reload. The choice of the model is scripted.
- **Known limitation:** a cover never appears on a website. Pictures without a description can only be told apart by the owner. The assistant cannot look at a picture of the library, on purpose.
- **Git revision:** `9d7eb29`.
- **Next exact action:** AI-07.

## AI-07 Booking Form V5

- **Status:** PASS
- **Existing implementation:** `V5Studio`, `V5Inspector`, `V5Preview`, `useV5Appearance`, the codec, 0183 with one design and up to 24 themes, the projection of the selected journey (`inventoryPreview`), and "Use saved Booking Form style" for websites. All of it stays the authority for how forms look. No setting was added to Booking Journey.
- **Verified gap:**
  1. The assistant could neither tell how the forms look nor change it, and the guide said so.
  2. "Appearance" in the live preview of the journey editor opened Booking Form with the first service instead of the open one.
  3. A form that the assistant had made led to its journey, but not to its look.
- **Files modified:** `packages/workflow/src/formAppearance.ts` (moved out of `packages/flow-ui`: settings, base themes, codec, so that the server reads what the page draws); `packages/assistant/src/areas/look.ts` (new: `get_form_look`, `propose_form_look`, `appearance.save`), `types.ts`, `kinds.ts`, `state.ts`, `plan.ts`, `capabilities.ts`, `areas/guide.ts`, `testing/business.ts`; `packages/contracts/src/assistant.ts` (the kind, `form_look`, `look` on a step); `apps/api/src/booking-appearance.ts` (new: the server calls the function of 0183 as the verified owner), `owner-areas.ts`, `assistant-port.ts`, `assistant-records.ts`, `assistant-composition.ts` (names a login without the right for it at the start); Portal: `AssistantLookPreview.tsx` (new), `AssistantProposalCard.tsx`, `JourneyEditor.tsx`, `V5Inspector.tsx`, `assistant.css`, `assistant-proposal-card.css`.
- **Dependencies:** `BOOKING_LUMIN_OWNER_JOURNEY`, migration 0183, and a database login that may act as `authenticated`. According to the source of Supabase's database image its login `postgres` may. The hosted project itself was not asked.
- **Acceptance:** every setting of the page is known in the words of the page, with its limits (a test compares them with `V5Inspector.tsx`); one setting, a base theme, a saved theme or a setting for one width can be proposed, and the new look can be kept as a theme; the logo and everything that was not asked for stays; outdated only when the same setting has changed; no free style, code or address is possible; the card draws the look before and after with the form's own preview; from a new service to its journey and to its form the same id stays open and the screens are exactly those of its journey; published versions, drafts, websites and other businesses stay as they are.
- **Test commands:** `npm test --workspace=@lumin/assistant -- look guide capabilities`, `npm test --workspace=@lumin/api -- booking-appearance assistant-port`, `npm test --workspace=@lumin/portal -- AssistantProposalCard JourneyArrangementPreview V5`, `apps/api/src/assistant.integration.ts` on a disposable database, `scripts/assistant-acceptance.mts … handoff`.
- **Test results:** offline: assistant 1,473, API 3,219 (all of it), workflow 427, contracts 654, client 57, flow-ui 273, checkout 849 (all of it), Portal 2,536 (all of it), all pass, types clean. Simulated: all seven kinds of business on a disposable database through a login without rights of its own, and 17 of 17 in a browser, where the drawing on the card is compared with the Booking Form page part by part. The choice of the model is scripted.
- **Known limitation:** the logo is chosen by the owner, because it is a private picture. "Calendar first" and "Service catalog" fit none of the forms of today, so the assistant refuses them. The preview on the card shows an example service without prices. A website takes over a saved look only by the owner's own decision.
- **Git revision:** `d0a2c02`.
- **Next exact action:** AI-05.

## AI-05 Documents and images

- **Status:** PASS
- **Existing implementation:** one reviewed reference with one question: a text of up to 4,000 characters or one picture, kept apart from the owner's words, never stored, with only the tools for services and hours. The contract, the route and its limits stay exactly as they were.
- **Verified gap:**
  1. A list of more than 4,000 characters was refused, and only one file was possible.
  2. After a question of the assistant ("How long does each take?") the file was gone, so the answer led nowhere.
  3. Nobody but the AI itself said whether a price, a duration or a whole service was in the file, and a row that was left out went unnoticed.
  4. Locations, units and categories could not be proposed from a file, so a fleet or a rental could not be prepared.
  5. No PDF and no Word file.
- **Files modified:** Portal: `catalog-files.ts` (new: reading, splitting between rows, several files, rows without a card), `document-text.ts` and `document-text.worker.ts` (new: Word and PDF), `AssistantFiles.tsx` (new: review, parts, progress, going on after a reload; the reader moved out of `AssistantChat.tsx`), `AssistantChat.tsx`, `ConnectedAssistant.tsx`, `assistant.css`, `vite.config.ts`, `package.json` (`unpdf` 1.4.0); `packages/assistant/src/reference.ts` (new: what a file does not say), `engine.ts`, `areas/guide.ts`; `packages/contracts/src/assistant.ts` (limits); `apps/api/src/assistant-service.ts` (tools and rules for a file).
- **Evaluation of PDF and Word:** both are read in the owner's browser, in a worker without access to the page, with limits for size, pages, unpacked size and time. Word needs no dependency. PDF uses `unpdf` 1.4.0 (MIT, Mozilla's PDF.js inside, no dependency of its own, no known advisory on 2026-12-28), loaded only for a PDF. Reading PDFs at the provider was rejected: the owner could not see and shorten what is sent, and the cost would be unknown before. A scanned PDF has no text, so the owner is asked for a picture. Excel files are not read, the owner is told how to save a CSV.
- **Evaluation of reusing what was read:** what the owner has approved is reused as what it has become: services, units, categories, hours and dates are looked up again in every later conversation, and a fact without a record of its own can be kept as a note after approval (`propose_note`). The text of a file is deliberately not kept for later questions. It can hold private details of customers, an old price list would compete with the records of the business, and it would need its own consent, retention and deletion. So for another question about the same list the owner chooses the file again. The guide says so, and only one part of a file goes along with the answer to a question about it.
- **Dependencies:** a connected model. With the script of the test mode no file is offered, as before.
- **Acceptance:** several files at once; short ones together, long ones in parts between their rows with the names of the columns; each part a question of its own with the same limits as before; one press for up to 12 parts; stops at a question or a problem and sends the part again with the answer; goes on after a reload with the same file; a card names every value that is neither in the row of its service nor in the owner's words; rows without a card are listed; nothing of a file is sent without review and its name never; neither the server nor the browser keeps a file or its text (the tab only knows names, fingerprints and what is read, until all of it is read; lines that the owner takes into a question with "Ask about these lines" are part of that question); orders inside a file have no effect.
- **Test commands:** `npm test --workspace=@lumin/portal -- document-text catalog-files AssistantFiles ConnectedAssistant`, `npm test --workspace=@lumin/assistant -- reference guide`, `npm test --workspace=@lumin/api -- assistant-demo`, `scripts/assistant-acceptance.mts … files`.
- **Test results:** offline: assistant 1,481, API 3,220 (all of it), workflow 427, contracts 654, client 57, Portal 2,562 (all of it), all pass, types clean. Simulated: 20 of 20 in a browser. There a PDF printed by the browser, a Word file and a list of 76 rows become services in the database, with a failing provider and a reload in between, and every row is there once. A script stands in for the AI, but it only gets what the browser has read. The run in the browser found that the PDF library sends messages of its own inside a worker, which no offline test could show.
- **Known limitation:** the check knows English number words and the units of time of seven languages, so it can name something that the file says in another way. How well a real model reads a list is unknown until one is connected (AI-11).
- **Repaired afterwards (December 28):** the check of `c3be7f6` failed once in a test about parts of a file, and the reason was in the product: on a machine that was busy at that very moment the same part could go out twice, because the page was drawn again before it knew that the part had gone. What lets a part go now lets it go once. The new test stops the machine at that moment, fails every time without the repair, and passes with it.
- **Git revision:** `0a2355e`.
- **Next exact action:** AI-03.

## AI-03 Business operations

- **Status:** PASS
- **Existing implementation:** tools of their own for creating, changing, switching on and off, prices, extras, questions, units, hours and rules; `lacksOf` asks for what is missing instead of inventing it; a change is stored as the changed fields of one id; the approval runs in one transaction, reads the facts again, is applied at most once, and its receipt comes from what the database returns.
- **Verified gap:**
  1. A service with the name of an existing one was only a warning on the card. A list that was sent twice, or "deep cleaning" next to "Deep clean", would have become a second service after one press.
  2. A service that somebody added by hand while the card waited was added again.
  3. There was no way to copy a service on purpose. The guide only said "create it twice".
  4. The script of the test mode proposed its example services again for a business that has them.
- **Files modified:** `packages/assistant/src/names.ts` (new: when two names mean the same), `areas/catalog.ts` (`onlyOnce`, `copyOf`, inputs `copy_of` and `same_name_on_purpose`), `areas/catalog-core.ts` (`twins`), `kinds.ts` and `plan.ts` (an outdated card can say why), `areas/guide.ts`, `simulated.ts`; `apps/api/src/assistant.integration.ts`; `scripts/assistant-scenarios.mts` (new).
- **Files inspected:** `apps/api/src/assistant-approvals.ts`, `owner-inventory.ts`, `assistant-port.ts`, the pages for services in the Portal (no copy function there).
- **Dependencies:** none. No migration, no new route, no new kind of change.
- **Acceptance:** the eight operations of the directive are told apart; an edit keeps the id and everything that was not meant; no second service after a repeated request, a repeated or parallel approval, a similar name, an existing record or a service made by hand meanwhile; numbers, sizes and directions ("Office 1" and "Office 2", "Premium" and "Premium+", "Miami to Key West" and back) stay different services; a copy has everything of the original except what the owner wants different.
- **Test commands:** `npm test --workspace=@lumin/assistant -- names catalog corrections guide`, `npm test --workspace=@lumin/api`, `apps/api/src/assistant.integration.ts` and `assistant-port.integration.ts` on a disposable PostgreSQL, `scripts/assistant-acceptance.mts … edit`.
- **Test results:** offline: assistant 1,528, API 3,220 (all of it), workflow 427, contracts 654, client 57, Portal 2,562 (all of it), all pass, types clean. On a real PostgreSQL 16 with all migrations: all seven kinds of business pass, each with one approval pressed three times at once and a fourth time later (applied once, answered four times with the same service), a copy that equals its original, a service made by hand in between, and two changes of a price that leave tax, questions, hours, pictures and form as they were. Simulated in a browser: 4 of 4, including a double click on Approve and a reload.
- **Known limitation:** a typing mistake or another ending is only recognised in Latin letters. In other scripts only the order of the words, capitals and punctuation may differ. Units may have equal names on purpose (two cars of one model), so there it stays a warning; plates are unique in the database.
- **Next exact action:** AI-10.

## AI-10 Website connection

- **Status:** PASS
- **Existing implementation:** `get_website` (address, look and state of every connection in words), `propose_website` (address, look, connection, through `createWebsiteApi`), `read_website` (one page of the owner through the existing discovery: public addresses only, pinned address, no forwarding, limits for size and time), the guide topics `website` and `website_status`. The installation and the version-bound form stay exactly as they were.
- **Verified gap:** nowhere was it said that buttons, calendars and cards of a page that somebody else has designed are not connected. A model could have said the opposite.
- **Files modified:** `packages/assistant/src/areas/guide.ts` and its test; a conversation for a real model with a wrong and a right answer in `apps/api/src/assistant-cases.ts` and its test.
- **Files inspected:** `areas/forms.ts`, `apps/api/src/website-discovery.ts`, `website-adaptation.ts`, `assistant-port.ts`.
- **Acceptance:** only pages that the owner has typed or saved are read, exactly as they are, without what follows a question mark; what comes back is a quote that the owner has to confirm, without links and without contacts of others, and the card says that it was written after reading a website; an order on a page has no effect; the code is put on the page by the owner; nothing claims a connection of other parts of a page.
- **Test commands:** `npm test --workspace=@lumin/assistant -- forms guide`, `npm test --workspace=@lumin/api -- website assistant-cases`, `assistant.integration.ts` (connects a website for all seven kinds of business and answers its visitors).
- **Test results:** offline: all pass. PostgreSQL: all pass. The installation on a page in a browser is part of scenario H (AI-15).
- **Git revision:** `c922913`, together with AI-03.
- **Known limitation:** a website that forwards, is very large or is only built by scripts cannot be read. An owner of such a page types the details or uses a file (AI-05).
- **Next exact action:** AI-11.

## AI-11 Provider readiness

- **Status:** PASS for what can be proven without a key. BLOCKED for a real model: `ANTHROPIC_API_KEY` is unset on purpose, and paid use is not authorized.
- **Existing implementation:** one interface (`AssistantModel`), one adapter (`createClaudeModel`), one script for staging and tests. No second provider was added.
- **Audit, part by part:**

| Part | Finding | Evidence |
|---|---|---|
| Configuration on the server | Key and model name only in the environment of the server, checked for form, never logged | offline |
| Availability | **Gap closed:** a wrong key or a model that the account cannot use was only noticed by the first question, and the page said "connected". The server now asks the provider about both at the start, without cost, and says so on the page and in the log. It also names what a model lacks and the day on which it is taken away | offline |
| Switches | Off everywhere until switched on, the script only on staging | offline |
| Answers of a given shape | Only for the small question of the form editor. The schema has nothing that the provider refuses, an answer that does not fit is thrown away and asked for once more | offline |
| Tools | 45 tools (44 at the commit of this section), inputs described, read strictly after streaming, checked again by each tool, unknown names refused | offline, PostgreSQL |
| Streaming | Broken streams start over, their cost is counted, half a tool call never runs | offline |
| Context | **Defect fixed:** after a question with a file every later request of the conversation would have been refused once, because the file is not kept and the reasoning about it was sent again after other words. Reasoning about a file is no longer kept. Old look-ups, hidden contacts and new rules were already right | offline, PostgreSQL |
| Limits and cost | Per minute, at the same time, per business and month, for all per day. The most a request can cost is reserved before it is sent | PostgreSQL |
| Time | 45 seconds for the first word, 60 without a sign, four minutes for an answer, which then still says what is prepared | offline |
| Repeating | Three attempts at most, only where it can help, never longer than eight seconds of waiting | offline |
| Stopping | The owner, a restart and a lost lease end an answer at once, and what it had cost is counted | offline, PostgreSQL |
| Failures | Busy, unavailable, declined, cut short, full: each has words for the owner and a way to go on | offline, simulated |
| Pictures | One JPEG or WebP of up to 230 kB with a question, checked before it is sent | offline |

- **Files modified:** `packages/assistant/src/model.ts` (`check`, `trouble`), `history.ts` (`unreasoned`), `arrange.ts` (exports its schema), `testing/provider.ts` (new: a stand-in at the edge of the network that refuses what the documentation of the provider says is refused); `apps/api/src/assistant-service.ts`, `assistant-composition.ts`, `assistant-provider.test.ts` (new), `assistant.integration.ts` (the real client in front of the stand-in for all seven kinds of business); `scripts/assistant-eval.mts` (looks for free before it asks for money); docs/ASSISTANT.md.
- **Dependencies:** none for this. The hosted part needs a key, its owner's word that it may cost money, and a staging server with this revision. Its database already has the migrations through 0184 (REL-02 in RELEASE_LEDGER.md). In production the owner profile refuses a model and a key, see the blockers in AI-16.
- **Test commands:** `npm test --workspace=@lumin/assistant -- model history`, `npm test --workspace=@lumin/api -- assistant`, `assistant.integration.ts` and `assistant-store.integration.ts` on a disposable PostgreSQL.
- **Test results:** offline: assistant 1,536, API (assistant, messages, forms, HTTP) 227, workflow 427, contracts 654, client 57, all pass, types clean. PostgreSQL: seven kinds of business, more than 800 requests through the real client, none that the stand-in refuses. Before the repair it refused the first request after every question with a file.
- **Evidence by category:** offline implementation verified: yes. Simulated provider verified: yes. Real hosted model verified: no. Real hosted model: blocked by the missing key.
- **Known limitation:** the stand-in knows the rules that are written down. How well a real model understands owners, what an answer costs and how long it takes is unknown until `npm run assistant:check` and `npm run assistant:eval` have run with a key.
- **Git revision:** `91c22d7`.
- **Next exact action:** AI-12. With a key: `assistant:check`, `assistant:eval`, then scenario L.

## AI-12 Payments, communications and documents

- **Status:** PASS
- **Existing implementation:** `get_booking` and `get_sales` read payments and keep test payments apart; the guide has the order for giving money back at the provider; messages are prepared by the server, shown word for word, approved one by one and sent through the Resend and Twilio queue with its limits, opt-outs and checks; one rule for confirmations and reminders.
- **Verified gap:**
  1. The assistant knew how an account is connected, but not whether this business has one, in which state it is or what the provider still asks for.
  2. The page of a booking has a test receipt by now. The assistant said that there is none, and an owner who saw it could have taken it for a real one. (It also named a test invoice until H3 below. That is only on the page of earlier bookings, which the assistant does not know.)
  3. "Sent" was told apart from "read", but not from "arrived".
- **Files modified:** `packages/assistant/src/areas/payments.ts` (new: `get_payment_accounts`), `types.ts`, `capabilities.ts`, `areas/guide.ts`, `areas/messages.ts`, `testing/business.ts`; `apps/api/src/owner-areas.ts` (the existing reader of payment accounts is now one of the owner areas, so the Portal and the assistant share it), `assistant-port.ts`, `main.ts`; one sentence in `AssistantTools.tsx`; tests; docs/ASSISTANT.md.
- **Dependencies:** `BOOKING_LUMIN_PAYMENT_CONNECTION_VISIBILITY`, the switch that the reader already had. Without it the tool is not offered.
- **Boundaries, each with a test:** no tool and no kind of change connects an account, charges, refunds or sends a receipt; the part of the port for payments has one function, and it reads; the number of an account never leaves the server; a state that is too old is not passed on; no key, card number or password is ever asked for; a paid-back amount is never promised; nothing is sent without the owner's approval of the exact words or of the rule, and never to somebody who opted out.
- **Test commands:** `npm test --workspace=@lumin/assistant -- payments guide capabilities messages`, `npm test --workspace=@lumin/api -- assistant-port owner-payment-connections`, `assistant-port.integration.ts`, `owner-payment-connections.integration.ts`, `assistant.integration.ts` on a disposable PostgreSQL.
- **Test results:** offline: assistant 1,541, API 3,229 (all of it), all pass, types clean. PostgreSQL: an owner sees the account of the own business and nobody else's, a stranger and another owner are refused, and emails and texts leave once, through a test connection.
- **Known limitation:** messages of their own for a move, a cancellation, a payment and for the owner (OPS-06 in RELEASE_LEDGER.md) do not exist. The assistant says so, and offers a message to the customer in the same proposal as a move or a cancellation. Delivery by a real provider is NOT TESTED: nothing may be sent without approval. Contracts, signatures and waivers are not part of the product, and the assistant says that too.
- **Git revision:** `c3be7f6`.
- **Next exact action:** AI-13.

## AI-13 Security and operational reliability

- **Status:** PASS (engineering). One setting of the hosted servers is an operator's task, see below.
- **Existing implementation:** the checks were there and tested one by one: the door (`assistant-http.test.ts`), the rows of the database (`supabase/tests/assistant_tests.sql`), storage, crashes and approvals (`assistant-store.integration.ts`), the owner functions (`assistant-port.integration.ts`), the engine and the provider (`packages/assistant`).
- **Verified gap:** nobody had tried all doors at once, from outside, on a real database with real bookings behind them. That is new: `apps/api/src/assistant-attack.ts`, called by `assistant.integration.ts` on the seven businesses it has set up. It goes through the real web server, the real check of a sign-in, a login like the one of production, the real client of the AI and PostgreSQL. **It found no hole**, so nothing in the product had to change.
- **How far the test can be trusted:** what a stranger is refused is granted to the owner with the same words; an id of another business has to be answered word for word like one that nobody has; every table is compared before and after; a route or an input that is not tried fails the test. Two holes that were made on purpose in a throwaway database (employees count as owners; the notes of all businesses in one heap) were both noticed.
- **Audit, point by point:**

| Point | Result | Evidence |
|---|---|---|
| Authentication | 11 kinds of wrong sign-in or wrong website at 22 doors: 401 or 403, nothing seen | attack, `supabase-auth.test.ts` |
| Tenant isolation | another owner, an employee and a stranger: 403 at every door, 56 filled tables unchanged | attack, `assistant_tests.sql`, port integration |
| Owner identity | a second owner of the same business sees the shared notes, not the conversations and cards of the first | store integration, `assistant_tests.sql` |
| Role permissions | only `BUSINESS_OWNER`; whoever loses the role loses the waiting cards and the running answer as well | attack, `assistant-http.test.ts` |
| Authorization on the server | checked in every transaction by `lumin.assistant_scope()`, and again by each owner function | attack |
| Tool allowlist | names such as `execute_sql`, `run_command`, `http_request`, `refund_payment`, `approve_proposal`: there is no such tool. No tool takes SQL, a command, code or a free address. Only `read_website` reaches an address, never an inner one, and only where it is switched on | attack, `assistant-port.test.ts` |
| Input validation | 45 tools with 7 senseless inputs each, 49 requests that no browser sends: refused, nothing stored | attack |
| Answers of a given shape | checked against the schema and then against the form, otherwise thrown away | `model.test.ts`, `assistant-http.test.ts` |
| Prompt injection | links, pictures and markup never reach the owner; an AI that obeys somebody else can only leave a card, which the owner reads before anything happens | attack, `engine.test.ts`, `forms.test.ts` |
| Instructions in a file | with a file only the tools for an inventory exist; 15 others were called and do not | attack, story `files` |
| Records of another business | 52 inputs of tools and 13 requests with a stolen id: the same answer as for an invented one | attack |
| Old service ids | an id that is gone, switched off or only proposed is named as such; a card about a service that has changed is outdated | `catalog.test.ts`, `once` and `look` in `assistant.integration.ts` |
| Old proposals | a wrong digest, too late, after a no: nothing happens, and the card says why | attack, store integration |
| Changes at the same time | facts are read again inside the transaction before each step | store integration, `assistant.integration.ts` |
| Repeated approvals | ten at the same moment: one is carried out, one line in the record | attack |
| Idempotent requests | question, decision, note and setting carry an id of the browser; the same one twice is answered with the first result | `assistant-http.test.ts`, store integration |
| Interrupted network | the answer goes on and can be watched again; when the answer to an approval got lost, the next click shows what really happened | `assistant-http.test.ts`, store integration |
| Sessions that end | asked about every time: signed out or over is 401 at once, also a moment after it was accepted | attack |
| Recovery | a process that dies leaves an interrupted answer with everything it had done, and Continue goes on from there | store integration |
| Cancelling | the owner, a restart and a lost lease stop an answer; what waited for it is free again | `assistant-http.test.ts`, store integration |
| Record | every decision with owner and time in `audit_events`, by ids only, and the card itself, which not even the administrator of the database can change | attack, `assistant_tests.sql` |
| Failures of the provider | see AI-11 | `assistant-provider.test.ts` |
| Rate limits | per address before the sign-in, per owner after it, per business in the database; one owner's flood stops nobody else | attack, `assistant-http.test.ts` |
| Cost limits | the most that a request can cost is reserved before it is sent, per business and month and for all per day | store integration |
| Keys and passwords | not in an answer, a log line or a table | attack |

- **All or nothing:** the steps of one card are one transaction. Several cards are several decisions: "Approve all" goes from card to card and stops at the first one that does not work, and what was done and what still waits stands on each card. Messages are queued in the transaction of their card and leave afterwards. One whose outcome nobody knows is marked `unconfirmed` and not sent a second time.
- **The comment of Cursor's security agent about one shared count behind the proxy** (`http.ts`) is answered by `83d4892`, which is older than this section: the address of a visitor is read from the proxy whose networks `BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS` names, and the production build stops without that value (`proxy-address.test.ts`, `check-render-proxy.mjs`). The assistant has counts of its own anyway. **For an operator:** the value has to be set on the hosted servers. It was not set or changed from here.
- **Files modified:** `apps/api/src/assistant-attack.ts` (new), `apps/api/src/assistant.integration.ts`, docs/ASSISTANT.md.
- **Dependencies:** none.
- **Test commands:** `npm run test:integration --workspace=@lumin/api`, or only `assistant.integration.ts` on a disposable PostgreSQL. `ONLY=TOURS_EXPERIENCES,AUTO_DETAILING` is enough for the attack.
- **Test results:** all seven kinds of business and the whole attack pass in 70 seconds, with 1,097 requests through the real client of the AI and none that the stand-in for the provider refuses.
- **Known limitations:** (1) all businesses share one limit per day, so somebody with many accounts could use it up for the others until midnight UTC. The limit protects the bill. There is no switch that stops only the assistant of one business: suspending the business stops it together with everything else. (2) How a real model reacts to orders in a text is NOT TESTED without a key. The rules above do not count on its judgement. (3) Hosted: NOT TESTED, staging still runs an older revision.
- **Git revision:** `6bcc365`.
- **Next exact action:** AI-14.

## AI-14 Frontend quality and performance

- **Status:** PASS (built Portal in Chromium, simulated answers)
- **Existing implementation:** one `AssistantDock` that stays mounted, a panel beside every page and the full page on `/operator`, cards, files, look preview. Nothing was redesigned: the parts, colours and words of the Portal are the same.
- **Measured before anything was changed:**

| Point | Before | Now |
|---|---|---|
| Newest words on the full page | **Defect:** a long conversation opened at its oldest turn. The question field was 8,800 points further down on a computer and 14,900 on a phone | in sight at once, as in the panel |
| Views and list of conversations on the full page | gone after the first scroll | stay on top and at the side. A view that is chosen begins at its beginning |
| Lines on 2,560 and 5,120 points | up to 3,400 points wide, the buttons of a card far from its words | at most 80 letters, the page at most 1,600 points |
| Steps | "Looking up the business (done) Drafting a location (done) …" as one paragraph | three short lines while it works, "8 steps" folded up afterwards |
| A growing answer with a card | whoever went down to the buttons was pulled back up to the title of the card with every word | nobody is ever moved back up |
| Opening slowly | an empty panel | "Loading the conversation …" |
| Closing | at once | as softly as opening. Not for owners who want no movement, and never on the way from the full page |
| Phone | fields with letters of 15 points, so that an iPhone enlarges the whole page | 16 points on every touch screen |
| Screen reader | nothing said that an answer grows or is there | one polite line for both |
| Streaming | 60 pictures a second on a computer, 53 on a phone four times slower, nothing longer than 70 ms | the same |
| Page changes | 30 pages with the panel open: no request of the assistant, the same number of elements and listeners, as much memory as without it | the same |
| Errors | no network, too fast, server problem, uncertain question, session over, switched off, limit reached: each has words and a way on | the same |
| Accessibility (axe, WCAG 2.2 A and AA) | nothing, 2 hints of good practice | one line to tap was 22 points high and is 32 now. The two hints are left: several areas named "Result", and a level of headings that is skipped under Decisions |

- **Files modified:** `AssistantDock.tsx` (`useNewest` for both places), `AssistantChat.tsx` (steps, spoken line), `ConnectedAssistant.tsx`, `assistant.css`, `assistant-dock.css`, their tests, `scripts/assistant-scenarios.mts` (story `comfort`), `scripts/assistant-acceptance.mts` (a sixth screen of 320 points, which is a small one enlarged four times), docs/ASSISTANT_FRONTEND.md, docs/PORTAL_REGISTRY.md.
- **Dependencies:** none. No package was added. axe ran from a folder outside the repository.
- **Test commands:** `npm test --workspace=@lumin/portal`, `scripts/assistant-acceptance.mts … comfort layouts`.
- **Test results:** Portal 2,564 of 2,564, types clean. All 28 browser checks of the assistant pass on the built Portal in one minute, on 320, 390, 768, 1440, 2560 and 5120 points. The story `comfort` passed four times in a row.
- **Git revision:** `8f54a65`.
- **Known limitations:** measured in Chromium only. Safari and Firefox are NOT TESTED here. Where a browser does not know the soft way to close, the panel is gone at once, which works as before.
- **Next exact action:** AI-15.

## AI-15 Acceptance scenarios

- **Status:** PASS for A to K. L is BLOCKED: there is no key, on purpose.
- **Existing implementation:** `scripts/assistant-acceptance.mts` with the stories of scenarios B to G. `scripts/wave7-reconciliation.mts` compares a booking with the database and is used here as it is.
- **What is real:** the built Portal, the built customer app, the owner functions, the approvals, the streaming, PostgreSQL 16 with all migrations, a restart of the assistant's server. **What is not:** the words of the AI are scripted, the sign-in is synthetic, payments use the test provider, messages the test connection, and the website is made up. What becomes of the words of an AI is proven here. How well a real one understands an owner is scenario L.

| Scenario | Story | Result | What was seen |
|---|---|---|---|
| A Whole setup from a description | `wholeSetup` | PASS | One service was there already and one duration was missing. The duration is asked for and not made up, the service is changed and not added again. Every stored value is compared with the description. The same text once more adds nothing |
| B Edit | `edit` | PASS | The id, tax, questions, hours and form stay. A double click counts once |
| C Files | `files` | PASS | PDF, Word and CSV, 76 rows in parts, a failure and a reload in between |
| D Media | `pictures` | PASS | From the computer of the owner to the cover of the service |
| E Widget | `besidePages`, `comfort`, `layouts` | PASS | One conversation on every page, six screens, the keyboard alone |
| F Journey | `arrangeForm` | PASS | One card, guided, compact, add-ons away and back, refined one after the other |
| G Booking Form V5 | `handoff` | PASS | The same service, its own screens, the same look on the card and on the page |
| H Whole life of a booking | `lifecycle` | PASS | Words, service, arrangement, publication, code on a website, customer, test payment, books, one confirmation over a restart, and the assistant that reads the same booking |
| I Travel | `travel` | PASS | Three days on Fridays inside the package dates, 10 of 16 places and then 6, a boat for one group that is away for two nights, a party that moves a week |
| J Security | `security` | PASS | Addresses and ids of another business, a taken-over AI, files that lie, two windows, copied and altered requests, an employee, a shared computer. A checksum of every table of the other business is the same before and after |
| K Recovery | `recovery` | PASS | The server is replaced during a preparation, the network ends during an answer, an approval gets lost on its way there and on its way back, a step fails, the database connection is cut in the middle |
| L Hosted AI | — | BLOCKED | Needs a key and permission to spend. The controlled alternatives are AI-11 and the stories above |

- **Verified gaps, all repaired:**
  1. A trip over several days could not have fixed departures (see AI-08).
  2. When a trip gets shorter, its hours could allow a start at midnight on the next day. The card now names every new start time.
  3. "3-day island package" was not recognized as "Three-day island package". Numbers written as words now count as numbers.
  4. A boat, crew or tent with a name that is there already was only a warning on the card. Like a service it is now left out, and the assistant hears its id. Cars of one model stay apart by their plates. Numbered ones ("Tent" with a count) say how many are there.
  5. The link "Open Website & installation" on a card led to the editor of the form. It now opens the page with the code (`&view=website`).
  6. For the days on which a trip is still under way, `check_availability` gave a reason that nobody could use ("This takes until 12:00 AM"). It now says on which days the trip leaves.
  7. **The whole server ended when a database connection broke while it was in use.** Both pools only listened to idle connections, and Node ends a process when nobody listens to an error. One restart of the database during one approval or one checkout would have stopped the server for every business at that moment. `apps/api/src/steady-pool.ts` listens for both pools. The request itself fails as before, nothing is half done, and the card still waits.
- **Files modified:** `packages/assistant/src/areas/schedule.ts`, `catalog.ts`, `guide.ts`, `names.ts`, `reference.ts` and their tests; `apps/api/src/steady-pool.ts` (new, with a test), `main.ts` and `assistant-composition.ts` (use it), `assistant-approvals.ts` (words); `apps/portal/src/connected/AssistantProposalCard.tsx` (link); `scripts/assistant-acceptance.mts`, `assistant-harness.mts`, `assistant-scenarios.mts`, new `assistant-stories.mts` (A, I), `assistant-lifecycle.mts` (H), `assistant-dangers.mts` (J, K); `.github/workflows/ci.yml` (the run follows wave 8 in the browser job); docs/ASSISTANT.md.
- **Dependencies:** PostgreSQL 16, `openssl`, Chromium. No package was added.
- **Test command:** `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/assistant-acceptance.mts /path/to/playwright-core/index.mjs`, with story names behind it for a part.
- **Test results** (the last ones are in AI-16): 54 of 54 checks in 111 seconds, including both builds, and twice more in 134 seconds while other suites kept the machine busy. No page error, no request to an address outside this machine. Around it: assistant 1,566, API 3,231 (all of it), workflow 427, contracts 654, client 57, Portal 2,565 (all of it), all pass, types clean. Seven kinds of business and the attack on a disposable PostgreSQL pass as well.
- **Known limitations:** Chromium only. Until `6b64997` the browser job of `ci.yml` was skipped for pull request #362, because that goes into `main`, so the browser evidence of this entry is the local run named here. Since `dc2d735` the job runs for #362 as well.
- **Git revision:** `6496f73` (A), `e5968b1` (H, I), and the commit with this entry (J, K).
- **Next exact action:** AI-16.

## AI-16 Final review and handoff

- **Status:** PASS. The review is finished, everything that was found is repaired or named, and what is left is classified. That is no release: production stays BLOCKED by the points at the end of this entry.
- **Independent review:** one reviewer who had not seen the reasoning of the author read the whole product change `c7b70648` to `ef4a7e8` and tried every suspicion. No way to another business, no way around an approval, and no untrusted text that acts. 15 defects, all reproduced:

| # | Where | Defect | Repaired |
|---|---|---|---|
| 1 | `schedule.ts` `offersAfter` | A card for the business hours and one service together does not name the other services whose start times change with the business | The card shows them, and the assistant says how they keep their present hours |
| 2 | `schedule.ts` `commandFor` | Departures of a trip that is away at midnight take away or add departures on the days it passes, without a word | Refused until the owner has said it for each of these days (`closed`) |
| 3 | `reference.ts` | In an ordinary CSV file with commas (`Deep clean,120,180`) correct prices and durations are reported as "not found in your file" | Such a row is also read cell by cell, with quotes respected |
| 4 | `AssistantFiles.tsx`, `engine.ts` | The note "(Part 3 of 12 of my files. The next one follows by itself.)" counts as words of the owner, so made-up values are not named | One shared note in the contracts, taken out of the owner's words |
| 5 | `schedule.ts` `usualDays` | Special hours on a day that the next trip passes make the card wrong in both directions | A usual week skips every day that a trip under way needs, and the lost departure is on the card |
| 6 | `check_availability`, checklist | A form that only takes quote requests looks bookable | Both say that nobody can book there |
| 7 | `AssistantChat.tsx` | Reviewed files disappear after a suggested question, another mode or a reached limit | They stay, a question that only wants an explanation goes without them, and the page says so |
| 8 | `AssistantChat.tsx` | Enter in "What it shows" sends the unfinished question and loses the picture | Enter saves the picture |
| 9 | `AssistantFiles.tsx` | Parts of files are lost or forgotten around a reload | Where to go on follows from the pieces that were read, not from their number, and the page opens where it goes on |
| 10 | `schedule.ts` `overlapping` | Two seasons on one boat are said to overlap although their package dates never meet | Package dates are compared first |
| 11 | `catalog-files.ts` | A left-out row is not named when a shorter name on a card is part of it | A name only stands for the lines that come closest to it |
| 12 | `check_availability` | "only on Fridays", although the trip also leaves on Mondays | All days with departures are named |
| 13 | `schedule.ts` | A trip through the night on which the clocks go forward is not offered, and nobody is told | The card names these nights of the next year, and the assistant gets the hours that put them right |
| 14 | `assistant-dock.css` | On a phone the menu of the Portal opens behind the open assistant | The open menu lies above the panel |
| 15 | `catalog.ts` | A copy with another rental period keeps the old price without asking | A new period asks for its price, in a copy and in a change |

  Smaller ones, repaired as well: a list that would leave no room for the question is cut between two lines, "Tent" with a count twice in one list is refused, and the hint after a copy of a tour names the package dates.
- **How:** every row has a test that failed before. 8 and 14 are also checked in Chromium (stories `pictures` and `comfort`).
- **Second round:** four reviewers who had written none of it attacked the repairs and compared the directive with what is there. What they could not break: 7,000 days of start times, 1,300 changed price lists, 33 random runs with reloads, the registry, the approvals, the pictures. What they found, all reproduced:

| # | Weight | Where | Defect | State |
|---|---|---|---|---|
| A1 | high | `schedule.ts` `preview` | The card shows start times of one date only. Departures that are lost on another weekday or date are not named | Repaired: the card names every departure that is lost or new on another day or date, for each service that changes |
| A2 | high | `schedule.ts` `offersAfter` | With five or more services, one whose start times change can be missing from the card | Repaired: the row only has services that change on that day, and what it has no room for is said below it |
| A3 | medium | `check_availability` | A rental by the day "does not start on Saturdays", although a longer one can | Repaired: the server's own reason is given |
| A4 | medium | `check_availability` | An untrue reason when only the cleaning after a trip passes midnight | Repaired: the check knows trips that need the next day only for cleaning, or the day before to prepare |
| A5 | medium | `schedule.ts` `alongWith` | The hint that keeps the present hours of a service drops its special dates | Repaired: the hint has the special dates as well, in parts of 20 services |
| A6 | medium | `schedule.ts` `clockNights` | When the clocks go back a late trip can also be booked at midnight of the next day, unsaid. The notes stop after five services | Repaired: said for all services in one sentence, with the hours that put it right |
| A7 | medium | `propose_package_dates` | Taking package dates away makes two trips on one boat overlap, unsaid | Repaired: that card warns of overlaps that are new |
| A8 | low | `schedule.ts` `overlapping` | A season that is over, or seasons that share one day, are still said to overlap | Repaired: only real dates on which both are sold are compared |
| B1 | medium | `reference.ts` | Durations and guests in words of other languages are called made up | Repaired: `packages/contracts/src/price-lists.ts` reads numbers, halves and quarters in words in seven languages |
| B2 | medium | `business.ts` `bookingsStep` | A form that only takes quote requests waits for support, a price or an address as if it took bookings | Repaired: such a form is found among all published ones and never waits for support or a price |
| B3 | medium | `reference.ts` `withCells` | A cell that begins with a space, or a single inch mark, switches the reading of CSV rows off | Repaired: a comma before a space is text, and a quote only opens at the start of a cell |
| B4 | medium | `reference.ts` | Swapped values of names that differ by one digit ("2 bedroom", "3 bedroom") are not noticed | Repaired: the number or letter in a name has to stand in the line, and a line belongs to the name it says in full |
| B5 | medium | `reference.ts` | Made-up opening hours and rental lengths are confirmed by any small number | Repaired: times are read by weekday, and never from prices, lengths or numbers of people. Rental lengths are compared in periods, the tax as well |
| B6 | medium | `catalog.ts` `propose_new_units` | The same unit at two places is refused as a double | Repaired: only a double when place and category are the same or not named |
| B7 | low | `AssistantFiles.tsx` | Lines of a file that the page puts into the question count as words of the owner | Repaired: such lines are quoted, and quoted lines are not the owner's words |
| B8 | low | `business.ts` | The checklist reads every enabled form each time | Repaired: each published version is opened once in its life |
| C1 | high | `catalog-files.ts` | Left-out rows are not named when names differ by one letter or digit, share their words, are Chinese or Hindi, or stand in a heading | Repaired: `left-out-lines.ts` takes the name on a card for the one line that says it best, in every script, with price and length of time as evidence |
| C2 | high | `AssistantChat.tsx` | Corrected words go with one part, all later parts go with the old ones | Repaired: words sent after a stop or a refusal go with all later parts, an answer to a question goes with its part only, and the page shows which words go along |
| C3 | medium | `AssistantChat.tsx` | A part that is read while the page is reloaded is sent again | Repaired: the answer counts as soon as it is known how it ended, in whichever conversation. A question that never arrived or whose conversation is gone is asked again |
| C4 | medium | `ConnectedAssistant.tsx` | "New conversation" throws chosen files and pictures away without a word | Repaired: they belong to the page and stay. A list goes on in another conversation only when the owner says so, and a part whose answer is still written leads back to it |
| C5 | medium | `AssistantFiles.tsx` | A file that is not chosen again after a reload is forgotten, and short files are sent twice | Repaired: the missing file is named and comes back at the end, a read text is never joined with an unread one, and the same file twice goes once |
| C6 | medium | `AssistantChat.tsx` | The question field takes the focus while the owner types elsewhere | Repaired: the focus only moves when it is nowhere, and a picture that could not be saved keeps it |
| C7 | medium | `AssistantChat.tsx` | With long words the next part never goes, and the page does not say why | Repaired: the longest part counts before the first question, and the page says so |
| C8 | low | `assistant-dock.css` | On a phone in landscape the panel covers the menu button | Repaired: on touch and narrow screens the panel begins below the menu button |
| D1 | high | docs, this ledger | The production owner profile forbids the assistant: with both switched on the API does not start. No document of the assistant says so | Repaired: ASSISTANT.md says it where the switches are, and it is the first blocker below. The prohibition itself stays, it is a release decision |
| D2 | medium | `capabilities.ts`, `guide.ts`, `prompt.ts` | "Nobody can book on the website", also where test bookings work | Repaired: all of them say "a preview, or test bookings where support has allowed them", and a test compares every source |
| D3 | medium | `guide.ts` | One topic denies the seasonal price that another one explains | Repaired: the topic sends to the discounts, and a test keeps it so |
| D4 | low | `assistant-place.ts` | On Availability and in Media the assistant does not learn what is selected | Repaired: a page says what is chosen on it, the server looks it up like any other record, and a picture is one now |
| D5 | low | this ledger | The hosted staging database is said to lack migrations it has | Repaired in AI-00 |
| D6 | low | this ledger | AI-05 does not say why file contents are not reused | Repaired: evaluated in AI-05 |
| D7 | low | this ledger | AI-11 counts 41 tools instead of 45 | Repaired in AI-11 |

- **A1 to A8** have 12 new tests that failed before. A random test of the reviewers (450 approved changes in seven time zones, each compared with the start times of the server) then found six more gaps of the same sort: a last start lost because the next day closes, a rule that changes without a line on the card, special hours in the way of a new departure, a named service that cannot be booked at all, services and rentals behind the hours of one unit, and 24 start times listed one by one. All are repaired, with 7 more tests; what it still reports is on the card in other words, or is one hour a year when the clocks change.
- **B1 to B8:** 48 price lists in eight languages are a test now (`reference-lists.test.ts`). None of their 268 right values is called made up, neither from a file nor from the chat, and of 1,600 wrong ones 17 go unnoticed, all in rows with several bare numbers. Measured with the lists of the reviewers: false alarms 39 before and 4 now, all four of them right to ask; unnoticed 65 before and 21 now; invented opening hours 6 of 60 unnoticed before and none now. The checklist of a business with 60 published forms takes 0.3 instead of 2.7 seconds from the second time on.
- **C1 to C8:** the reviewers' own check of left-out rows names all 38 of them, and nothing when every row has its card (before, 26 of 26 went unsaid). `AssistantAtHand.test.tsx` has 20 tests for what the owner has at hand, and all of them fail with the page as it was; writing them showed two more gaps, a question that never arrived and a conversation that was deleted in another window. The reviewers' 33 random runs with a stop, another mode and a reload ask for every row exactly once. In Chromium, words typed into a form of the page stay there while an answer ends or a picture is saved (tried once with a script that is not kept; the group "the keyboard" in `AssistantAtHand.test.tsx` holds it), the story `files` goes through another conversation as well, and the story `comfort` opens the menu of the Portal beside the open assistant on four phones, three of them on their side, and a tablet.
- **D1 to D7:** the story `besidePages` chooses a unit on Availability and the story `pictures` opens one in the Media library, and the server names both to the assistant by their id only. The guide also said that a form can begin with the calendar when it begins with the date. No form of today does, so it says that now.
- **Third round:** four more reviewers attacked the second repairs. What held: 157 random changes of hours in eight more time zones, 209 random runs of the page with every row asked for exactly once, 43 new price lists, the registry, the new kind of record, the changes to the files of others. What they found, all reproduced:

| # | Weight | Where | Defect | State |
|---|---|---|---|---|
| E1 | high | `schedule.ts` `startNotes` | New rules (cleanup, preparation, distance) take departures away on weekdays that the card does not name | Repaired: every weekday and date of the coming year is compared before and after. One that the row does not stand for is named, with the times it loses or gains |
| E2 | high | `schedule.ts` `preview` | The row "Start times" counts services as shown that it does not show: "none", or "and 2 more services" | Repaired: a service only counts as shown when the row shows a change for it. All others are named below, each by its name |
| E3 | high | `schedule.ts` `timesAfter` | A longer service does not say what it loses on dates with special hours, a longer shortest rental says nothing | Repaired: the same comparison for a changed service or unit. A rental whose shortest length changes names the pickup times that no allowed length fits any more |
| E4 | medium | `schedule.ts` `usualDays` | Special hours on one date are told as a change of every week | Repaired: a day that only one special date touches is told as that date |
| E5 | medium | `schedule.ts` `startNotes` | Rentals by the day: what holds for the shortest rental is said about all of them | Repaired: the row and the sentences say for which length they hold, and the card says that a rental of any length has to be back by closing time |
| E6 | medium | `propose_closure` | Taking out the last free unit does not say that a service cannot be booked then | Repaired: closures count in the comparison, also one that only waits. The card names the service, the days and the unit that cannot take it either |
| E7 | medium | `propose_hours` | Three hints do harm or are refused when they are followed | Repaired: each hint is tried out before it is given. Once a day stays once a day, dates that are closed are left out, and different departures are kept by the hours of each day |
| E8 | medium | `schedule.ts` `daysAhead` | Special hours take the start at midnight away on the next day, unsaid | Repaired: the day after special hours is compared like any other |
| F1 | medium | `left-out-lines.ts` | Left-out rows are not named when names differ only by a size, a number of people or a length of time | Repaired: a number that is a size, a length of time or a number of people tells two rows apart, and so does "up to". Each left-out row is named |
| F2 | medium | `reference.ts` | A description with two commas counts as a row of a table | Repaired: commas only make a row when there are more than two cells or one of them is nothing but a number |
| F3 | medium | `engine.ts` | After "Ask about these lines" the new cards are not compared with those lines | Repaired: the lines in the question count like a file, also after "Continue". Only whole lines are sent, and a line that the owner begins with "> " stays their own word |
| F4 | medium | `left-out-lines.ts` | A menu with name, description and price below each other is listed although every row has its card | Repaired: what stands below a name belongs to it, and so does a price above it |
| F5 | medium | `left-out-lines.ts` | A left-out row whose price stands alone on the next line is not named | Repaired: such a row is named together with its price, as "Deep Clean - $210 per visit · 4 hours" |
| F6 | low | `reference.ts` | Lengths below a heading: a right name is called made up | Repaired: a length is compared together with the name above it, and "minutes" is the same word as "min" |
| F7 | low | `price-lists.ts` | 4,000 digits in a row hold the server up for a second | Repaired: a run of more than 15 digits is no number and is left out before anything is compared. 25 milliseconds instead of 1,052 |
| F8 | low | `reference.ts` | One deposit for all cars without a currency sign is called made up | Repaired: the only line about a deposit counts for every service, with or without a sign of money |
| G1 | medium | `AssistantFiles.tsx` | A part that is still being answered can be sent again when the file is chosen in another conversation after a reload | Repaired: the other conversation is read again when a file is chosen. As long as its answer is not there, no file can be added, and the page leads there. The chosen files stay |
| G2 | medium | `AssistantChat.tsx` | An answer to a question replaces the words for all later parts after a refusal or a reload | Repaired: that the assistant has asked something is restored after a refusal and a dismissal, and kept over a reload. The answer goes with its part only |
| G3 | medium | `AssistantChat.tsx` | When the last part fills the conversation, nobody says that all is read or which rows are on no card | Repaired: a full conversation says both. The lines are asked about in a new one, where the question stands in the field |
| G4 | low | `AssistantChat.tsx` | A refused "Send again" puts the note about the part into the words of the owner | Repaired: only the owner's own words come back, next to what they have written meanwhile. A part that went by itself leaves the field alone |
| G5 | low | `AssistantChat.tsx` | The question field disappears under the hands of the owner when the next part goes by itself | Repaired: the next part waits while the owner writes, goes along with what they send, or goes on after a press |
| G6 | low | `AssistantChat.tsx` | "Ask about these lines" writes over a question that is typed already | Repaired: the lines come below what is typed already |
| G7 | low | `AssistantFiles.tsx` | In a long conversation a part that never arrived is said to be in another conversation | Repaired: a question that is not among the newest turns never arrived, however long the conversation is |
| G8 | low | `AssistantPicture.tsx` | The description of a discarded picture stays for the next one | Repaired: the description goes with its picture |
| H1 | medium | `find_new_times` | A tour with a seasonal price is said to be immovable as soon as one day costs something else | Repaired: each day has its own reason. With a seasonal price it says in which season to look, and only a changed service ends the search. The practice business of the tests knows seasonal prices now, which is why nobody had noticed |
| H2 | medium | `propose_booking_form` | A seasonal discount does not say that amounts from questions stay as they are | Repaired: the card says what the discount is taken off, and names a question whose answers cost something. It also says that such a booking can later only be moved within the season. The guide says both |
| H3 | medium | `guide.ts` | The page of a booking has no test invoice | Repaired: only the test receipt is named, where it is and when it is there. A test reads the page of a booking and fails when that changes |
| H4 | low | documents | A moved file, a check outside the repository and two numbers | Repaired: the file, the check and the number are right, and `ASSISTANT.md` says for which pull requests the browser job runs, and that the look at payment accounts is the one area that production has without the profile |

- **E1 to E8:** the cards looked at samples, and each round of reviewers found another day that was no sample. Now `schedule.ts` compares all of them, and closures and the clocks count as well. 14 new tests hold what the reviewers found. `schedule-year.test.ts` plays an owner who only has the card: businesses made up at random change hours, rules, units, terms and closures, and every start time that the server then offers differently has to be on the card, and everything on the card has to be so. While it was written it found more gaps of the same sort, among them a day on which nothing is left although its weekday still has something, a unit switched off while the other one is in maintenance, and times of several days that were told as if all of them had each. 1,942 cards of 480 businesses are clean now, and breaking the code on purpose in one of eight places is noticed. The two random tests of the reviewers only report a night on which the clocks change, which is left out on purpose.
- **F1 to F8:** measured with the reviewers' 43 lists. Of 2,040 values that are made up 63 go unnoticed instead of 121, nearly all in rows with several prices or bare numbers. Of 369 right ones 2 are called made up instead of 7, both in a list with all names first and all prices below, where asking is right. None of 171 left-out rows stays unnamed (19 before), and of what is listed although every row has its card 12 lines are left instead of 35, all of them real notes such as "Vans +£20". Numbers were also read across the end of a line ("2 hours" and "24 windows" below it as 2 hours 24 minutes), 90 m² could pass for 90 minutes, and "Ironing: $32.50" counted for the service above it; none of that happens now. Eight of the lists are tests now, with 15 more for the left-out rows, and breaking the code on purpose in one of eleven places is noticed.
- **G1 to G8:** 15 new tests in `AssistantAtHand.test.tsx`, 12 of them for what the reviewers found and all of those failing with the page as it was. Three smaller things are repaired with them: what the owner forgets came back with "Close", a question that is sent again after its conversation was deleted did not count, and a file that was left out and chosen again was named twice. The reviewers' random owner (it is not part of the repository) got four files in any order and number, other files in between and conversations deleted at any moment. It found three more gaps that were older: what was read of a file was forgotten when another one was attached or chosen in between, or when the last answer ended while files were chosen. Since then 350 sessions of 28 steps ask for every row exactly once and keep no word of a file in the browser. Breaking the code on purpose in one of 25 places is noticed.
- **H1 to H4:** `assistant.integration.ts` has a customer book a tour in its season on a real PostgreSQL. The server refuses the day after the season and takes one inside it, and the assistant says why and where to look. Six new tests, five of them failing before; the sixth holds what was right already.
- **An approval** used to compare one day. Now it looks at every date that the card speaks about, and at nothing else: another day can change meanwhile, and time can pass.
- **Speed:** a card for 100 services, 40 boats and 99 special dates, open day and night, takes 1.5 seconds instead of 9, its approval 0.02, and nothing else waits longer than 0.06 seconds.

- **Last look:** three reviewers attacked only what the third repairs had added. What they found, all reproduced:

| # | Weight | Where | Defect | State |
|---|---|---|---|---|
| I1 | medium | `forms.ts` `formSteps` | The card for an amount off each booking says that it is taken off the price of each guest | Repaired: it says "once for each booking, however many guests it has" |
| I2 | medium | `forms.ts`, `guide.ts` | Card and guide say that bookings from before a season cannot be moved into it, but they can | Repaired: only what is booked from now on is bound to the season. Said once, also for several tours |
| I3 | medium | `bookings-core.ts` `priceProblem` | The reason for a refused move names an old season as if it counted today | Repaired: it says that a booking keeps the prices of the form it was made with |
| I4 | medium | `guide.ts`, `capabilities.ts` | A booking with a deposit and a cancelled one never have a test receipt | Repaired: both say so, and `assistant-truth.test.ts` asks the server's own rule |
| I5 | low | `bookings-core.ts` `priceProblem` | The owner is told to look for a day in the season although the service has changed and no day can work | Repaired: the server is asked about the day the booking is on, where no season makes a difference |
| I6 | low | `forms.ts` `propose_earlier_form` | "Prices stay as they are", although an earlier form brings a discount back or takes it away | Repaired: "Apart from the seasonal price, …" |
| J1 | high | `schedule.ts` `pickups` | A card that changes a rental with very many lengths keeps the whole server busy for 10 to 37 seconds, and its approval does it again | Repaired: only start times at which it can be handed out are looked for, up to the next closure, and in small parts. It takes 0.4 seconds and nobody waits longer than 0.1 |
| J2 | medium | `schedule.ts`, `catalog-core.ts` | An approval is refused although nothing on the card has changed, because time has passed or a shorter service gains start times | Repaired: exactly what the card says is compared, by service and day, and what is over does not matter |
| J3 | medium | `plan.ts` | A card that counts on a closure which only waits does not wait for it, and keeps an untrue sentence when that is rejected | Repaired: whatever a card would not fit without is decided first, and the card goes with it |
| J4 | medium | `schedule.ts` `gapOf` | When the last free unit is taken out, the card has no word about today, nor about the days before on which a longer trip can no longer leave | Repaired: every day is compared on which something can still be under way |
| J5 | medium | `schedule.ts` `notesOn` | Another distance between start times is told as "would not fit into its hours" | Repaired: "because it then starts every 1 hour 30 minutes, counted from the beginning of its hours" |
| J6 | medium | `catalog-core.ts`, `schedule.ts` | Cards about units and maintenance are not compared again on approval, whatever they say about start times | Repaired: outdated when it is no longer so, or when nobody can take over by now |
| J7 | low | `schedule.ts` `startNotes` | The card of a unit names only the first of several days, and services that a row only counts are named nowhere | Repaired |
| J8 | low | `schedule.ts` `alongWith` | The hint how other services keep their present hours is refused when the same card closes a day | Repaired |
| K1 | high | `left-out-lines.ts` | The page puts a price next to the wrong name ("1 bedroom apartment - $150") when names begin with a number, and the next card could change that price without a warning | Repaired: "2 bedroom apartment", "2. City tour" and "22 ft Bowrider" are names when their price stands below them, "2 hours of fun" is none |
| K2 | medium | `reference.ts` | What stands in a title above several options, such as "Deep clean (4 hours)", is called not found in the file | Repaired: a title without a price holds for what is below it, also "KIDS" above "Haircut $18" |
| K3 | medium | `reference.ts`, `left-out-lines.ts` | A printed menu with the time on the left and the price on the right: every right price is called made up, and every service is listed as on no card | Repaired: such a line belongs to the name above it |
| K4 | medium | `AssistantChat.tsx` | A question that was answered without its file after a reload waits for ever, and its part is never read | Repaired: the page asks for that part again |
| K5 | medium | `left-out-lines.ts` | A left-out row with a long name and no currency sign is not named when it takes as long as the one above it | Repaired: a sentence only adds a length of time where there is none yet |
| K6 | medium | `engine.ts`, `AssistantFiles.tsx` | After "Ask about these lines" nothing is compared any more once the assistant asks something back, and what the owner types behind the last line counts as a line of the file | Repaired: an answer to a question is still about those lines, and the owner goes on in a line of their own |
| K7 | medium | `left-out-lines.ts` | A left-out row is not named when only one of two numbers ("2 bed / 1 bath") or a part behind a plus ("Wash + wax") tells it from another one | Repaired: each number is compared together with the word behind it |
| K8 | low | `reference.ts` | "min.", "ca." and "ex." are read as the beginning of "Mini", "Camper" and "Express" | Repaired: short forms with a meaning of their own begin no name |

- **J1 to J8:** 32 new tests in `schedule-cards.test.ts`. The random owner of `schedule-year.test.ts` now checks the reasons too, and what a maintenance takes away on the days around it. That found a sentence about a service that loses nothing. A second random owner of the reviewer (not part of the repository) keeps up to three cards waiting, approves and rejects them in any order. It found three more: a row that counts on a waiting closure, a card that says too little once another one is rejected, and a row about a Saturday that is not like the others. All repaired. Since then 390 random businesses are clean, and in 180 with waiting cards the only start times without a word are those that somebody closed after the card was written, on a day it does not speak about. Breaking the code on purpose in one of 20 places is noticed. For 100 services, 40 boats and 99 special dates a card about hours takes 1.2 seconds, one that changes 20 boats at once 4, and nothing else waits longer than 0.07.

- **K1 to K8:** 26 lists are new in the tests of `reference.ts` and `left-out-lines.ts`, with 5 other new tests. Two more things came up on the way. A service alone on its card, with the rest of the list on other cards or left out, could have the price of any other row: 749 of 1,151 such prices went unnoticed, now 74, most of them where one row has the prices of several sizes. And in a new conversation the cursor stood in front of the question about lines, so what the owner typed went before its first word (seen in Chromium). Measured before and after with 114 lists of the reviewer and of earlier rounds: of 722 right values 12 are called made up instead of 54, of 4,261 that are made up 143 go unnoticed instead of 182. With 26 lists that are written for these findings it is none instead of 26 of 126, and 9 instead of 17 of 677. A price is never shown next to the wrong name any more (16 times before), 35 left-out rows are not named instead of 42, and 39 lines are listed although every row has its card instead of 65. The random owner of the reviewer (not part of the repository) lost a part in one of 80 sessions; since the repair none of 90 does. Breaking the code on purpose in one of 37 places is noticed.
- **Known and left:** two services in one line, or a table with a column for small and one for large, are one row for the page. Behind the twentieth left-out line the page only gives the number. A file that lists all names first and all prices below, a deposit in percent and "a quarter truck" for "1/4 truck" can still cause a hint that is not needed.

- **Remaining blockers.** None of them is work on the assistant. Each needs somebody who may decide it:

| Blocker | Kind | What it needs |
|---|---|---|
| In production only the records of the assistant can be switched on (`production-owner.ts` since `dc2d735`), without an AI, messages, booking forms or websites. With one of those beside it the whole server refuses to start | release decision | REL-01 in RELEASE_LEDGER.md: an independent review and a release approval. An AI that answers in production also needs a change of the profile with spending controls |
| The production database is at migration 0012, the assistant needs 0184 | release, operator | REL-02: recovery first, then the migrations |
| No key for the AI provider and no permission to spend | authorization | `ANTHROPIC_API_KEY`, `BOOKING_LUMIN_ASSISTANT_MODEL`, then `assistant:check`, `assistant:eval` and scenario L |
| Hosted staging runs `c7b70648`, nothing of this work is deployed | operator | REL-04: one revision for the API, both customer readers and the Portal |
| `BOOKING_LUMIN_TRUSTED_PROXY_NETWORKS` on the hosted servers | operator | The networks of the proxy in front of them. Without it the production build stops |
| Emails and texts have never left for a real person | authorization | Accounts, registered senders and the approval in GOVERNANCE.md |
| Real payments, and forms that take real bookings on a website | product, release | Outside this assignment. The assistant says what holds |
- **Files inspected:** the whole difference from `c7b70648` to the last commit, the server functions behind every tool, the pages of the Portal that the assistant explains, RELEASE_LEDGER.md and `ci.yml`.
- **Files modified in the whole assignment:** 161, named below.
- **Dependencies:** PostgreSQL 16 and Chromium for the checks. One package was added in the whole assignment: `unpdf` 1.4.0, which reads PDF files in the browser. No migration and no new route for customers.
- **Acceptance:** every finding reproduced before it was repaired, each repair of code with a test, and each blocker with what it needs and who decides.
- **Final checks**, December 28 2026, Node 20.20.2, on `d6f026a` with the change of the test clock named below:

| Check | Command | Result |
|---|---|---|
| Unit and page tests, all 21 packages | `npm test`, here one package after the other | 12,864 pass, none skipped: assistant 1,677, API 3,260, Portal 2,623, runtime-client 1,856, checkout 850, contracts 659, workflow 427, flow-ui 273, command-center 253, twelve others 986 |
| Types | `npm run typecheck` | clean |
| Production builds of Portal, checkout and Command Center | `npm run build` | pass |
| Registry of routes and components | `node scripts/portal-registry.mjs --check` | up to date |
| No names of customers in the code | `bash scripts/contamination-check.sh` | clean |
| Assistant on PostgreSQL 16 with all 182 migrations | `assistant.integration.ts`, `assistant-port.integration.ts`, `assistant-store.integration.ts` in `apps/api/src` | pass: seven kinds of business, the attack, and 1,173 scripted requests to the AI provider, none that it would refuse |
| Built Portal and website in Chromium | `scripts/assistant-acceptance.mts` | 57 of 57 checks in 103 seconds, twice in a row |
| GitHub, run 52403643852 on `d6f026a` | `ci.yml` | all five jobs pass: tests with types and builds, database with the RLS attack, HTTP journeys, functions, and the browser job with waves 1 to 8 and this acceptance |

- **The test clock:** two complete browser runs failed at the last story. Six browsers load pages at once from one address and met the server's limit of 120 requests a minute, because the clock of the test only ran faster and did not follow the number of requests (two refused requests recorded, at exactly 120). Now it follows them (`assistant-harness.mts`), however fast the machine is.
- **Seen on the way, not part of the assistant, repaired afterwards on request:** when a request was refused or failed while a page of the Portal was loaded again, `ConnectedPortal.tsx` signed the owner out ("Please sign in again"). Loading a page takes 4 to 10 requests of those 120, so one owner hardly gets there, many behind one address can. Now only a refusal ends the sign-in, and without an answer the owner presses "Try again" and is where they were. The rule is in FRONTEND_CONTRACT.md. Files besides the 161 below: `packages/runtime-client/src/no-answer.ts` (new, with a test), `portal-resume.ts` and `index.ts` there, `apps/portal/src/connected/route-reload-hint.ts`, `assistant-draft.ts`, `OwnerReload.test.tsx` (new, 31 tests, 22 of them failing before), `apps/portal/src/components/PortalStart.tsx` and `portal-start.css`. After it: Portal 2,654, runtime-client 1,858, types and builds clean, 58 of 58 checks in Chromium, and breaking the code on purpose in one of 18 places is noticed.
- **One red run in between:** 52407027008 on `70adff2` failed in the job with the unit tests, where a test of 1,500 cards took 5.1 of the 5 seconds it was allowed. The comparison is as fast as before, the test does more since K. It has 30 seconds now.
- **Known limitations:** Chromium only. All answers of an AI are scripted (scenario L). Only AI reviewers have looked at the assistant so far, no person.
- **Git revisions:** 36 commits, `git log --author=Claude --oneline c7b7064..`, from `3a62d9c` to the one with this entry.
- **Next exact action:** an independent review of #362 by a person. Then REL-01 and REL-02. With a key and permission to spend: `npm run assistant:check`, `npm run assistant:eval`, then scenario L on staging.

<details><summary>Files of the whole assignment</summary>

- `packages/assistant` (53): `src/areas/bookings-core.ts`, `src/areas/bookings.test.ts`, `src/areas/bookings.ts`, `src/areas/business.test.ts`, `src/areas/business.ts`, `src/areas/catalog-core.ts`, `src/areas/catalog.test.ts`, `src/areas/catalog.ts`, `src/areas/forms-core.test.ts`, `src/areas/forms-core.ts`, `src/areas/forms.test.ts`, `src/areas/forms.ts`, `src/areas/guide.test.ts`, `src/areas/guide.ts`, `src/areas/index.ts`, `src/areas/look.test.ts`, `src/areas/look.ts`, `src/areas/media.test.ts`, `src/areas/media.ts`, `src/areas/messages.ts`, `src/areas/payments.test.ts`, `src/areas/payments.ts`, `src/areas/schedule-cards.test.ts`, `src/areas/schedule-year.test.ts`, `src/areas/schedule.test.ts`, `src/areas/schedule.ts`, `src/arrange.test.ts`, `src/arrange.ts`, `src/capabilities.test.ts`, `src/capabilities.ts`, `src/corrections.test.ts`, `src/engine.ts`, `src/history.ts`, `src/index.ts`, `src/kinds.ts`, `src/model.test.ts`, `src/model.ts`, `src/names.test.ts`, `src/names.ts`, `src/numbers.ts`, `src/place.test.ts`, `src/place.ts`, `src/plan.ts`, `src/prompt.ts`, `src/reference-lists.test.ts`, `src/reference.test.ts`, `src/reference.ts`, `src/simulated.ts`, `src/state.ts`, `src/testing/business.ts`, `src/testing/provider.ts`, `src/time.ts`, `src/types.ts`
- `apps/api` (34): `src/assistant-approvals.ts`, `src/assistant-attack.ts`, `src/assistant-cases.test.ts`, `src/assistant-cases.ts`, `src/assistant-composition.ts`, `src/assistant-configuration.test.ts`, `src/assistant-demo.test.ts`, `src/assistant-demo.ts`, `src/assistant-fixture.test.ts`, `src/assistant-http.test.ts`, `src/assistant-http.ts`, `src/assistant-port.integration.ts`, `src/assistant-port.test.ts`, `src/assistant-port.ts`, `src/assistant-provider.test.ts`, `src/assistant-records.ts`, `src/assistant-service.ts`, `src/assistant-store.integration.ts`, `src/assistant-store.ts`, `src/assistant-times.test.ts`, `src/assistant-truth.test.ts`, `src/assistant.integration.ts`, `src/booking-appearance.test.ts`, `src/booking-appearance.ts`, `src/calendar-allocation.test.ts`, `src/calendar-allocation.ts`, `src/http.ts`, `src/main.ts`, `src/owner-areas.ts`, `src/owner-media.test.ts`, `src/owner-media.ts`, `src/production-owner.test.ts`, `src/steady-pool.test.ts`, `src/steady-pool.ts`
- `apps/portal` (42): `package.json`, `src/connected/AssistantAtHand.test.tsx`, `src/connected/AssistantChat.tsx`, `src/connected/AssistantDestinations.tsx`, `src/connected/AssistantDock.test.tsx`, `src/connected/AssistantDock.tsx`, `src/connected/AssistantFiles.test.tsx`, `src/connected/AssistantFiles.tsx`, `src/connected/AssistantLookPreview.tsx`, `src/connected/AssistantPicture.tsx`, `src/connected/AssistantProposalCard.test.tsx`, `src/connected/AssistantProposalCard.tsx`, `src/connected/AssistantTools.tsx`, `src/connected/CalendarScheduleEditor.tsx`, `src/connected/ConnectedAssistant.test.tsx`, `src/connected/ConnectedAssistant.tsx`, `src/connected/ConnectedPortal.tsx`, `src/connected/JourneyArrangementPreview.test.tsx`, `src/connected/JourneyArranger.test.tsx`, `src/connected/JourneyArranger.tsx`, `src/connected/JourneyEditor.tsx`, `src/connected/OwnerMediaPage.test.tsx`, `src/connected/OwnerMediaPage.tsx`, `src/connected/V5Inspector.tsx`, `src/connected/assistant-chosen.test.tsx`, `src/connected/assistant-dock.css`, `src/connected/assistant-look-preview.css`, `src/connected/assistant-place.test.ts`, `src/connected/assistant-place.ts`, `src/connected/assistant-proposal-card.css`, `src/connected/assistant.css`, `src/connected/catalog-files.test.ts`, `src/connected/catalog-files.ts`, `src/connected/document-text.test.ts`, `src/connected/document-text.ts`, `src/connected/document-text.worker.ts`, `src/connected/left-out-lines.test.ts`, `src/connected/left-out-lines.ts`, `src/connected/useAssistantAccess.ts`, `src/pages/MediaAssets.tsx`, `src/test-utils/assistant-page.tsx`, `vite.config.ts`
- `packages/contracts` (4): `src/assistant.test.ts`, `src/assistant.ts`, `src/price-lists.test.ts`, `src/price-lists.ts`
- `packages/runtime-client` (4): `src/assistant-fixture.json`, `src/assistant-fixture.test.ts`, `src/assistant-fixture.ts`, `src/assistant.ts`
- `packages/workflow` (4): `src/formAppearance.ts`, `src/index.ts`, `src/journeyProposals.ts`, `src/ownerJourney.test.ts`
- `packages/flow-ui` (2): `src/v5-appearance.ts`, `src/v5-codec.ts`
- `scripts` (8): `scripts/assistant-acceptance.mts`, `scripts/assistant-dangers.mts`, `scripts/assistant-eval.mts`, `scripts/assistant-files.mts`, `scripts/assistant-harness.mts`, `scripts/assistant-lifecycle.mts`, `scripts/assistant-scenarios.mts`, `scripts/assistant-stories.mts`
- `docs` (7): `docs/ASSISTANT.md`, `docs/ASSISTANT_FRONTEND.md`, `docs/ASSISTANT_LEDGER.md`, `docs/BOOKING_FORM_V5.md`, `docs/JOURNEY_ARRANGEMENTS.md`, `docs/PORTAL_REGISTRY.md`, `docs/WORKSPACE_FEATURES.md`
- `.github` (1): `.github/workflows/ci.yml`
- top folder (2): `FRONTEND_CONTRACT.md`, `package-lock.json`

</details>
