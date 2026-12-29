# Wave 2 · Business settings and connections

**COMPLETE / FROZEN CORE** for Program A, 2026-12-11. Initial inspection before implementation used b72ced419ee33eba26a0f1b067791249ffa8bba8 (Wave 1). Functional scope uses disposable businesses and simulated providers. Live certification is separate.

## Verification

Two Chromium 160 runs returned the [same 22 checkpoint results](WAVE_2_SETTINGS_RESULT.json) on the same built Portal. The 13 browser states each passed at 320, 390, 768, 1280 and 1920 CSS pixels. The checks included keyboard operation, Escape, focus restoration and session revocation during Save. These were emulated widths. PostgreSQL 18.6 replayed 161 migrations through 0163 and ran the tenant RLS, resource RLS and payment connection authority SQL suites. No unexpected domain writes or external calls were observed. Wave 1 repeated all 72 checks across five profiles.

The four affected workspace typechecks passed. The broad suite passed 6,317 tests. A focused rerun passed 142 tests including 24 new runtime-client cases. The broad suite emitted a jsdom navigation warning from App.tsx during its reload check. Real Chromium refresh and later sign-in passed. A rate-limit response in an earlier run was resolved by pacing the fixture without changing the limiter.

Review roles used the shared isolated checkout with exclusive file ownership. Codex /root/persistence implemented identity, preferences and locations and challenged the provider records. /root/vertical implemented provider verification and reviewed the settings and client paths. /root/acceptance independently exercised browser and database acceptance. /root integrated the Portal, HTTP and client changes and repeated acceptance. Review found and corrected stale provider health, incomplete payment onboarding, missing check timestamps, disconnected-account recovery, ambiguous write receipts and mobile label overlap. Zero known P0 or P1 defects remain in the supported functional scope. Extend these controls through compatible contracts or an explicitly reviewed migration.

Remote CI and hosted deployment remain unverified. No hosted migrations, live credentials, real provider calls or payment actions were used. The release decision is independent of this local functional freeze.

## Baseline control inventory

| Existing entry / action | Classification | Authority or gap |
| --- | --- | --- |
| ConnectedSettings section links and fallback | PARTIAL | Router selects 13 sections. Several open unavailable messages. |
| Business / refresh verified business settings | READ_ONLY | Owner memberships, ownerBusinessContext and businessProfile. Tenant name, ID, slug, status, timezone, currency. |
| Business type and template / setup link | WORKING | Immutable type and capability defaults, separate staging setup and setup receipt via 0161. Preserve Wave 1. |
| Availability / refresh | READ_ONLY | ConnectedServiceAvailability, later scheduling work excluded. |
| Notifications planner / read and save | WORKING | Existing planner API, separate from delivery connection. |
| Payments, documents, domains, integrations, team, subscription, developer, security, support | PLACEHOLDER | Section fallback. No connected management controls in those panels. |
| /integrations provider list | DEMO_ONLY | pages/Integrations.tsx reads demo data. Connected route unavailable. |
| Demo Connect actions | DISABLED | No provider handoff. Keep demo separate. |
| Owner sign-in, Google sign-in, sign-out and session replacement | WORKING | Existing PKCE, session revision, expiration and invalidation. Wave 1 synthetic evidence only. |
| Business edit / save / cancel / retry | MISSING | public.tenants, tenant_settings.settings and owner setup receipt exist. Need version checks and readback. |
| Location create / edit / activation | BACKEND_ONLY | public.locations, 0012. No activation implies bookability. |
| Universal defaults / update | MISSING | Reuse tenant_settings. Preserve unrelated keys. |
| Payment connection begin / binding / health | BACKEND_ONLY | 0089/0093, payment_connections and payment_connection_facts, /api/payment-connections, Stripe and staging_mock adapters. Verified account facts control health. |
| Calendar connect and safe check | BACKEND_ONLY | calendar_connections, integrations OAuth/PKCE and calendar adapters. No Portal transport. |
| Email / SMS provider connect and health | BACKEND_ONLY | notification_connections, mockNotification and planner. Planning alone proves no delivery. |
| Webhook configuration | BACKEND_ONLY | webhook_connections and separated secrets exist. No supported safe owner provisioning path identified. Intentionally excluded from this wave. |
| Website summary | PARTIAL | Wave 1 source and proposed website facts. No installation or Framer connection inferred. |

Existing runtime-client ownership, bounded networking and session checks apply. Only the API can authorize or mutate. No currency conversion, payment initiation, refund, calendar scheduling or customer notification is part of this wave.

## Required evidence

A. Owner edit, validation, stale recovery, lost acknowledgement, reload and fresh login.
B. Location creation, edit and activation with one durable identity.
C. Payment verification, revocation and reconnection.
D. Calendar verification and timeout, notification connection and health.
E. Staff and foreign tenant denial, callback isolation, bounded failures and safe responses.

Require independent challenge, database reconciliation, 320 / 390 / 768 / 1280 / 1920 widths, keyboard, Wave 1 regression and zero unresolved P0/P1 before freeze. No Wave 3 work.

## Operating contract

The connected staging Portal enables this surface with VITE_OPERATING_SETTINGS_STAGING=true and a configured booking API. The existing VITE_OWNER_SETUP_STAGING=true enables sign-in restoration. The staging API opts into identity and preferences with BOOKING_LUMIN_OPERATING_SETTINGS=1. Test connections require BOOKING_LUMIN_TEST_CONNECTIONS=1 and a disposable loopback database named with the lumin_phase_a_ prefix. Neither flag enables a live provider.

The business owner signs in through the existing Portal. The server checks the bearer identity and allowed browser origin. Both settings endpoints scope every read and write by one tenantId query parameter, active tenant and owner membership. Staff and foreign accounts cannot read or save these settings. Session replacement discards prior reads. A 401 invalidates the current session. An unavailable dependency presents retry or a bounded denial.

Business writes use POST /api/operating-settings with a tenant revision and a unique mutation key. Identity, location and default changes share this sequence. The database checks the actor and request digest on replay and serializes changes. The client requires a separate GET, the same tenant, the next revision, the same key and matching normalized fields. A newly created location must have a previously absent ID. A stale or unverified write blocks further edits until the owner reloads current values. No automatic duplicate write follows a lost response.

Provider writes use POST /api/provider-settings with a provider revision. The server binds a single-use intent to the owner, tenant and PKCE challenge for five minutes. Only the simulator can report the account and capabilities. The response must reconcile with a fresh GET, including provider, status, revision, account label, timestamps and capabilities. A lost or conflicting receipt hides the previous verdict. Recovery only reads. The client never stores a provider credential. The simulator keeps no durable authorization verifier. Operator records contain the provider label and a short account suffix.

Calendar checks use an ephemeral create/read/delete probe. Email and SMS check separate adapter receipts at synthetic destinations. Payment checks use the 0093 provider facts and a test merchant. An inconclusive observation leaves the last actual payment facts intact and blocks the secondary reader from advertising them as a current healthy connection. Older observations without a simulator handoff remain outside this simulator. Calendar verification creates no scheduling dependency. Nothing here publishes availability, triggers customer communication, initiates money movement or requests a refund.

### Controls and state transitions

Every row below requires an active business owner. The existing sign-in and sign-out contracts remain in [Wave 1](ONBOARDING_WAVE_1.md). All pending mutations exclude duplicate submissions. Failed validation stays editable. Every persisted settings save emits tenant.settings_updated with the actor, revision and section. Connection changes emit a test-scoped audit event with the action, provider, revision and outcome, including integration.connected and integration.disconnected on the respective transitions. Read-only navigation, draft editing, local validation and cancelled forms have no audit or customer effect.

| Control ID and visibility | Event, input and guard | Operation and pending state | Success, reload, failure and recovery | Evidence |
| --- | --- | --- | --- | --- |
| NAV-01 · Settings and Back to settings | Follow owner navigation or direct route | GET current settings and test provider summaries, loading | Verified group status or unknown. Retry failed reads. Unsupported provider groups are hidden. | A, B |
| NAV-02 · Business, Locations, Booking defaults, Website | Select group | Read current scope and render only the selected panel | Direct route and reload refetch. Website reports source separately from owner URL. Manage business information opens Business. | A, B |
| NAV-03 · Payments, Calendar, Notifications, Integrations | Select group or open /integrations | Read verified identity and provider facts | Bound status on reload. Login required on expiration. Demo remains separate. | C, D, E |
| NAV-04 · Business type, Service availability, Notification planning | Existing connected subviews | Preserve earlier template, availability and planner operations | Planning delivery cannot certify a provider. Full scheduling and template editing remain outside Wave 2. | Existing Portal regressions |
| BUS-01 · Edit business | Open current name, international phone, optional email, locale and public website | No write before Save | Cancel restores current readback. Reload drops unsaved changes. | A |
| BUS-02 · Timezone and confirmation | Valid IANA zone. Acknowledge local time consequences. Existing operational dependencies lock the field. | Recheck lock and zone under the tenant transaction | No historical UTC changes. Currency and business type remain immutable. | A, E, SQL |
| BUS-03 · Save changes | Validate contact, name, timezone, locale and website | Identity save and verification | Verified values only. Reused key, stale tab and lost reply follow business recovery above. | A, SQL |
| LOC-01 · Add location, Edit location | Name, address and role. Current location ID only for edits | Save location and verify ID and fields | New row or same edited record on reload. Validation leaves no partial row. | B, SQL |
| LOC-02 · Activate, Deactivate | Existing record with address | Update that ID and read active state | No service becomes bookable. Conflicts require reload. Archive excluded. | B, SQL |
| DEF-01 · Edit defaults, Save defaults | Notice 0–10,080 minutes, horizon 1–30 days, interval 15/30/60 minutes. Notice shorter than horizon. | Save preferences only | Values survive reload. Invalid combinations do not persist. Existing schedules stay intact. | B, SQL |
| EDIT-01 · Cancel, Retry, Reload settings | Cancel local edit or read after failure | Discard draft or issue GET only | No blind resubmission. Verified values replace stale form. | A, B |
| CON-01 · Connect, Reconnect | Select a test provider and create a fresh proof | Connecting → authorizing | Consent dialog or bounded failure. New intent supersedes an abandoned one. | C, D, SQL |
| CON-02 · Allow access | Matching owner, tenant, state, proof, revision and expiry | Verify account and probe capabilities | Only reconciled facts show connected. Wrong account, timeout and malformed replies cannot grant capabilities. | C, D, E, SQL |
| CON-03 · Deny, Cancel, Escape | Active dialog only | Consume intent without granting access | Previous verified relationship retained. No new connection. Focus returns to panel. | C, SQL |
| CON-04 · Refresh status | Existing eligible account | Probe and read verification facts | Revocation requires reconnect. Unknown or degraded results preserve only proven capabilities. | C, D, SQL |
| CON-05 · Disconnect | Existing bound account | Record test disconnection and read back | No further refresh can silently restore access. Reconnect requires new authorization. | D, SQL |
| CON-06 · Retry | Uncertain provider response | GET only | Show current verified state or keep connection hidden. No duplicate authorization. | C |

### Regression paths

- The exact-candidate CI browser job runs scripts/wave1-acceptance.mts and scripts/wave2-acceptance.mts with external requests blocked. The second harness runs the provider database suite and compares browser state to both HTTP reads and direct database records. Requests are paced to preserve the real limiter.
- apps/api/src/business.integration.ts includes testOperatingSettings alongside Wave 1. It checks tenant and staff denial, concurrency, replay, redacted audit, timezone locks, immutable creation receipts and zero unrelated writes.
- packages/runtime-client/src/settings.test.ts exercises response substitutions, unexpected authority fields, wrong revisions, account replacement, lost replies and stale connections. Keep these checks when extending the contracts.
