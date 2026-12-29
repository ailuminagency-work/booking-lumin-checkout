# Owner Portal controls and Cursor handoff

The review branch joins the Base44 frontend at `26c8ccb` with the nine Cursor commits ending at `73410d9` (PR 377). The first integration commit is `72c9750`. This is a functional review candidate. It does not change production, provider authorization, pricing, booking confirmation or refunds.

## What each owner screen does

| Surface | Owner action and source of truth | Limit or recovery |
| --- | --- | --- |
| Dashboard | Follow upcoming, seven-day value, booking state and activity into scoped booking records. Connected Home and the list use the same server-clock predicate. | A later read can show newer records. A booking reference alone cannot identify an activity target. |
| Calendar | Inspect the selected date and open a booking. | No drag-to-change bypass. |
| Bookings | Review a filtered list and open a specific record. Bookmark the detail and reload it. | Missing records have a recovery route. Changing a time or cancelling remains subject to existing domain guards. |
| Customers | Open a customer's record from payments or a direct link. | An ambiguous email match cannot authorize a jump to an arbitrary person. |
| Leads | Follow up on an enquiry. Demo owners can add, find, contact, close and reopen synthetic leads. | Connected leads use owner operations. Opening a service form does not convert a lead. |
| Booking Form | Choose an active service, review the customer form and get the matching embed. | Changing a preview cannot publish a version. |
| Services | Open the editor, scheduling or resource assignments from the same service. | Inactive and missing catalog records have bounded states. |
| Resources | Inspect capacity, edit a resource and link eligible services. Connected inventory links to calendar and offering records. | Demo assignments are configuration examples. Only the connected runtime can allocate capacity. |
| Workforce | Search and filter the roster and open an email draft. | An email client is needed. Opening a draft does not send a message. |
| Booking Journey | Use the existing composer, preview and publishing path where enabled. | Existing version checks remain in force. |
| Availability | Select the service schedule, inspect weekly hours and open exception dates in Calendar. | The displayed example schedule cannot silently change server availability. |
| Media and assets | Upload a supported image, inspect metadata, search, download, replace and confirm deletion. Check the connected file on readback. | A service cover copied in the demo is local. Sample metadata has no original file to download. |
| Payments | Filter records, inspect payment details and open related bookings and customers. Return to the same filters. | Demo references and booking totals give no evidence of settlement. Connected attention and payment scopes differ. No refunds are initiated. |
| Documents | Download a demo booking summary or follow the booking to a supported connected test invoice. | The text summary cannot issue or deliver an invoice. |
| Communications | Filter events, read a specific event and open a booking only with a matching ID and reference. | An event alone cannot establish provider delivery. |
| Analytics | Inspect the existing report for the selected scope. | No new measurement or provider truth is inferred. |
| Integrations | Open provider-specific settings or inspect available prerequisites and recovery guidance. | Reading a saved status does not run a provider check. |
| Settings | Use the profile, owner contact, assets, scheduling, workforce, payment, notification and integration destinations. | Owner contact in the demo stays in this browser. Connected editing depends on role, capability and server readback. |
| Operator AI | Connected owners can ask questions, review and decide proposals, inspect receipts, manage notes and settings, and open setup or messages. | An explicitly disabled deployment hides the destination. An uncertain question keeps its original identity in the owner tab when session storage is available. Returning reads the transcript before offering an explicit retry. Refresh also reads the active proposal cards. Receipts retain their text without links to disabled destinations. The local demo directs owners to manual actions. |
| Policies | Write, reload and export practice notes. | No legal publication or customer acceptance is inferred. |

## Regression checks

Run the Portal and Checkout typechecks, Vitest suites and builds. For the browser audit, build the Portal with `VITE_RUNTIME_ENV=demo` and `VITE_RUNTIME_MODE=demo`. Install the locked Playwright dependency with `npm ci --prefix scripts/ci/detailing-browser --ignore-scripts`. Run `node scripts/ci/detailing-browser/portal-controls.mjs` from the repository root with Chrome installed. It starts only the built loopback frontend, uses a fresh browser context, blocks external requests and writes a controls inventory and screenshots to a temporary directory.

The audit goes through demo setup, lead handling, practice notes, summary download, booking reload, contact persistence, resource creation, service assignment, capacity, deactivation, upload, cover, replacement and deletion. It checks the 19 sidebar pages plus Policies at 320, 390, 768, 1280 and 1920 pixels. The audit opens each distinct internal link destination, checks its resolved URL, heading, alerts and anchor, and saves `links.json` alongside `audit.json` and two screenshots per page. A layout pass does not establish that each control has been activated. The connected components also have synthetic tests covering role and capability changes, expired sessions, missing records, stale data, ambiguous mutations, payment filters and the approval boundary.

Review roles for this pass were `owner_settings` (Settings, assistant tools and cross-review), `owner_inventory` (inventory, assets, secondary screens and Dashboard review), `owner_payments` (payments, proposal cards and browser review) and the integrating Codex session (routing, Dashboard, owner records, connected assistant and regression checks).

## Connected regression evidence

Each run used a built Portal, synthetic identities, authenticated membership reads, loopback HTTP, a disposable PostgreSQL 18.6 database with 177 migrations and an external network denial guard. The payments used test providers. Run each script with `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/waveN-acceptance.mts /path/to/playwright-core/index.mjs` for N equal to 2, 3 or 8. On this Windows run, Chromium used the installed Chrome channel.

| Script | Observed behavior |
| --- | --- |
| Wave 2 · 22 checks | Saved profile matches API and SQL after reload and sign-in. Stale saves, lost acknowledgements, unauthorized writes, connection revocation and recovery behave as expected. |
| Wave 3 · 20 checks | Detailing package and bay, three rental vehicles with maintenance, and six tour and rental offering models reconcile to stored records. A stale tab and a wrong-tenant readback cannot claim a save. |
| Wave 8 · 19 checks | Lead becomes a booking via published test checkout. Verified payment register, cancellation without payment reversal, rescheduling, rental return, tour check-in and owner access boundaries. The test finished with eight bookings, eight customers, eight payments, eight attempts and zero refunds. |

These runs exercised Settings, inventory and owner operations during integration. Separate assistant fixture tests check a cross-tab decision, lost sends, history pagination, receipt routing and draft isolation. The operator uses the existing runtime client. No live model was activated.

## Release boundary

The browser audit passed 43 distinct internal navigation destinations and the 100 layout combinations in the local build. Separate desktop and mobile fixture runs passed 68 assistant scenarios and four payment flows. These tests do not verify a hosted owner sign-in, live service credentials, actual message delivery, real money, a production database or a Base44 deployment. Require exact-candidate CI and review before promotion. Keep the connected API and demo storage isolated.
