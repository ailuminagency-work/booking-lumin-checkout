# Populated staging schema upgrade

This verifier creates a paid Housekeeping booking with a simulated payment against migration 0140, then applies 0141 through 0159 in place. It checks that the full saved rows keep their identities and values, that the new owner-answer and payment-status reads work against the existing booking, and that the resulting application catalog matches an independent fresh replay.

At 0159, the verifier creates a second paid service booking and moves the appointment through the existing owner operation. It applies 0160 to both databases, reconciles the stored move, checks the new owner history read and access boundaries, and compares the resulting catalog again.

Run from a clean committed repository root with Node and the locked workspace dependencies installed.

```sh
node --import ./apps/api/scripts/deny-external-network.mjs --import tsx scripts/ci/staging-schema-upgrade/verify.mts
```

The verifier requires two newly created empty databases on one dedicated disposable PostgreSQL instance. Each run applies migrations and writes synthetic records to its populated fixture. Provide new databases for each rerun.

| Environment variable | Required value |
| --- | --- |
| `UPGRADE_LOCAL_TEST`, `LOCAL_HARNESS`, `FLOW_TEST_DISPOSABLE` | `1` |
| `PGHOST`, `PGUSER`, `PGPORT` | `127.0.0.1`, `postgres`, and the test listener's port |
| `PGDATABASE` | `lumin_housekeeping_upgrade_local_<suffix>` locally, or `lumin_housekeeping_<numeric-tag>_<attempt>` in GitHub Actions |
| `UPGRADE_FRESH_DATABASE` | `lumin_housekeeping_upgrade_fresh_<suffix>` |
| `UPGRADE_DB_DIRECTORY` | Local only. The absolute Postgres data directory under a new `booking-lumin-schema-upgrade-<32 hex characters>/data` directory |
| `HOUSEKEEPING_FIXTURE_CI_DATABASE_HOST` | GitHub Actions only. The disposable Postgres service's verified private `inet_server_addr()`, using its loopback port mapping at 5432 |

The script emits a JSON receipt with the source tree, migration range, synthetic row counts, API checkpoints, and catalog fingerprints at 0159 and 0160. The schema readiness witness covers its own 0151 payment authority contract. The catalog comparison covers table, column, view, sequence, constraint, index, trigger, RLS policy, and routine definitions in the application schemas.
