# Booking Lumin visual integration

This record covers the visual changes selected from Base44 for the existing owner portal and shared booking card. It does not define routes, permissions, available services or payment capabilities.

## Current visual branch · FE-00–18

Baseline `9fddb9d877cbfda448cc4391f7e7cc0fdf6755be`; PR #362 `7c96d25571c614eb250af32994271b315d93092c` incorporated without conflicts at `10814d8e77ea60c532f4c603c33abb5f164bf0dc`. No dirty work. KEEP the current connected slots, real V5 path, staging safeguards, independent AI and payment ownership. Historical DemoPortal, ServiceBuilder, sample metrics and legacy publication remain compatibility/reference only, never connected evidence.

Second integration review: PR #362 advanced during verification. Visual checkpoint `0717e9fe1b9e243986f015d2a1067c7f5229e454` plus integration `82b67a15bb442b22ce8baecc74b2b16acda82659` merged at `501a77d192d4e1b3cb48a5518469627ccdefd74b`. Preserve the incoming `inquiryOnly` availability/payment guards, V5 read-only inquiry branch, seasonal eligibility and permission-gated AssistantDock. Earlier test results do not cover these updates.

Baseline priority: REFINE 7px scheduling overflow, 6px inspector overhang, 3,092px wizard primary and 4,394px preview stage. CONSOLIDATE controls and layout. REMOVE FROM VISIBLE INTERFACE the duplicate connected badge in isolated QA and repeated labels, not required warnings. FUNCTIONAL DEPENDENCY: approved staging access. BLOCKED: connected writes, assistant approval, processor verification.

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
