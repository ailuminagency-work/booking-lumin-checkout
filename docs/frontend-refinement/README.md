# Booking Lumin visual integration

This record covers the visual changes selected from Base44 for the existing owner portal and shared booking card. It does not define routes, permissions, available services or payment capabilities.

## Current visual branch · FE-00–18

Baseline `9fddb9d877cbfda448cc4391f7e7cc0fdf6755be`; PR #362 `7c96d25571c614eb250af32994271b315d93092c` incorporated without conflicts at `10814d8e77ea60c532f4c603c33abb5f164bf0dc`. No dirty work. KEEP the current connected slots, real V5 path, staging safeguards, independent AI and payment ownership. Historical DemoPortal, ServiceBuilder, sample metrics and legacy publication remain compatibility/reference only, never connected evidence.

Second integration review: PR #362 advanced during verification. Visual checkpoint `0717e9fe1b9e243986f015d2a1067c7f5229e454` plus integration `82b67a15bb442b22ce8baecc74b2b16acda82659` merged at `501a77d192d4e1b3cb48a5518469627ccdefd74b`. Preserve the incoming `inquiryOnly` availability/payment guards, V5 read-only inquiry branch, seasonal eligibility and permission-gated AssistantDock. Earlier test results do not cover these updates.

Baseline priority: REFINE 7px scheduling overflow, 6px inspector overhang, 3,092px wizard primary and 4,394px preview stage. CONSOLIDATE controls and layout. REMOVE FROM VISIBLE INTERFACE the duplicate connected badge in isolated QA and repeated labels, not required warnings. FUNCTIONAL DEPENDENCY: approved staging access. BLOCKED: connected writes, assistant approval, processor verification.

### Follow-up · read-only operations and native zoom · 2026-12-28

Start `c9607ab9524c921de0602bc2c26be3dd995e19d4` → operations and QA `ab152ea9c01e949ca63f71129009b59a5b56fcd7` → chart contrast `14f9fe1abdd5147be074c57d8f9f83d19d74c55b`. PR #362 advanced from `303da86` to `064019599f8799f0c76567f395d15e58cc1de308` during this pass. Compared with common ancestor `82b67a1`: no overlapping files in this follow-up. Did **not** merge its newer backend, AI or appearance work. Results below supplement the earlier matrix, not the integrated release.

On the unconfigured Portal dev server, use `/visual.html?view=operations#/bookings` and the normal rail. The default editor preview still opens Services. `apps/portal/qa/{visual.tsx,ConnectedEditorsPreview.tsx,connected-preview-data.ts,preview-operations.ts,operations-preview.test.tsx}` reuse existing slots with schema-checked sample records, a UTC appointment today at 10:00 and the repository’s `apps/checkout/src/assets/services/cleaning.jpg`. No new product route, authenticated client, provider setup, storage or deployment. The sample status depends on UTC time. Use a fresh browser profile; do not submit any forms.

| ID | Result in this fixture only | Evidence and outstanding work |
|---|---|---|
| FE-09 | PASS · sample photo | Glass → Minimal → Classic → Glass changed image radii 17 → 10 → 5 → 17px. Non-glass removed the inset and blur. Image inspector: 36/0px corners and 60/0% lower band (110/0px at sampled width). Switching to Move-out removed the image; Harbor restored it. BLOCKED: private assets and installed parity. |
| FE-10 | PASS · restricted overview and records | Transactions → payment detail showed the simulated provider for Sample 001. No processor calls. BLOCKED: actual connection, account roles, wallets and reconciliation. |
| FE-11 | BLOCKED | No authenticated assistant or proposal tests; leave the upstream assistant integration to its owner. |
| FE-12 | PASS · selected views | `src/connected/{OperationBookings.tsx,OperationContacts.tsx,owner-operations.css,OwnerOperationsPage.test.tsx}`: at 360px search 161 → 297px; at 1024px four filters share a row instead of Sort by alone. Single-record counts, one Completed badge, distinct phases retained. Opened booking, customer and inquiry details; checked no-match search, clear, calendar Week and next day. `src/pages/platform/analytics.css`: fixed shared light-card styles leaking into dark totals. Last 7 days and Completed bookings selected. BLOCKED: authenticated data and writes. NOT TESTED here: workforce, documents, communications, business settings and integrations. |
| FE-16 | PASS · scoped zoom, contrast and keyboard | On Chromium 150, Tab through filters and Enter on Clear filters returned focus to Search at all five zoom levels. At 200%, Escape restored Add lead and moving to the next calendar day retained focus. Eight axe rules on 17 main regions at 100% initially reported no violations but eight had incomplete contrast. Manual chart review caught 1.93:1 label and 2.12:1 hint samples. After the fix, computed contrast against the **brightest** gradient stop `#52469a` is 6.01:1 and 4.73:1 respectively at all 14 sizes/zoom settings. This uses the computed gradient and transparent layers, not zoomed element crops. NOT TESTED: full keyboard/screen-reader, cross-browser and physical-device acceptance. |
| FE-17/18 | PASS · local regression / BLOCKED · release | See checks below. No CI run listed for the branch at review; no deployment, staging persistence or release approval. |

**Scope:** 17 states (Dashboard, Calendar day/week, Availability, Bookings/Customers/Leads lists and details, Payments overview/transactions/detail, Analytics, Media, Services and Booking Form) × the nine **M** sizes below and five native Chromium zoom settings. `chrome.tabs.setZoom` at 80/100/125/150/200% with a 1280px window produced 1600/1280/1024/853/640 CSS pixels. 238 samples: no document overflow >1px or sampled horizontal overhang >3px. Temporary browser tooling only, reduced motion, local GETs only. Analytics subsequently rechecked at all 14 settings after its CSS correction. No claim about every hidden control or visual state.

**Checks:** Portal suite initially failed four assertions expecting `Cancelled · Cancelled`; updated the exact badge expectation and checked `Completed · Returned` separately. `npm test -w apps/portal -- --maxWorkers=4 --testTimeout=30000` rerun 2,523/2,523, `npm test -w packages/flow-ui -- --maxWorkers=2 --testTimeout=30000` 273/273. Final analytics CSS: reran `Analytics` (85 tests in six files) and Portal build. Portal and QA TypeScript, registry generation and `--check`, Portal, Checkout and Command Center builds passed (temporary output directories, no visual entry in Portal build; chunk warnings remain).

### Acceptance ledger · 2026-12-28

All rows refer to tested source **`97fc08f70ba667e38812e41f50f760096931185c`** on `base44/visual-refinement-57588aa`, including both integration merges above. The following documentation-only commit records that SHA. PASS is limited to the stated check, never a release decision. No protected main merge, staging change, real login, transaction, publication, database creation or new branch. Compared with `82b67a1`, no changes to API, contracts, runtime client or lockfile. The integration commits themselves bring assistant, pricing, quote, messaging and owner-operation changes, not Base44 implementations. Review them independently before release.

**Evidence and method:** [C · before left, after right](editor-comparison.webp) shows catalog, manual map, V5, creation and inert error at 1440×900. The after map includes the incoming quote option; the before build did not have it. [A · isolated acceptance](editor-acceptance.webp), left to right by row: service details with cover picker / service hours; three arrangements / selected step; advanced settings / question; add-ons / availability; review / test payment; sample confirmation / quote-only; empty media / sign-in; verifying / loading; ultrawide catalog / V5; phone catalog / touch inspector. These are actual Chromium captures scaled for comparison, not operational evidence. The earlier `.webp` sheets belong to the old demo audit, not this one.

**M · each of nine CSS viewport sizes**: 360×800, 390×844, 768×1024, 1024×768, 1440×900, 1920×1080, 2560×1440, 3440×1440 and 5120×1440. Use the unconfigured Portal preview origin and `/visual.html` with the development guard intact. Plain loopback is not an approved Journey checkout origin. Use the original hash routes and the two isolated offerings; do not copy staging data. An initial stale optimizer 504 cleared after restarting the existing dev process. Tests used the locked dependencies already present, no new package installs. Chromium requested only the Portal development source, with other origins and writes blocked. Reduced motion enabled. For each size compare document scroll width to viewport and visible controls/panels to client width (1px and 3px rounding tolerances respectively). 14 states × 9: catalog, quick access, editing setup, create, service schedule, resources, media, V5, composer, map, sign-in, verifying, error and loading. Additional 5 × 9: Monday open, service detail fields, arrangement comparison, advanced appearance, large preview dialog. **171/171** without document overflow or flagged horizontal overhang in sampled elements. Not all panes are visible simultaneously on mobile. This is not a blanket claim about vertical overlap, browser zoom or connected records.

**R · regression results for all rows:** `npm test -w apps/portal -- --maxWorkers=3 --testTimeout=30000` 2,520/2,520 (181 files), `npm test -w packages/flow-ui -- --maxWorkers=3 --testTimeout=30000` 273/273 (14 files). Portal and Flow UI `npm run typecheck -w <workspace>` and `npm exec -w apps/portal -- tsc --noEmit -p qa/tsconfig.json` passed. `node scripts/portal-registry.mjs` and `--check` agree. Normal `npm run build -w apps/<app>` for portal, checkout and command-center passed; no `visual.html` in Portal dist. No release flags changed. CI for this exact revision, staging deployment ID, migration status, real role checks and the connected acceptance suite were NOT TESTED. No functional regression found in the exercised paths.

**File key** (relative to `apps/portal/` except explicit repository paths). This is the complete visual change set across `10814d8..0717e9f` and `501a77d..97fc08f`, excluding upstream merge contents:

- Q: `qa/ConnectedEditorsPreview.tsx`, `qa/connected-preview.test.tsx`, `qa/editors-preview.css`.
- S: `src/lumin-theme.css`, `src/workspace-layout.css`, `src/components/portal-rail.css`.
- I: `src/connected/` → `OwnerInventoryPage.tsx`, `inventory.css`, `service-catalog.css`, `service-wizard.css`, `ConnectedServiceScheduling.tsx`, `owner-calendar.css`; `src/pages/asset-register.css`.
- J: `src/connected/` → `OwnerJourneyPage.tsx`, `owner-journey.css`, `journey-arranger.css`.
- V: `src/connected/` → `V5Studio.tsx`, `V5Inspector.tsx`, `v5-studio.css`, `v5-inspector.css`. G: repository `packages/flow-ui/src/v5-appearance.css`.
- P: `src/connected/payment-workspace.css`. D: `src/connected/connected-dashboard.css`. E: `src/components/portal-shell.css`, `src/portal-start.css`.
- L: repository `docs/PORTAL_REGISTRY.md`, `docs/frontend-refinement/{README.md,editor-comparison.webp,editor-acceptance.webp}`.

| ID | Status | Existing surface, finding → action (files) | Evidence, dependency and next check |
|---|---|---|---|
| FE-00 | PASS | PortalRoutes, ConnectedPortal and shell: compare actual refs and isolate integration from visual commits (L). | R; recheck #362 before further editing. No deleted routes or replaced controllers. |
| FE-01 | PASS | ConnectedEditorsPreview showed a misleading connected badge and run-together duplicate links → one boundary notice and existing navigation (Q). | M/C; root resolved to Services. Four QA tests include rejected writes and cross-tenant reads. Keep signed-in checks on canonical staging. |
| FE-02 | PASS | Divergent editor colors, controls and radii → reuse owner tokens, bounded workspaces, destructive/selected states (S/I/J/V). | M/C; check additional connected variants next. |
| FE-03 | PASS | Duplicated header/field text, save checkmark before success → concise headings and native disclosure (Q/I/J/V). | C/A; layout restrictions open on request. Retain draft, staging and publication caveats. |
| FE-04 | PASS | Wizard primary 3,092→288px and V5 stage 4,394→1,522px at 5120; first catalog row y=786→597 at 360 (S/I/J/V). | M/A; inspect real long catalogs next. |
| FE-05 | PASS | Existing permission-aware rail → delay label reveal, remove transition under reduced motion (S). | Hover holds content position; pin 76→252→76. Touch drawer to composer and map at 390. Check physical tablet next. |
| FE-06 | PASS | OwnerInventoryPage and shared CalendarScheduleEditor: scheduling checkboxes stretched to 1,042px → apply calendar styling, responsive rows, filtered counts and action grouping (I). | M/A; same-ID Pricing & options opens setup, then Continue to details exposes prices. Checked filter, no results, cover picker, long input, Monday on/off. No save, image assignment or deactivation; Codex to verify readback. |
| FE-07 | PASS | Composer controls crowded map; incoming quote checkbox spanned 1,123px → group disclosures, constrain checkbox and use responsive rails (J). | M/C/A; 1440 map top 857→731px including new control. Three local alternatives, preview, node selection and inquiry hides availability, restored when off. No published quote, promotion or AI ranking tested. |
| FE-08 | PASS | V5Studio/Inspector overhang and stacked desktop actions → aligned buttons, remove duplicate inset, layout help and bounded panels (V). | M/C/A; service switch changed selector 12→11 options, removed Cleaning level. Verified selected progress through question, add-ons, availability, review, test payment and confirmation, theme undo/redo, advanced, mobile preview, Escape focus. Codex: verify persistence after reload. |
| FE-09 | NOT TESTED | V5Preview glass: preserve shadow choice, soften fill and reduce shell blur; inset image rim and lower-band falloff (G). | M/A for glass and progress, 18 V5Preview tests. No isolated private cover; verify image alignment, blurred band and edge radii with authorized image data. |
| FE-10 | BLOCKED | PaymentWorkspace used independent pill palette and very wide provider rows → token colors and adaptive grid (P). | 16 component tests; no authenticated visual result. Codex: provide permitted test accounts for unavailable, restricted, pending, connected, error and wallet capability states. No transaction attempted. |
| FE-11 | BLOCKED | Claude’s AssistantDock integrated during review. Preserve its layout reservation when the panel is open on ultrawide (S); no assistant code changes. | 10 dock tests. Claude: verify launcher, overlay, streaming, proposals, keyboard and error recovery with authorized access. No generated responses or new test database. |
| FE-12 | BLOCKED | Dashboard refresh token sizing (D); shared owner controls, resource catalog and Media file picker (I/S). | M/A for resource/Media empties only. Dashboard, Calendar outside service hours, bookings/detail, customers, leads, workforce, documents, communications, analytics, settings and integrations need permitted roles and connected data. Do not infer support from demo slots. |
| FE-13 | PASS | ConnectedSignIn status styling and PortalStart brand animation (E). | M/C/A inert sign-in/error/busy/loading; three sign-in component tests. Sign-in, refresh, recovery, sign-out and session isolation BLOCKED on authorized staging. |
| FE-14 | PASS | Infinite logo lift → four cycles; restrained transition and reduced-motion scope (E/S/J). | M; no ongoing animations on the three settled reduced-motion editor samples. Real-device motion review remains. |
| FE-15 | PASS | V5 repeated label scans → one frequency map per render (V); reduce shell blur (G). | Main descendants at 1440: catalog 60→57, composer 187→185, form 183→176. Eight synthetic two-frame samples per editor stayed around 33ms median; not input latency or proof of speedup. Portal index 549.29kB and ConnectedPortal 609.89kB minified, Command Center 697.39kB; coordinate splitting with Codex. No field performance or cold-load improvement claimed. |
| FE-16 | NOT TESTED | Focus outlines, announcement of result counts, keyboard disclosure and touch access (S/I/J/V). | M plus 3px visible Tab outline and Escape restoration. Eight selected axe rules on three desktop editor samples reported no violations, incomplete contrast. Six solid token pairs 4.83–16.66:1. Native zoom, screen reader, composite gradients and exhaustive keyboard review outstanding. |
| FE-17 | PASS | R and isolated responsive matrix; no operational certification (L). | M/C/A; repeat connected QA at all sizes. No CI or production verification. |
| FE-18 | BLOCKED | Handoff recorded (L). No independent release or competing PR. | Resume FE-09–12 and FE-16 first. Codex owns authenticated lifecycle, provider and installation evidence. Claude owns assistant access. Release approval remains separate. |

## Source and scope

The [Base44 refinement report and original comparisons](https://github.com/ailuminagency-work/booking-lumin-checkout/blob/faddf87d2a3f5dc23ae503c8d25c6e77a7498575/docs/frontend-refinement/README.md) were based on `57588aaa`. The [source change](https://github.com/ailuminagency-work/booking-lumin-checkout/commit/faddf87d2a3f5dc23ae503c8d25c6e77a7498575) was compared with integration revision `8cc93ded`. The intervening fix touched the API and its tests. The portal and shared renderer sources matched at that comparison point.

The original report describes demo screenshots, simulated sign-in states and selected accessibility checks. Those results apply only to its own build. Use the release evidence for current connected behavior. Paths below are relative to `apps/portal/src` unless marked otherwise.

| Area | Decision | Existing implementation and boundaries |
| --- | --- | --- |
| Theme and controls | MERGE | Keep `packages/ui/internal-theme.css` as the font source. Use `lumin-theme.css` for owner tokens, `workspace-layout.css` for shared control sizing and `pages/platform/kit.tsx` with `shared.tsx` for consistent initials. Use the configured customer typography and accent inside the customer renderer. |
| Owner navigation | RECONCILE | `components/Layout.tsx` and `portal-rail.css` share existing route and permission checks. Keyboard focus and hover expand the rail over the workspace. Only the explicit pin reserves width. Only the local pin preference is stored by this change. The drawer opens on the current destination and Escape restores focus. |
| Entry and loading | KEEP | `portal-start.css` and `components/portal-shell.css` update the existing branded entry. Authentication, session recovery, OAuth return validation and alias handoff remain in the existing entry and connected controllers. |
| Services | RECONCILE | Keep the existing connected catalog and builder. `service-catalog.css`, `service-wizard.css` and `service-builder.css` adapt to available space. The separate demo page keeps one explicit local persistence warning. Its chips and narrow selector share one status value and only one is displayed at a time. |
| Booking Journey | MERGE | Apply the existing arranger, comparison and map styles to the current editor. Toolbar and inspector wrapping must preserve access to the selected step, manual controls, validation and save actions. |
| Booking Form and checkout | MERGE | `connected/v5-studio.css` and `v5-inspector.css` control editor layout. `packages/flow-ui/src/v5-appearance.css` keeps the configured theme, shadow, image blur and radius on the shared renderer. The demo card remains local to demo mode. |
| Payments | MERGE | The shared processor workspace uses wrapping tabs and provider cards that fit the available width. Demo register styles remain scoped separately. Keep capability checks, unknown states and verified backend amounts intact. |
| Other workspaces | MERGE | Reuse the existing calendar, settings, inventory, assets, operational and integration screens. Limit horizontal scrolling to the applicable table, calendar or canvas. |
| Standalone sample entry | SUPERSEDED | The historical `visual.html`, its fixture, its handoff and error-page links, and sample-only link styles were excluded. A missing connected configuration must never offer an alternative demo login. The original image sheets remain available with the source revision. |

## Responsive and accessibility checks

- Check compact, standard and large controls at 32, 40 and 48 CSS pixels. Touch and narrow layouts increase the compact and standard sizes to 44 pixels. Verify focus indicators, disabled controls, long labels, large text and reduced motion.
- Above 840 pixels with a fine pointer, verify the 76-pixel rail and 252-pixel pinned sidebar. On narrow or coarse-pointer devices, test drawer focus, Escape, selection and dismissal. Exercise short viewports and long lists.
- Check the signed-in workspace at phone, tablet, desktop and ultrawide widths. Look for accidental document overflow and controls hidden by sticky headers, fixed drawers or a clipped preview. Check actual zoom separately from resized viewports.
- Compare the same saved design across the editor, hosted checkout and authorized embed. Test all three themes, small and large radii, disabled shadows, image blur extremes and keyboard navigation.
- Exercise restricted, empty, unavailable and connected states with appropriate test accounts. Never infer a successful write, booking, payment or verification from a sample screenshot. Match real test actions to fresh readback from the intended staging business.

## Focused regression commands

Run from the repository root with the locked dependencies installed. These tests cover interaction logic and appearance contracts. They do not establish browser rendering, successful provider processing or production readiness.

```sh
npm test -w apps/portal -- --maxWorkers=2 --testTimeout=20000 portal-rail.test.tsx Layout.test.tsx ConnectedNavigation.test.tsx navigation.test.tsx ConnectedSignIn.test.tsx V5Studio.test.tsx V5Inspector.test.tsx PaymentWorkspace.test.tsx services-builder.test.tsx
npm test -w packages/flow-ui -- --maxWorkers=2 --testTimeout=20000 test/V5Preview.test.tsx test/v5-appearance.test.ts test/v5-codec.test.ts
```


## Base44 visual workspace synchronization

The existing `base44/visual-refinement-57588aa` branch retains the original visual fixture and evidence (see [archived original ledger](BASE44_VISUAL_LEDGER.md)). It follows the connected integration revision while remaining a development-only workspace. The unconfigured Base44 Business Portal preview on port 3001 opens the isolated `/visual.html` fixture. The development guard handles rotated sandbox hosts for this app and never forwards query parameters or fragments. Configured runtimes, private deep links, the connected app, and the customer checkout retain their existing behavior. This branch's fixture is not a connected test or a production release candidate. Use the canonical staging portal for functional tests.

The current connected `App.tsx`, navigation and shared CSS remain authoritative; historical preview-error links are superseded, not restored.


### Current editor QA, not the historical demo

The default `/visual.html` document now mounts the same connected `OwnerInventoryPage`, `OwnerJourneyPage`, `V5Studio`, `PortalRoutes` and shell used by the owner application. The QA adapter uses schema-validated isolated sample records and refuses every connected mutation, login and payment. The explicit historical `?view=legacy-visual` reference remains available for comparison only. The canonical staging owner portal remains the only place to verify authenticated persistence; do not grant Base44 frames access to private sessions.

For a newly provisioned command sandbox, restore the exact repository lockfile dependencies with `npm ci --include=dev --no-audit --no-fund`. No lockfile changes or additional version pins are required. Run `npm run test --workspace @lumin/portal -- qa/connected-preview.test.tsx` and `npm exec --workspace @lumin/portal -- tsc --noEmit -p qa/tsconfig.json` alongside the portal registry, focused regression tests and normal portal type check.
