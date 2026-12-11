# Aruba Life private charter test

The Framer test page embeds the guest form. Booking Lumin supplies the quote, enforces a ten-minute hold on the entire vessel and confirms the booking after a simulated payment. The separate Night Ledger owner page reads the saved booking, payment and vessel allocation. Use synthetic guest details.

| Fictional charter | Daily sailing in Aruba | Maximum guests | Whole-vessel rate |
|---|---|---:|---:|
| Sea Glass | 09:00–11:00 | 42 | USD 840 |
| Blue Horizon | 14:00–17:00 | 60 | USD 1,260 |

The catalogue covers the next 30 days. These are test rates with zero deposit and no tax adjustment. The owner-facing reader shows up to 50 recent confirmed test charters.

## Run the acceptance checks

Run `node examples/aruba-catamaran/test-db.mjs` from the repository root. The script starts a disposable loopback PostgreSQL cluster, applies the repository migrations, installs the fixture and exercises both boats, concurrent reservations, duplicate confirmations, receipt integrity, hold expiry and restricted owner access. Set `CHARTER_PG_BIN` if the PostgreSQL tools are outside PATH.

For the hosted browser checks, use Python with Playwright and Chromium. Set `CATAMARAN_TEST_API` to the dedicated staging function, `CATAMARAN_TEST_URL` to the checkout draft alias, `CATAMARAN_HOST_PAGE` to the test Framer origin and `CATAMARAN_TEST_ENTRY_FILE` to the private guest invitation file. Run `python examples/aruba-catamaran/test-pilot.py` once per vessel. Set `CATAMARAN_TEST_VESSEL`, `CATAMARAN_TEST_WIDTH` and `CATAMARAN_TEST_REPORT` for each run. Each run books one synthetic departure. Pass the two resulting report paths, Sea Glass first, to `python examples/aruba-catamaran/test-owner.py` to reconcile displayed records and verify guest access is denied.

## Preview installation

The deployment uses the isolated Booking Lumin staging branch `hqgtjztrsizjrsidtlqt`, a dedicated charter tenant, and the existing `staging_mock` provider. Install `domain.sql` followed by `owner-read.sql` on the verified isolated branch with the staging target setting documented in those files. These example scripts are outside the shared application migration chain.

Set `CATAMARAN_FRAMER_TEST_ORIGIN` to the dedicated Framer test site and run `node examples/aruba-catamaran/build-preview.mjs`. The build writes the web assets and edge function into separate directories under `.test-temp/aruba-catamaran`. Random guest and owner invitations and their launchers stay under the operator's private home directory. Keep these files out of source control. The function verifies guest sessions and owner access independently. Deploy the static assets only to the charter draft alias. Install `FramerCharterTest.tsx` in the Framer test project.

## Hosted acceptance on December 11, 2026

The dedicated Framer test project served version `3ff3d26df`. The charter renderer used Netlify draft deploy `6b1c62f02daca75633b50fd2` and the isolated gateway used version 2. The tests booked four synthetic guests on each December 13 sailing.

| Vessel | Guest viewport | Receipt | Independent database result |
|---|---|---|---|
| Sea Glass | 1280 px | `ALC-775F381570724D38` | 1 succeeded simulated USD 840 payment, 1 consumed vessel reservation |
| Blue Horizon | 390 px | `ALC-2B93FABB003C45EB` | 1 succeeded simulated USD 1,260 payment, 1 consumed vessel reservation |

For each sailing, two independent guests competed, one hold succeeded, a repeat confirmation returned the original receipt, and reload recovered the saved guest booking. The owner ledger matched both receipts after refresh and full reload. A guest session received HTTP 403 for owner access. The guest availability and owner ledger views fit widths of 320, 375, 390, 430, 768 and 1200 CSS pixels. The other five catalogue experiences, live merchant processing and public launch are outside this pilot.
