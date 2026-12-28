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
| AI-02 | P0 | Assistant on every page | NOT STARTED | EXTEND |
| AI-03 | P1 | Business operations | NOT STARTED | KEEP, gaps EXTEND |
| AI-04 | P1 | Media | NOT STARTED | EXTEND |
| AI-05 | P1 | Documents and images | NOT STARTED | EXTEND |
| AI-06 | P0/P1 | Booking Journey suggestions | NOT STARTED | EXTEND |
| AI-07 | P1 | Booking Form V5 | NOT STARTED | EXTEND |
| AI-08 | P1 | Travel and packages | NOT STARTED | FIX, EXTEND |
| AI-09 | P1 | Capability registry | NOT STARTED | EXTEND |
| AI-10 | P1 | Website connection | NOT STARTED | KEEP |
| AI-11 | P0 | Provider readiness | NOT STARTED | KEEP |
| AI-12 | P1 | Payments, communications, documents | NOT STARTED | KEEP |
| AI-13 | P0 | Security and reliability | NOT STARTED | KEEP, new parts to check |
| AI-14 | P1 | Frontend quality | NOT STARTED | EXTEND |
| AI-15 | P1 | Scenarios A to L | NOT STARTED | — |
| AI-16 | P0 | Final report | NOT STARTED | — |

Order of work: AI-00, AI-01, AI-09, AI-02, AI-06, AI-04, AI-08, AI-07, AI-05, AI-03, AI-10, AI-11, AI-12, AI-13, AI-14, AI-15, AI-16.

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
- **Known limitation:** the hosted staging API runs an older revision, and its database lacks the assistant's migrations (0177, 0178), see RELEASE_LEDGER.md. So nothing in this ledger is hosted evidence unless it says so.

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
- **Next exact action:** AI-09.
