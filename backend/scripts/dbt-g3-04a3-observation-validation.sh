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
source_file=tests/support/dbt-g3-04a3-observation-model.cjs
suite=scripts/dbt-g3-04a3-observation-check.cjs
backup=$(mktemp "$RUNNER_TEMP/g3-04a3-model.XXXXXX")
cp "$source_file" "$backup"
restore(){ cp "$backup" "$source_file" && cmp "$backup" "$source_file"; }
cleanup(){
 local rc=$?
 trap - EXIT
 if ! restore; then echo "ERROR: failed to restore inert observation model" >&2; exit 1; fi
 rm -f "$backup"
 exit "$rc"
}
trap cleanup EXIT
# Filtered mutation runs have no database configuration at all.
inert(){ env -i PATH="$PATH" CI=true node --test --test-reporter=tap --test-name-pattern="$1" "$suite"; }
positive(){
 inert "$pattern" > "$control" 2>&1 || { cat "$control"; exit 1; }
 for line in '# tests 1' '# pass 1' '# fail 0' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$control"; done
}
for kind in FRESHNESS DEADLINE INDEPENDENCE IDENTITY QUARANTINE; do
 restore
 case "$kind" in
 FRESHNESS) pattern='^A3 stale observation denies
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:11,pass:11,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_BOUNDED_OBSERVATION_VERIFIED
; expected=DBT_A3_FRESHNESS_VIOLATION;;
 DEADLINE) pattern='^A3 absolute deadline denies
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:8,pass:8,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_INERT_BOUNDARY_VERIFIED
; expected=DBT_A3_DEADLINE_VIOLATION;;
 INDEPENDENCE) pattern='^A3 non-independent observer denies
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:8,pass:8,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_INERT_BOUNDARY_VERIFIED
; expected=DBT_A3_INDEPENDENCE_VIOLATION;;
 IDENTITY) pattern='^A3 wrong physical identity denies
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:8,pass:8,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_INERT_BOUNDARY_VERIFIED
; expected=DBT_A3_IDENTITY_VIOLATION;;
 QUARANTINE) pattern='^A3 invisible row retains capacity
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:8,pass:8,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_INERT_BOUNDARY_VERIFIED
; expected=DBT_A3_QUARANTINE_VIOLATION;;
 esac
 control="$RUNNER_TEMP/g3-04a3-$kind-positive.tap"
 positive
 node - "$source_file" "$kind" <<'JS'
const fs=require("node:fs"),assert=require("node:assert/strict");
const [p,k]=process.argv.slice(2),src=fs.readFileSync(p,"utf8");
const marker="A3_"+k+"_GUARD";
const lines=src.split("\n");
assert.equal(lines.filter(l=>l.includes(marker)).length,1);
fs.writeFileSync(p,lines.filter(l=>!l.includes(marker)).join("\n"));
JS
 output="$RUNNER_TEMP/g3-04a3-$kind-negative.tap"
 if inert "$pattern" > "$output" 2>&1; then echo "Mutation unexpectedly passed: $kind"; exit 1; fi
 cat "$output"
 grep -Fx "  error: '$expected'" "$output"
 grep -Fx "  code: 'ERR_ASSERTION'" "$output"
 grep -Fx "  failureType: 'testCodeFailure'" "$output"
 grep -Fx "  name: 'AssertionError'" "$output"
 for line in '# tests 1' '# pass 0' '# fail 1' '# cancelled 0' '# skipped 0' '# todo 0'; do grep -Fx "$line" "$output"; done
 restore
 positive
 echo "DBT_G3_04A3_${kind}_NEGATIVE_CONTROL_VERIFIED"
done
baseline="$RUNNER_TEMP/dbt-g3-04a3-baseline.tap"
env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node --test --test-reporter=tap "$suite" | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict"),fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:8,pass:8,fail:0,cancelled:0,skipped:0,todo:0});
JS
cmp "$backup" "$source_file"
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A3_INERT_BOUNDARY_VERIFIED
