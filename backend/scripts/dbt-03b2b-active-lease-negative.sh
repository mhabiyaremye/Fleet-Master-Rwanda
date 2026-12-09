#!/usr/bin/env bash
# Disposable CI only. Mutate one source guard; restore before normal regression.
set -euo pipefail
test "${CI:-}" = true
test ! -e ../.env
test ! -L ../.env
test ! -e .env
test ! -L .env
: "${DBT_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
test "$DBT_PORT" != "$LEGACY_PORT"
src=src/config/tenant-pool-manager.mts
backup=$(mktemp "$RUNNER_TEMP/dbt-pool-manager.XXXXXX")
cp "$src" "$backup"
restore() {
  cp "$backup" "$src"
  cmp "$backup" "$src"
}
cleanup() {
  local rc=$?
  trap - EXIT
  if ! restore; then
    echo "ERROR: failed to restore pool manager" >&2
    exit 1
  fi
  rm -f "$backup"
  exit "$rc"
}
trap cleanup EXIT
check() {
  env -i PATH="$PATH" CI=true RUN_DBT_03A_INTEGRATION=1 db_host=127.0.0.1 \
    db_port="$LEGACY_PORT" FMR_DBT_POSTGRES_PORT="$DBT_PORT" \
    node --test --test-reporter=tap --test-name-pattern='^DBT-03B2B active transaction survives' tests/dbt-03a-isolation.integration.test.cjs
}
baseline="$RUNNER_TEMP/dbt-active-lease-baseline.tap"
mutant="$RUNNER_TEMP/dbt-active-lease-mutant.tap"
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
node - "$src" <<'JS'
const fs = require("node:fs");
const p=process.argv[2],s=fs.readFileSync(p,"utf8");
const original='e.state==="ready" && e.leases===0 &&';
const altered='e.state==="ready" &&';
if(s.split(original).length!==2)throw Error("Expected exactly one active idle-sweep guard");
fs.writeFileSync(p,s.replace(original,altered));
JS
if check > "$mutant" 2>&1; then
  echo "ERROR: removing active-lease eviction guard did not fail" >&2
  exit 1
fi
grep -Fx "  error: 'DBT_ACTIVE_LEASE_EVICTION_VIOLATION'" "$mutant" || { cat "$mutant"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$mutant"
grep -Fx "  operator: 'fail'" "$mutant"
grep -Fx '# fail 1' "$mutant"
grep -Fx '# cancelled 0' "$mutant"
restore
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
echo "DBT_ACTIVE_LEASE_NEGATIVE_CONTROL_VERIFIED"
