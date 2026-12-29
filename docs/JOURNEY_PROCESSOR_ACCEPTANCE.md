# Journey and payment acceptance

Review target `base44/frontend-system100`, starting at `fc02bda991d525ffa4e92007ca8c6db6703ea58b`. Functional tests use built apps, synthetic identities, disposable PostgreSQL and intercepted provider transports. They never authorize a real merchant or move funds. No production certification or new Wave freeze.

## Operating contract

| Object and event | Guard and domain effect | Owner and guest readback | Recovery |
|---|---|---|---|
| Draft changes offering configuration | Preserve authored fields. Require explicit repair of incompatible mandatory steps before publishing. | Journey inspector opens processor settings and resumes the same offering for a verified owner. | Recheck current membership after a redirect. Ignore expired, foreign and consumed hints. |
| Processor authorization or refresh | Validate current merchant privileges and PayPal partner consent. Only a server observation can connect the account. | Each provider reports its own health. A refresh of one cannot renew another. | Reconnect or refresh in Payments. Connections alone do not route a checkout. |
| Published site reaches review | Match installation, tenant, current customer requirements, quote, currency, hold, merchant and provider. | A routed site presents one processor. The guest sees only a scoped card element or a validated wallet link. | Missing verification blocks payment. A successful test provider result alone cannot create a receipt. |
| Card or wallet submitted | One database claim per booking and quote excludes the simulator and other processors. Use the same intent or a durable single capture claim. | Verify provider response independently. Commit through the existing confirmation writer, then read the booking and payment again. | Server status checks after a lost response. Review late payment evidence separately. Never retry an uncertain capture or confirm an expired hold. |
| Owner opens the reservation | Read tenant-scoped persisted booking, payment and activity. | The guest sees the committed reference after reload. Later changes preserve the original payment. | Cancellation releases eligible capacity and never initiates a refund. |

## Routing boundary

The isolated environment requires existing staging Journey gates, an approved test installation, migration head 0181, an allowed provider, USD, and a connected merchant verified within 15 minutes. An expired observation requires the owner to refresh status. Provider setup and deployment routing are separate operations. Explicitly pin **one site per test processor**, with distinct IDs. Do not register test providers in production.

* Stripe uses `BOOKING_LUMIN_STRIPE_BOOKING_SITE`, the existing Stripe test tenant/account and server configuration, and `STRIPE_PUBLISHABLE_KEY` restricted to test mode. The host needs permission to load Stripe.js and its hosted Element. No raw card fields are stored in Booking Lumin.
* PayPal uses `BOOKING_LUMIN_PAYPAL_BOOKING_SITE`, `BOOKING_LUMIN_PAYPAL_TENANT_ID`, the server-side sandbox merchant and partner setup, and `BOOKING_LUMIN_PAYPAL_RETURN_URL` set to the exact Checkout origin plus `/journey-paypal/return`. The return tab carries no authority. Booking status stays in the original tab.
* Unrouted test sites retain the existing explicit simulation. No automatic fallback from a pinned site. Airwallex, Mercado Pago and Mollie have no transaction adapter here. A setup listing must never imply payment acceptance.
* The Base44 source mirror does not configure the separate API, apply migrations, publish installations or activate merchants.

## Regression evidence

Run the guarded scripts with `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/<name>.mts`. Browser scripts take the installed Playwright entry point as the final argument. The CI browser job checks the exact review head.

- Settings and Journey browser runs passed 25 and 23 checks respectively. Owner operations passed cancellation, rescheduling, checkout conversion, cross-tenant rejection, receipt persistence and fulfillment.
- Wave 7 passed 23 checks and 220 layout observations locally. Five independent booking stories cover detailing at shop and mobile, rental, private charter and shared departure. Two additional private charter orders use the PayPal transport and the Stripe transport with a simulated browser SDK. Both reconcile browser, owner API and database. No external dependencies were contacted.
- `test-journey-claims` tests exclusive allocation of payment authority. `test-journey-processors` reproduces duplicate submissions, reply loss, provider mix-ups, late settlement, a database interruption and stale status races.
- Builders and test contributors in this review were `authoring`, `customer`, `processor_settings`, `paypal_orders`, `db_settlement`, `wallet_ui`, `wallet_browser`, `stripe_browser` and the root integrator. Independent checks came from `checkout_review`, `flow_governor` and `payments_governor`. Review findings returned to builders. CI and hosted status must be checked independently against the resulting commit.
