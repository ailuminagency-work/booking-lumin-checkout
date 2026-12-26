# Portal entry, analytics and processor setup

## Owner workflows

| Surface | Action and authority | Failure or recovery |
| --- | --- | --- |
| Entry | The layered mark follows actual module, sign-in and data loading. Reduced motion keeps the mark still. | Slow startup exposes Reload. No authentication or business write is automatically repeated. |
| Base44 editor | The designated HTTPS preview runs the same connected Portal. Email login loads verified memberships. Google sign-in opens the registered Railway Portal in a new tab with no forwarded parameters or session. | Retired bookmarks go to sign-in, Services or Booking Form. Browser drafts remain untouched. The editor has no session-resume server, so reload requires sign-in. |
| Home and Analytics | Periods, status and offering bars use the owner snapshot. Open details or drill into the underlying bookings. | Show missing counts and mixed currency explicitly. Booked value is distinct from payments collected. |
| Payments | Add payment processor opens the same owner settings as Settings → Payments. Server actions control availability. | No external connection on unsupported platforms. A failed or stale request requires readback. |
| Merchant setup | Owner starts a single-use handoff. The provider verifies the merchant. The server records the verified account against the scoped handoff. The SDK checks a second read before following a link or reporting completion. | Return parameters never establish account status. Return to Settings → Payments and refresh. An expired or lost link can be restarted. Stripe reuses the original merchant. |

## Operational boundary

The imported Base44 branch starts in Checkout (3000) or the Business Portal tab (3001).
Both use the exact preview origins in `base44-staging.ts`. Customer booking and payment-return routes
remain in Checkout. The browser-public staging configuration has no pinned business.
The staging API at migration 0140 supports the connected catalog and Booking Form.
Only the two verified development previews use Railway staging Checkout when
the imported branch has no Checkout setting. An invalid explicit setting blocks
publication. Verify the Build tab and service selector after the loading heading.
The newer inventory and Journey authoring flags stay off until their server is deployed.
If the preview address changes, verify the new branch URL, replace its exact entry in
the staging owner allowlist and the matching development configuration and rerun
`Base44Portal.test.tsx` and `editor-entry.test.ts`. Never allow the entire preview domain.

This is sandbox onboarding. It does not select a charge provider, move funds, initiate refunds or modify the confirmation allowlist. The production environment does not mount this API. The owner processor API uses the existing handoff and merchant ledgers and requires owner membership before and after provider I/O. An unrecognized existing binding is read-only. Verification times refer to stored observations and a stale observation requires another check.

The staging owner route requires the existing operating settings switch. Server setup requires an HTTPS `BOOKING_LUMIN_PROCESSOR_RETURN_ORIGIN` in the exact owner origin list. Without a valid return origin there are no authorization actions. Only configured providers already allowed by the database can start. No secrets are put in browser configuration.

- Stripe Connect uses an explicitly supplied test key and country. The platform must support Standard account links. A registration from a different workflow is never assumed to belong to this setup.
- PayPal uses a sandbox partner registration, attribution ID, explicit sharing choice, an opaque tracking reference and verified merchant account and payment scope. No refund capability is requested. A verified PayPal account here does not attest bank payouts. The repository does not enable `paypal_sandbox` as a confirmable provider on deployed databases. Only the disposable browser fixture registers that label. Treat payment eligibility as a separate review.
- Airwallex, Mercado Pago and Mollie are unavailable until their adapters and registrations exist. They have no Connect action.
- The separate test merchant diagnostic is explicitly enabled in the synthetic acceptance harness. It is excluded from normal settings.

## Regression checks

- `scripts/test-processor-connections.mts` exercises real disposable PostgreSQL writes, stale actions, competing starts, incomplete onboarding, wrong accounts, network failure, restarts and readback. Run it with `node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/test-processor-connections.mts`.
- `scripts/wave2-acceptance.mts` uses built Portal, browser navigation, isolated identity, actual owner HTTP routes and independent SQL queries. Only synthetic provider responses and exact handoff navigation targets are intercepted.
- `paymentProcessors.test.ts` checks the SDK, URL restrictions and auth generation. `PaymentProcessors.test.tsx` covers consent, duplicate prevention, stale results and authorization. `PortalStart.test.tsx` and `JourneyEditorPreview.test.tsx` protect the initial and unconfigured experiences.

## References

The provider search and activation pattern follows [Shopify payment settings](https://help.shopify.com/en/manual/payments/additional-payment-methods/activate-payment-methods). The charts use the [Shopify analytics overview](https://help.shopify.com/en/manual/reports-and-analytics/shopify-reports/overview-dashboard/using-the-overview-dashboard) pattern of opening the records behind each visual. Secondary explanations are deferred so primary actions stay visible, following [Carbon's menu guidance](https://www.carbondesignsystem.com/building-blocks/core/components/menu-buttons/guidelines). Processor navigation and verification follow [Stripe hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding) and [PayPal onboarding before payment](https://developer.paypal.com/platforms/seller-onboarding/before-payment/).
