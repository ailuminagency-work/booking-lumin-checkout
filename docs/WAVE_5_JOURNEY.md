# Wave 5 · Booking Journey / Composer

**COMPLETE / FROZEN CORE · Functional scope · 2026-12-11.** [Browser and database results](WAVE_5_JOURNEY_RESULT.json). No known unresolved P0 or P1 in the supported authoring, publication and preview scope.

## Acceptance

Two fresh runs returned byte-identical reports, including the hashes of the built Portal and Checkout. Each recorded 16 checkpoints and 45 layout observations across 320, 390, 768, 1280 and 1920 CSS pixels in Chromium 160.0.8195.19. PostgreSQL 18.6 replayed 164 migrations through 0166. Waves 1–4 also passed on 0166. Live deployment and provider certification are separate.

| Required story | Observed result |
|---|---|
| A · Detailing | Changed the package heading and added a required mobile-only question. Switching to Shop cleared the hidden answers. The saved draft, preview and published installation agreed. Interrupted validation preserved the editing copy. |
| B · Rental | The editor protected availability. A save without the availability step was refused and the prior document still matched PostgreSQL. Rental pickup and category controlled the additional driver question. |
| C · Tours and private charters | Both publication modes preserved their own step order. A group contact question appeared above five guests, disappeared at five and cleared its old answer. Shared capacity and private guest limits were distinct. |
| D · Concurrent edits and recovery | A stale second write returned conflict. Blocked writes, lost replies, failed reads, malformed readback, navigation, reload and fresh sign-in produced no duplicate or false success. |
| E · Version identity | Re-publication changed the new session version. Existing sessions preserved their version and expiry through rollback. A revoked session required a deliberate restart. The stored workflow, source document, receipt and installation agreed. |

The database integration also proved that an unrelated resource or schedule addition preserves a published binding. A one-cent price change prevents new sessions and rollback to mismatched terms. Existing preview sessions remain pinned. Stale pickup labels and revisions require fresh review. Normal availability changes are evaluated at transaction time by the existing booking authority.

### Automated regression record

The eight affected workspaces passed TypeScript checks. Across the package runs, 334 test files passed with 7,693 tests. An initial two-worker API run lost two test workers. Both files passed separately. The subsequent single-worker runs completed the entire API and runtime client suites. The Wave 4 browser process also exited once without a result during parallel execution. Its separate rerun passed all 18 checkpoints and 45 layout observations. Only completed results are counted.

| Workspace | Test files | Tests |
|---|---:|---:|
| Contracts | 26 | 639 |
| Core | 9 | 105 |
| Runtime client | 40 | 1,699 |
| API | 132 | 2,774 |
| Portal | 74 | 1,393 |
| Workflow | 18 | 388 |
| Shared form UI | 9 | 242 |
| Checkout | 26 | 453 |

These are local functional results from the implementation and final verification runs. The GitHub job is wired for the PR candidate. It has no hosted result in this evidence.

## Contract

A business owner opens Booking Form at `/embed`. Each supported offering has one draft and a stable staging installation after first publication. Its service, pricing mode, resource requirements, hours, customer questions and test-payment requirement come from the operating profile, the selected catalog item and calendar configuration. Edit these dependencies through their owning surfaces. The composer cannot weaken them. An inactive group outline cannot be published.

The existing workflow engine evaluates structured conditions. The authoring API validates against the locked catalog and calendar. The draft, workflow and each published contract must agree. Publication projects the existing workflow into an immutable version and changes the installation pointer. Earlier published forms retain their own paths and stay accessible at `/embed/legacy`. The staged form shares its renderer with owner preview. The published contract declares required operations, transitions, validation, recovery and prohibited sources of authority. Its `runtimeScope` is `preview_only`.

This gate ends at reading the published version and exercising its conditional inputs. No service availability, price, hold, booking, confirmation or successful payment is generated in the browser. The protected test payment and confirmation stages describe requirements for a future transaction. External installation, website analysis and customer transaction execution are outside Wave 5.

## Controls, actions and recovery

| Control or event | Guard and domain action | Success, customer reaction and audit | Failure and recovery |
|---|---|---|---|
| Booking Form, Offering, Refresh | Business owner, current authentication and inventory revision. Read inventory and the selected workspace through the settings client. | Canonical service URL. Display draft, bound offering, publication and installation state. No writes. | Unknown, empty, inactive, unsupported or failed read shows bounded feedback. Retry or return to the catalog. |
| Earlier forms | Use existing authenticated editor. | Opens prior forms without copying drafts. | Existing service permissions still apply. |
| Edit Journey, change step label, Required | Use the saved draft or current service defaults. Only phone and custom questions can switch required state. | Unsaved changes stay scoped to this tab and authentication generation. No customer effect or audit. | Invalid labels prevent save. Tab departure warns. Returning from in-app navigation restores edits and checks the base revision. |
| Add question, Add note, Show when, More than | Unique typed steps before review, ten custom steps maximum. Show always or use an applicable mobile/shop, category or guest threshold condition. | The workflow evaluates structured conditions. A newly hidden field loses its answer. | Invalid or stale references block validation. Select a current condition or restore the defaults. |
| Move up, Move down, Remove | Only custom rows can move within the customer section or be removed. | Order is preserved by the next explicit save. | Invalid core order or missing mandatory stages are also rejected by the server. |
| Use profile defaults, Discard changes, Back to overview | Defaults change the editing copy. Discard restores the last verified document. Back requires a clean copy. | No backend changes or publication. | No silent overwrite of saved work. |
| Save draft | Strict document and valid structure. Compare workspace, inventory and calendar revisions under lock. Disable the form during write. | New revision, receipt and audit. A separate GET must match the mutation ID, exact document, active version and revisions. Customer installation is unchanged. | Network ambiguity triggers readback without a repeat POST. On conflict or unresolved result, stop editing until Reload journey. A missing schedule permits a structurally valid draft only. |
| Validate, Implementation contract | Server compiles the current document against the selected offering, current resources, operating hours, timezone and pickup binding. | Issues or a versionable JSON contract. No version is written. | Missing bindings, unsupported conditions or insufficient overlapping hours block publication. Resolve in the owning surface and refresh. |
| Preview, Mobile, Tablet, Desktop, Close preview | Successful validation. Use the same conditional controls as Checkout in a native dialog. | Test input only. No new session or operational writes. | Dialog closes by button or Escape. Narrow windows constrain the preview to the available width. |
| Publish, Cancel, Confirm publication | Clean, saved and validated draft. Confirm the offering, timezone and pickup. Recheck the current owner, profile and dependencies. | Append immutable version, advance installation and revision, write receipt and audit, verify in independent read. Only new sessions see the new version. | Cancel writes nothing. Duplicate request replays only the same committed mutation. Stale terms require reload and new approval. |
| View published version, Version history, Rollback, Confirm rollback | Choose a prior compatible version and explicitly confirm. | Reactivate its installation pointer, receipt and audit. Fresh GET verifies pointer, history and unchanged draft. Existing sessions keep their prior version. | Block a missing, active or obsolete target. Reload before retry. No booking or financial change. |
| Open installation, Retry, Start with the latest version | Exact configured Checkout origin. Start a server-issued session or resume the same installation, version and expiry. | A new session stores a token hash and an absolute 30-minute expiry. This tab holds the opaque resume token in session storage. No answers in storage or URLs. | A failed read never silently rebinds. A new version requires explicit restart. Website health remains unknown until separately measured. |
| Expired owner session, staff or other business | Use current authenticated membership for every owner operation. | The normal Portal sign-in or access state takes over. | No prior editor data can be saved into another account. |

## Evidence and regression entry points

- `packages/workflow/src/ownerJourney.test.ts` covers Detailing, Rental, scheduled tours, private charters and appointment defaults, unsupported groups, condition combinations, schedule overlap and required-step mutations. Housekeeping and Junk Removal use the shared appointment mode.
- `packages/runtime-client/src/ownerJourney.test.ts` covers lost acknowledgements, mismatched reads and authentication changes. `apps/api/src/owner-journey.integration.ts` runs against PostgreSQL with no hosted services. The API reconciles immutable documents, workflows, installations and history before committing.
- `scripts/wave5-acceptance.mts` builds Portal and Checkout with the repository network-denial guard. The Railway staging hostname is a browser alias for loopback only. Synthetic accounts create configuration through Waves 1–4. Browser activity is compared with API data and independent PostgreSQL reads, including audit events and the absence of unexpected transactional writes.
- Follow the exact PR candidate job in `.github/workflows/ci.yml` for the full invocation and earlier wave regressions. Staging-only switches require the preceding owner features and `BOOKING_LUMIN_OWNER_JOURNEY=1` for the API and `VITE_OWNER_JOURNEY_STAGING=true` for both frontends. The Portal Checkout origin and API customer allowlist must agree. Disable the switches to return to the earlier editor. Preserve all published records.
- Portal and Checkout checks were run by the integration lead and independently by `/root/acceptance`. `/root/vertical` built the compiler. `/root/persistence` implemented storage and checked workflow invariants. `/root/journey_review` independently reviewed readback and flagged optional choices, Refresh, stale condition labels and unrelated offering drift. The regression checks protect service-specific publication bindings without weakening global write revision checks.
