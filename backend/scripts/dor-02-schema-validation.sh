#!/usr/bin/env bash
# Dedicated synthetic DB only. Existing tenant/registry databases untouched.
set -euo pipefail
test "${CI:-}" = true
test "${GITHUB_ACTIONS:-}" = true
for f in ../.env .env; do test ! -e "$f"; test ! -L "$f"; done
: "${DBT_CONTAINER_ID:?}" "${WITNESS_CONTAINER_ID:?}" "${WITNESS_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
for c in "$DBT_CONTAINER_ID" "$WITNESS_CONTAINER_ID"; do [[ "$c" =~ ^[a-f0-9]{64}$ ]]; test "$(docker inspect --format '{{.Config.Image}}' "$c")" = postgres:16; done
test "$DBT_CONTAINER_ID" != "$WITNESS_CONTAINER_ID"
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$DBT_CONTAINER_ID" | grep -Fxq 'POSTGRES_PASSWORD=ci_only_dbt_bootstrap_password'
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$WITNESS_CONTAINER_ID" | grep -Fxq 'POSTGRES_PASSWORD=ci_only_dbt_witness_bootstrap_password'
DBT_PORT=$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$DBT_CONTAINER_ID")
test "$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$WITNESS_CONTAINER_ID")" = "$WITNESS_PORT"
for p in "$DBT_PORT" "$WITNESS_PORT" "$LEGACY_PORT"; do [[ "$p" =~ ^[0-9]{4,5}$ ]]; ((10#$p>1024 && 10#$p<=65535)); done
test "$DBT_PORT" != "$WITNESS_PORT"; test "$DBT_PORT" != "$LEGACY_PORT"; test "$WITNESS_PORT" != "$LEGACY_PORT"
db(){ docker exec -i "$DBT_CONTAINER_ID" psql -X -qAt -U postgres -d "$1" -v ON_ERROR_STOP=1; }
test "$(printf '%s\n' "SELECT current_user='postgres' AND current_setting('server_version_num')::int/10000=16 AND EXISTS(SELECT 1 FROM pg_database WHERE datname='fmr_dbt_registry_test') AND EXISTS(SELECT 1 FROM pg_database WHERE datname='fmr_dbt_a_test') AND EXISTS(SELECT 1 FROM pg_database WHERE datname='fmr_dbt_b_test') AND NOT EXISTS(SELECT 1 FROM pg_database WHERE datname='fmr_dor_test') AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('fmr_dor_owner','fmr_dor_reader_a','fmr_dor_reader_b'));" | db postgres)" = t
# No forced cleanup: drop only the newly created fixture DB, no FORCE.
created=0
cleanup(){
 local rc=$?
 trap - EXIT
 if [[ "$created" = 1 ]]; then
   if ! printf '%s\n' 'DROP DATABASE fmr_dor_test;' 'DROP ROLE fmr_dor_reader_a,fmr_dor_reader_b,fmr_dor_owner;' | db postgres; then echo 'DOR fixture cleanup failed' >&2; exit 1; fi
 fi
 exit "$rc"
}
trap cleanup EXIT
db postgres <<'SQL'
CREATE ROLE fmr_dor_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE fmr_dor_reader_a LOGIN PASSWORD 'ci_only_fmr_dor_reader_a_password' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 2;
CREATE ROLE fmr_dor_reader_b LOGIN PASSWORD 'ci_only_fmr_dor_reader_b_password' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 2;
CREATE DATABASE fmr_dor_test;
REVOKE ALL ON DATABASE fmr_dor_test FROM PUBLIC;
GRANT CONNECT ON DATABASE fmr_dor_test TO fmr_dor_reader_a,fmr_dor_reader_b;
SQL
created=1
schema=database/test-fixtures/dor-02-schema.sql
seed=database/test-fixtures/dor-02-seed.sql
suite=scripts/dor-02-schema-check.cjs
db fmr_dor_test < "$schema"
db fmr_dor_test < "$seed"
# Compare deterministic catalog and complete synthetic data snapshot; no mutation commits.
snapshot(){
 db fmr_dor_test <<'SQL'
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='dor'::regnamespace ORDER BY conname;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='dor' ORDER BY indexname;
SELECT tgname,pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='dor'::regnamespace AND NOT t.tgisinternal ORDER BY tgname;
SELECT tablename FROM pg_tables WHERE schemaname='dor' ORDER BY tablename;
SQL
 for t in ownership_operation ownership_event ownership_attempt ownership_head session_obligation outcome_obligation capacity_obligation publication_receipt registry_scope_budget; do
  printf 'SELECT row_to_json(x)::text FROM dor.%s x ORDER BY row_to_json(x)::text;\n' "$t" | db fmr_dor_test
 done
}
before="$RUNNER_TEMP/dor02-before.txt"
snapshot > "$before"
sha256sum "$schema" "$seed" "$suite" > "$RUNNER_TEMP/dor02-sources.sha256"
run(){ env -i PATH="$PATH" CI=true GITHUB_ACTIONS=true DOR_CONTAINER_ID="$DBT_CONTAINER_ID" DOR_MUTATION="$1" node --test --test-reporter=tap "${@:2}" "$suite"; }
for kind in TENANT ACTIVE IMMUTABLE PHYSICAL SHAPE; do
 case "$kind" in
 TENANT) pattern='^DOR02 composite tenant binding denies$';;
 ACTIVE) pattern='^DOR02 second active attempt denies$';;
 IMMUTABLE) pattern='^DOR02 immutable operation binding denies$';;
 PHYSICAL) pattern='^DOR02 physical identity collision across tenants denies$';;
 SHAPE) pattern='^DOR02 partially bound session denies$';;
 esac
 pos="$RUNNER_TEMP/dor02-$kind-positive.tap"
 neg="$RUNNER_TEMP/dor02-$kind-negative.tap"
 run "" --test-name-pattern="$pattern" > "$pos" 2>&1 || { cat "$pos"; exit 1; }
 for line in '# tests 1' '# pass 1' '# fail 0' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$pos"; done
 if run "$kind" --test-name-pattern="$pattern" > "$neg" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$neg"
 grep -Fx "  error: 'DOR02_${kind}_VIOLATION'" "$neg"
 grep -Fx "  code: 'ERR_ASSERTION'" "$neg"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$neg"; done
 snapshot > "$RUNNER_TEMP/dor02-after.txt"; cmp "$before" "$RUNNER_TEMP/dor02-after.txt"
 run "" --test-name-pattern="$pattern" > "$pos" 2>&1 || { cat "$pos"; exit 1; }
 for line in '# tests 1' '# pass 1' '# fail 0' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$pos"; done
 echo "DOR02_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dor02-baseline.tap"
run "" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:12,pass:12,fail:0,cancelled:0,skipped:0,todo:0});
JS
snapshot > "$RUNNER_TEMP/dor02-after.txt"; cmp "$before" "$RUNNER_TEMP/dor02-after.txt"
sha256sum -c "$RUNNER_TEMP/dor02-sources.sha256"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DOR02_SCHEMA_CONSTRAINTS_VERIFIED
