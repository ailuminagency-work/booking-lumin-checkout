# Portal entry, analytics and processor setup

## Owner workflows

| Surface | Action and authority | Failure or recovery |
| --- | --- | --- |
| Entry | The layered mark follows actual module, sign-in and data loading. Reduced motion keeps the mark still. | Slow startup exposes Reload. No authentication or business write is automatically repeated. |
| Base44 editor | Select **Open business portal** in the embedded preview. A standalone preview opens the [signed-in staging Portal](https://booking-lumin-portal-staging.netlify.app/) directly. Start email or Google sign-in there. | Only approved owner paths carry over. Query parameters, fragments, draft IDs and credentials stay behind. The editor leaves existing browser drafts untouched. |
| Home and Analytics | Periods, status and offering bars use the owner snapshot. Open details or drill into the underlying bookings. | Show missing counts and mixed currency explicitly. Booked value is distinct from payments collected. |
| Payments | Add payment processor opens the same owner settings as Settings → Payments. Server actions control availability. | No external connection on unsupported platforms. A failed or stale request requires readback. |
| Merchant setup | Owner starts a single-use handoff. The provider verifies the merchant. The server records the verified account against the scoped handoff. The SDK checks a second read before following a link or reporting completion. | Return parameters never establish account status. Return to Settings → Payments and refresh. An expired or lost link can be restarted. Stripe reuses the original merchant. |

## Operational boundary

The Base44 Checkout (3000) and Business Portal (3001) tabs use the exact preview
origins in `base44-staging.ts`. If either changes, verify its replacement and rerun
`Base44Portal.test.tsx` and `editor-entry.test.ts`. Keep the list exact.

Verify that Google sign-in starts on the Netlify Portal and returns to its root path.
The sign-in verifier stays on the initiating site. Before retiring the previous
Railway Portal, let pending sign-ins and processor returns finish there. If a
sign-in expires, start again on the Netlify Portal. Never forward an authorization
code or a session between hosts. Check sign-in, reload and sign-out separately.
The staging observability probe checks anonymous API access from the Netlify
origin. It cannot establish a successful owner sign-in or provider connection.

Customer booking links and payment returns stay on their original Checkout
origin. Preserve the Railway Checkout setting for new staging publications and
the receipt origin for existing installations. An invalid explicit setting blocks
publication. Check the Booking Form service selector after signing in. Keep
inventory and Journey authoring gated until their server capabilities are verified.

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
