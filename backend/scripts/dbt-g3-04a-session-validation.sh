#!/usr/bin/env bash
# Disposable GitHub Actions fixture only; no production/staging configuration.
set -euo pipefail
test "${CI:-}" = true
test "${GITHUB_ACTIONS:-}" = true
test ! -e ../.env
test ! -L ../.env
test ! -e .env
test ! -L .env
: "${DBT_CONTAINER_ID:?}" "${WITNESS_CONTAINER_ID:?}" "${WITNESS_PORT:?}" "${LEGACY_PORT:?}" "${RUNNER_TEMP:?}"
[[ "$DBT_CONTAINER_ID" =~ ^[a-f0-9]{64}$ ]]
[[ "$WITNESS_CONTAINER_ID" =~ ^[a-f0-9]{64}$ ]]
test "$DBT_CONTAINER_ID" != "$WITNESS_CONTAINER_ID"
test "$(docker inspect --format '{{.Config.Image}}' "$DBT_CONTAINER_ID")" = postgres:16
test "$(docker inspect --format '{{.Config.Image}}' "$WITNESS_CONTAINER_ID")" = postgres:16
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$DBT_CONTAINER_ID" | grep -Fxq 'POSTGRES_PASSWORD=ci_only_dbt_bootstrap_password'
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$WITNESS_CONTAINER_ID" | grep -Fxq 'POSTGRES_PASSWORD=ci_only_dbt_witness_bootstrap_password'
DBT_PORT=$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$DBT_CONTAINER_ID")
test "$(docker inspect --format '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}' "$WITNESS_CONTAINER_ID")" = "$WITNESS_PORT"
for p in "$DBT_PORT" "$WITNESS_PORT" "$LEGACY_PORT"; do
 [[ "$p" =~ ^[0-9]{4,5}$ ]]
 (( 10#$p > 1024 && 10#$p <= 65535 ))
done
test "$DBT_PORT" != "$WITNESS_PORT"
test "$DBT_PORT" != "$LEGACY_PORT"
test "$WITNESS_PORT" != "$LEGACY_PORT"
source_file=tests/support/dbt-g3-04a-session-tracker.cjs
suite=scripts/dbt-g3-04a-session-check.cjs
backup=$(mktemp "$RUNNER_TEMP/g3-04a-tracker.XXXXXX")
cp "$source_file" "$backup"
restore(){ cp "$backup" "$source_file" && cmp "$backup" "$source_file"; }
cleanup(){
 local rc=$?
 trap - EXIT
 if ! restore; then echo "ERROR: failed to restore session tracker" >&2; exit 1; fi
 rm -f "$backup"
 exit "$rc"
}
trap cleanup EXIT
run_fixture(){
 env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$@" "$suite"
}
for kind in DATABASE BACKEND_START; do
 restore
 if test "$kind" = DATABASE; then
  pattern="database mismatch"
 else
  pattern="backend start mismatch"
 fi
 control="$RUNNER_TEMP/g3-04a-$kind-positive.tap"
 run_fixture --test-name-pattern="$pattern" > "$control" 2>&1 || { cat "$control"; exit 1; }
 grep -Fx '# tests 1' "$control"
 grep -Fx '# pass 1' "$control"
 grep -Fx '# fail 0' "$control"
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="DBT_G3_04_"+k+"_GUARD";
const lines=src.split("\n"),hits=lines.filter(l=>l.includes(marker));
assert.equal(hits.length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 if test "$kind" = DATABASE; then
  pattern="database mismatch"
  expected=DBT_G3_04_DATABASE_TARGET_VIOLATION
 else
  pattern="backend start mismatch"
  expected=DBT_G3_04_BACKEND_START_VIOLATION
 fi
 output="$RUNNER_TEMP/g3-04a-$kind-negative.tap"
 if run_fixture --test-name-pattern="$pattern" > "$output" 2>&1; then
  echo "Mutation unexpectedly passed: $kind"; exit 1
 fi
 cat "$output"
 grep -Fx "  error: 'Missing expected rejection (denied): $expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 grep -Fx '# tests 1' "$output"
 grep -Fx '# pass 0' "$output"
 grep -Fx '# fail 1' "$output"
 grep -Fx '# cancelled 0' "$output"
 grep -Fx '# skipped 0' "$output"
 grep -Fx '# todo 0' "$output"
 restore
 run_fixture --test-name-pattern="$pattern" > "$control" 2>&1 || { cat "$control"; exit 1; }
 grep -Fx '# tests 1' "$control"
 grep -Fx '# pass 1' "$control"
 grep -Fx '# fail 0' "$control"
 cmp "$backup" "$source_file"
 echo "DBT_G3_04_"$kind"_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a-baseline.tap"
run_fixture | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:7,pass:7,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A_IDENTITY_VALIDATION_VERIFIED
