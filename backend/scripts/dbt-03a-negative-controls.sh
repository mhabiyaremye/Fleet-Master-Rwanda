#!/usr/bin/env bash
# CI only; privileged setup control, never a runtime application command.
set -euo pipefail
test "${CI:-}" = true
test ! -e ../.env && test ! -L ../.env
test ! -e .env && test ! -L .env
: "${DBT_CONTAINER_ID:?}" "${DBT_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
test "$DBT_PORT" != "$LEGACY_PORT"

acl() {
  docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "$1" -v ON_ERROR_STOP=1 -qAt -c "$2"
}
check() {
  env -i PATH="$PATH" CI=true RUN_DBT_03A_INTEGRATION=1 db_host=127.0.0.1 \
    db_port="$LEGACY_PORT" FMR_DBT_POSTGRES_PORT="$DBT_PORT" \
    node --test --test-reporter=tap --test-name-pattern="$1" tests/dbt-03a-isolation.integration.test.cjs
}
restore() {
  local failed=0
  acl postgres 'REVOKE CONNECT ON DATABASE fmr_dbt_a_test, fmr_dbt_b_test FROM PUBLIC' || failed=1
  acl fmr_dbt_a_test 'REVOKE CREATE ON SCHEMA public FROM PUBLIC' || failed=1
  acl fmr_dbt_b_test 'REVOKE CREATE ON SCHEMA public FROM PUBLIC' || failed=1
  return "$failed"
}
assert_restored() {
  local db failed=0 value
  for db in fmr_dbt_a_test fmr_dbt_b_test; do
    value=$(acl postgres "SELECT NOT has_database_privilege('public','$db','CONNECT')") || failed=1
    test "$value" = t || failed=1
    value=$(acl "$db" "SELECT NOT has_schema_privilege('public','public','CREATE')") || failed=1
    test "$value" = t || failed=1
  done
  return "$failed"
}
cleanup() {
  local rc=$?
  trap - EXIT
  if ! restore || ! assert_restored; then
    echo "ERROR: failed to restore isolation ACLs" >&2
    exit 1
  fi
  exit "$rc"
}
trap cleanup EXIT

connect='^DBT-03A each authenticated credential'
schema='^DBT-03A public schema denies'
expect_pass() {
  check "$1" > "$RUNNER_TEMP/dbt-negative-pass.tap" 2>&1 ||
    { cat "$RUNNER_TEMP/dbt-negative-pass.tap"; return 1; }
}
expect_failure() {
  local pattern=$1 marker=$2 log="$RUNNER_TEMP/dbt-negative-mutation.tap"
  if check "$pattern" > "$log" 2>&1; then
    echo "ERROR: security mutation was not detected: $marker" >&2
    return 1
  fi
  # Exact assertion emitted only after successful unauthorized connection or
  # observed unauthorized effective CREATE; setup/timeout errors do not qualify.
  grep -Fx "  error: '$marker'" "$log" || { cat "$log"; return 1; }
  grep -Fx "  code: 'ERR_ASSERTION'" "$log"
  grep -Fx "  operator: 'fail'" "$log"
  grep -Fx '# fail 1' "$log"
  grep -Fx '# cancelled 0' "$log"
}

assert_restored
expect_pass "$connect"
expect_pass "$schema"
for tenant in a b; do
  db="fmr_dbt_${tenant}_test"
  if [[ "$tenant" = a ]]; then peer=b; else peer=a; fi
  acl postgres "GRANT CONNECT ON DATABASE $db TO PUBLIC"
  test "$(acl postgres "SELECT has_database_privilege('public','$db','CONNECT')")" = t
  expect_failure "$connect" "DBT_CONNECT_DENIAL_VIOLATION $peer->$tenant"
  restore
  assert_restored
  expect_pass "$connect"
  echo "DBT_PUBLIC_CONNECT_NEGATIVE_CONTROL_VERIFIED $db"

  acl "$db" 'GRANT CREATE ON SCHEMA public TO PUBLIC'
  test "$(acl "$db" "SELECT has_schema_privilege('public','public','CREATE')")" = t
  expect_failure "$schema" "DBT_SCHEMA_CREATE_VIOLATION $tenant"
  restore
  assert_restored
  expect_pass "$schema"
  echo "DBT_PUBLIC_SCHEMA_NEGATIVE_CONTROL_VERIFIED $db"
done
assert_restored
