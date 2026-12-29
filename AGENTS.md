# Booking Lumin development instructions

Before editing, read [the frontend contract](FRONTEND_CONTRACT.md), [workspace decisions](docs/WORKSPACE_FEATURES.md) and [the application registry](docs/PORTAL_REGISTRY.md). This applies to Codex, Base44, Cursor, Claude Code and manual changes.

1. Fetch and compare the actual checked-out revision to the reviewed source. During consolidation use PR #362 on `base44/frontend-system100`. After approved cutover use the accepted release on main. Stop on divergence, preserve dirty work and reconcile individual changes. Never reset another workspace or import a whole historical interface.
2. Find the existing operation, permission checks, data owner and tests. Extend that implementation. Record new routes, aliases, dependencies and removal evidence in the contract and registry in the same change. Preserve the separate customer and internal administration boundaries.
3. Run `node scripts/portal-registry.mjs` after route or component edits. Run `node scripts/portal-registry.mjs --check`, affected project tests, type checks and the contract's release checks. Report unverified paths. Do not count screenshots, demo fixtures or a successful build as connected verification.
4. Do not enable live money movement, create infrastructure, replace authentication, alter production or discard recovery references during synchronization. Changes to these boundaries require specific owner authorization.
