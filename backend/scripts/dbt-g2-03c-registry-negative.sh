#!/usr/bin/env bash
# CI only. Verify the disposable registry generation invariant, restoring the
# exact function definition before the normal integration run.
set -euo pipefail
test "${CI:-}" = true
test ! -e ../.env
test ! -L ../.env
test ! -e .env
test ! -L .env
: "${DBT_CONTAINER_ID:?}" "${DBT_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
test "$DBT_PORT" != "$LEGACY_PORT"

definition() {
  docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "SELECT pg_get_functiondef('dbt_registry.advance_generation(bigint,text,bigint,bigint,text,text)'::regprocedure)"
}
apply_definition() {
  { cat "$1"; printf '\n;\n'; } | docker exec -i "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -q
}
backup=$(mktemp "$RUNNER_TEMP/dbt-registry-definition.XXXXXX")
candidate=$(mktemp "$RUNNER_TEMP/dbt-registry-mutant.XXXXXX")
actual=$(mktemp "$RUNNER_TEMP/dbt-registry-actual.XXXXXX")
definition > "$backup"
test -s "$backup"
restore() {
  apply_definition "$backup" || return 1
  definition > "$actual" || return 1
  cmp "$backup" "$actual"
}
cleanup() {
  local rc=$?
  trap - EXIT
  if ! restore; then
    echo "ERROR: failed to restore disposable registry definition" >&2
    exit 1
  fi
  rm -f "$backup" "$candidate" "$actual"
  exit "$rc"
}
trap cleanup EXIT
check() {
  env -i PATH="$PATH" CI=true RUN_DBT_03A_INTEGRATION=1 db_host=127.0.0.1 \
    db_port="$LEGACY_PORT" FMR_DBT_POSTGRES_PORT="$DBT_PORT" \
    node --test --test-reporter=tap --test-name-pattern='^DBT-G2-03C atomic successor rejects' tests/dbt-03a-isolation.integration.test.cjs
}
baseline="$RUNNER_TEMP/dbt-registry-monotonic-baseline.tap"
mutant="$RUNNER_TEMP/dbt-registry-monotonic-mutant.tap"
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
node - "$backup" "$candidate" <<'JS'
const fs=require("node:fs");
const s=fs.readFileSync(process.argv[2],"utf8");
const original="p_next::numeric=p_expected::numeric+1";
const altered="p_next::numeric>=p_expected::numeric";
if(s.split(original).length!==2)throw Error("Expected exactly one successor check");
fs.writeFileSync(process.argv[3],s.replace(original,altered));
JS
apply_definition "$candidate"
if check > "$mutant" 2>&1; then
  echo "ERROR: incorrect successor comparison was not detected" >&2
  exit 1
fi
grep -Fx "  error: 'DBT_REGISTRY_MONOTONIC_VIOLATION'" "$mutant" || { cat "$mutant"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$mutant"
grep -Fx "  operator: 'fail'" "$mutant"
grep -Fx '# fail 1' "$mutant"
grep -Fx '# cancelled 0' "$mutant"
restore
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
echo "DBT_REGISTRY_MONOTONIC_NEGATIVE_CONTROL_VERIFIED"
