# Wave 3 · Services, packages and resources

**COMPLETE / FROZEN CORE · Program A · 2026-12-11.** No known open P0 or P1 in the tested functional scope. Preserve the behavior below through backward-compatible extensions or an explicitly reviewed migration. No hosted or financial action.

The pre-implementation audit used 82f5474bd423a191faa8ad15952e98ddfad2af45, the Wave 2 functional freeze. The classifications below describe that starting point.

| Capability | Initial state | Source and boundary |
|---|---|---|
| Service, rental, item, choice, quantity, add-on and tax inputs | WORKING | @lumin/contracts Service and Selection. Integer minor units. |
| Pricing arithmetic | WORKING | @lumin/core createPricingEngine handles quantities, add-ons, question deltas and multipliers, rental periods, deposit and tax. |
| Housekeeping and other profile terminology | WORKING | @lumin/templates business-defaults and Wave 1 capabilities. Defaults do not seed tenant prices. |
| Locations | WORKING | Wave 2 operating-settings owner reads and versioned writes. Only eligible locations can be bound. |
| Exclusive units and shared capacity | BACKEND_ONLY | @lumin/resources models exclusivity and pooled capacity. 0012 resources hold concrete operational units. |
| Service requirements and reservations | BACKEND_ONLY | service_resources means required units. resource_reservations holds occupied intervals. Category membership must not require every member. |
| Rental | PARTIAL | 0159 reads active linked exclusive vehicles. Fleet editor, categories, maintenance state and turnover metadata missing. |
| Detailing | PARTIAL | Existing configurable offers, canonical vehicle and location question pricing, connected staging authoring. No general inventory management. |
| Connected service list | PARTIAL | ConnectedServiceCatalog search, state filter, toggle, simple price and duration. Full edit, scope, bindings and recovery needed. |
| Template and service detail pages | DEMO_ONLY | pages/Services.tsx and demo routes. |
| Resource page | DEMO_ONLY | pages/Resources.tsx uses sample slots and reservations. Do not expose sample occupancy. |
| Import review | READ_ONLY | ConnectedBusinessImportDraft displays proposals. No automatic price acceptance. |
| Tour modes and groups | MISSING | Wave 1 records supported capabilities. Need configurable exclusive, shared, rental and unbookable group definitions. |

Acceptance requires A detailing, B fleet, C mixed experiences, D historical price retention. Include reload and later sign-in, scope and stale guards, failed request recovery, keyboard and five viewport widths. No scheduling, publication, checkout or analytics work.

## Stable operating contract

Only a signed-in BUSINESS_OWNER of an active business may read or write managed inventory. The API requires the existing owner origin, bearer identity, one tenant identifier and an explicit staging feature switch. The connected Portal uses the same five primary destinations. The optional existing simple catalog and proposal tools retain their own gates. Managed IDs never go through the legacy toggle. Unconfigured import tools stay hidden. Import prices remain proposals.

The three mutations share this contract. Start from the last verified revision. Validate in the editor and again on the server. Lock the business and verify current membership, revision, idempotency identity, profile, active locations and resource bindings. Apply one transaction to the existing service, question, add-on, resource or category records. Compare the resulting service with its canonical projection before commit. Write one tenant audit event and a receipt. A missed HTTP acknowledgement triggers a read, never an automatic second mutation. Only an independent GET with the same tenant, expected revision, exact operation key, assigned ID and matching normalized fields can display Saved and verified. Account replacement invalidates both calls.

On a rejected input keep editable fields. A conflict, unverifiable reply, unknown result or failed read hides unsafe actions until fresh readback. Authentication failure discards the old account context. Retry and Reload catalog perform reads. Browser reload restores committed records, not unsaved edits. No operation initiates customer messages, refunds, payment, publication, availability or occupancy. The activation control refers to configuration eligibility. The existing public sale flag remains off.

### Control and reaction inventory

| ID and control | Visible and enabled for | Guard and operation | Pending, result and persistence | Failure and recovery | Evidence |
|---|---|---|---|---|---|
| CAT-01 · Services & Pricing, Offerings, Resources, Categories | Owner with catalog enabled | GET owner inventory. Browser routes select the list and preserve tenant scope | Loading, then authoritative list or intentional empty state. Navigation never writes | Retry on read failure. Staff see owner-only boundary | A, B, C, UI |
| CAT-02 · Search catalog, Status | Ready list | Match name and configured active flag over verified records | Filtered results or filtered empty. No server side effect | Clear query or choose all statuses | A |
| CAT-03 · Create package, Create service, Open details, Edit, Back to offerings, Cancel | Ready list or existing record | Route or local draft transition. Allowed modes come from Wave 1 capabilities | Form uses existing values. Cancel discards edits. Detail uses saved ID | Missing records have a return link. Back and forward do not create a record | A, B, C, UI |
| CAT-04 · Booking mode, service mode, vehicle types, add and remove vehicle type, pricing period, guest limit | Applicable operating profiles | Appointment, detailing, rental, exclusive, shared or inactive group. Select an allowed pricing basis. Group has no price | Mode-specific fields only. Explicit save required | Required fields, unsupported modes, over-capacity and incompatible bindings rejected | A, B, C, domain |
| CAT-05 · Add/remove add-on, question, choice, required flag, question type | Non-group service editor | Named choices or bounded quantities. Independent option identities, order, integer amounts | Editor only until save. Stored as service_questions and service_addons | Duplicate labels, reserved identifiers, malformed ranges and unsupported precision rejected | A, UI, pricing |
| CAT-06 · Save service | Valid owner form | Name, description, tax, price, duration or period bounds, deposit, fulfillment, inputs and dependencies | Saving, receipt verification, detail. Canonical price inputs feed future quotes. Historical snapshot unchanged | Invalid draft remains editable. Conflicts and lost responses follow shared recovery | A–D, client, SQL |
| CAT-07 · Activate/deactivate service | Existing offering except group | Apply same mutation and revision guard. Disabled service retains its ID | Verified catalog status, no public activation, no snapshot rewrite | Bound holds and unsafe changes block edits. Reconcile first | A, D, SQL |
| RES-01 · Add resource, Edit, Cancel | Resources | Draft exclusive unit or pooled capacity. Supported kinds follow profile | Vehicle requires make, model, year, fleet ID and odometer. Cancel has no effect | Unsupported kinds and invalid quantities rejected | A, B, C |
| RES-02 · Category, Location, Required resource | Resource or service editor | Assign a compatible Wave 2 location and category to a unit. Bind a service to one unit or one category | A direct binding updates service_resources. A category is a membership predicate and grants no availability | Foreign, retired, mixed or incompatible units rejected. Move conflicting bindings first | A, B, C, SQL |
| RES-03 · Under maintenance, Save resource, Activate/deactivate | Resources | Maintenance suppresses effective eligibility separately from catalog enablement. Check holds and reservations under lock | Saving then verified list. No manual occupied state. No historical deletion | Existing allocations block unsafe moves, metadata changes or disable. Inactive history may retain a retired location | A, B, SQL |
| POOL-01 · Add category, Edit, Save category, Activate/deactivate, Cancel | Categories | Unique name and tenant-scoped membership. Changing an in-use pool must preserve compatible units | Receipt then member list. No inferred available count | Move or deactivate dependencies first. Cancel never writes | B, SQL |
| REC-01 · Retry, Reload catalog, sign in again | Failed read, conflict, uncertain result or expired session | Fresh read under current account. Disable writes until reconciled | Only current verified records return to the editor | Failed read stays bounded. No blind resubmission | A, client |

### Scope

- Staging-only switches are BOOKING_LUMIN_ENV=staging and BOOKING_LUMIN_OWNER_INVENTORY=1 for the API, plus VITE_RUNTIME_ENV=staging, VITE_OWNER_INVENTORY_STAGING=true and the configured owner API origin for the connected Portal. Apply 0164 after 0163 in a disposable database. Do not enable a UI flag against an unmigrated backend.
- Retain the preceding settings and onboarding gates. Wave 2 owns locations and currency. Wave 3 stores turnaround, location, capacity and eligibility inputs. Maintenance is a present exclusion flag with vehicle notes, not a calendar of future blocks.
- Supported quantity, single and multiple choice questions feed the service contract. A driver question collects configuration. It cannot itself authorize a driver. Technician inventory is a resource, not a staff account. The shared media library has no connected service asset writer in this source. No upload, live provider, promotion, staff assignment or schedule is implied.
- Reservation groups are inactive outlines only. Mixed tours businesses select a mode per offering. Pricing uses integer minor units at the business currency scale. A private reservation has a whole price and a guest limit. A shared departure uses the configured per-guest price. All media, booking and payment authorities stay in their existing domains.

## Acceptance and regression protection

Two separate runs produced byte-identical [browser and database results](WAVE_3_CATALOG_RESULT.json) using Chromium 160.0.8195.19, PostgreSQL 18.6 and a clean replay of 162 migrations through 0164. The Portal build digest was 334117b9504f832ac9bc6523a0bea10c1b6ce6ee0592102b4bbcb30a9138e5e6. Each run completed 16 browser checkpoints. Twelve states were measured at 320, 390, 768, 1280 and 1920 CSS pixels, including the service form, filters, details, fleet, capacity, category and group screens. These are emulated viewport widths. Tests used synthetic identities, a real loopback owner API and PostgreSQL, with outbound calls blocked.

Five workspace typechecks passed. The unique suite totals were 629 contracts, 105 core, 1,653 runtime-client, 2,730 API and 1,386 Portal (1,374 broad plus 12 new editor tests). The first broad API run and a threaded retry had unexpected Windows worker exits. A five-group single-worker rerun, including a repeated fourth group, covered all 129 API test files with zero failed assertions. An interrupted browser run was excluded from the two successful runs. The existing jsdom window reload warning remained. Real Chromium reload and fresh-login checks passed.

| Story | Outcome | Record checks |
|---|---|---|
| A · Auto Detailing | PASS | 150-minute mobile and shop package, SUV multiplier, surcharge, tax, add-on, choice and quantity questions, bay. Reload, fresh login, keyboard, back/forward, activation, lost replies, wrong tenant and stale writes. |
| B · Vehicle Rental | PASS | Three units in a category, odometer, maintenance on/off/on, selector eligibility and database active state. The rental retained daily pricing, two to fourteen periods, deposit and turnaround. No allocation of the whole category. |
| C · Mixed experiences | PASS | Private vessel, shared departure, rental car, ATV, table and inactive group. Whole-reservation vs per-person inputs verified in the canonical service rows. Session revocation removed private editor state. |
| D · History | PASS | A completed booking retained its exact original selection and USD 137.00 pricing snapshot when a new quote became USD 157.00. Active holds blocked conflicting repricing, maintenance and pickup address changes. |

The owner inventory harness checks receipt count and audit revision parity, plus unchanged booking, payment, reservation, schedule, flow and refund counts during browser writes. The existing tenant, resource visibility, resource quantity, tenant integrity and payment connection authority SQL suites passed. Original onboarding passed 72 checks over five profiles. Settings passed 22 checkpoints and 65 layout observations. The separate onboarding profile suite passed the single-account, type, profile initialization, import, tour and competing creation tests.

Review was divided by file ownership. /root/persistence implemented SQL and the API adapter and challenged editor field identity. /root/vertical implemented contracts and pricing projection and independently challenged the adapter and database with two tenants, simultaneous writes and a rollback-only guard removal. Removing the guard allowed the prohibited update. Rollback restored protection. /root/acceptance built and independently ran the browser stories. /root integrated HTTP, the runtime client and the Portal and repeated acceptance. Review fixes include separate choice price keys for hyphenated IDs, conservative location retention, active hold protection, maintenance labeling, history-safe save feedback and removal of unavailable import controls.

Run scripts/wave3-acceptance.mts with the same external network guard and Playwright fixture as Waves 1 and 2 in .github/workflows/ci.yml. It invokes testOwnerInventory before the browser stories. Additional regression suites live alongside owner-inventory in contracts, core, runtime-client and API and alongside OwnerInventoryPage in Portal. Keep these in the exact-candidate job. A local run grants no hosted or live-provider certification.
