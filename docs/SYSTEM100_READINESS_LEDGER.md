# System 100 functional readiness ledger

Updated 2026-12-03. Functional readiness and later live-business certification are separate gates. The figures marked `~` below are the user's starting estimates, **not independently certified current scores**. No subsystem was rescored from this batch. A green source test or CI run alone never yields 100.

| Subsystem | Current score | Target | Missing behaviors | Scenarios passing | Scenarios failing | Blockers | Integration status | Review status |
|---|---:|---:|---|---|---|---|---|---|
| Operational Database Authority | ~94 provisional | 100 | System-wide scenario audit | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Booking Runtime Engine | ~92 provisional | 100 | System-wide scenario audit | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Availability / Resources | ~94 provisional | 100 | System-wide scenario audit | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Tenant Isolation | ~92 provisional | 100 | Cross-interface attack matrix | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Payment Authority | ~90 provisional | 100 | Failure/replay matrix | Not reassessed | Not reassessed | Real money out of scope | Existing staging baseline | Not reassessed |
| Provider Architecture | ~85 provisional | 100 | Provider failure and recovery | Not reassessed | Not reassessed | Real providers out of scope | Existing staging baseline | Not reassessed |
| Business Blueprint | ~40 provisional | 100 | Owner-approved canonical business facts | Not assessed | Not assessed | Import/review dependency | Not integrated | Pending |
| Journey Blueprint | ~70 provisional | 100 | Machine-readable journey completeness | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Runtime SDK | ~82 provisional | 100 | Cross-builder contract scenarios | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| AI Website Discovery | ~15 provisional, unchanged | 100 | Fetch/extract, owner review, staging persistence, reconciliation | Draft intake, API shape and local SQL attack tests | No hosted import; no owner decision | Exact CI and active staging migration-chain reconciliation pending | Contract/API/SQL on draft PR #304 only | Intake/API/SQL independently reviewed |
| AI Onboarding Loop | ~15–20 provisional | 100 | Structured clarification and owner answer loop | Not assessed | Not assessed | Import/Blueprint dependency | Not integrated | Pending |
| AI Implementation Contract | ~30 provisional | 100 | Published machine-readable authority boundary | Not assessed | Not assessed | Blueprint dependency | Not integrated | Pending |
| MCP | ~15–20 provisional | 100 | Scoped domain operations | Not assessed | Not assessed | Auth/Blueprint dependency | Not integrated | Pending |
| CLI | ~30 provisional | 100 | Supported-scope command acceptance | Not assessed | Not assessed | MCP/API dependency | Not integrated | Pending |
| Journey Validator | ~20 provisional | 100 | Positive/negative contract matrix | Not assessed | Not assessed | Journey Blueprint dependency | Not integrated | Pending |
| Journey Health | ~20 provisional | 100 | Runtime validation and recovery | Not assessed | Not assessed | Validator dependency | Not integrated | Pending |
| Portal Functional Surface | ~85 provisional | 100 | Full control/data reconciliation | Bounded simple/V6 install-link source tests | V5 and journey links still hard-code Netlify | Railway deploy/browser proof and further origin repair | Simple/V6 repair integrated in candidate, not deployed | Bounded repair independently reviewed; wider P1 open |
| Frontend Functional Integrity | Unscored | 100 | Real browser, DB-backed controls and state | Bounded simple/V6 install-link source tests | V5 and journey links still hard-code Netlify | Railway deploy/browser proof and wider control audit | Bounded repair in candidate, not deployed | Wider P1 open |
| Visual / Data Integrity | Unscored | 100 | Audit every visible metric, status, and data source | Not assessed | Not assessed | Browser and data reconciliation needed | Not certified | Pending |
| Dashboard Data Accuracy | Unscored | 100 | Reconcile filters, counts, money and time ranges | Not assessed | Not assessed | Connected fixtures and browser tests needed | Not certified | Pending |
| Graph / Chart Accuracy | Unscored | 100 | Reconcile series, timezone, currency and empty states | Not assessed | Not assessed | Connected fixtures and browser tests needed | Not certified | Pending |
| Navigation | Unscored | 100 | Direct routes, refresh, back/forward, auth and tenant change | Not assessed | Not assessed | Browser matrix needed | Not certified | Pending |
| Forms / Controls | Unscored | 100 | Inventory every visible action and server result | Not assessed | Not assessed | Browser and persistence matrix needed | Not certified | Pending |
| Responsive Layout | Unscored | 100 | 320–1920px, zoom, large text, long data | Not assessed | Not assessed | Browser viewport matrix needed | Not certified | Pending |
| Design System Consistency | Unscored | 100 | Shared primitives and page comparison | Not assessed | Not assessed | Screenshot audit needed | Not certified | Pending |
| Accessibility Baseline | Unscored | 100 | Keyboard, focus, semantics, errors, reduced motion | Not assessed | Not assessed | Browser accessibility matrix needed | Not certified | Pending |
| Third-Party Connection UX | Unscored | 100 supported scope | Auth lifecycle, cancellation, replay, wrong tenant | Not assessed | Not assessed | Safe provider tests needed | Not certified | Pending |
| Customer Runtime UX | Unscored | 100 | Browser flow through public runtime and authoritative DB | Not assessed | Not assessed | Independent website scenario needed | Not certified | Pending |
| Portal UX | Unscored | 100 | Owner control, loading, empty and error state audit | Bounded install-link tests | V5 and journey links still hard-code Netlify | Browser matrix and remaining origin repair | Not certified | Wider P1 open |
| Browser Scenario Coverage | Unscored | 100 | Fresh/partial/active/high-volume/error/slow/session matrix | Not assessed | Not assessed | Browser matrix needed | Not certified | Pending |
| Health Indicator Accuracy | Unscored | 100 | Prove every status from measured authoritative state | Not assessed | Not assessed | Connected provider/runtime tests needed | Not certified | Pending |
| Invoices / Documents | ~40–50 provisional | 100 supported scope | Financial presentation/recovery matrix | Not assessed | Not assessed | None claimed | Not reassessed | Pending |
| Notifications | ~65–70 provisional | 100 logical behavior | Retry/dedup/failure matrix | Not reassessed | Not reassessed | Live delivery out of scope | Existing staging mock | Not reassessed |
| Versioning / Rollback | Unscored | 100 | Cross-version recovery matrix | Not reassessed | Not reassessed | None claimed | Existing staging baseline | Not reassessed |
| Failure Recovery | Unscored | 100 | Outage and partial-success rehearsal | Not assessed | Not assessed | None claimed | Not certified | Pending |
| Scenario Coverage | Unscored | 100 | Universal scenario matrix | Not assessed | Not assessed | None claimed | Not certified | Pending |
| AI Variability Handling | Unscored | 100 | Contradictory/ambiguous/hostile input matrix | Draft intake cases pass | No end-to-end AI loop | Owner review dependency | Contract only | Intake reviewed |
| Unsupported Capability Handling | Unscored | 100 | Negotiation and safe refusal | Draft unknown type case passes | No connected negotiation | Onboarding/MCP dependency | Contract only | Intake reviewed |
| Security / Authority | Unscored | 100 | Full cross-interface adversarial review | Draft rejects authority fields; local SQL owner/tenant attacks pass | Hosted boundary untested | Exact CI and hosted checks pending | API flag off by default; SQL integrated in candidate | Intake/API/SQL independently reviewed |
| Cross-Vertical Generalization | Unscored | 100 | Domain scenario library | Not assessed | Not assessed | Blueprint dependency | Not certified | Pending |
| Integration / Canonical Candidate | Unscored | 100 | Exact candidate integration and hosted verification | Contract/API prior exact CI passed; SQL/UI integrated locally | Combined candidate CI and hosted verification pending | Railway Portal source and staging DB are ahead of candidate base | `system100/candidate`, draft PR #304 | Release gate pending |

## Current bounded evidence

- Candidate base: `phase-a/staging-operationalization` at `6206276d60477c1c93c19234d380d774288c84bf`. Protected `main` and draft PR #97 remain outside this candidate.
- Railway Portal currently deploys `fix/calculator-ui-hosted-oauth` at `40bbf03b6ec205a06dd6e8923f11890024641065`, which includes migrations `0099`–`0139` absent from the candidate base. The isolated Booking Lumin staging database already lists migrations through `0103`, including `0099_migration_attestation`. To avoid a conflicting 0099 identifier, the import migration is named `0140_business_import_drafts.sql`. Do not deploy this older candidate over the current Portal or apply 0140 before reconciling the migration chain.
- `d29f684ba594276cde5b3d0617d1dbabf79118cd`: strict pending-only website fact intake. Contracts 515/515, workspace typecheck, independent adversarial re-review. Exact GitHub CI run `47186367815` passed all jobs.
- `5c998bfa6ee45ecf36b7edeb46f730d81847d7c9`: owner-authenticated API transport, default-closed capability and import-only bounded body size. Focused HTTP 19/19, API typecheck, independent API review accepted. Exact GitHub CI run `47188272763` passed all jobs. A concurrent local full API run timed out in two unrelated files; isolated rerun of those files passed 23/23.
- `0e55509`: canonical HTTPS/IDN/trailing-dot import URLs; rejects empty fragments, port zero, localhost subdomains and IP literals. Focused contract 8/8 and typecheck passed; independent parity review accepted.
- SQL builder `521d8b8`, integrated as `d0688d8` then renumbered to `0140` after the active staging migration collision was found: private forced-RLS pending evidence, active owner/tenant RPCs, exact replay. Independent reviewer replayed all 97 candidate migrations on disposable PostgreSQL, passed `business_import_draft_tests.sql`, malformed-number probes and a real two-session identical-key race (one row, same receipt); changed replay returned conflict. No staging migration yet.
- Portal builder `11b6b8c` + `e0e06b4`, integrated as `5d41fb9` + `12896fb`: new simple/V6 install links require exact Railway Checkout origin; historical links require original-origin proof. Independent source review accepted, 268 focused tests and typecheck passed. Wider V5/journey/QR paths remain P1, and no hosted browser verification is claimed.
- On the integrated candidate, the import contract tests passed 8/8, owner API HTTP tests passed 19/19, six focused Portal suites passed 268/268, workspace typecheck passed, and the Railway-configured Portal staging build transformed 240 modules. The database suite is registered in CI; exact CI is pending this candidate push.
- No import migration has been applied to any hosted database; no System 100 code has been deployed. No website fetch, owner acceptance, catalog promotion or live-business certification is claimed. Integrated CI for this combined candidate is pending.

## Next executable gates

1. Run affected integrated tests and exact-candidate CI, including the registered `business_import_draft_tests.sql` suite.
2. Reconcile the current Railway Portal source and isolated staging database migrations `0099`–`0139` with the canonical candidate before any deploy or database apply. Then apply `0140` only to isolated Booking Lumin staging after exact CI and verify owner save/read/replay over hosted API before enabling the capability. The flag remains closed until this gate passes.
3. Finish V5/journey/QR origin repair, verify actual Railway build origin and owner install links in a browser. Keep historical links unavailable when their original origin cannot be proven.
