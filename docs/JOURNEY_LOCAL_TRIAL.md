# Try a Shared Sunset Tour booking

This trial runs a separate website, the built booking widget and the booking API on your computer. A fresh PostgreSQL database stores the reservation until you close the test browser. Use fictional contact information. The two cards use Booking Lumin’s local payment simulator. No bank, hosted gateway, Stripe or PayPal sandbox is contacted, and no email or SMS is delivered.

## Before you start

- Work in the repository root as a regular user with a writable temporary directory. Use a clean shell without `DATABASE_URL` or `PG*` overrides and a clean `apps/checkout` without local or production environment files.
- Have the workspace dependencies installed from the lockfile. A fresh checkout needs `npm ci` first. The launcher itself installs nothing.
- Have PostgreSQL server tools `initdb`, `pg_ctl`, `postgres` and `psql` on your PATH, with `pgcrypto` and `btree_gist` available. You do not need a running database.
- Have `playwright-core` and its matching Chromium browser installed. Use the **full Chromium** installation for the interactive window and the matching headless shell for automated checks. Run the interactive command from a graphical desktop.

The automated trial was verified on Linux with Node 22.23.5, npm 10.9.9, PostgreSQL 16.16 and playwright-core 1.65.2. The Windows examples and interactive desktop window were not independently tested.

## Try your own photos and calendar

Run `npm run journey:try -- --designer` to start with the actual booking editor. If Playwright is installed outside the repository, use the paths below and append `--designer` after the driver path. To skip the editor and start with a month calendar, omit `--designer`.

1. Wait for the owner portal to sign into the disposable business. The launcher verifies the website preview and opens **Website & installation → Photos & calendar** for Shared Sunset Tour.
2. Choose **Date field**, **Month** or **Week**. Choose **Add photos** for up to four public JPG, PNG or WebP files, each up to 8 MB and 40 megapixels. Enter descriptions and select **Make cover** if needed.
3. Choose **Apply design** after a change. Use **Undo changes** to return to the previously applied design. Do not switch offerings or change the test website during the trial.
4. Scroll to **Staging test booking** and click **Download test booking HTML**. In this local trial the launcher consumes the export, opens it on the separate test website and removes the temporary download. Use the booking steps below. The preview HTML does not start checkout.
5. The test browser has a temporary profile. Closing the trial discards this design. In a persistent owner browser the design stays in local browser storage per business and offering. It is embedded in the installation code. A design change requires replacing that code. Shared storage and automatic website updates are unavailable.

The trial uses a temporary account and a local database. The portal’s approved checkout hostname is intercepted inside the trial browser and served from the local build. No remote deployment is required. Never paste a trial snippet on a public site.

## Launch the booking window

If the repository can resolve `playwright-core` and Chromium is in its standard cache, run `npm run journey:try`. Otherwise, use the examples below. Replace the sample paths with your installed locations. Omit the browser cache variable if you use the default location.

**Windows PowerShell**

```powershell
$env:Path = "C:\Program Files\PostgreSQL\16\bin;$env:Path"
$env:PLAYWRIGHT_BROWSERS_PATH = "C:\lumin-tools\browsers"
$driver = "C:\lumin-tools\node_modules\playwright-core\index.mjs"
npm.cmd run journey:try -- "$driver" --designer
```

**Linux**

```bash
export PATH="/usr/lib/postgresql/16/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$HOME/lumin-tools/browsers"
driver="$HOME/lumin-tools/node_modules/playwright-core/index.mjs"
npm run journey:try -- "$driver" --designer
```

Wait for Chromium to open. Use the window the command launches. The `.example.test` address works only inside this isolated browser. The temporary database starts empty and runs the repository migrations before loading sample offerings.

## Make a test booking

1. In the **Shared Sunset Tour** form, select the suggested date on your chosen calendar, four days ahead in Aruba. Use **Next month** if necessary.
2. Enter **6** for **Party size**, select **Snorkeling** and choose **Find sailings**.
3. Choose **5:00 PM** Aruba time on **Sunset cruiser**. Verify **USD 505.00** for six guests at USD 80 each plus one USD 25 add-on. Select **Reserve your places**.
4. Enter **Test Traveler**, **traveler@example.test** and **+12025550106**. For **Group host**, enter **Test Traveler**. This field appears for parties larger than five. Choose **Check your passenger details**.
5. Select **Approved test card** and **Pay with test provider**. Verify the booking reference stays the same after refreshing the page. For a separate failure trial, relaunch and select **Declined test card** instead. A decline should never issue a confirmation.
6. Close the test browser and wait for **Temporary booking database removed.** Each new launch creates a separate trial. No hosted booking or calendar is changed.

## Run without a window

With a locally resolvable driver, use `npm run journey:try -- --self-check`. For a separate driver, reuse the variable from your operating system’s example.

```powershell
npm.cmd run journey:try -- "$driver" --self-check
```

```bash
npm run journey:try -- "$driver" --designer --self-check
```

The headless design check uploads a PNG through the real editor, verifies it decodes on the booking site and performs the approved-card path, reloads after the hold and after confirmation, and reconciles the receipt with the database and the owner booking record. Look for the verification message, database cleanup and exit code zero. This result covers the local trial only.

## Payment verification boundary

In **Booking Journey → Payments**, **Check payment connections** reads the authenticated business snapshot. It does not enroll a merchant, contact a bank or select a checkout gateway. A simulator record is labeled separately. The exported test checkout always uses the simulator.

The Stripe test-mode adapter is server-only. The isolated integration checks a held quote against the business, website, customer session, schedule, capacity, price and expiration, then intercepts the outbound request and forces a transport failure. Run it from a clean shell with the same database tools.

```bash
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/test-sandbox-payment.mts
```

An actual Stripe test card still requires a connected test merchant, a durable binding between the reservation and the payment attempt, browser confirmation and verified webhook reconciliation. A browser success callback must never create a booking by itself. The trial cannot charge via Stripe, PayPal or an Aruba provider. Keep all merchant secrets out of the editor and installed HTML.
