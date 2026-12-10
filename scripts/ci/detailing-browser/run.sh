#!/usr/bin/env bash
set -euo pipefail

# Own the executable and the data target before applying any DDL.
test "$(uname -s)" = Linux
[[ "$EXPECTED_PR_HEAD" =~ ^[a-f0-9]{40}$ ]]
test "$(git rev-parse HEAD)" = "$EXPECTED_PR_HEAD"
test -d "$RUNNER_TEMP"
test -f "$GITHUB_STEP_SUMMARY"
for key in DATABASE_URL PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS PGPORT PGDATABASE PGUSER PGPASSWORD; do
  if [[ -v "$key" ]]; then
    printf 'Unexpected alternate database configuration: %s\n' "$key" >&2
    exit 1
  fi
done

pg=/usr/lib/postgresql/16/bin
for command in initdb pg_ctl psql createdb; do
  test -x "$pg/$command"
done
command -v google-chrome >/dev/null
node --test scripts/ci/detailing-browser/summary.test.mjs

# Keep the package install, the PostgreSQL cluster and the report outside the worktree.
export TMPDIR
TMPDIR="$(realpath "$RUNNER_TEMP")"
uuid="$(node -e 'process.stdout.write(require("node:crypto").randomUUID().replaceAll("-", ""))')"
[[ "$uuid" =~ ^[a-f0-9]{32}$ ]]
fixture="$TMPDIR/booking-lumin-detailing-browser-$uuid"
mkdir -m 700 "$fixture"
pgdata="$fixture/pgdata"
report="$fixture/report.json"

cleanup() {
  if [[ -f "$pgdata/postmaster.pid" ]]; then
    "$pg/pg_ctl" -D "$pgdata" -m fast -w stop
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cp scripts/ci/detailing-browser/{package.json,package-lock.json} "$fixture/"
npm ci --prefix "$fixture" --ignore-scripts --no-audit --no-fund
node --import tsx scripts/verify-detailing-fulfillment-browser.mts build-owner

# Do not start or reuse any cluster preinstalled on the runner.
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
[[ "$port" =~ ^[0-9]{4,5}$ ]]
(( port >= 1024 && port <= 65535 ))
database="lumin_detailing_browser_$(printf '%.24s' "$uuid")"
"$pg/initdb" -D "$pgdata" -U postgres -A trust --no-locale --encoding UTF8 > "$fixture/initdb.log"
"$pg/pg_ctl" -D "$pgdata" -l "$fixture/postgresql.log" -o "-h 127.0.0.1 -p $port -c unix_socket_directories=" -w start

psql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$port" -U postgres)
assert_database() {
  local expected="$1" identity found path host connected_port actor
  identity="$("${psql[@]}" -At -F $'\t' -d "$expected" -c \
    "select current_database(), current_setting('data_directory'), host(inet_server_addr()), inet_server_port(), current_user")"
  IFS=$'\t' read -r found path host connected_port actor <<< "$identity"
  test "$found" = "$expected"
  test "$host" = 127.0.0.1
  test "$connected_port" = "$port"
  test "$actor" = postgres
  test "$(realpath "$path")" = "$(realpath "$pgdata")"
}

assert_database postgres
"$pg/createdb" -h 127.0.0.1 -p "$port" -U postgres -T template0 "$database"
assert_database "$database"
"${psql[@]}" -d "$database" -q -f supabase/tests/local_harness.sql
export LC_ALL=C
migration_count=0
for migration in supabase/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  if ! "${psql[@]}" -d "$database" -q -f "$migration" > "$fixture/migration.log" 2>&1; then
    printf 'Disposable migration failed: %s\n' "$migration" >&2
    exit 1
  fi
  migration_count=$((migration_count + 1))
done
test "$migration_count" -gt 0

LOCAL_DETAILING_BROWSER=1 node --import ./apps/api/scripts/deny-external-network.mjs --import tsx \
  scripts/verify-detailing-fulfillment-browser.mts verify-owner \
  "$fixture/node_modules/playwright-core/index.mjs" "$report" "$port" "$database" "$pgdata"
node scripts/ci/detailing-browser/summary.mjs "$report" "$EXPECTED_PR_HEAD" "$migration_count" >> "$GITHUB_STEP_SUMMARY"
