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
backup=$(mktemp "$RUNNER_TEMP/dbt-drain-manager.XXXXXX")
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
    node --test --test-reporter=tap --test-name-pattern='^DBT-03B2B3 drain deadline quarantines' tests/tenant-pool-manager.test.cjs
}
baseline="$RUNNER_TEMP/dbt-drain-deadline-baseline.tap"
mutant="$RUNNER_TEMP/dbt-drain-deadline-mutant.tap"
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
node - "$src" <<'JS'
const fs = require("node:fs");
const p=process.argv[2],s=fs.readFileSync(p,"utf8");
const original='e.state="quarantined";\n        this.drainTimeouts++;';
const altered='this.drainTimeouts++;';
if(s.split(original).length!==2)throw Error("Expected exactly one drain-deadline transition");
fs.writeFileSync(p,s.replace(original,altered));
JS
if check > "$mutant" 2>&1; then
  echo "ERROR: removing drain-deadline quarantine transition did not fail" >&2
  exit 1
fi
grep -Fx "  error: 'DBT_DRAIN_DEADLINE_VIOLATION'" "$mutant" || { cat "$mutant"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$mutant"
grep -Fx "  operator: 'fail'" "$mutant"
grep -Fx '# fail 1' "$mutant"
grep -Fx '# cancelled 0' "$mutant"
restore
check > "$baseline" 2>&1 || { cat "$baseline"; exit 1; }
grep -Fx '# pass 1' "$baseline"
grep -Fx '# fail 0' "$baseline"
echo "DBT_DRAIN_DEADLINE_NEGATIVE_CONTROL_VERIFIED"
