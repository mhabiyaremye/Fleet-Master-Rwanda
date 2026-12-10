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
docker exec -i "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_a_test -v ON_ERROR_STOP=1 -v tenant_id=1 -v runtime=fmr_dbt_a_replacement -v outcome_owner=fmr_dbt_b09_owner_a < database/test-fixtures/dbt-g3-03a-outcomes.sql
docker exec -i "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_b_test -v ON_ERROR_STOP=1 -v tenant_id=2 -v runtime=fmr_dbt_b -v outcome_owner=fmr_dbt_b09_owner_b < database/test-fixtures/dbt-g3-03a-outcomes.sql
run_node() {
 env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node "$@"
}
run_node --test --test-name-pattern='mismatched payload cannot replay' scripts/dbt-g3-03a-outcomes-check.cjs
original=$(mktemp "$RUNNER_TEMP/dbt-outcome-function.XXXXXX")
mutant=$(mktemp "$RUNNER_TEMP/dbt-outcome-mutant.XXXXXX")
restored=$(mktemp "$RUNNER_TEMP/dbt-outcome-restored.XXXXXX")
function_sql() {
 docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_a_test -v ON_ERROR_STOP=1 -qAt -c "SELECT pg_get_functiondef('dbt_b09.apply_operation(bigint,uuid,bigint,integer,bigint,integer)'::regprocedure)"
}
apply_sql() {
 { cat "$1"; printf '\n;\n'; } | docker exec -i "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_a_test -v ON_ERROR_STOP=1 -q
}
function_sql > "$original"
restore() {
 apply_sql "$original" || return 1
 function_sql > "$restored" || return 1
 cmp "$original" "$restored" || return 1
 rm -f "$original" "$mutant" "$restored"
}
trap restore EXIT
node - "$original" "$mutant" <<'JS'
const fs=require("node:fs");
const s=fs.readFileSync(process.argv[2],"utf8");
const guard="OR existing.delta IS DISTINCT FROM p_delta";
if(s.split(guard).length!==2)throw Error("missing unique outcome payload guard");
fs.writeFileSync(process.argv[3],s.replace(guard,"/* disposable negative control */"));
JS
apply_sql "$mutant"
negative="$RUNNER_TEMP/dbt-outcome-payload-mutation.tap"
set +e
run_node --test --test-reporter=tap --test-name-pattern='mismatched payload cannot replay' scripts/dbt-g3-03a-outcomes-check.cjs > "$negative" 2>&1
status=$?
set -e
test "$status" = 1
grep -Fx "  error: 'DBT_OUTCOME_PAYLOAD_BINDING_VIOLATION'" "$negative" || { cat "$negative"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$negative"
grep -Fx "  operator: 'fail'" "$negative"
grep -Fx '# fail 1' "$negative"
grep -Fx '# cancelled 0' "$negative"
apply_sql "$original"
function_sql > "$restored"
cmp "$original" "$restored"
baseline="$RUNNER_TEMP/dbt-outcome-baseline.tap"
run_node --test scripts/dbt-g3-03a-outcomes-check.cjs | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:3,pass:3,fail:0,cancelled:0,skipped:0,todo:0});
JS
for tenant in a b; do
 expected=5
 if test "$tenant" = b; then expected=4; fi
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT total FROM dbt_b09.counter')" = "$expected"
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT count(*) FROM dbt_b09.outcome')" = 2
done
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.publication WHERE organization_id=1")" = "$primary_receipt"
test "$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.committed_receipt WHERE organization_id=1")" = "$witness_receipt"
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -c "$role_state")" = $'fmr_dbt_a:false\nfmr_dbt_a_replacement:true\nfmr_dbt_b:true'
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_OUTCOME_PAYLOAD_BINDING_NEGATIVE_CONTROL_VERIFIED
echo DBT_ATOMIC_DURABLE_OUTCOME_VERIFIED
