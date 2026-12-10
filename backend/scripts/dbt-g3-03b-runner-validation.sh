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
binding="SELECT credential_generation::text || ':' || secret_reference FROM dbt_registry.tenant_registry WHERE organization_id=1"
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "$binding")" = "13:fixture-a-13"
test "$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "$binding")" = "13:fixture-a-13"
# Exact committed receipt equality, not generation equality alone.
primary_receipt=$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.publication WHERE organization_id=1")
witness_receipt=$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.committed_receipt WHERE organization_id=1")
test -n "$primary_receipt"
test "$primary_receipt" = "$witness_receipt"
node - "$primary_receipt" <<'JS'
const assert=require("node:assert/strict");
const r=JSON.parse(process.argv[2]);
for(const [k,v] of Object.entries({environment:"test",organizationId:"1",database:"fmr_dbt_a_test",previousGeneration:"12",nextGeneration:"13",previousReference:"fixture-a-12",nextReference:"fixture-a-13",previousLogin:"fmr_dbt_a",nextLogin:"fmr_dbt_a_replacement",phase:"witness_committed"}))assert.equal(r[k],v);
JS
role_state="SELECT rolname || ':' || rolcanlogin::text FROM pg_roles WHERE rolname IN ('fmr_dbt_a','fmr_dbt_a_replacement','fmr_dbt_b') ORDER BY rolname"
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -c "$role_state")" = $'fmr_dbt_a:false\nfmr_dbt_a_replacement:true\nfmr_dbt_b:true'
# The verified 03A drill must precede this one.
for tenant in a b; do
 expected=5
 if test "$tenant" = b; then expected=4; fi
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT total FROM dbt_b09.counter')" = "$expected"
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT count(*) FROM dbt_b09.outcome')" = 2
done
run_node() {
 env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node "$@"
}
run_node --test --test-name-pattern='final global authority recheck' scripts/dbt-g3-03b-runner-check.cjs
src=src/config/tenant-transaction-runner.mts
original=$(mktemp "$RUNNER_TEMP/dbt-durable-runner-source.XXXXXX")
cp "$src" "$original"
restore() { cp "$original" "$src" && cmp "$original" "$src" && rm -f "$original"; }
trap restore EXIT
node - "$src" <<'JS'
const fs=require("node:fs");
const p=process.argv[2],s=fs.readFileSync(p,"utf8");
const guard="await recheck(signal); // last successful global check is admission boundary";
if(s.split(guard).length!==2)throw Error("missing unique final global authority guard");
fs.writeFileSync(p,s.replace(guard,"/* disposable negative control */"));
JS
negative="$RUNNER_TEMP/dbt-durable-runner-authority-mutation.tap"
set +e
run_node --test --test-reporter=tap --test-name-pattern='final global authority recheck' scripts/dbt-g3-03b-runner-check.cjs > "$negative" 2>&1
status=$?
set -e
test "$status" = 1
grep -Fx "  error: 'DBT_DURABLE_FINAL_AUTHORITY_VIOLATION'" "$negative" || { cat "$negative"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$negative"
grep -Fx "  operator: 'fail'" "$negative"
grep -Fx '# fail 1' "$negative"
grep -Fx '# cancelled 0' "$negative"
cp "$original" "$src"
cmp "$original" "$src"
baseline="$RUNNER_TEMP/dbt-durable-runner-baseline.tap"
run_node --test scripts/dbt-g3-03b-runner-check.cjs | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:3,pass:3,fail:0,cancelled:0,skipped:0,todo:0});
JS
for tenant in a b; do
 expected=10; count=4
 if test "$tenant" = b; then expected=6; count=3; fi
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT total FROM dbt_b09.counter')" = "$expected"
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT count(*) FROM dbt_b09.outcome')" = "$count"
done
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.publication WHERE organization_id=1")" = "$primary_receipt"
test "$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.committed_receipt WHERE organization_id=1")" = "$witness_receipt"
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -c "$role_state")" = $'fmr_dbt_a:false\nfmr_dbt_a_replacement:true\nfmr_dbt_b:true'
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_DURABLE_FINAL_AUTHORITY_NEGATIVE_CONTROL_VERIFIED
echo DBT_DURABLE_RUNNER_OUTCOME_VERIFIED
