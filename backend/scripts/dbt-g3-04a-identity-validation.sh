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
# Only inert comparison mutations and read-only restricted observations.
fixture_state() {
 for tenant in a b; do
  expected=12; count=5
  if test "$tenant" = b; then expected=8; count=4; fi
  test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT total FROM dbt_b09.counter')" = "$expected"
  test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d "fmr_dbt_${tenant}_test" -v ON_ERROR_STOP=1 -qAt -c 'SELECT count(*) FROM dbt_b09.outcome')" = "$count"
 done
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.publication WHERE organization_id=1")" = "$primary_receipt"
 test "$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "SELECT receipt::text FROM dbt_rotation.committed_receipt WHERE organization_id=1")" = "$witness_receipt"
 test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -c "$role_state")" = $'fmr_dbt_a:false\nfmr_dbt_a_replacement:true\nfmr_dbt_b:true'
}
fixture_state
run_node() {
 env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node "$@"
}
src=src/config/disposable-session-identity.mts
original=$(mktemp "$RUNNER_TEMP/dbt-identity-original.XXXXXX")
cp "$src" "$original"
restore() { cp "$original" "$src" && cmp "$original" "$src" && rm -f "$original"; }
trap restore EXIT
mutation() {
 local pattern="$1" guard="$2" assertion="$3" marker="$4" status
 run_node --test --test-name-pattern="$pattern" scripts/dbt-g3-04a-identity-check.cjs
 node - "$src" "$guard" <<'JS'
const fs=require("node:fs");
const [p,guard]=process.argv.slice(2),s=fs.readFileSync(p,"utf8");
if(s.split(guard).length!==2)throw Error("expected one identity comparison guard");
fs.writeFileSync(p,s.replace(guard,"/* inert identity mutation */"));
JS
 local negative="$RUNNER_TEMP/$assertion.tap"
 set +e
 run_node --test --test-reporter=tap --test-name-pattern="$pattern" scripts/dbt-g3-04a-identity-check.cjs > "$negative" 2>&1
 status=$?
 set -e
 test "$status" = 1
 grep -Fx "  error: '$assertion'" "$negative" || { cat "$negative"; exit 1; }
 grep -Fx "  code: 'ERR_ASSERTION'" "$negative"
 grep -Fx "  operator: 'fail'" "$negative"
 grep -Fx '# fail 1' "$negative"
 grep -Fx '# cancelled 0' "$negative"
 cp "$original" "$src"
 cmp "$original" "$src"
 run_node --test --test-name-pattern="$pattern" scripts/dbt-g3-04a-identity-check.cjs
 echo "$marker"
}
mutation 'inert database identity mismatch' 'if(a.database!==b.database)deny();' DBT_G3_04_DATABASE_TARGET_VIOLATION DBT_G3_04_DATABASE_TARGET_NEGATIVE_CONTROL_VERIFIED
mutation 'inert backend start mismatch' 'if(a.backendStart!==b.backendStart)deny();' DBT_G3_04_BACKEND_START_VIOLATION DBT_G3_04_BACKEND_START_NEGATIVE_CONTROL_VERIFIED
baseline="$RUNNER_TEMP/dbt-g3-04a-identity-baseline.tap"
run_node --test scripts/dbt-g3-04a-identity-check.cjs | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:4,pass:4,fail:0,cancelled:0,skipped:0,todo:0});
JS
fixture_state
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_G3_04A_SESSION_IDENTITY_VERIFIED
