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
test "$(docker exec "$DBT_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_registry_test -v ON_ERROR_STOP=1 -qAt -c "$binding")" = "12:fixture-a-12"
test "$(docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "$binding")" = "12:fixture-a-12"
docker exec -i "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 < database/test-fixtures/dbt-g3-01b2a-witness-publication.sql
run_node() {
 env -i PATH="$PATH" CI=true DBT_RECOVERY_DRILL=1 DBT_PORT="$DBT_PORT" WITNESS_PORT="$WITNESS_PORT" LEGACY_PORT="$LEGACY_PORT" node "$@"
}
run_node --test --test-name-pattern='stale witness publication' scripts/dbt-g3-01b2a-witness-check.cjs
# Only mutate the disposable witness publication function; restore even on failure.
original=$(mktemp "$RUNNER_TEMP/dbt-witness-publication-function.XXXXXX")
function_sql() {
 docker exec "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -qAt -c "SELECT pg_get_functiondef('dbt_rotation.publish_witness(bigint,uuid,uuid,bigint,jsonb)'::regprocedure)"
}
apply_sql() {
 { cat "$1"; printf '\n;\n'; } | docker exec -i "$WITNESS_CONTAINER_ID" psql -X -U postgres -d fmr_dbt_witness_test -v ON_ERROR_STOP=1 -q
}
function_sql > "$original"
mutant=$(mktemp "$RUNNER_TEMP/dbt-witness-publication-mutant.XXXXXX")
restored=$(mktemp "$RUNNER_TEMP/dbt-witness-publication-restored.XXXXXX")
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
const guard="AND fence=p_fence";
if(s.split(guard).length!==2)throw Error("missing unique stale fence guard");
fs.writeFileSync(process.argv[3],s.replace(guard,"/* disposable negative control */"));
JS
apply_sql "$mutant"
mutation="$RUNNER_TEMP/dbt-witness-publication-fence-mutation.tap"
set +e
run_node --test --test-reporter=tap --test-name-pattern='stale witness publication' scripts/dbt-g3-01b2a-witness-check.cjs > "$mutation" 2>&1
status=$?
set -e
test "$status" = 1
grep -Fx "  error: 'DBT_WITNESS_PUBLICATION_STALE_FENCE_VIOLATION'" "$mutation" || { cat "$mutation"; exit 1; }
grep -Fx "  code: 'ERR_ASSERTION'" "$mutation"
grep -Fx "  operator: 'fail'" "$mutation"
grep -Fx '# fail 1' "$mutation"
grep -Fx '# cancelled 0' "$mutation"
apply_sql "$original"
function_sql > "$restored"
cmp "$original" "$restored"
baseline="$RUNNER_TEMP/dbt-witness-publication-baseline.tap"
run_node --test scripts/dbt-g3-01b2a-witness-check.cjs | tee "$baseline"
node - "$baseline" <<'JS'
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {verifyTestResults}=require("../scripts/assert-test-results.cjs");
assert.deepEqual(verifyTestResults(fs.readFileSync(process.argv[2],"utf8")),{suites:1,tests:2,pass:2,fail:0,cancelled:0,skipped:0,todo:0});
JS
cat "$baseline" >> "$RUNNER_TEMP/backend-tests.tap"
echo DBT_WITNESS_PUBLICATION_STALE_FENCE_NEGATIVE_CONTROL_VERIFIED
echo DBT_WITNESS_PUBLICATION_VERIFIED
