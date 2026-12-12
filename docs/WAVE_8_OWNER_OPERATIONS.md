# Wave 8 · Owner operations and fulfillment

**Functional scope** — Paid website reservations on the Wave 7 transaction path, synthetic businesses and the test provider. The starting commit is `aa8aa7e8aa198c94b200ff7413cf4d0689dec40f`. Production, remote CI and deployment are separate gates. No Wave 9 work is included.

## Entering the workspace

An authenticated business owner opens **Bookings** in the connected Portal. Search by reference, customer, offering, resource, location or payment state. Filter by business-local date, booking state or offering. Sort by earliest, latest or customer. Open the reference for the schedule, allocation, quoted items, answers, payment, Journey, notes and activity. Follow the customer, lead and calendar links for related records. **Earlier bookings** retains the previous connected reader. A legacy booking stays on its existing detail surface.

The staging API requires `BOOKING_LUMIN_ENV=staging`, `BOOKING_LUMIN_OWNER_INVENTORY=1`, `BOOKING_LUMIN_OWNER_CALENDAR=1` and `BOOKING_LUMIN_OWNER_OPERATIONS=1`. The Portal requires the existing connected staging API, operating settings, inventory and calendar flags plus `VITE_OWNER_OPERATIONS_STAGING=true` and business owner membership. Website checkout retains its own publication, origin and runtime gates. Enabling a Portal flag grants no permissions.

## Operating contracts

| Object and state | Owner event and guard | Domain action and resulting state | What owners and guests see | Audit and recovery |
|---|---|---|---|---|
| Bookings, leads and customers | Open, refresh, follow a link or load a direct route with current membership | Read current records for the selected tenant. Filters affect only presentation. | Portal shows authoritative records, empty states or a retry. Guest data is unchanged. | Expired sessions require sign-in. A failed read never shows a successful save. |
| Future confirmed reservation | Preview a date and choose a server option. Confirm against the same revision. | Reuse Journey configuration, pricing and the full calendar interval. Lock and transfer the allocation atomically. Preserve the original quote. | Calendar, detail and refreshed guest confirmation show the new time and assigned resource. | Store previous and next assignments, owner and revision. Re-read after a conflict. A failed transfer retains the previous claim. |
| Future rental | Extend before pickup within rental limits, on the same unit | Validate the entire interval including turnaround. Commit an identical-price extension only. | A clash, changed price or additional amount due prevents the change and leaves the existing paid term intact. | Same atomic change history as a move. No automatic charge or settlement change. |
| Unstarted booking | Confirm cancellation with an optional reason. A blocked handover can be resolved after its window begins. | Cancel and release the allocation and applicable capacity in one transaction. | Calendar, customer record and guest receipt reflect the cancellation. Payment remains succeeded. | Audit cancellation. A stale tab must reload. No refund is initiated. |
| Confirmed service job | Dispatch for mobile service or record arrival. Start and complete only from an eligible phase. | Progress through dispatched or arrived, in service and completed. | Completed jobs appear in customer history and Calendar. The guest can read the completed state. | Activity records each transition. A lost acknowledgement is reconciled by receipt. |
| Private or shared departure | Check in the party, then complete | Use the published mode and actual assigned unit. Retain guest count and payment snapshot. | Owner sees the party and vessel. The original guest sees completion after reload. | An overdue rental on the same unit prevents a second handover, including across booking modes. |
| Vehicle awaiting pickup | Record time, starting reading, optional maintenance threshold and note | Validate the service window, vehicle, previous odometer and carried threshold. Enter in use. | Owner sees the current vehicle and any later booking that could obstruct return. | Reject a lower reading or changed threshold. Resolve a conflicting later booking explicitly. |
| In-use vehicle | Confirm time and ending odometer | Record trip distance, lifetime reading, actual turnaround and maintenance. Complete the booking and increment inventory revision. | Owner sees the returned vehicle and maintenance warning. Calendar and availability honor occupation and maintenance. | Conflicting handover or inventory update rolls back the entire operation. A later hire inherits the existing threshold. |
| Unmetered rental | Check in, then complete | Keep the resource occupied through actual completion plus the required buffer. | Calendar prevents reuse of overdue equipment. | A delayed return cannot silently overwrite another reservation. |
| Booking note | Add a nonempty internal note | Persist the note with the actor and revision. | Owner activity updates. The guest receives no private note. | A repeated command cannot add a second note. Notes do not enqueue guest events. |
| Lead | Enter contact, offering and optional requested date and notes. Mark contacted or close. | Create a lead, then apply revision-checked changes. | Leads survive refresh. No reservation or charge is created. | Reject invalid contacts or inactive offerings. Retry reads the existing receipt. |
| Lead with a bookable offering | Open the installed website, complete checkout, refresh and explicitly link the matching confirmed reservation | Check tenant, offering and customer match. Store the existing customer and booking IDs. | Lead, customer and booking cross-link. Payment processing alone never offers conversion. | Stale or mismatched links cannot overwrite a conversion. |
| Customer | Find and open a contact or follow the booking link | Read prior and current bookings in business time, relevant answers and associated leads. | Owner can follow the reference to the payment record and historical details. | Earlier records retain their original permissions. No invented lifetime value or document links. |

The API uses `GET /api/owner-operations`, `POST /api/owner-operations/preview` and `POST /api/owner-operations`. Every change has a mutation identity, a digest of its validated content and an owner-scoped receipt. Writes to existing objects check a revision. The client requires a separate read with the expected receipt and matching object before displaying **Saved and verified**. A lost response triggers a read. An unresolved result requires reloading current records. Reusing a key for changed input fails. Database changes, activity and applicable lifecycle events commit together. A moved, extended, completed, returned or cancelled booking queues a `booking.changed` event. Delivery and reminder changes remain outside this wave.

## Limits of this contract

- This V1 uses published checkout for new reservations, including leads. There is no owner-only shortcut around quote, availability, payment or confirmation.
- Eligible replacement resources come from a reschedule preview. There is no arbitrary crew override. Shared dispatch, arrival and completion primitives are available for supported service modes. The integrated browser stories cover Detailing, Rental, private charter and shared departure.
- Group members cannot be individually moved, extended or cancelled. Price-changing extensions, in-use extensions, automatic refunds, payment collection by the owner, fuel tracking and separate document creation are outside this version.
- Vehicle readings follow the existing kilometer-based inventory. An actual return that would collide with the next assignment requires resolving that booking before retrying. Maintenance blocks new eligibility.
- The lead workflow opens the website already linked to the offering. The owner explicitly selects the resulting booking. No lead data is sent in a website link.

## Regression protection

Run from the repository root with Node 20, installed workspace dependencies, local PostgreSQL tools, Chromium and the pinned Playwright fixture used in `.github/workflows/ci.yml`. The loopback test harness replays migrations through `0173_owner_operations_attestation.sql` in a disposable database. Timed fulfillment tests move a paid fixture into its operating window only in that database.

```sh
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-storage.mts
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-mixed.mts
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-operations.mts
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/wave8-acceptance.mts "$fixture/node_modules/playwright-core/index.mjs"
```

The first two suites exercise storage, race and recovery behavior. The operations suite verifies receipts, concurrent revisions, outbox, customer history, same-time vehicle replacement, payment preservation and consecutive rentals. The browser suite uses built Portal and Checkout, the published website module, HTTP, test payments and independent SQL readback. Wave 7 additionally exercises the guest's updated receipt after a move and cancellation. Keep the preceding wave suites in the same CI job.

### Ownership and review

- `/root` integrated the domain contracts, API, client, read models, guest receipts, lifecycle events, attestation and cross-feature checks.
- `/root/operations_portal` built and tested the connected Portal interaction and recovery states.
- `/root/operations_storage` implemented fulfillment persistence and the mixed-use and storage regressions.
- `/root/operations_browser` built the browser, installed website and reconciliation tests.
- `/root/operations_review` and `/root/operations_governor` independently reviewed the implementation and evidence. Earlier findings prompted changes to overdue handovers, eligibility across modes, maintenance carry-forward, mixed histories and the new-lead checkout test. Both cleared the bounded V1 scope. Their read-only reviews did not independently run a remote deployment.
