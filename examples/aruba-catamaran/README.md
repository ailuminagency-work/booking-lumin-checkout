# Aruba Life private experience tests

The private Framer site offers six Aruba Life experiences. Private Catamaran sells an exclusive test sailing. Booking Lumin supplies the quote, enforces a ten-minute vessel hold and confirms the booking after a simulated payment. Five other services take a guest enquiry. The owner can open it in Night Ledger and mark it reviewed. The guest can reopen the receipt to check its status. Use synthetic guest details.

| Service | Private Framer entry | What completes the test |
|---|---|---|
| Private Catamaran Experiences | [Choose a sailing](https://extended-panther-386338.framer.app/?experience=catamaran) | Confirmed charter, simulated payment and consumed vessel hold |
| Jet Ski Adventures | [Request a ride](https://extended-panther-386338.framer.app/?experience=jet-ski) | Guest request and owner review |
| Coral Private Boat Charter | [Request a charter](https://extended-panther-386338.framer.app/?experience=private-charter) | Guest request and owner review |
| The Bonanza Lounge | [Request a visit](https://extended-panther-386338.framer.app/?experience=the-bonanza-lounge) | Guest request and owner review |
| Party Bus & Group Celebrations | [Request group transport](https://extended-panther-386338.framer.app/?experience=party-bus) | Guest request and owner review |
| Aruba Waterpark Experiences | [Request a waterpark visit](https://extended-panther-386338.framer.app/?experience=waterpark-transport) | Guest request and owner review |

Open the private guest launcher once to enter the test session. Each experience link then carries the choice into the form. An enquiry records the preferred date, party size, synthetic contact and notes. Reviewed means the team has seen the request. Availability, operator acceptance and a final rate still need to be arranged. Rates and inventory below apply only to the private catamaran fixture.

| Fictional charter | Daily sailing in Aruba | Maximum guests | Whole-vessel rate |
|---|---|---:|---:|
| Sea Glass | 09:00–11:00 | 42 | USD 840 |
| Blue Horizon | 14:00–17:00 | 60 | USD 1,260 |

The catalogue covers the next 30 days. These are test rates with zero deposit and no tax adjustment. The owner-facing reader shows up to 50 recent confirmed test charters.

## Run the acceptance checks

Run `node examples/aruba-catamaran/test-db.mjs` from the repository root. The script starts a disposable loopback PostgreSQL cluster, applies the repository migrations, installs the fixture and exercises both boats, concurrent reservations, duplicate confirmations, receipt integrity, hold expiry and restricted owner access. Set `CHARTER_PG_BIN` if the PostgreSQL tools are outside PATH.

For the hosted browser checks, use Python with Playwright and Chromium. Set `CATAMARAN_TEST_API` to the dedicated staging function, `CATAMARAN_TEST_URL` to the checkout draft alias, `CATAMARAN_HOST_PAGE` to the test Framer origin and `CATAMARAN_TEST_ENTRY_FILE` to the private guest invitation file. Run `python examples/aruba-catamaran/test-pilot.py` once per vessel. Set `CATAMARAN_TEST_VESSEL`, `CATAMARAN_TEST_WIDTH` and `CATAMARAN_TEST_REPORT` for each run. Each run books one synthetic departure. Pass the two resulting report paths, Sea Glass first, to `python examples/aruba-catamaran/test-owner.py` to reconcile displayed records and verify guest access is denied.

## Preview installation

Apply `services.sql` after `domain.sql` on the same verified isolated staging branch with the same session guard. The database keeps enquiries separate from bookings and payments. Owner access and guest sessions are distinct. Only the owner can see the guest contact and mark a request reviewed.

Run `python examples/aruba-catamaran/test-services.py` for five guest submissions, owner reviews and fresh receipt reads. Add `--links-only` to check the five Framer service links without submitting any requests. Set `ARUBA_SERVICES_REPORT` to save either result. Run `python examples/aruba-catamaran/test-service-recovery.py` with a local build environment to check an owner data outage and full-page reload after switching services.

The deployment uses the isolated Booking Lumin staging branch `hqgtjztrsizjrsidtlqt`, a dedicated charter tenant, and the existing `staging_mock` provider. Install `domain.sql` followed by `owner-read.sql` on the verified isolated branch with the staging target setting documented in those files. These example scripts are outside the shared application migration chain.

Set `CATAMARAN_FRAMER_TEST_ORIGIN` to the dedicated Framer test site and run `node examples/aruba-catamaran/build-preview.mjs`. The build writes the web assets and edge function into separate directories under `.test-temp/aruba-catamaran`. Random guest and owner invitations and their launchers stay under the operator's private home directory. Keep these files out of source control. The function verifies guest sessions and owner access independently. Deploy the static assets only to the charter draft alias. Install `FramerCharterTest.tsx` in the Framer test project.

## Hosted acceptance on December 11, 2026

The dedicated Framer test project served version `3ff3d26df`. The charter renderer used Netlify draft deploy `6b1c62f02daca75633b50fd2` and the isolated gateway used version 2. The tests booked four synthetic guests on each December 13 sailing.

| Vessel | Guest viewport | Receipt | Independent database result |
|---|---|---|---|
| Sea Glass | 1280 px | `ALC-775F381570724D38` | 1 succeeded simulated USD 840 payment, 1 consumed vessel reservation |
| Blue Horizon | 390 px | `ALC-2B93FABB003C45EB` | 1 succeeded simulated USD 1,260 payment, 1 consumed vessel reservation |

For each sailing, two independent guests competed, one hold succeeded, a repeat confirmation returned the original receipt, and reload recovered the saved guest booking. The owner ledger matched both receipts after refresh and full reload. A guest session received HTTP 403 for owner access. The guest availability and owner ledger views fit widths of 320, 375, 390, 430, 768 and 1200 CSS pixels.

### Photographic guest booking update

The guest page uses three images from Aruba Life's existing site. Its sailing comparison and whole-boat total use the current catalogue response. [Photo sources](public/images/SOURCES.md) identify the original assets. The photographed boats illustrate the experience. The published names, schedules and rates in this pilot are synthetic.

With the same staging API and private bookmark, run `python examples/aruba-catamaran/test-guest-design.py` to check six browser widths, a touch-phone viewport, loaded images, keyboard selection, photo navigation, focus restoration and reduced motion. The Framer page has desktop, tablet and phone breakpoints. Its embed sends the visible part of the frame to the guest page while the gallery is open so the controls stay within reach.

In Framer test version `c248cfa05` and checkout draft `6b1c6b08b291c4e7ef9165d3`, the redesigned page confirmed Sea Glass at USD 840 on desktop (`ALC-974A4B4694034326`) and Blue Horizon at USD 1,260 on a touch-emulated phone (`ALC-01DED71B8EEE4577`). Both bookings reconciled with the private owner ledger after reload.

### Aruba by sea

The hold and confirmation screens use the vessel and amount returned by the booking service. The pennant on the receipt repeats the mark on the guest page. The layout uses a locally served Latin subset of [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque), distributed under the [SIL Open Font License](public/fonts/OFL.txt).

The island edition places the destination illustration above the booking form. The gallery thumbnail follows the selected sailing, while each departure card shows its catalogue photograph, capacity, local time and whole-boat price. Changing the date or guest count updates the available choices immediately. **View sailings** and **Explore sailings** move keyboard focus to the selected departure. Only **Hold this sailing** starts a reservation.

### Six-service hosted verification

On December 11, 2026, the private test project served Framer version `7ae5c86ca`, Netlify draft `6b1c7d238115f763fcdd9277` and isolated gateway version 3. Each of the five service links selected the corresponding form. Five synthetic requests reconciled with five owner reviews and fresh guest receipts. Submitting the same request again returned its original reference. A separate guest could not read another guest’s request.

Sea Glass receipt `ALC-9A5260CFB6754540` and Blue Horizon receipt `ALC-7DE9494B0BD64FE6` each matched one simulated payment and one consumed vessel allocation in the staging database. The public-facing Aruba Life project retains its existing enquiry form.
