# Wave 4 · Availability and calendar

**COMPLETE / FROZEN CORE · Functional scope · 2026-12-11.** [Browser and database evidence](WAVE_4_CALENDAR_RESULT.json). No known open P0 or P1 in the supported conditions below.

## Verification

Two fresh runs built the same Portal SHA-256 `8ffee603d48761ea62d27b744831a4ed55d70a1918987d76774dc1656016da8b` and returned identical results. Each used 163 migrations through 0165 on a disposable PostgreSQL 18.6 database, synthetic sign-in, the real loopback API and Chromium 160. Each recorded 18 checkpoints and 45 layout checks across 320, 390, 768, 1280 and 1920 CSS pixels. No external network calls were required.

| Acceptance | Evidence |
|---|---|
| A · Auto detailing | An existing confirmed appointment consumed one bay. Two simultaneous requests for the last bay produced one grant and one denial. The editor saved weekly hours, special hours, travel, setup, cleanup, notice, grid, horizon and resource limits. |
| B · Rental | With A held inside the requested six days and B blocked for maintenance, only C appeared in the browser. Separate tests covered confirmed occupancy, all containment and partial overlap cases, one-week exhaustion, active and expired claims and inactive resources. |
| C · Tour | The browser correctly checked parties of two and one against 19 held seats. A separate committed 19-of-20 database fixture raced two single-seat requests. Readback showed 19 consumed and one held. A private group of 40 consumed one exclusive vessel. |
| D · Turnaround | With a 10 AM return and 90-minute turnaround, the same vehicle was excluded at 10:30 and available at 11:30. A separate 1,092-case independent comparison covered one to thirty days. |
| E · Operational calendar | The ordinary confirmation RPC consumed the service hold after a simulated successful payment. The owner opened the confirmed event and existing booking detail. Cancellation, reload and a fresh check showed a released time, cancelled booking and unchanged successful payment. No refund. Dated maintenance and held resources persisted on day and week views. |
| Negative controls | In an isolated transaction the quantity guard rejected an eleventh unit, its deliberate removal admitted 11 of 10, and rollback restored denial. New checks reject missing inherited-policy confirmation holds and maintenance over unassigned obligations. Normal hour, DST transition, midnight, timezone, lead time and malformed-input cases passed. |

Independent review and file ownership were split between /root/persistence (SQL and calendar adapter), /root/vertical (allocation and concurrency), /root/acceptance (browser stories and UI review) and /root (contracts, client, HTTP, Portal and integration). Findings fixed and retested include dirty editor loss, Cancel block, dialog focus return, uncertain proof wording, replay beyond the lead-time cutoff, phantom maintenance intervals, stale offering context, unassigned obligations and inherited-hours confirmation guards.

Across completed package runs, contracts 639, core 105, runtime client 1,686, API 2,757 and Portal 1,393 tests passed. The five typechecks passed. Earlier waves passed 72 onboarding, 22 settings and 16 inventory checks. Database suites for RLS, resource RLS, tenant integrity, resource quantity and payment connection authority passed. An initial onboarding lock observation missed its timing window. Two unchanged reruns passed. The Portal unit suite logged jsdom's unsupported full reload in App.test. Chromium exercised actual reloads.

This freeze covers owner configuration, authoritative checks, internal allocation and calendar projection on disposable infrastructure. Live deployment and provider certification are separate. No approval to publish to a public remote is implied.

## Pre-implementation audit

Baseline `ed86c478857395656f4f6bfbbb9245b4aed8d840`.

| Existing capability | Classification | Evidence and boundary |
|---|---|---|
| Weekly rules, date-specific windows, closures and scheduling policies | Authoritative storage | 0004 and subsequent service policies. A null service ID is global for earlier sale paths. Do not write unscoped new hours into that legacy scope. |
| Service and tenant-local date computation | Authoritative engine | @lumin/core availability uses Intl and local calendar dates with an injected clock. Independently check missing or repeated local minutes and elapsed time across DST. |
| Exclusive resources and quantity | Authoritative | @lumin/resources uses the half-open overlap predicate. 0012 and 0020 serialize grants with resource locks and consume positive quantities. |
| Active holds, confirmation, expiry | Authoritative | 0010, 0015, 0095 and reservation records provide capacity and collision checks. Preserve state transitions and idempotency. |
| Worker shifts and group planning | Scoped authority | 0021–0028 have real worker interval and crew checks. A Wave 3 technician resource does not grant a staff identity or access to calendars. |
| Rental conflicts | Scoped authority | 0033 and 0159 cover rental confirmation and holds. Wave 3 adds eligibility, location, category and turnaround inputs. A category is not itself a free vehicle. |
| Existing tests | Partial | Capacity concurrency, resource quantity, RLS, overbooking backstops and the Wave 3 real reservation guard. Need full interval, buffered ranges, category availability and last-unit scenarios. |
| Portal service availability | Read only | ConnectedServiceAvailability checks supported services. Keep it available for earlier deployments. |
| Weekly grid and operational calendar | Demo only / missing | pages/Availability.tsx is a demo projection. The connected Calendar route is unavailable. No connected calendar movement exists. |

The functional gate covers owner configuration, proof, serialized allocation, operational projection and recovery. No publication, new checkout, payment authority, reschedule bypass or provider change.

## Functional boundary

The same owner profile and inventory apply to all three priority businesses. Portal activation requires staging mode, the operating settings and inventory switches, and `VITE_OWNER_CALENDAR_STAGING=true`. The API requires staging mode, owner inventory and `BOOKING_LUMIN_OWNER_CALENDAR=1`. The live configuration is unchanged. The previous service availability lookup remains the fallback with the new switch off. Inventory eligibility alone grants no publication or sale permission.

The browser requests a day or seven consecutive business dates through `GET /api/owner-calendar`. Today comes from the server. The URL retains the chosen date, view and resource filter. A closure may apply to a whole business, an offering or a specific unit as appropriate to the block kind. A blank day has no events in this projection and grants no booking right. An undated maintenance flag is a current inventory status. Only dated blocks get calendar intervals.

## Object and control contracts

| ID and object | Event and guard | Domain action and next state | Owner and customer effect | Audit, verification and recovery |
|---|---|---|---|---|
| CAL-01 · Navigation | Owner opens Bookings → Calendar or Settings → Service availability | Authenticate membership and read the active tenant, schedule and events | Loading, dated view, empty state or settings | No writes. Missing access is bounded. Retry reads again. Session changes discard the previous view. |
| CAL-02 · Weekly schedule | Schedule for, weekday checkbox, start, end, full day | One ordered window per enabled weekday, midnight end means the next midnight | Business unchecked means closed. A service or resource with no recurring hours inherits business hours | No change until Save. Dirty schedule locks the target and competing form. Cancel edits restores saved values. |
| CAL-03 · Date exception | Add special date, change times, remove | Unique local date overrides that scope's weekly window | Intersect with other scopes. A conflicting real commitment prevents narrowing | Invalid hours and repeated dates stay in the form. Removal persists on schedule save. |
| CAL-04 · Policy | Edit notice, horizon, grid, capacity, setup, cleanup and applicable travel | Require explicit service policy. Settings defaults prefill fields. Duration, turnaround and location use catalog identities | Eligible unit limit and service limit both apply. Rental count comes from concrete units. Missing policy grants nothing | Invalid unit, missing binding and stale versions fail closed. Review duration and turnaround opens Services. |
| CAL-05 · Schedule save | Owner submits validated draft | POST the tenant, timezone, schedule revision, inventory revision and single mutation key under the tenant lock | Disable submit, fetch fresh state, show success only on matching key, revision and exact configuration | One receipt and tenant settings audit event. Lost replies reconcile once. Conflict and unknown result require Reload schedule. No unchanged retry can create another revision under the same key. |
| CAL-06 · Block | Select scope and type, local Starts, Ends, Reason, Add block or Cancel block | Reject missing, ambiguous or reversed instants. Convert to UTC and check full occupied intervals | Existing obligations block conflicting maintenance. New checks exclude the block. Cancel clears unsaved fields | Same receipt checks as CAL-05. Remove block uses tenant and block ID, then verifies absence. |
| CAL-07 · Availability | Select offering, start, quantity or rental periods, Check availability | Server reads the entire candidate span with buffers. Require matching tenant, offering, quantity, periods, timezone and revisions | Available identifies actual options and quantities. Empty options show Not available. Unverified proof offers no positive result | No hold or charge. Changed inputs clear proof. Hidden tab or 30 seconds invalidate the indication. Writes must always recheck. |
| CAL-08 · Projection | Day, Week, Today, Previous, Next, Calendar date, Resource filter, Refresh calendar | Read local day boundaries as UTC instants. Render each intersected day with exclusive end | Confirmed, cancelled, pending, held, assignment, crew work and dated blocks are distinct. Filtered empty and unloaded states are separate | Refresh reads again. A potentially stale snapshot is labeled. Invalid date returns to today. No drag or local state mutates a record. |
| CAL-09 · Event | Open event with click or keyboard, inspect status, times, quantity and IDs | Show server projection. Open booking reads the tenant-scoped record. Block detail links to settings | Escape and Close return focus to the invoking event. Supported operations remain on booking detail | Calendar has no state-changing booking shortcut. Refresh projects authoritative activity. Cancellation and payment state remain independent. |
| CAL-10 · Allocation | Internal trusted booking with matching owner, tenant, selection, duration, time and quantity | Serialize a fresh proof with existing capacity and resource grants. Store occupied unit intervals and preserve exact service hold times | Exactly one last-unit winner. No partial claim on denial. Replay reads live matching rows without extending expiry | No public sale endpoint. Existing holds and unit reservations are the evidence. Changed or expired replay is refused. |

## Scheduling rules and scope

- Use the business timezone for configuration. Day/week projection uses local boundaries and overlap is `start < otherEnd && end > otherStart`. Nonexistent and repeated local minutes are rejected for explicit entry. Timed appointments require the whole padded interval to be open. Rental handovers must fit opening hours. A dated closure or maintenance inside the trip blocks the full request, including overnights.
- Preparation plus travel precedes the requested interval. Cleanup, travel and the longer of resource and offering turnaround follow it. The existing engine evaluates notice, grid and horizon. Service and resource limits, locations, concrete category members, active holds, quantities and reservations constrain the result. Existing commitments without final unit assignment protect potential units until resolution.
- Calendar projection remains read-only for bookings. The existing booking detail authority alone decides eligibility for cancellation and rescheduling. No group fulfillment, new worker scheduling model, monthly view, calendar drag, journey publication or public transaction flow is introduced. The internal allocator accepts trusted synthetic drafts in this gate. Linked-resource confirmed fixtures test occupancy under intact database guards. They do not establish payment-provider behavior.
- Run `scripts/wave4-acceptance.mts` with the network-denial guard and Playwright fixture in `.github/workflows/ci.yml`. It runs the calendar and allocation integration packs before the built Portal. The mutation deliberately removes the quantity check inside a disposable rollback-only transaction. The assertions require a reproducible oversell under mutation and rejection after restoration.
