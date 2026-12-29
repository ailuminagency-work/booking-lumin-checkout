# Base44 frontend: audit and backend connection

Audit date: 2026-12-15. Audited range: `dd217ad..a260b54` on `system100/active-source-integration`, the 14 commits the Base44 builder pushed between 2026-12-13 22:47 and 2026-12-15 17:36 UTC (159 files, +17,875 / −1,793 lines). Base44 changed only the three frontends (`apps/portal`, `apps/checkout`, `apps/command-center`), five documents and three scripts. It changed nothing in `apps/api`, `packages` or `supabase`.

This document goes with the branch `claude/base44-frontend-connect`, which connects the finished screens to the existing backend where the backend already supports them and fixes the defects listed in section 5.

## 1. Result

1. **Base44's build is healthy at the unit level but breaks four of the eight browser acceptance suites.** At `a260b54`, type checks, 1,512 Portal, 524 Checkout and 116 Command Center unit tests and the production builds all pass. Waves 2 (settings), 4 (calendar), 5 (booking journey) and 8 (owner operations) fail; all four passed before Base44's work (`dd217ad`). Hosted CI did not notice, because the job that runs these suites only runs for pull requests into the integration branch and Base44 commits directly onto it.
2. **Most finished screens were demo-only.** They read the in-memory demo store, so a signed-in owner did not get them. With every staging capability on, an owner's sidebar had six items, and only Payments, the Booking Journey Composer and (since `5656a4d`) the Integrations overview ran on real data in the finished design.
3. **This branch connects what the backend already supports.** A signed-in owner now gets twelve live sidebar destinations. Home and Analytics run on the owner operations snapshot in the finished design. The calendar, Payments, Integrations and Booking Journey screens work again for the acceptance suites: all eight suites, the three CI browser runs and the workspace-wide type check and tests pass on this branch.
4. **201 findings, none refuted by a second reviewer.** 138 are fixed on this branch, 15 were fixed by Base44's later commits and 3 no longer apply; 23 are partly fixed and 22 are open, mostly owner decisions or defects that one of Base44's own tests requires. Section 5.1 lists the ones that reached real owners, customers and staff, such as refunds totalled as charges, payment filters that erased typed dates, unreadable primary buttons, the embedded widget's invisible focus ring on dark websites and placeholder zero revenue on the staff console.
5. **Some finished screens cannot be connected without backend work** (section 7): Workforce, Media, Communications, Policies, Operator AI, the document register, and eleven of the thirteen Command Center screens.
6. **Hosted staging was not changed.** It is behind this branch (section 8); connecting it needs the owner's approval for each step.

## 2. Method

| What | How |
| --- | --- |
| Health | `tsc --noEmit`, `vitest run` and `vite build` per app, at `dd217ad`, `2c35c7a`, `a260b54` and on this branch |
| Acceptance | All eight `scripts/waveN-acceptance.mts` suites: built Portal and Checkout, a loopback API, a disposable PostgreSQL 16 that replays all 171 migrations, Chromium |
| Screens | Every route of the three apps traced to its data source; the connected Portal recorded at 1280 and 390 px while signed in as a test owner |
| Review | Thirteen reviewers, one per area and commit range; each list checked by a second reviewer told to refute it; lists first written against `2c35c7a` were re-checked against `a260b54` |
| Fixes | Each finding reproduced before it was changed; fixes come with new or updated unit tests, and the acceptance suites cover the restored contracts |

Limits: the audit environment cannot reach the hosted staging API, so nothing here is a hosted test. Browser checks used Chromium only; no screen reader, Safari or Firefox run was made. The container runs as root, so Chromium's own sandbox was switched off for local runs; page behaviour is unaffected.

## 3. Health checks

| Check | Base44's head `a260b54` | This branch |
| --- | --- | --- |
| Portal: types, unit tests, build | Pass (89 files, 1,512 tests) | Pass (123 files, 1,878 tests) |
| Checkout: types, unit tests, build | Pass (32 files, 524 tests) | Pass (47 files, 701 tests) |
| Command Center: types, unit tests, build | Pass (17 files, 116 tests) | Pass (28 files, 249 tests) |
| Wave 1, onboarding | Pass | Pass |
| Wave 2, settings and integrations | **Fail** | Pass (22 checks) |
| Wave 3, catalog | Pass | Pass (16 checks) |
| Wave 4, calendar and availability | **Fail** | Pass (18 checks) |
| Wave 5, booking journey | **Fail** | Pass (16 checks) |
| Wave 6, website | Pass | Pass (15 checks) |
| Wave 7, embedded booking widget | Pass | Pass (20 checks, five reconciled transactions) |
| Wave 8, owner operations | **Fail** | Pass |
| CI browser runs: Detailing, rental, invoice | **Fail**, **fail**, pass (3 and 7 Google Fonts requests) | Pass, pass, pass (no external requests) |
| Extra CI suites (wave 7 group and recovery, wave 8 storage, mixed and operations) | Not run | Pass |
| Contamination and never-auto-refund checks | Not run | Pass |
| Workspace-wide type check and tests (API and packages included) | Not run | Pass |

Wave results for Base44 were measured at `015b2a2`; `a260b54` only changes the Command Center, which no wave covers. This branch's results are from its last code commit, on a clean checkout, using the same scripts as hosted CI. The browser suites build the apps, start a loopback API and replay all 171 migrations into a disposable PostgreSQL 16, then drive Chromium with every external request blocked.

Why Base44's build fails four suites:

- **Wave 2:** `5656a4d` replaced the three provider tiles on `/settings/integrations` (Payments, Calendar, Notifications with their status) with a new overview, so the suite can no longer open the Calendar provider.
- **Waves 4 and 8:** the calendar was redesigned as a time grid. Events lost their class, accessible name and 12-hour times, the detail panel was no longer a dialog, the filtered empty state lost its wording, and focus was not returned after the layout switched.
- **Wave 5:** three composer fields lost their explicit labels, and the Checkout page started requesting Google Fonts, which the suite forbids.

## 4. What runs on real data

### 4.1 Owner Portal (signed-in owner, staging capabilities on)

"Before" is Base44's head `a260b54` with every staging capability on; "after" is this branch. Owners see the sidebar items in this order.

| Sidebar item | Before | After | Backend source |
| --- | --- | --- | --- |
| Home | Live, earlier layout | **Finished design on real data**: next bookings, booked value for the next 7 days per currency, bookings by state, recent activity, scheduled counts; the business is named | `GET /api/owner-operations`, `/api/bookings/dashboard-counts`, `/api/profile` (on Home only) |
| Calendar | Live (Base44 grid), not in the sidebar; broke waves 4 and 8 | In the sidebar; day headers, state as text, 12-hour times, keyboard detail panel, typed dates apply once | `GET /api/owner-calendar` |
| Bookings | Live, earlier layout | In the sidebar, unchanged layout; Clear filters keeps focus | `GET/POST /api/owner-operations` |
| Customers, Leads | Live, earlier layout, not in the sidebar | In the sidebar, unchanged layout | `GET/POST /api/owner-operations` |
| Booking Form | Live composer (finished design); broke wave 5 | Field names restored; "Earlier forms" reachable in every state | `GET/POST /api/owner-journey` |
| Booking Journey (`/booking-journey`) | "Not available" | Opens the live composer | same |
| Services & Pricing | Live, earlier layout with Base44's readiness checklist | Checklist agrees with the catalog's own rules; section jumps move focus; Save bar never hides a focused field; readable primary buttons | `GET/POST /api/owner-inventory` |
| Availability | Live, earlier layout, not in the sidebar | In the sidebar | `GET/POST /api/owner-calendar` |
| Payments | Finished design, live; typed filters were erased; refund card totalled charges | Filters keep typing; snapshot cards add up and never total refunds; reconciliation against the booking total | `GET /api/owner-operations`, `/api/payment-attention` |
| Analytics | "Not available" | **Finished design on real data** (Base44's newest layout), counting confirmed and completed bookings only | `GET /api/owner-operations` |
| Integrations | Base44's new overview at `/settings/integrations`, no sidebar entry; broke wave 2 | In the sidebar; provider tiles restored above the overview; labels say what was actually checked | `GET/POST /api/provider-settings`, `/api/operating-settings` |
| Settings | Live, earlier layout | Unchanged | `/api/operating-settings` and others |
| Documents (by address only) | Claimed to "issue and manage" documents | Says no register is available | none |
| Workforce, Media, Communications, Policies, Operator AI | "Not available" | "Not available": no backend (section 7) | none |

The finished demo designs of Bookings, Customers, Leads, Services, Availability and Settings were not ported onto the live screens: the live screens carry operations the demo designs do not have (dispatch, check-in, completion, cancellation, notes, rescheduling, catalog rules), and the acceptance suites drive them. Restyling them is decision 6.

### 4.2 Customer Checkout

| Surface | Who sees it | State after this branch |
| --- | --- | --- |
| Demo wizard (7 steps) | Prospects, the owner | Base44's redesign, with money lines that add up, honest pricing labels, readable selected dates and times, no mid-word breaks, focus kept on each step, a demo-labelled receipt |
| Connected request page (`/` in connected mode) | Real customers | Base44's restyle (`015b2a2`) kept; demo-only colours and sizes no longer reach it; fields have visible edges and 16 px text; a failed catalog read is no longer reported as "no services" |
| Embedded website booking widget | Real customers on the owner's website | Base44's layout and progress track (`015b2a2`) kept. Colours come only from the owner's saved theme again, so the owner's preview matches what guests see (Base44's fixed navy and lavender palette is dropped, decision 10). The focus ring is visible on dark websites (1.05:1 before, 17.06:1 after), and time options and fields have visible edges. The progress track names the current step for every booking phase. A failed catalog read shows only the error |
| Hosted flow routes (`/flow/…`, `/journey/flow/…`, `/detailing/flow/…`, `/rental/flow/…`) | Real customers | Not restyled by Base44; the default accent is readable again (6.29:1) and no Google Fonts request is made |

Every customer payment path is still the staging test provider.

### 4.3 Command Center

| Surface | State after this branch |
| --- | --- |
| Real staff console (connected mode) | Base44 restyled it in `a260b54`: the same four aggregate views, one at a time, with filters and sorting. It still reads only those four views. This branch removes the revenue columns, which showed the database's placeholder zero as real revenue. Amounts are formatted from minor units with their currency. Keyboard focus is kept after sign-in, Refresh, expiry and sign-out (ported from the team branch `fix/command-hosted-controls`), and the screen shows when the data was read |
| Thirteen demo screens | Sample dataset only, behind an explicit demo build; every screen carries the demo banner. This branch labels sample figures as sample data instead of recorded data, fixes chart scales and the table layout, and removes builder wording from the screens |

The staging Command Center runs the team's branch `fix/command-hosted-controls`, whose two commits are not in the integration branch and now conflict with `a260b54` in six files (decision 7).

## 5. Findings

Thirteen reviewers produced 201 findings across Base44's 14 commits. A second reviewer, told to refute them, checked each list, and none was refuted. Lists written against `2c35c7a` were re-checked against `a260b54`, which is why some are marked as fixed by a later Base44 commit.

| Severity | Fixed here | Fixed by Base44 later | No longer applies | Partly fixed | Open | Total |
| --- | --- | --- | --- | --- | --- | --- |
| High | 12 | 0 | 0 | 0 | 1 | 13 |
| Medium | 38 | 3 | 0 | 7 | 1 | 49 |
| Low | 88 | 6 | 0 | 16 | 20 | 130 |
| None (confirmed fixed or gone) | 0 | 6 | 3 | 0 | 0 | 9 |
| **Total** | **138** | **15** | **3** | **23** | **22** | **201** |

### 5.1 Defects that reached real users (all fixed here)

Owners, in connected mode:

- **Payments:** typing a date filter erased it and the search caret jumped to the end, because the fields were bound straight to the address bar (PP-04). The new "Refunds observed" card added up the original charges of refunded payments, as if they were refund amounts (D-PAY-01).
- **Calendar:** the week grid had no day or date headers (XC-04). Typing a date navigated on the first digit, dropped the field and started a backend read per keystroke. Previous, Next, Today, Day, Week and Refresh dropped keyboard focus to the page top.
- **Integrations:** the provider tiles were replaced, which broke wave 2 (SI-01). The new overview called a failed or inconclusive check "Last verified" (SI-02) and called the business's website its "Booking form address" (SI-03).
- **Booking form and catalog:** the composer lost the field names wave 5 relies on. The "Earlier forms" link disappeared in loading, error and empty states (PC-08). The readiness checklist ticked items the catalog itself reports as blocked (PC-09). The sticky Save bar covered the focused field (XC-05).
- **Readability:** primary and confirm buttons (Save service, Check in, Complete, Confirm cancellation) drew navy on violet at 2.72:1 (XC-03). Every form field's edge was between 1.14:1 and 2.93:1 against its background. Secondary text sat at 4.49:1.
- **Documents:** the page promised to "issue and manage" documents that cannot be issued (N-XC-05).

Customers:

- **Fonts:** every Checkout page requested Google Fonts before rendering, so the page stayed blank while the font host stalled (CK-01). This also failed wave 5 and the Detailing and rental browser runs.
- **Hosted flows:** buttons and focus rings fell to 2.04:1 when the business had not published an accent colour (CK-02), and inputs were under 16 px, which makes iPhones zoom (CK-03).
- **Request page:** the connected request page picked up demo-only styling: a 2.61:1 button and fields with a 1.28:1 edge (N-CR-01). It also reported a failed catalog read as "no services" (N-CR-07).
- **Embedded booking widget:** on the business's own website, the focus ring was invisible on dark sites (1.05:1). The widget overrode the business's saved colours, so the owner's preview no longer matched what guests saw, and time options lost their edges (N-CR-02 to N-CR-04).

Platform staff:

- **Revenue:** the console showed the database's placeholder zero revenue as real zero revenue (N-CC-01).
- **Amounts:** it printed amounts in minor units with thousands separators, so 1,234,567 meant $12,345.67 (N-CC-02).
- **Focus:** keyboard focus dropped after sign-in, Refresh, expiry and sign-out (N-CC-03).

### 5.2 In the demo

Base44's demo screens are what prospects and the owner see as the finished product. Base44 itself later fixed the invented public booking link, the switches that saved nothing and the raw page links. This branch fixed, among others:

- prices that did not add up line by line (CK-12);
- a priced service labelled "Rate on request" (D-CKD-02);
- amounts split mid-word on phones (D-CKD-01);
- implementation notes shown to customers (D-CKD-08, partly);
- a booking confirmation carried over to the next booking opened (PS-04);
- charts drawn out of scale (PP-05);
- sample figures described as recorded data in the Command Center (CC-05, N-CC-05).

### 5.3 What is still open

- **CC-01 (high):** the thirteen Command Center screens need platform-staff endpoints (section 7).
- **CK-04 (medium):** invented demo marketing content is an owner decision.
- **Locked by Base44's tests:** six partly fixed items keep a defect because one of Base44's own tests requires it (decision 2).
- **Demo currency change:** after the demo's currency is changed, the revenue and lifetime-value totals take the new currency label without conversion. The Settings hint now says so; making the totals stay in one currency is a follow-up (SI-04).
- **Low items:** the remaining low items are dead code, mixed line endings, weak tests and handoff wording.

The complete register, with every finding's second opinion and status, is in the appendix.

### 5.4 Review of this branch's own changes

Before it was committed, the whole change set (this branch against `a260b54`) went through the same find-then-refute review, in six areas: Portal connected screens, Portal demo screens, Checkout demo wizard, embedded widget and request page, Command Center, and the tests and acceptance scripts. It confirmed 29 issues in this branch's own changes: 5 medium and 24 low, none high. The medium ones:

- browsing months in the Checkout calendar threw away the customer's chosen time and prepared booking;
- the Communications table split words in the middle on phones;
- a timing gap let the previous calendar swallow the request to give focus back after Next or Refresh, which also made one test flaky;
- the Command Center's new sticky demo banner hid focused controls on phones.

26 are fixed. Two are partly fixed. Home still reads the business name on each visit (two requests), so that a rename made in Settings shows. And a click on Next at normal speed right after typing a date shows the typed date, with focus on Next, but the press itself is lost. One is a follow-up: the demo relabels its totals after a currency change. That already happened at `a260b54`, and the Settings hint now says so. A second review of these fixes, by the same method, confirmed that they hold. It also found six problems the fixes had introduced or exposed, and none in the Command Center:

- one medium: the business name no longer followed a rename made in Settings;
- five low:
  - faint focus rings on busy Refresh buttons;
  - faint focus rings on the Checkout month arrows at either end;
  - a recoloured focus ring on Payments;
  - a focus target announced without its context;
  - a screen-reader description without a pause.

All six are fixed in follow-up commits on this branch.

The list, with each second opinion and status, is the second table in the appendix.

## 6. What this branch changes

The branch is one commit per area on top of Base44's head `a260b54`, in this order:

| Commit | What it changes |
| --- | --- |
| Payments | Typed filters are drafts until applied; snapshot cards add up and never total refunds; failed payments have their own group; the payment detail reconciles against the booking total; the Documents page says no register exists |
| Calendar | Day and date headers, state as text, 12-hour times, events in lanes, a keyboard detail panel that is a non-modal dialog again, typed dates that apply once, focus kept after every control |
| Booking form and catalog | Composer field names restored for wave 5; "Earlier forms" in every state; a readiness checklist that agrees with the catalog's own rules; section jumps that move focus; a Save bar that never hides the focused field |
| Sidebar | Every live owner destination, grouped; Integrations points to the live overview; `/booking-journey` opens the composer |
| Home | Base44's finished dashboard on the owner operations snapshot, with the business's verified name |
| Analytics | Base44's newest Analytics design, shared by demo and connected mode; the connected screen reads the snapshot once per visit and counts confirmed and completed bookings only |
| Settings and Integrations | Wave 2's provider tiles back above Base44's overview; labels that say what was actually checked |
| Booking drawer | Focus moves into the drawer and back; the safe answer is focused when a booking is about to be marked |
| Theme | Readable primary buttons, visible field edges, secondary text at 4.5:1 or better, no mid-word breaks |
| Checkout fonts | No Google Fonts request; the system font until the owner decides on Poppins (decision 4) |
| Embedded widget and request page | Colours from the owner's theme only, visible focus and edges, a progress track for every phase, honest catalog errors |
| Checkout demo wizard | Money lines that add up, honest pricing labels, readable dates and times, focus kept on each step |
| Command Center | No placeholder revenue, amounts from minor units, focus kept, sample data labelled as sample data |
| Audit | This document |

Fixes come with new or updated unit tests. The branch changes no API, database, package, CI workflow or hosted service, and no acceptance suite assertion.

## 7. What cannot be connected without backend work

| Screen | What exists today | What is missing |
| --- | --- | --- |
| Portal · Workforce | `/api/roster*` (workers, crews, eligibility) used only by a local test screen | A runtime-client binding, a decision on what the screen shows (sign-in members or operational workers), and removing the local-only restriction |
| Portal · Media | A demo list of four sample assets | Storage, a table, an endpoint and a client method |
| Portal · Documents | A test invoice and test receipt per booking | A business-wide document register and delivery evidence |
| Portal · Communications | Notification planner settings; confirmation receipts per booking | A delivery log and message templates |
| Portal · Policies & Agreements | Nothing | A policy register, versions and acceptance records |
| Portal · Operator AI | Nothing | Any assistant service |
| Checkout · photos, ratings, reviews | Demo samples | No backend field supplies them |
| Checkout · real payment | Every customer payment path is the staging test provider | A production payment path (the Stripe Connect work, kept to test mode) |
| Command Center · Business record, Subscriptions, Usage, System health, Support, Audit, Permissions, Release (and per-business drill-downs) | Demo samples | Platform-staff endpoints. Per-business booking, refund or revenue detail is also a policy question: staff may read only aggregates (D-010, SI-15) unless an audited database function is added |

Backend reads that exist with no screen bound to them: `GET /api/bookings` (paged owner list), `GET /api/payment-reviews`, `GET /api/payment-connections` and the roster endpoints.

## 8. Hosted staging

Read without changing anything, on 2026-12-15:

| Part | State |
| --- | --- |
| Staging database (`hqgtjztrsizjrsidtlqt`) | Migrations through `0140_business_import_drafts`, plus four `aruba_life_*` pilot migrations (2026-12-11) that are not in this branch. This branch needs `0141` to `0173` |
| Staging Portal (Railway) | `fix/portal-control-audit` at `4dd3b1e` (2026-12-12), an ancestor of this branch |
| Staging Command Center (Railway) | `fix/command-hosted-controls` at `932ec90` (2026-12-12). Its two commits are not in the integration branch, and Base44's `a260b54` now conflicts with them in six files |
| Staging API (Render) | Not inspected: unreachable from the audit environment |

So none of the connected screens in this branch can run on hosted staging yet. In order, it needs: a decision on how the four pilot migrations and `0141`–`0173` fit together; applying the missing migrations; deploying this branch's API with its server capability flags; rebuilding Portal and Checkout from this branch with the owner flags on; reconciling the Command Center branch; then the hosted readiness and smoke scripts. None of these steps was taken.

## 9. Decisions for the owner

1. **Which of the two parallel pieces of work lands first.** Base44 is changing the same screens in its own draft pull request #362: sidebar, calendar, composer, theme and a new resource detail page. At its head `ee53ea3` (23:10 UTC on 15 December, twelve commits) it passes hosted CI, including the browser acceptance job. To get there, it edits five acceptance scripts:
   - the calendar's detail panel is now expected as a side panel instead of a dialog;
   - 12-hour times may come from an event's accessible name instead of its visible text;
   - with a resource filter that hides every event, the calendar may say "No recorded events for this period" (the suite used to require "No matching events.").

   Its later commits also self-host Poppins in Checkout and restore the composer's field names. They also stop the staff console showing placeholder revenue, format its amounts from minor units, and rework the connected request page. This branch makes the same fixes, so those files conflict as well. This branch leaves the suites as they are and fixes the screens instead, and it also carries Home, Analytics and the fixes in section 5. The two branches conflict in the sidebar, calendar, composer and theme files.

   Recommendation: land this branch first, then have Base44 rebase #362 on it. Keep #362's resource detail page, journey minimap, Poppins files, request-recovery work and new checks, and drop the suite edits this branch makes unnecessary. Base44 now works through a pull request, which is right: keep it that way so the acceptance job runs on every change.
2. **Base44 tests that lock in defects.** This work did not weaken any existing assertion, so these remain until you decide:
   - `apps/portal/src/pages/platform/Analytics.test.tsx` requires demo Analytics to count failed, pending-payment and refunded bookings as booked value, and to raise an alert and blank the page for a reversed date range. (Connected Analytics counts confirmed and completed bookings only.)
   - `apps/checkout/src/steps/Summary.test.tsx` requires six implementation notes on the customer Review step, such as "no cached quote to refresh".
   - `apps/portal/src/pages/platform/Operator.test.tsx` requires four links that are all named "Open"; `apps/portal/src/__tests__/media.test.tsx` requires the name "Manage" for a control that only shows details.
3. **Hosted staging:** whether to take the steps in section 8, and how the four pilot migrations and `0141`–`0173` should be reconciled.
4. **Checkout typeface:** the Google Fonts request is gone, so Checkout uses the system font on this branch. Base44's #362 now ships Poppins with the app (the `@fontsource/poppins` files and their OFL licence, no external request), so it comes back when #362 lands. Confirm that the font files may live in the repository.
5. **Demo content:** the demo wizard shows invented ratings, testimonials and trust claims and loads 953 KB of generated photos; "Delivery & setup included" contradicts the priced add-on. Keep as labelled sample content, or remove.
6. **Earlier-layout owner screens:** restyle Bookings, Customers, Leads, Services, Availability and Settings to the finished look while keeping their operations, or keep them as they are.
7. **Command Center:** the remaining screens need platform-staff endpoints, and per-business detail needs a policy decision (D-010, SI-15). The team branch `fix/command-hosted-controls`, which staging runs, has to be reconciled with Base44's `a260b54`.
8. **"Booking Lumin®":** keep the registered-trademark sign only if the mark is registered.
9. **Team pull request #347** (10 December) changes the same sidebar, Home and `ConnectedPortal.tsx`; whichever lands second has to reconcile them.
10. **Embedded widget colours:** Base44 gave the widget a fixed navy and lavender palette that overrode each business's saved colours. This branch keeps Base44's layout but uses only the business's own theme, so what the owner previews is what guests see and contrast is guaranteed by the theme rules. If you want Base44's palette as a house style, it should become a saved theme an owner can choose, not an override.

## Appendix: findings register

Status: FIXED (on this branch), BASE44 (fixed by a later Base44 commit), GONE (code rewritten, no longer applies), PARTLY (what remains is in the note), OPEN (not fixed; the note says why), REFUTED (the second reviewer could not reproduce it).

| Area | ID | Severity | Second opinion | Finding | Status | Note |
| --- | --- | --- | --- | --- | --- | --- |
| Portal shell & demo pages | PS-01 | medium | CONFIRMED | Settings page links are plain <a href> anchors: each click reloads the app, wipes the demo session, and breaks under a base path | BASE44 | 5656a4d rewrote Settings with router links |
| Portal shell & demo pages | PS-02 | medium | CONFIRMED | Settings shows and copies an invented public booking link (lumin.app/b/<slug>) | BASE44 | invented lumin.app link removed in 5656a4d; guarded by a new test |
| Portal shell & demo pages | PS-03 | low | CONFIRMED | Notification switches in Settings save nothing, reset on navigation, and show invented delivery states | BASE44 | switches removed in 5656a4d; guarded by a new test |
| Portal shell & demo pages | PS-04 | medium | CONFIRMED | A pending 'mark cancelled / completed' confirmation carries over to the next booking opened in the drawer | FIXED | drawer reset per booking |
| Portal shell & demo pages | PS-05 | low | CONFIRMED | Drawer focus and Escape handling: focus is dropped after the confirmation panel, and Escape anywhere closes the drawer and steals focus | FIXED | Escape and focus handled inside the drawer only |
| Portal shell & demo pages | PS-06 | low | CONFIRMED | Settings links promise functions that the destination pages say they do not have | PARTLY | Base44 removed most promises; the header link 'Brand assets' to the read-only media list remains |
| Portal shell & demo pages | PS-07 | low | CONFIRMED | Two sidebar items are marked current on /services/resources | FIXED | one current sidebar item |
| Portal shell & demo pages | PS-08 | low | CONFIRMED | Icon name "users" is not in the icon set, so Team shows the dashboard grid icon | FIXED | users icon added |
| Portal shell & demo pages | PS-09 | low | CONFIRMED | Dashboard gives the same revenue figure two different time periods | FIXED | one period in both sentences |
| Portal shell & demo pages | PS-10 | low | CONFIRMED | Customers 'Most recent booking' shows future bookings, and the default sort follows it | FIXED | column renamed 'Latest booking' |
| Portal shell & demo pages | PS-11 | low | CONFIRMED | Masthead now reads 'Booking Lumin®' in demo and connected mode; nothing in the repo supports a registered mark | OPEN | owner decision: keep the registered-trademark sign only if the mark is registered |
| Portal shell & demo pages | PS-12 | low | CONFIRMED | navigation.test.tsx: the 'exactly five destinations' guard was rewritten to 18 and the /workers guard removed, inside a whole-file line-ending rewrite | FIXED | new connected navigation tests guard the sidebar destinations |
| Portal shell & demo pages | PS-13 | low | CONFIRMED | New Settings controls and nine new routes have no tests, and the handoff note credits PortalRoutes.test.tsx with coverage it does not have | PARTLY | Base44 added Settings tests; this branch adds guards; Base44's handoff text unchanged |
| Portal shell & demo pages | PS-14 | medium | CONFIRMED | Locale card promises existing bookings keep their prices and times, but changing currency relabels revenue totals without conversion | FIXED | currency hint now says totals are relabelled, not converted |
| Portal shell & demo pages | PS-15 | low | CONFIRMED | /operator route has no link anywhere in the app | BASE44 | Operator AI sidebar item added in demo mode |
| Portal shell & demo pages | PS-16 | low | CONFIRMED | Settings 'On this page' list is in a different order from the cards | BASE44 | order matches since 5656a4d |
| Portal connected screens | PC-01 | high | CONFIRMED | Connected week calendar grid has no day/date column headers | FIXED | each day column has a date header |
| Portal connected screens | PC-02 | high | CONFIRMED | Calendar rewrite breaks the unmodified Wave 4 and Wave 8 CI browser acceptance scripts | FIXED | wave 4 and wave 8 contracts restored |
| Portal connected screens | PC-03 | medium | CONFIRMED | Calendar grid shows booking state by colour only; several states share one colour | FIXED | each block shows its state as text |
| Portal connected screens | PC-04 | low | CONFIRMED | Grid drops events whose local end time is not after their local start (DST repeated hour) | FIXED | events in the repeated autumn hour are drawn |
| Portal connected screens | PC-05 | low | CONFIRMED | 3% minimum block height ignores lanes, so back-to-back short events overlap on long axes | FIXED | lanes follow drawn height; 15-minute minimum |
| Portal connected screens | PC-06 | low | CONFIRMED | Filtered calendar now says 'No recorded events' when events exist but are filtered out | FIXED | filtered empty states say 'No matching events' |
| Portal connected screens | PC-07 | low | CONFIRMED | Event inspector is non-modal and not re-keyed: no focus move on switching events, stale selection, lost focus return | FIXED | panel follows the event list; focus moves and returns |
| Portal connected screens | PC-08 | medium | CONFIRMED | 'Earlier forms' (/embed/legacy) link is no longer reachable in empty, error or loading states | FIXED | Earlier forms link in every state |
| Portal connected screens | PC-09 | medium | CONFIRMED | Readiness checklist shows 'ready' ticks that contradict backend eligibility and the summary beside it | FIXED | checklist uses the catalog's own save rules |
| Portal connected screens | PC-10 | low | CONFIRMED | Offering section nav has inert buttons for package outlines and scrolls without moving focus | FIXED | section list follows booking mode; jumps move focus |
| Portal connected screens | PC-11 | low | CONFIRMED | OWNER_PAYMENTS_REGISTER.md claims about connected payment detail no longer match the code | FIXED | document marked superseded where it no longer matches |
| Portal connected screens | PC-12 | low | CONFIRMED | 'Open related booking' #payment anchor has no effect | FIXED | opening a booking at #payment focuses the Payment section |
| Portal connected screens | PC-13 | low | CONFIRMED | Wave 5 script no longer checks that unsaved edits block rollback and installation management | FIXED | wave 5 checks for unsaved-edit guards added back |
| Portal new screens | PP-01 | medium | confirmed | Analytics "Booked value" counts failed-payment and refunded bookings | PARTLY | fixed on the connected screen; demo keeps it because Base44's Analytics tests require it (decision 2) |
| Portal new screens | PP-02 | none | fixed_upstream | Communications: the Delivery queue panel stays on screen after switching to Templates | BASE44 | hidden panels fixed in 5656a4d |
| Portal new screens | PP-03 | medium | confirmed | Demo calendar: the "Calendar date" field cannot be typed; each keystroke navigates to a wrong date | FIXED | typed dates apply once |
| Portal new screens | PP-04 | high | confirmed | Payments register filters are bound to the URL: dates cannot be typed and the search caret jumps to the end | FIXED | typed filters keep their value and caret |
| Portal new screens | PP-05 | low | partly | Booked-value bar chart misdraws ratios: the tallest bars are squeezed and values within about 16% of the maximum look identical | FIXED | bars drawn to scale in their own track |
| Portal new screens | PP-06 | none | code_removed | Chart accessible name announces money as raw minor units with no currency | GONE | chart replaced in 5656a4d; values listed as text |
| Portal new screens | PP-07 | medium | confirmed | Secondary text colour #8a8db0 fails WCAG AA contrast across the new screens (3.2:1 on white, 2.9:1 on the page background) | FIXED | secondary text colours raised to 4.5:1 |
| Portal new screens | PP-08 | low | confirmed | Demo calendar shows a booking's original start time on every day it spans | FIXED | continuation days say 'Continues from' |
| Portal new screens | PP-09 | low | partly | Analytics test "computes booked value…" asserts no computed value, and its zero check cannot fail | PARTLY | Base44 added value assertions; new tests here assert computed values; Base44's oracle still mirrors PP-01 |
| Portal new screens | PP-10 | low | partly | Communications tests pass on behaviour the browser does not have | OPEN | low: Communications tests still check little of the tab panels |
| Portal new screens | PP-11 | low | confirmed | Demo calendar selection, focus return and multi-day placement are untested, though the handoff lists them as covered | PARTLY | date typing and continuation now tested; selection and focus return still untested |
| Portal new screens | PP-12 | low | confirmed | "Clear dates" and "Clear filters" remove themselves and drop keyboard focus to the document body | FIXED | Clear buttons hand focus to the first filter |
| Portal new screens | PP-13 | low | confirmed | Analytics shows zeros and empty states, and raises an alert, for an invalid or half-typed date range | PARTLY | connected keeps the last valid figures; demo keeps Base44's alert for a reversed range (decision 2) |
| Portal new screens | PP-14 | low | confirmed | Analytics footnote names the workspace currency, not the currency of the amounts shown | FIXED | footnote follows the currency of the counted bookings |
| Portal new screens | PP-15 | low | confirmed | Rendering defects in Chrome: offering names appear as 10.5px uppercase header cells; a state badge overflows its calendar card | FIXED | row headers styled as cells |
| Portal new screens | PP-16 | none | fixed_upstream | Operator screen has no entry point; Policies is reachable only through a full-reload link that resets the demo workspace | BASE44 | Operator reachable from the demo sidebar |
| Portal new screens | PP-17 | low | partly | kit.css: stat cards ignore reduced-motion, and kit form fields remove the focus outline | FIXED | reduced motion and focus outline restored in the kit |
| Portal new screens | PP-18 | low | confirmed | Avatar initials split surrogate pairs: a name starting with an emoji renders a broken glyph | FIXED | initials respect emoji and combined characters |
| Portal new screens | PP-19 | low | confirmed | Composer "Reset example" discards every edit with no confirmation and no feedback | OPEN | low: demo composer 'Reset example' discards edits without confirmation |
| Portal new screens | PP-20 | low | partly | Workforce and Settings point at each other for team management that neither offers | OPEN | low: one Workforce cross-reference remains in demo Settings |
| Checkout | CK-01 | high | confirmed | Checkout index.html loads a script-blocking Google Fonts stylesheet on every route and trips the no-external-request acceptance gates | FIXED | Google Fonts links removed; system font until a decision (decision 4) |
| Checkout | CK-02 | medium | partly | Global palette swap restyles the real hosted and connected flows; the default accent now fails contrast (2.04:1) and the contrast fix covers only the demo shell | FIXED | default accent back to #4f46e5 (6.29:1) |
| Checkout | CK-03 | medium | confirmed | Body font-size dropped to 15px, so inherit-sized inputs in hosted flows fall under 16px (iOS Safari zooms on focus) | FIXED | 16 px inputs on hosted flows and the demo |
| Checkout | CK-04 | medium | partly | Demo showcase shows invented claims that contradict the priced catalog ('Delivery & setup included' is a $50 add-on) plus unlabeled ratings and trust badges | OPEN | owner decision on invented ratings, testimonials and claims (decision 5) |
| Checkout | CK-05 | none | fixed_upstream | Selected date's number disappears on hover and after a tap (1.17:1); selected date and time are white on #3ec9bf (2.04:1) | BASE44 | fixed in 015b2a2; this branch keeps the same ratio in every state |
| Checkout | CK-06 | medium | confirmed | Text inputs have no visible boundary; the service-address fields are invisible until focused | FIXED | field boundaries 4.38:1 |
| Checkout | CK-07 | medium | confirmed | New sticky Back/Continue bar fully covers keyboard-focused controls | FIXED | sticky bar never covers a focused control |
| Checkout | CK-08 | medium | confirmed | 'N times available' counts resource-blocked slots: it reads '7 times available' above seven disabled buttons | FIXED | count of selectable times only |
| Checkout | CK-09 | low | partly | Redesigned shell ignores the tenant accent for header and primary buttons and forces dark text on accent surfaces | OPEN | low, demo only: the demo shell keeps its own teal look |
| Checkout | CK-10 | low | confirmed | Month arrows change the calendar but leave another month's date and times active; focus drops to the document body | FIXED | month arrows move the selected day and keep focus |
| Checkout | CK-11 | none | fixed_upstream | Step changes keep the previous scroll offset; the taller steps now open mid-page with the heading off-screen | BASE44 | 015b2a2 scrolls and focuses each step |
| Checkout | CK-12 | low | confirmed | Line items show the unit price beside 'x N', so lines do not add up to the subtotal (copied into the new Payment summary) | FIXED | every line shows quantity, unit price and its own total |
| Checkout | CK-13 | low | confirmed | Reservation summary: $0.00 'estimate' for an empty cart, workflow-added add-on missing from 'Your choices', deposit not represented | FIXED | no estimate for an empty selection; automatic add-ons and deposit shown |
| Checkout | CK-14 | low | partly | Confirmation says 'Calendar file downloaded' even when the browser blocks it; the printable receipt says 'Paid' and 'verified the payment' with no simulated label | FIXED | download outcome detected where the browser reports it; demo receipt labelled |
| Checkout | CK-15 | low | confirmed | App.tsx: Base44's one-line edit left a lone LF inside a CRLF block of an already mixed-EOL file | OPEN | low: mixed line endings in App.tsx |
| Cross-cutting (first 11 commits) | XC-01 | high | confirmed | Checkout now loads Poppins from Google Fonts in <head>: a third-party request on every customer page and a render-blocking dependency (30 s blank page when the font host stalls) | FIXED | same as CK-01 |
| Cross-cutting (first 11 commits) | XC-02 | medium | partly | Checkout :root accent default changed to light teal: connected hosted pages without a tenant accent get white-on-teal buttons and focus rings at 2.04:1 | FIXED | same as CK-02 |
| Cross-cutting (first 11 commits) | XC-03 | medium | partly | Theme token remap makes connected primary and confirm buttons dark navy on violet (2.72:1): Save service, New offering, Edit, booking-operation confirms | FIXED | white text on the violet primary buttons (6.12:1) |
| Cross-cutting (first 11 commits) | XC-04 | high | confirmed | Connected calendar week grid has no day or date headers: seven unlabelled columns that start on the selected date | FIXED | same as PC-01 |
| Cross-cutting (first 11 commits) | XC-05 | medium | confirmed | Connected offering editor: new sticky Save bar hides keyboard-focused fields, including Price and Price multiplier | FIXED | focused fields stay clear of the Save bar |
| Cross-cutting (first 11 commits) | XC-06 | medium | confirmed | Connected offering editor: section navigation has four dead buttons in 'Package outline' mode and never moves focus | FIXED | same as PC-10 |
| Cross-cutting (first 11 commits) | XC-07 | medium | confirmed | Demo checkout: sticky Back/Continue bar hides keyboard-focused dates and the address checkbox | FIXED | same as CK-07 |
| Cross-cutting (first 11 commits) | XC-08 | low | partly | Demo checkout: selected date and time, card art, review avatars and receipt check are white on light teal (1.68-3.28:1) | PARTLY | selected date and time fixed; demo card art and avatars keep their light teal |
| Cross-cutting (first 11 commits) | XC-09 | medium | partly | Portal: secondary text and control borders below WCAG contrast in the new kit/platform CSS, plus marginal failures on connected screens | FIXED | text and form-control contrast swept on demo and connected screens |
| Cross-cutting (first 11 commits) | XC-10 | none | fixed_upstream | Demo Settings uses 13 plain <a href> links: a full page reload that discards the owner's just-saved edits and breaks under a non-root base path | BASE44 | same as PS-01 |
| Cross-cutting (first 11 commits) | XC-11 | none | code_removed | Demo Settings shows and copies an invented booking link on a domain the product does not use (lumin.app/b/<slug>) | GONE | same as PS-02 |
| Cross-cutting (first 11 commits) | XC-12 | low | confirmed | Portal brand now reads 'Booking Lumin(R)' in demo and connected modes with nothing in the repository supporting a registered trademark | OPEN | same as PS-11 |
| Cross-cutting (first 11 commits) | XC-13 | low | confirmed | Demo Services page scrolls sideways on phones: the toggle's absolutely positioned checkbox escapes the table scroller | OPEN | low, demo only: Services table scrolls sideways on phones |
| Cross-cutting (first 11 commits) | XC-14 | low | confirmed | Unscoped `.content { margin:0 }` in the theme pushes the connected sign-in card off-centre on wide screens | FIXED | the signed-out entry screen is centred again |
| Cross-cutting (first 11 commits) | XC-15 | low | confirmed | Reduced-motion gaps: Dashboard stat cards still animate, checkout image zoom still transitions | PARTLY | kit animations respect reduced motion; checkout image zoom still transitions |
| Cross-cutting (first 11 commits) | XC-16 | low | confirmed | Checkout service photos: 953 KB of unoptimised AI-generated JPEGs, loaded eagerly for 56-64px thumbnails; demo-only code and CSS grow the bundle every connected customer downloads | OPEN | owner decision with the demo content (decision 5): 953 KB of photos |
| Cross-cutting (first 11 commits) | XC-17 | low | partly | Checkout stylesheet no longer follows --accent: header, primary button and page background are hard-coded teal | PARTLY | real pages follow the accent; the demo keeps its teal |
| Cross-cutting (first 11 commits) | XC-18 | none | fixed_upstream | Command Center: faint-text token still fails contrast and now carries the 'why this is unavailable' explanations; three more pages overflow at 320px | BASE44 | fixed in a260b54 |
| Cross-cutting (first 11 commits) | XC-19 | low | confirmed | Demo booking drawer: confirm step auto-focuses the destructive button, so holding Enter cancels a booking without a deliberate confirmation | FIXED | the safe answer takes focus |
| Cross-cutting (first 11 commits) | XC-20 | low | confirmed | Handoff evidence screenshots live on Base44's public media bucket, not in the repository | OPEN | information: Base44's evidence screenshots are hosted outside the repository |
| Cross-cutting (first 11 commits) | XC-21 | low | confirmed | Connected readiness checklist grid detaches each label from its note | FIXED | each note sits beside its label |
| Cross-cutting (first 11 commits) | XC-22 | none | code_removed | kit.css removes the focus outline on Settings text fields and selects, leaving a one-pixel border change | GONE | rule removed upstream |
| Command Center (first 11 commits) | CC-01 | high | status re-checked at a260b54 | None of the 13 Command Center screens exist outside explicit demo mode, and most cannot be fed by the aggregate-only platform backend | OPEN | structural: the thirteen screens need platform-staff endpoints (section 7) |
| Command Center (first 11 commits) | CC-02 | medium | status re-checked at a260b54 | Business record, Audit and delivery-issue panels model tenant-level event access that the baseline forbids for platform admins | PARTLY | per-business demo panels labelled sample-only; policy decision 7 |
| Command Center (first 11 commits) | CC-03 | medium | status re-checked at a260b54 | API failure-rate chart labels both the middle and the top gridline 1.00% | FIXED | distinct, round tick labels |
| Command Center (first 11 commits) | CC-04 | medium | status re-checked at a260b54 | Audit screen presents the failure feed as audit and incident records: business shown as Actor, severity shown as Outcome, every event listed as an incident | PARTLY | columns and timeline renamed; the heading and one label are required by Base44's tests |
| Command Center (first 11 commits) | CC-05 | medium | status re-checked at a260b54 | New screens describe generated sample numbers as recorded data that is never faked | FIXED | sample figures labelled as sample |
| Command Center (first 11 commits) | CC-09 | medium | status re-checked at a260b54 | Integrations investigation panel ignores the filters and the link that opened the page | BASE44 | fixed in a260b54 |
| Command Center (first 11 commits) | CC-06 | low | status re-checked at a260b54 | Overview titles a count of high-severity failure events 'Support requests' | FIXED | Overview counts high-severity events by that name |
| Command Center (first 11 commits) | CC-07 | low | status re-checked at a260b54 | Release screen copy names the builder: 'not a Base44 frontend action' | FIXED | builder name removed |
| Command Center (first 11 commits) | CC-08 | low | status re-checked at a260b54 | Permissions screen says connected access 'clears immediately' on revocation; it clears on the next Refresh or sign-in | FIXED | says access is re-checked at sign-in and Refresh |
| Command Center (first 11 commits) | CC-10 | low | status re-checked at a260b54 | Checked at (UTC) column prints the first adapter's check time on every row | FIXED | each row shows its own check time |
| Command Center (first 11 commits) | CC-11 | low | status re-checked at a260b54 | 'Latest recorded delivery issues' lists the first five events of the general failure feed | FIXED | renamed to what it lists |
| Command Center (first 11 commits) | CC-12 | low | status re-checked at a260b54 | Usage table pushes its Record link column off-screen at 1280-1440px; Health service inventory hides Revision | FIXED | tables fit or scroll in their own region |
| Command Center (first 11 commits) | CC-13 | low | status re-checked at a260b54 | Narrow layout: 12 nav links in a 1216px scrolling strip, current screen off-screen | BASE44 | fixed in a260b54 |
| Command Center (first 11 commits) | CC-14 | low | status re-checked at a260b54 | New data tables have no accessible name; two filter toolbars put aria-label on a div with no role | PARTLY | tables named and groups given roles; two link names are required by Base44's tests |
| Command Center (first 11 commits) | CC-15 | low | status re-checked at a260b54 | Caveat and 'not available' reason text is below WCAG AA contrast | BASE44 | fixed in a260b54 |
| Command Center (first 11 commits) | CC-16 | low | status re-checked at a260b54 | Audit filter test asserts 0 equals 0 and never touches the business filter | FIXED | new tests change the business filter and assert the rows |
| Command Center (first 11 commits) | CC-17 | low | status re-checked at a260b54 | Integrations 'opens investigation panel' test passes without the click | FIXED | new tests assert the panel only after the click |
| Command Center (first 11 commits) | CC-18 | low | status re-checked at a260b54 | Route test claims all 13 reference screens but mounts 3 of them through App | FIXED | all thirteen routes mounted through the app in a new test |
| Command Center (first 11 commits) | CC-19 | low | status re-checked at a260b54 | Notes on Audit, Health and Bookings describe links, columns and data the screens do not have | FIXED | notes describe what the screens have |
| Command Center (first 11 commits) | CC-20 | low | status re-checked at a260b54 | Bookings chart label announces rates with a plus sign | BASE44 | fixed in a260b54 |
| Command Center (first 11 commits) | CC-21 | low | status re-checked at a260b54 | The same figure is 'Bookings (30d)' in the directory and 'Bookings (latest month)' on the business record | FIXED | one truthful label: latest month |
| Settings & Integrations (5656a4d) | SI-01 | high | reproduced by the fixing worker | Connected /settings/integrations lost the "Calendar" link with "Configured" that wave 2 drives; wave 2 acceptance now fails | FIXED | provider tiles restored above Base44's overview; wave 2 passes again |
| Settings & Integrations (5656a4d) | SI-02 | medium | reproduced by the fixing worker | Connected Integrations overview labels the provider's last check time "Last verified", including failed, inconclusive and disconnect checks | FIXED | 'Last verified' only for connected states, else 'Last check' |
| Settings & Integrations (5656a4d) | SI-03 | medium | reproduced by the fixing worker | Website card on the connected overview presents the saved business website as the "Booking form address" | FIXED | Website card says 'Saved website address' and what was not checked |
| Settings & Integrations (5656a4d) | SI-04 | medium | reproduced by the fixing worker | Saving another currency in the demo profile still relabels existing totals without conversion (PS-14 in a new form) | PARTLY | the hint now says totals are relabelled, not converted; the demo totals themselves still take the new label (follow-up, see BR-PD-03) |
| Settings & Integrations (5656a4d) | SI-05 | low | reproduced by the fixing worker | Overview shows provider times in the business timezone with no zone label, and in the browser timezone until the settings read arrives; the provider editor shows browser time | FIXED | times show their time zone |
| Settings & Integrations (5656a4d) | SI-06 | low | reproduced by the fixing worker | Overview failure and loading states: provider groups stay visible when the capability is unsupported, "Reload settings" names a control that is not there, and the website shows a verdict while still loading | FIXED | unsupported and failed reads show truthful states |
| Settings & Integrations (5656a4d) | SI-07 | low | reproduced by the fixing worker | Detail rows: an expired request is labelled "Authorization expires" with a past time, and "Capability scope" is a constant, not part of the read | FIXED | expiry wording and constants labelled |
| Settings & Integrations (5656a4d) | SI-08 | low | reproduced by the fixing worker | connected-integrations.css: pill colours are overridden by operating-settings.css, the disclosure marker is removed, and one selector never matches | FIXED | pill colours, disclosure marker, dead selector |
| Settings & Integrations (5656a4d) | SI-09 | low | reproduced by the fixing worker | New tests miss the provider states the API really returns and pin the regressed markup; settings tests do not prove "only changed fields" or any link | FIXED | tests cover the states the API returns and the wave 2 tiles |
| Settings & Integrations (5656a4d) | SI-10 | low | reproduced by the fixing worker | The connected Integrations overview has no entry point in the connected portal | FIXED | sidebar Integrations opens the overview when owner operations are on |
| Settings & Integrations (5656a4d) | SI-11 | low | reproduced by the fixing worker | Settings rewrite leaves dead code: KitSwitchRow and 52 kit.css selectors have no users | OPEN | low: dead code left in place |
| Settings & Integrations (5656a4d) | SI-12 | low | reproduced by the fixing worker | Developer access card asks for icon "code", which is not in the icon set, so the dashboard grid icon is shown | FIXED | existing icon used |
| Settings & Integrations (5656a4d) | SI-13 | low | reproduced by the fixing worker | Demo profile form drops keyboard focus to the page body after Save; two aria-labels sit on role-less divs; four disclosures share one name | FIXED | focus after Save, named groups, distinct disclosure names |
| Settings & Integrations (5656a4d) | SI-14 | low | reproduced by the fixing worker | "Back to settings" on demo Integrations carries #operations but nothing scrolls to it | FIXED | Settings scrolls to the section in the address |
| Settings & Integrations (5656a4d) | SI-15 | low | reproduced by the fixing worker | Media library: the "Manage" control only reveals four read-only facts, and the note implies connected storage exists | PARTLY | note made truthful; the control name 'Manage' is required by Base44's test |
| Settings & Integrations (5656a4d) | SI-16 | low | reproduced by the fixing worker | Demo Settings "On this page" links pick up the connected settings nav style (pill border, icon glued to the label) | FIXED | connected nav style scoped |
| Settings & Integrations (5656a4d) | SI-17 | low | reproduced by the fixing worker | Demo profile card polish: no spacing between hint, facts and buttons; raw "active" status; Save enabled for a whitespace-only change | FIXED | spacing, 'Active', whitespace-only change does not enable Save |
| Payments & Documents (5656a4d) | D-PAY-01 | high | reproduced by the fixing worker | "Refunds observed" card totals the original charge amounts of refunded payments, not refunded amounts | FIXED | refund card shows a count only; refunded amounts are not in the snapshot |
| Payments & Documents (5656a4d) | D-PAY-02 | medium | reproduced by the fixing worker | Attention panel says "No unknown provider outcome is recorded in this snapshot" when no snapshot was read | FIXED | no all-clear when no snapshot was read |
| Payments & Documents (5656a4d) | D-PAY-03 | medium | reproduced by the fixing worker | "Provider connection" attention row collapses to a 22px text column for every owner who can read payment records | FIXED | attention rows wrap |
| Payments & Documents (5656a4d) | D-PAY-04 | medium | reproduced by the fixing worker | Expanded observation detail is unreadable at phone widths: its second column is 0 to 26px wide | FIXED | observation detail readable at phone widths |
| Payments & Documents (5656a4d) | D-PAY-05 | low | reproduced by the fixing worker | Documents subtitle says "Issue and manage supported receipts, invoices and agreements" on a page that can do neither | FIXED | Documents subtitle no longer promises issuing |
| Payments & Documents (5656a4d) | D-PAY-06 | low | reproduced by the fixing worker | Snapshot cards do not add up to the stated record count, and empty groups read as warnings | FIXED | Failed group added so cards add up; empty groups neutral |
| Payments & Documents (5656a4d) | D-PAY-07 | low | reproduced by the fixing worker | Reconciliation says the booking total is unavailable although the snapshot the page was built from carries it | FIXED | payment compared with the booking total and deposit from the same snapshot |
| Payments & Documents (5656a4d) | D-PAY-08 | low | reproduced by the fixing worker | Snapshot and Review links keep other filters, push a history entry per click, and accept unknown group keys | FIXED | links replace history; Review clears filters; unknown groups ignored |
| Payments & Documents (5656a4d) | D-PAY-09 | low | reproduced by the fixing worker | Dead branches left after hiding the demo snapshot strip | PARTLY | unreachable branch removed; counters kept (asserted by Base44's tests) |
| Payments & Documents (5656a4d) | D-PAY-10 | low | reproduced by the fixing worker | Documents (demo): preview spacing depends on which page was opened first, and one state flag sits inline | FIXED | Documents preview spacing |
| Payments & Documents (5656a4d) | D-PAY-11 | low | reproduced by the fixing worker | New tests use row shapes the bindings cannot produce and do not cover the regressions | FIXED | tests use the shapes the bindings produce |
| Payments & Documents (5656a4d) | D-PAY-12 | low | reproduced by the fixing worker | Handoff evidence for Owner 19 and 20 does not match the shipped code | OPEN | information: Base44's handoff evidence for screens 19-20 does not match the code |
| Checkout demo (015b2a2) | D-CKD-01 | medium | reproduced by the fixing worker | Shell-wide overflow-wrap:anywhere splits amounts and labels mid-word on phones ("$150.0 / 0", "Whe / n", "Recei / pt") | FIXED | words and amounts no longer split mid-word |
| Checkout demo (015b2a2) | D-CKD-02 | medium | reproduced by the fixing worker | Car Detailing card says "Rate on request" and "no published starting rate" although its packages are priced | FIXED | Car Detailing shows a computed 'From' price |
| Checkout demo (015b2a2) | D-CKD-03 | low | reproduced by the fixing worker | New focus-on-heading is lost on the Date & time step: focus drops to the document body 17 ms after it lands | FIXED | Date & time heading keeps focus |
| Checkout demo (015b2a2) | D-CKD-04 | low | reproduced by the fixing worker | Focus ring on the two new disclosure toggles is mint at 1.91:1 and 2.04:1, overriding the shell's new dark ring | FIXED | disclosure focus rings 6.6-7.1:1 |
| Checkout demo (015b2a2) | D-CKD-05 | low | reproduced by the fixing worker | Confirmation lists "Resource: 1 × Detailing bay" on the confirmed reservation although nothing is assigned or consumed | FIXED | no resource shown as assigned |
| Checkout demo (015b2a2) | D-CKD-06 | low | reproduced by the fixing worker | Details form moves focus to the first invalid field only on the first failed Continue | FIXED | focus moves to the first invalid field every time |
| Checkout demo (015b2a2) | D-CKD-07 | low | reproduced by the fixing worker | Naming gaps in the new markup: card aria-label hides the description, five identical "Details and terms" toggles, dangling aria-controls | FIXED | names include the service; aria-controls targets exist |
| Checkout demo (015b2a2) | D-CKD-08 | low | reproduced by the fixing worker | Review step shows implementation notes to the customer ("re-priced on every render", "no cached quote to refresh and no refresh control to press") | PARTLY | notes removed where not pinned; six phrases are required by Base44's Summary tests (decision 2) |
| Checkout demo (015b2a2) | D-CKD-09 | low | reproduced by the fixing worker | Continue on Review with no time chosen gives no feedback | FIXED | Continue without a time explains why |
| Checkout demo (015b2a2) | D-CKD-10 | low | reproduced by the fixing worker | Unreachable rental branch promises a "refundable deposit" that the service record does not state | FIXED | deposit wording no longer promises a refund |
| Checkout demo (015b2a2) | D-CKD-11 | low | reproduced by the fixing worker | Options step shows internal identifiers: "Included automatically: engine-bay" and the mock upload's storage key | FIXED | no internal identifiers shown |
| Checkout demo (015b2a2) | D-CKD-12 | low | reproduced by the fixing worker | No test covers the redesigned selection step or the new focus handling; a code comment contradicts the code | FIXED | selection step and focus handling tested |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-01 | medium | partly | Analytics booked value still counts failed and refunded bookings, now also in the drill-downs and in the tests | PARTLY | same as PP-01 |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-02 | medium | partly | The rewritten bar charts still misdraw ratios: bars above about 85% of the maximum are squeezed to almost the same height | FIXED | same as PP-05 |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-03 | medium | confirmed | Connected /documents now promises to 'Issue and manage' receipts, invoices and agreements | FIXED | same as D-PAY-05 |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-04 | medium | confirmed | New helper text in Communications, Policies and Operator has 3.0:1 to 3.2:1 contrast | FIXED | helper text 5.5-5.8:1 |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-05 | low | confirmed | Three more controls remove themselves when used and drop keyboard focus to the page body | FIXED | Clear buttons hand focus on |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-06 | low | confirmed | Communications shows its 100-event cap as the total and searches only the newest 100 events | FIXED | 'Newest 100' when the list is capped |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-07 | low | confirmed | At 1280px the offering table and the events table clip their last column and break words mid-word | PARTLY | Analytics tables fit or scroll in their own frame; Communications events table unchanged |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-08 | low | confirmed | Analytics empty states contradict the page's own definitions | FIXED | empty states rewritten with the shared view |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-09 | low | partly | The new 'Operator AI' sidebar item leads to a page whose headline claims an AI capability that does not exist | PARTLY | subtitle truthful; the title is required by Base44's test |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-10 | low | confirmed | Policies refers to 'this screen's system validation', which does not exist | FIXED | Policies wording truthful |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-11 | low | confirmed | LxBars is now dead code and still carries the PP-06 accessible-name defect | OPEN | low: unused chart component left in place |
| Cross-cutting (last 3 commits) | N-XC-01 | high | confirmed | /settings/integrations lost the Calendar provider tile; wave 2 acceptance times out at wave2-browser.mts:315 | FIXED | same as SI-01 |
| Cross-cutting (last 3 commits) | N-XC-02 | high | confirmed | Connected payment register: 'Refunds observed' shows the full original charge of partially refunded payments, and 'Collected' leaves them out | FIXED | refund card has no total; Collected says where partly refunded payments are counted |
| Cross-cutting (last 3 commits) | N-XC-03 | low | partly | New Analytics reconciliation tests copy the page's draft/cancelled deny-list, so they pass with PP-01 and fail on its fix; three '$0.00' checks cannot fail | PARTLY | same as PP-09 |
| Cross-cutting (last 3 commits) | N-XC-04 | low | partly | Handoff notes omit the wave 2 break, contradict themselves on the navigation shell, and claim coverage of connected surfaces that no test or demo screen exercises | OPEN | information: Base44's handoff notes omit the wave 2 break |
| Cross-cutting (last 3 commits) | N-XC-05 | medium | confirmed | /documents tells connected owners 'Issue and manage supported receipts, invoices and agreements' although nothing can be issued | FIXED | same as D-PAY-05 |
| Cross-cutting (last 3 commits) | N-XC-06 | low | confirmed | Connected Command Center shows internal blueprint codes such as 'COMMAND 04 · Platform bookings' and 'COMMAND 06 · System health' to real staff | FIXED | same as N-CC-09 |
| Cross-cutting (last 3 commits) | N-XC-07 | low | confirmed | Connected integrations overview: after a failed read it says 'Reload settings' (no such control), and after an unsupported read it still links to sections that are unavailable | FIXED | same as SI-06 |
| Cross-cutting (last 3 commits) | N-XC-08 | low | confirmed | Rewrites left three dead exports and about 30 unused CSS classes | OPEN | low: dead exports and unused CSS left in place |
| Cross-cutting (last 3 commits) | N-XC-09 | low | partly | 344 whitespace-only line pairs hide the real edits; checkout App.tsx keeps mixed line endings | OPEN | low: whitespace churn and mixed line endings |
| Cross-cutting (last 3 commits) | N-XC-10 | low | confirmed | media.test.tsx no longer checks that every seeded asset renders with its variant count | OPEN | low: Base44's media test checks less than before |
| Cross-cutting (last 3 commits) | N-XC-11 | high | confirmed | Checkout still loads Poppins from Google Fonts on every customer page (unchanged by these commits) | FIXED | same as CK-01 |
| Cross-cutting (last 3 commits) | N-XC-12 | low | confirmed | Command Center Release screen still names the builder ('not a Base44 frontend action') | FIXED | same as N-CC-M1 |
| Command Center (a260b54) | N-CC-01 | high | confirmed | Connected Economics shows the view's placeholder platform revenue as recorded zero revenue | FIXED | placeholder revenue columns removed; billing marked not connected |
| Command Center (a260b54) | N-CC-02 | medium | confirmed | Connected Economics formats minor-unit amounts with thousands separators under unitless headers | FIXED | amounts in major units per currency (ISO 4217 digits) |
| Command Center (a260b54) | N-CC-03 | medium | confirmed | Connected screen drops keyboard focus to the page body after sign-in, Refresh, expiry, revocation and sign-out | FIXED | focus handled after every sign-in, refresh, expiry, revocation and sign-out |
| Command Center (a260b54) | N-CC-04 | medium | partly | New 'scoped staff drilldowns' present per-business booking, refund and GMV reads as a staff capability that D-010/SI-15 rule out | PARTLY | every per-business demo panel says it is sample-only and that staff get aggregates only; the panels remain (decision 7) |
| Command Center (a260b54) | N-CC-05 | medium | partly | New demo copy calls sample rows 'never a sample' and reports a provider reconciliation computed from the sample generator | PARTLY | sample wording throughout; some 'recorded' phrasings are required by Base44's tests (decision 2) |
| Command Center (a260b54) | N-CC-06 | low | partly | a260b54 deepens the conflict with origin/fix/command-hosted-controls; the team's connected-screen fixes need a manual rewrite | OPEN | the team branch fix/command-hosted-controls must be reconciled (decision 7) |
| Command Center (a260b54) | N-CC-07 | low | confirmed | Status colours do not follow status: connection 'error' gets the neutral pill on the real screen, and Overview colours attention items by position | FIXED | status tones follow status |
| Command Center (a260b54) | N-CC-08 | low | confirmed | 'Aggregates read <time>' stays on screen after a failed Refresh that leaves no aggregates | FIXED | read time cleared when a read starts |
| Command Center (a260b54) | N-CC-09 | low | confirmed | Real staff screen shows internal blueprint codes and labels the connection-records view 'System health' | FIXED | internal codes removed |
| Command Center (a260b54) | N-CC-10 | low | confirmed | New and widened demo tables hide their action columns at 1280-1440px | FIXED | no table clips at 1280-1440 px; wide tables scroll in their own region at 390 px |
| Command Center (a260b54) | N-CC-11 | low | confirmed | Two new controls drop keyboard focus: the phone menu's current item and the connected 'Clear filters' | FIXED | focus kept after Clear filters and the phone menu |
| Command Center (a260b54) | N-CC-12 | low | confirmed | New Audit business scoping and the connected money display are untested; mutations stay green | FIXED | scoping and money display tested |
| Checkout real surfaces (015b2a2) | N-CR-01 | medium | confirmed | Connected request page inputs have no perceivable boundary (border 1.28:1, fill 1.07:1 on the white card) | FIXED | field boundaries 4.31:1 on the real request page |
| Checkout real surfaces (015b2a2) | N-CR-02 | medium | confirmed | Embedded booking runtime: keyboard focus ring invisible on time options and 'Pay with test provider' for dark-themed websites (1.05:1) | FIXED | focus rings 16-17:1 on dark sites |
| Checkout real surfaces (015b2a2) | N-CR-03 | medium | partly | Live booking widget overrides the owner's saved surface and text colours; owner previews no longer show what guests see | FIXED | the live widget uses only the owner's saved theme, like the preview (decision 10) |
| Checkout real surfaces (015b2a2) | N-CR-04 | low | confirmed | Runtime time options and secondary actions lost their visible boundary (1.28:1 and 1.58–1.68:1, previously 16.5–17.7:1) | FIXED | time options and secondary buttons have visible borders again |
| Checkout real surfaces (015b2a2) | N-CR-05 | low | confirmed | PhaseTrack marks 'Time' as current only after the time is chosen; current and done pills are 1.39:1 apart; mapping untested | FIXED | progress never claims a later step; current and done distinguishable without colour |
| Checkout real surfaces (015b2a2) | N-CR-06 | low | confirmed | Connected request inputs are 15.2px, under the 16px floor (iOS Safari zooms on focus) | FIXED | 16 px fields on the real request page |
| Checkout real surfaces (015b2a2) | N-CR-07 | low | confirmed | Connected page says no services are available when the catalog failed to load | FIXED | a failed catalog read shows the failure only |
| Portal new screens | PP-M1 | low | added by the second reviewer | Analytics test suite now locks in the failed/refunded booked-value defect: the correct fix fails three tests | PARTLY | same as PP-09 (decision 2) |
| Portal new screens | PP-M2 | low | added by the second reviewer | Analytics results status region contains the Clear filters button, so its label is read out with every status update | FIXED | the Clear button sits outside the status message in the shared Analytics view |
| Checkout | CK-M1 | low | added by the second reviewer | 015b2a2's step-change focus fix drops focus to <body> on the Date & time step | FIXED | same as D-CKD-03 |
| Checkout | CK-M2 | medium | added by the second reviewer | Connected request form restyle (015b2a2) leaves its inputs with a 1.28:1 border and 1.07:1 fill against the white panel | FIXED | same as N-CR-01 |
| Cross-cutting (first 11 commits) | XC-M1 | low | added by the second reviewer | Rewrites left dead CSS and an unused component; the checkout part ships to every customer | OPEN | low: dead CSS and an unused component left in place |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-M1 | low | added by the second reviewer | Analytics says its amounts are in the tenant's default currency after a demo currency change, while the figures stay USD | FIXED | footnote follows the counted bookings' currency |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-M2 | low | added by the second reviewer | Operator manual-screen links all have the accessible name 'Open' | OPEN | Base44's Operator test requires the name 'Open' (decision 2) |
| Analytics, Communications, Policies, Operator (5656a4d) | AC-M3 | medium | added by the second reviewer | Shared page header and demo notice fail contrast on every page in this area (already existed) | FIXED | eyebrow and notice text raised to at least 4.5:1 |
| Cross-cutting (last 3 commits) | N-XC-M1 | low | added by the second reviewer | Connected integrations overview's 'Developer access' card claims 'Send booking events to your systems.', a capability the backend does not have | FIXED | the Developer access card no longer claims event delivery |
| Command Center (a260b54) | N-CC-M1 | low | added by the second reviewer | Release screen copy still names the builder ('not a Base44 frontend action'), already reported as CC-07 in the 2c35c7a round | FIXED | builder name removed |
| Checkout real surfaces (015b2a2) | N-CR-M1 | low | added by the second reviewer | Embedded runtime: the header h2 focus ring is nearly invisible on light-themed sites after each keyboard step (1.10–1.50:1, previously 16.5–17.7:1) | FIXED | header focus ring 16.5:1 on light sites |

### Review of this branch's own changes

| Area | ID | Severity | Second opinion | Finding | Status | Note |
| --- | --- | --- | --- | --- | --- | --- |
| Portal, connected screens | BR-PC-01 | medium | partly | New calendar focus tests race the redraw effect; one failed in a full portal run | FIXED | the flaky focus tests now wait for the first calendar's effects and for focus; the real cause (missed item 1) is fixed in the calendar |
| Portal, connected screens | BR-PC-02 | low | confirmed | Refresh dashboard re-reads only the snapshot; the Scheduled bookings card keeps stale counts | FIXED | Refresh dashboard re-reads both the snapshot and the scheduled counts |
| Portal, connected screens | BR-PC-03 | low | confirmed | Workspace 'Refresh' stays on connected Analytics and Home; it never refreshes the snapshot and drops focus to body | FIXED | the workspace Refresh is hidden on connected Home and Analytics, which have their own |
| Portal, connected screens | BR-PC-04 | low | confirmed | Home's business-name read is two requests per visit; the request-count test cannot see the membership read | PARTLY | a started read is no longer thrown away and the tests now count the membership read; the name is still read on each visit to Home (two requests) so that a rename in Settings shows, which the second review required |
| Portal, connected screens | BR-PC-05 | low | confirmed | Leaving 'Calendar date' with Tab applies the date and pulls focus back into the date field | PARTLY | leaving the date field with Tab hands focus to the next control, and a fast click on Next goes on from the typed date; a click at normal speed shows the typed date with focus on Next, and the Next press itself is lost (known limit) |
| Portal, connected screens | BR-PC-06 | low | confirmed | Payment detail 'Amount against booking total' can only ever say 'Matches' | FIXED | the detail now shows how the booking total and deposit make up the recorded amount, and says the snapshot only lists payments where they do |
| Portal, connected screens | BR-PC-07 | low | confirmed | New 'Availability' sidebar item is not current at /settings/availability, the address the calendar's own links use | FIXED | Availability is the current item at /settings/availability as well, in connected mode |
| Portal, connected screens | BR-PC-M1 | medium | added by the second reviewer | Calendar focus hand-off is consumed by the previous calendar's pending mount effect (the real cause of the flaky redraw tests) | FIXED | redraw hand-offs are numbered and taken only by the calendar they name, so a late effect or Back/Forward cannot consume or replay them; two tests press during the first calendar's commit |
| Portal, connected screens | BR-PC-M2 | low | added by the second reviewer | Connected Home silently drops the Scheduled bookings card when the counts read fails or is still loading | FIXED | the Scheduled bookings card stays in place and says the counts are loading or could not be verified; Refresh dashboard retries them |
| Portal, demo screens | BR-PD-01 | medium | confirmed | Communications events table now breaks event names and codes in the middle of words | FIXED | row headers and cells break only between words; the Communications table fits or scrolls in its own frame at every width |
| Portal, demo screens | BR-PD-02 | low | confirmed | Demo Analytics drawer is not keyed per booking, so Escape no longer closes it after a second record is opened | FIXED | every opening gives the drawer a new key on Analytics, Bookings and Customers, so focus moves in and Escape closes it; reopening a booking drops a pending confirmation question |
| Portal, demo screens | BR-PD-03 | low | partly | New Settings test makes the dashboard's cross-currency relabel required behaviour | OPEN | the relabel already happened at a260b54 and the Settings hint now discloses it; making demo totals stay in one currency is a follow-up, and that fix would update this test together with the hint |
| Portal, demo screens | BR-PD-M1 | low | added by the second reviewer | Payments snapshot: "Stop filtering …" link disappears when its group is empty, so keyboard focus drops to the page body | FIXED | when the group link disappears, focus moves to that group's label, which stays out of the tab order |
| Checkout demo wizard | BR-CK-01 | medium | confirmed | Month arrows now clear the chosen time and drop any pending booking; return lands on the month's first day | FIXED | the month arrows change only the visible month; the chosen date, time and booking stay; the times say which date they belong to; focus stays on the arrow |
| Checkout demo wizard | BR-CK-02 | low | confirmed | New style test checks a mint-gradient rule that never renders on the demo's main button | FIXED | the dead demo rule is removed; the test now resolves the real cascade for the demo and connected buttons, which render as before |
| Embedded widget and request page | BR-CR-01 | low | confirmed | Progress track marks Options as completed after the server refuses the options | FIXED | a refused configuration withdraws the listed times, so the track returns to Options |
| Embedded widget and request page | BR-CR-02 | low | partly | New theme-contrast test block can never fail | FIXED | the test checks every candidate, with themes just under and just over each threshold; loosening or tightening the schema now fails it |
| Command Center | BR-CC-01 | medium | confirmed | Sticky demo banner hides keyboard focus and the #plan-details jump target on phones and small tablets | FIXED | the space reserved for focus and in-page links follows the banner's measured height on the content only; 0 focused controls under the banner at 320-1280 px |
| Command Center | BR-CC-02 | low | confirmed | Audit Event filter shows whole-feed counts while the table is narrowed to one business | FIXED | event counts follow the business and severity filters, and every known kind is listed with its count in scope |
| Command Center | BR-CC-03 | low | confirmed | Existing Refresh toBeEnabled() assertions can no longer fail after the switch to aria-disabled | FIXED | aria-disabled assertions added next to the existing toBeEnabled checks and after a failed read |
| Command Center | BR-CC-M1 | low | added by the second reviewer | A table scroll region that holds focus drops focus to the page body when it stops overflowing | FIXED | a table region keeps its focus when it stops overflowing and gives up its tab stop once focus leaves |
| Command Center | BR-CC-M2 | low | added by the second reviewer | html scroll-padding-top makes Shift+Tab through the sticky sidebar scroll the page | FIXED | the html scroll padding is gone, so tabbing through the sidebar no longer scrolls the page |
| Command Center | BR-CC-M3 | low | added by the second reviewer | Existing Audit test now selects an Event option this change removed, so its first step passes on a state users cannot reach | FIXED | the removed Webhook rejected option is listed again (count 0), so the existing Audit test reaches a real state; a new test checks it |
| Tests and acceptance scripts | BR-TS-01 | low | confirmed | Wave 5 check that 'Website & installation' is blocked while the draft is dirty cannot fail: that button is not in the Wave 5 build | FIXED | the never-failing Wave 5 checks are gone; Wave 5 now states that its build has no "Website & installation" control, and the unit test covers its dirty guard |
| Tests and acceptance scripts | BR-TS-02 | low | confirmed | CalendarView.test.tsx changes three existing inspector-role assertions while its own comment says nothing above was changed | FIXED | comment now says what changed above it |
| Tests and acceptance scripts | BR-TS-03 | low | confirmed | New ConnectedHome tests put their read-only / own-business / no-external-origin guards inside the fetch stub, where a failure cannot fail the test | FIXED | the Home test stub only records requests; the checks run afterwards, and the Payments open-booking test now inspects every API call |
| Tests and acceptance scripts | BR-TS-04 | low | confirmed | No unit test protects the aria-labels that restored Wave 5's 'Offering', 'Published version' and 'Show when' locators; Testing Library finds Base44's broken markup anyway | FIXED | a new test checks each aria-label directly; removing any one fails its test |
| Tests and acceptance scripts | BR-TS-05 | low | confirmed | toBeEnabled() on 'Refresh analytics' cannot fail: the button signals busy with aria-disabled, which jest-dom ignores | FIXED | the Refresh analytics checks assert aria-disabled |
| Tests and acceptance scripts | BR-TS-06 | low | partly | New dashboard's 'Refresh dashboard' disables itself while it reads; Chromium then moves keyboard focus to the page body, which jsdom tests cannot show | FIXED | Refresh dashboard is never disabled; it is marked aria-disabled and ignores presses while Home reads, so focus stays on it (checked in Chromium) |
