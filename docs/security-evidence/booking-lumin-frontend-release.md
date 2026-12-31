# Frontend release security evidence — 31 December 2026

Release PR #391 targets protected main. It must preserve all history and receive the required independent review. Neither a green UI build nor an ancestry archive proves the security of deployed software. This record documents observed focused regression evidence and the explicit CI gate, not a claim of comprehensive vulnerability scanning.

## Observed evidence

Source 0709a2263daa88b94339f06645fdfd38e18b6029, GitHub Actions run 53018667921 (https://github.com/ailuminagency-work/booking-lumin-checkout/actions/runs/53018667921). The verification job failed one separate assistant guide assertion, but its log shows the following individual completed test files passed:

| Security-sensitive boundary | Test file | Passed |
| --- | --- | ---: |
| V9 route/origin and context replacement; no production fallback | checkout App.journey-fields.test.tsx | 17 |
| Host startup cancellation; no stale render or automatic retry | checkout HostedFlow.startup.test.tsx | 3 |
| Pinned prices, sensitive answer retention, scoped writes, hold expiry, no payment replay, unknown payment readback | checkout HostedJourneyCustomerFieldFlow.test.tsx | 79 |
| OAuth state/verifier, rejected callback, safe membership read | portal ConnectedPortal.oauth.test.tsx | 16 |
| Owner record scoping and explicit document access | portal OwnerOperationsPage.test.tsx | 25 |
| Per-tenant filter memory, no persistent personal search | portal OperationBookings.clear.test.tsx | 3 |
| Test invoice confirmation, context invalidation, verified amounts and print lifecycle | portal ConnectedBookingTestInvoice.test.tsx | 7 |

Total: 150 targeted tests observed green, not a green overall verification job. The same run passed the PostgreSQL migration/RLS attack suite, exact-head Detailing browser acceptance, edge typecheck, and PostgreSQL-backed HTTP journeys. The assistant guide assertion was reconciled at f9b53c102151d0fcf068a7d22401b88f67e1425f; it does not change checkout, portal, database or payment execution. The PR's Aruba charter and Island Stays disposable acceptance jobs also passed at that head: runs 53026624113 and 53026624002.

## Enforced evidence on subsequent commits

CI now runs these seven security-relevant test files in a dedicated fail-fast step before the full monorepo tests. The full typecheck, test, build, database RLS/security, browser and contamination checks remain required. Every exact-head result must be inspected; this document is not a substitute for running them. Existing production payment and deployment safeguards are unchanged. No real payment, new hosted business, customer data or live database is used by these focused tests.

The production release is not authorized by this source consolidation. End-to-end new-account OAuth/onboarding, exact hosted revision alignment, independent recovery drill and payment-provider testing remain separate staging/operational gates.
