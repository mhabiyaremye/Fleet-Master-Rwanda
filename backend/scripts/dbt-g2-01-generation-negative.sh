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
backup=$(mktemp "$RUNNER_TEMP/dbt-generation-manager.XXXXXX")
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
  env -i PATH="$PATH" CI=true \
    node --test --test-reporter=tap --test-name-pattern='^DBT-G2-01 exact generation boundaries' tests/tenant-pool-manager.test.cjs
}
baseline="$RUNNER_TEMP/dbt-generation-order-baseline.tap"
mutant="$RUNNER_TEMP/dbt-generation-order-mutant.tap"
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
node - "$src" <<'JS'
const fs = require("node:fs");
const p=process.argv[2],s=fs.readFileSync(p,"utf8");
const original='generation=BigInt(route.credentialGeneration)';
const altered='generation=Number(route.credentialGeneration)';
if(s.split(original).length!==2)throw Error("Expected exactly one generation conversion");
fs.writeFileSync(p,s.replace(original,altered));
JS
if check > "$mutant" 2>&1; then
  echo "ERROR: lossy numeric generation conversion did not fail" >&2
  exit 1
fi
grep -Fx "  error: 'DBT_GENERATION_ORDER_VIOLATION'" "$mutant" || { cat "$mutant"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$mutant"
grep -Fx "  operator: 'fail'" "$mutant"
grep -Fx '# fail 1' "$mutant"
grep -Fx '# cancelled 0' "$mutant"
restore
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
echo "DBT_GENERATION_ORDER_NEGATIVE_CONTROL_VERIFIED"
