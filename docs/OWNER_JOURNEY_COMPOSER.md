# Owner 17 — Booking Journey Composer handoff

Baseline: `system100/active-source-integration` at `60e84d39a0763eac4a5bea39d038ef4a8a6851e4`. GitHub comparison showed `base44/frontend-system100` (`174fe88f022b1453115f874fdcbe8a20d3e24ab0`) is an ancestor with no unique commits. No branch or deployment changes. Connected route: `/embed` (`OwnerJourneyPage`, existing capability flags); demo route: `/booking-journey` (`BookingJourneyComposerPage`). Both use `JourneyEditor`. The named image files were not included in the supplied attachments or repository; layout uses the written specs and existing Lumin theme.

## Control ledger

All connected actions require the existing business-owner gate and selected tenant/individual offering. A capability-gated deployment is required; this work does not change flags or permissions.

| Control / location | Class & binding | Authority, failure/recovery, acceptance |
| --- | --- | --- |
| Offering, Refresh / header | Read: `settings.inventory(tenant)` → `OwnerInventory`, `settings.journey(tenant, service)` → `OwnerJourney` | Current tenant catalog and saved workspace; ignore late results, check revision and checkout origin, block switching while dirty, show empty/retry/forbidden. |
| Builder, Library, Settings, History / tabs | Local navigation; `OwnerJourney.versions` for connected history | No writes; keyboard tabs; preserve current draft. Demo explicitly labels unavailable history. |
| Step list, canvas nodes / builder | Local synchronized selection by `JourneyStep.id` | Draft sequence and typed condition only; no executable graph edits. |
| Canvas zoom, fit, minimap / builder | Local display | Scale only, or scroll/focus an exact node; no schema changes. |
| Add step / builder + library | Local draft; insert `question` or `note` immediately before review | `JourneyDocument`: max ten custom steps, 56 total; validate before save. |
| Label, Required, Visibility and Rule / inspector | Local draft; `JourneyStep.label`, `.required` (phone/question), `.condition` | Protected steps keep fixed rules, typed conditions per offering; custom rules can be cleared; invalid/stale rules shown or rejected by validation. Field type reflects the registry/validated contract; not editable. |
| Reorder, Duplicate, Remove / inspector and list | Local draft; only custom steps between phone and review; focus/selection follows the resulting step | Drag or Move up/down; duplicate gets a unique ID; fixed steps are not removed or moved. Custom answer IDs cannot be condition sources in this schema. |
| Validate step, Test Journey / inspector and header | Read/validation: `settings.validateJourney(tenant, document)` → `JourneyValidation` | Both invoke the same whole-document validator (dependencies span steps). Show returned issues; no test sessions or transactions. Demo checks the local schema only. |
| Preview / header | Same validator → current `JourneyContract`, renders `JourneySurface` | Pinned validated contract, no booking, payment, or transaction; preset width, close/Escape. Demo has no authoritative preview. |
| Save draft / header | Mutation: `settings.saveJourney(tenant, SaveJourney{action:'save',document,...revisions})` → `OwnerJourney` | Client reconciles via authenticated readback and validates receipt; disabled when clean/invalid/busy; stale/uncertain requests require reload. |
| Publish / header and confirmation | `settings.validateJourney(tenant, savedDocument)` → ordered `JourneyContract.steps` review; then `settings.saveJourney(...{action:'publish',reviewedTimezone,reviewedPickup?,...})` | The confirmation shows the validated step labels and visibility rules. Saved revision only, explicit confirmation, reconciling readback, staging preview-only installation. Cancel does not write; draft save does not publish. |
| Discard, Use profile defaults / Settings | Local draft only | Restore saved or `defaultJourney(service)`; does not persist or alter a publication. |
| Publication, pricing, resources / Settings and inspector | Read: `OwnerJourney`, `InventoryService`, validated `JourneyContract` | No editable per-step pricing or allocation. Published timestamp uses workspace timezone; authority stays in Services and Availability. |
| View version, Rollback, Open installation / Version History | Local immutable `OwnerJourney.versions` preview; `saveJourney(...{action:'rollback',versionId,...})`; verified checkout origin + installation ID | Cannot restore current version; confirm rollback; preserve draft; only open installation without reported publication issues. |
| Website & installation, Earlier forms / offering toolbar and settings | Existing capability-gated `WebsiteAdaptation` / existing `/embed/legacy` link | Preserves legacy and website settings; no new authority. |

## BACKEND_DEPENDENCY

No supported arbitrary graph edges or cycles, multi-rule expressions or custom condition sources, scenario runner/per-step issue response, arbitrary field type editing, per-step pricing/resource writes, or live booking/payment publication through this owner composer. The current API returns journey-wide issue strings; the UI does not invent step attribution. Conditions are ordered skip/continue paths, not separate executable branches.

## Evidence

- **DESIGN_READY:** Demo composer loaded in the managed browser at 1280, 768 and 375 CSS px without horizontal overflow. Verified three desktop panes, tablet stacking, mobile pane switching, synchronized step selection, adding/duplicating/removing custom steps, button reordering and native drag reorder, visibility edits, local validation, canvas zoom/fit/minimap and keyboard tab/focus navigation. [Desktop](https://media.base44.com/images/public/preview_lens/6b1e189bff55cdda4a50c128/dc083a13b11956b9a5196f3c710d18a1_preview-lens-4b15b063-2aeb-453c-b374-c89e1fcf8dcd.png) · [Tablet](https://media.base44.com/images/public/preview_lens/6b1e189bff55cdda4a50c128/79da85320f1db340296789df3e4cc499_preview-lens-6a6762f5-f292-4a96-9898-b93322c8b8f0.png) · [Mobile inspector](https://media.base44.com/images/public/preview_lens/6b1e189bff55cdda4a50c128/f399eee15a537291cf233745f9f095a3_preview-lens-742d5303-307a-47e9-96d4-f185f7210bb4.png).
- **CONNECTED_VERIFIED (synthetic transport only):** `OwnerJourneyPage.test.tsx` exercises the real runtime client against schema-valid in-memory fixtures. Confirmed revision-bound save and readback, non-transactional preview, explicit publish confirmation and cancellation, immutable history and rollback preserving the draft, staff denial, stale writes and expired sessions. No requests to deployed systems and no real records created.
- **Checks:** Portal typecheck; 91 Portal tests across `OwnerJourneyPage.test.tsx`, `navigation.test.tsx`, `ConnectedPortal.test.tsx`, `ConnectedBookingFormLoader.test.tsx`; 13 runtime-client and 26 workflow tests (`ownerJourney.test.ts` in each workspace); 3 flow-ui tests (`AdaptedJourney.test.tsx`). Updated the Wave 5/6 browser selectors for the new inspector and tabs and syntax-checked those adapters. Frozen evidence and contracts were not changed.
- **NOT_TESTED:** Authenticated preview and real server persistence, full Wave 5/6 database-backed browser runs (including pinned session isolation and interruption/reload/Back against the server), screen reader audit, 200% browser zoom and exact blueprint screenshot widths. Design comparison is against the written layout, not the missing reference images.

## Specification follow-up

- Source before this follow-up: `system100/active-source-integration` at `458cdd2dc871e10a11dca1d231d89627b28fd459`. The intended frontend branch remained six commits behind with no unique commits. No branch, deployment, permission, schema, or API changes.
- The connected publication confirmation now displays the ordered steps and visibility rules returned by the existing validator. The new test assertion failed without the review list and passed with it. Independent diff review found no publication authority regression.
- **DESIGN_READY (demo):** On `/booking-journey`, added and labeled a question, set mobile visibility, confirmed its show/skip path and local validation, and switched to the mobile canvas. No horizontal page overflow at measured content widths of 1265, 753, and 375 CSS px. [Desktop](https://media.base44.com/images/public/preview_lens/6b1e189bff55cdda4a50c128/caaedecb51605c91c403f6ddc9186098_preview-lens-e86bc7f2-cec9-429a-af83-2d200b4b5a19.png) · [Mobile](https://media.base44.com/images/public/preview_lens/6b1e189bff55cdda4a50c128/a61764135512dd8d12009819bf13b945_preview-lens-b5af2bf2-62a6-43b8-91bd-2bcf8e196805.png).
- **CONNECTED_VERIFIED (synthetic transport only):** Portal typecheck; 91 tests across `OwnerJourneyPage.test.tsx`, `ConnectedPortal.test.tsx`, `ConnectedBookingFormLoader.test.tsx`, and `navigation.test.tsx`; 26 workflow and 13 runtime-client tests (`src/ownerJourney.test.ts` in each workspace). The publication test checks the review list and conditional label, cancellation without a write, and revision-bound publication and rollback with readback.
- **NOT_TESTED:** The managed Portal preview served demo `/embed`, not the authorized composer, so there is no browser capture of the connected publication dialog or verification of staging/server persistence. Exact specification widths, 200% zoom, screen reader and reduced-motion checks were not run in this follow-up.
- Follow-up files: `apps/portal/src/connected/OwnerJourneyPage.tsx`, `OwnerJourneyPage.test.tsx`, `owner-journey.css`, and this handoff.

## Files changed in the initial implementation

- `apps/portal/src/connected/`: `OwnerJourneyPage.tsx`, `JourneyEditor.tsx`, `JourneyCanvas.tsx`, `JourneyTabs.tsx`, `owner-journey.css`, `OwnerJourneyPage.test.tsx`.
- `apps/portal/src/pages/platform/BookingJourneyComposer.tsx`.
- `scripts/`: `wave5-controls.mts`, `wave5-stories.mts`, `wave6-controls.mts` (browser test selectors/actions only).
- `docs/OWNER_JOURNEY_COMPOSER.md` (this handoff).
