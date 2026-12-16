# Night Ledger island stays

A runnable Booking Lumin vacation-rental reference with one, two or three consecutive island stays in one itinerary. All properties, rates, guest accounts and payments are synthetic. Island transport is outside the itinerary. Browser access stays on the loopback interface.

## Run

Install the repository's locked npm dependencies and PostgreSQL 16 or newer with pgcrypto. Set `ISLAND_PG_BIN` to the PostgreSQL binary directory if necessary. Windows defaults to the Scoop PostgreSQL installation. Run from the repository root.

```powershell
./examples/island-stays/start.ps1
```

On other systems run `node --import tsx examples/island-stays/server.mjs` as a regular user. Open [Island Stays](http://127.0.0.1:4197/). The first launch creates a dedicated password-protected PostgreSQL cluster on port 55439, replays the repository schema, and seeds three homes. Runtime files are private to the local user under `~/.booking-lumin-local/island-stays-v1`. Keep this folder when restarting. No production connection string is read. A separate test instance uses HTTP port 4198 and a different database.

Guests see their browser session's held and confirmed trips. The ten-minute hold covers every requested stay or none. The server prices each leg with the shared rental pricing engine. The existing resource reservation and payment confirmation functions allocate and consume each home. One simulated payment per stay is recorded in the same transaction as the other stays in the itinerary. The trip receipt groups those amounts and references.

Open `owner-4197.html` in the private runtime folder to see confirmed reservations from guest sessions. This desktop shortcut grants access to the local sample owner's ledger. Keep it private. Restarting the web process rotates this grant. The hosted Portal's OAuth sign-in and a live merchant connection are separate deployment work.

## Verify

Start the test instance in another terminal with `node --import tsx examples/island-stays/server.mjs --test`. Then run the following against the dedicated test database.

```sh
node --import tsx examples/island-stays/acceptance.mjs
python examples/island-stays/browser-check.py /path/to/test-output
```

The browser test requires Python Playwright and its Chromium build. The two suites cover browser checkout and owner readback, hold conflicts, partial failure, idempotent confirmation, expiry, and authoritative payment and reservation reconciliation. The images illustrate fictional properties.
