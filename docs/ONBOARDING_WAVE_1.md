# Wave 1 · Owner onboarding

## Functional contract

A signed-in account with zero memberships can start one business. A membership read failure must never count as zero memberships. Configured owners enter the Dashboard on sign-in. An existing owner missing a permanent profile uses the existing type initializer. Staff cannot initialize businesses.

Enable the new flow only on a connected staging Portal with `VITE_OWNER_SETUP_STAGING=true`, a configured API and the business onboarding capability. The API separately advertises website discovery. Public HTTPS Framer pages can use URL analysis. No direct Framer connection is offered. The scanner reads static page evidence only. Never publish prices, services, schedules, payments or bookings during setup.

## Control inventory

| Control | Intent and validation | Action and pending state | Success, failure and recovery |
| --- | --- | --- | --- |
| Email, password, show or hide, Sign in | Existing account, valid email format | Password grant, identity, membership and profile verification. Lock pending form | Incorrect credentials stay signed out. Failed membership reads never create a business. |
| Continue with Google | Bind callback to fresh state and PKCE challenge | Redirect, exchange code and verify identity | Denial or replay returns to sign-in. Success follows the same membership checks. |
| Sign out | End current session, including pending restore | Clear client identity, encrypted tab snapshot and origin cookie. Notify other tabs | Old reads cannot restore the old account. Next sign-in reads saved setup. |
| Configure manually | Start or explicitly replace draft | Save a blank type step | Select a business type. Rates and availability stay unset. |
| Analyze website URL, Website URL, Analyze website | Public HTTPS only, no credentials, query, fragment or custom port | Read a pinned public address, save proposals by revision | Invalid URL or outage allows correction or manual setup. No automatic acceptance. |
| Business type, accept or reject type | Review or replace suggested profile | Accept and reject persist immediately. Type selection saves on Back, Save draft or Continue | Display capability defaults, clear incompatible answers. Existing businesses cannot switch type here. |
| Name, slug, timezone, currency | Required before operating details. Validate identifier, IANA timezone and currency | Save by revision or advance after validation | Show editable errors. Reload on slug conflict and go back to correct it. |
| Location, contact, offerings, visible pricing, booking language, design | Accept, replace or reject. Missing optional facts are explicit. Ambiguity requires correction or rejection | Accept and reject save immediately. Text edits persist on save or navigation | Unresolved proposals block progression. Confirmed prices remain reference notes. |
| Operating details | Ask the selected profile's required questions | Filter inapplicable answers and save the profile | Missing, invalid and unexpected answers cannot reach creation. |
| Back, Continue, Resume setup, Save draft | Preserve one actor-scoped draft and current step | Check expected revision on every save. Disable actions while pending | Reload restores the last saved step. Edits are marked unsaved. The URL before analysis is transient. |
| Review and Create business | Review answers, optional gaps, capabilities and source. Explicitly confirm | Require exact persisted review and invoke the existing creation function in one transaction | Re-read tenant fields, type, role and capabilities. No new key during uncertain retry. |
| Retry, Retry same request, Reload saved setup | Recover reads or writes without overwriting a later revision | Retry the frozen request or read current state | Altered replay conflicts. Expired authentication requires sign-in. Stale edits require reload. |
| Continue to Dashboard | Verified creation only | Re-read owner membership before opening and load authoritative records | Reload and fresh sign-in enter the configured workspace. Missing access blocks entry. |

For page reload, the browser stores an encrypted session envelope. The wrapping secret expires after 30 minutes in a Secure, HttpOnly, host-bound cookie. Resume requires a same-origin POST and fresh identity and membership checks. No refresh token is persisted. Expired credentials or unavailable storage require fresh sign-in.

## Evidence and regression protection

The [machine-readable run](ONBOARDING_WAVE_1_RESULT.json) records 72 checkpoints. Eight screens for each of five profiles were measured at 320, 390, 768, 1280 and 1920 CSS pixels. The built Portal used the real HTTP setup API, a synthetic identity provider with row-level membership reads and disposable PostgreSQL 18.6. The harness applied 159 migrations through `0161_owner_setup.sql`.

| Profile | Checkpoints | Additional evidence |
| --- | ---: | --- |
| Auto detailing | 16 | Keyboard actions, invalid timezone, initial read outage, saved resume |
| Vehicle rental | 14 | Required clarification and lost creation reply |
| Tours and experiences | 15 | Synthetic Aruba Life website, corrected proposals, rejected price and double click |
| Housekeeping | 13 | Stale concurrent edit refused and recovered |
| Junk removal | 14 | Dropped save and expired session recovery |

After reload, sign-out and fresh login, five tenants, owner memberships, profiles and setup documents matched. Zero services, bookings, payments or published flows were created. Simulated Google covered denial, verifier binding and replay. Live provider and hosted staging verification remain separate.

The integration lead was `/root`. Profile and template work belonged to `/root/vertical`, API and persistence to `/root/persistence`, and independent browser acceptance to `/root/acceptance`. Independent review exposed a cross-tab restore race. Restoring its old guard caused the new regression to fail. Removing the stale revision, actor isolation or exact review guard in a disposable database also caused failures.

## Repeat the checks

Use a clean checkout, locked dependencies, local PostgreSQL tools on PATH, no database overrides, and the pinned Playwright Core package in `scripts/ci/detailing-browser` with a compatible Chromium. The CI browser job checks the exact candidate before building.

```sh
node --test scripts/serve-frontend.test.mjs
node scripts/test-onboarding-profiles.mjs
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave1-acceptance.mts /absolute/path/to/playwright-core/index.mjs
```

Preserve the working hosted build until its database and API are compatible. Disable the Portal flag to return to the prior entry path without deleting setup documents.
